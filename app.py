# app.py
import os, json, secrets, re
from pathlib import Path
from typing import List
from datetime import datetime
from flask import Flask, render_template, request, redirect, url_for, send_from_directory, flash


# --- Core imports ---
from core.blockchain import Blockchain
from core.consensus import PoCConsensus
from core.contracts import NFTContract, DAOContract, Proposal  # Proposal used in view_proposal
from core.reputation import ReputationSystem
from core.reputation_rules import commit_score, reward_wallet_for_commit, lineage_reward
from core.version_control import VersionControl
from core.wallets import WalletManager
from core.utils import ensure_dir, allowed_file, save_and_hash_upload, text_ref, json_ref, ALLOWED_EXT
from core.collab import CollabRegistry
from core.ownership import OwnershipRegistry
from core.crypto import NodeIdentity
from core.signing import verify_action_signature
from core.network import PeerRegistry, Peer

# Tools registry (smart "plugins")
from core.contracts_tools import ToolRegistryContract, ReputationOracle
from routes.tools_bp import create_tools_blueprint
from routes.apps_bp import create_apps_blueprint
from routes.p2p_bp import create_p2p_blueprint
try:
    from routes.circuit_bp import circuit_bp
except Exception:
    circuit_bp = None
from core.contracts_frontend import FrontendAppRegistry, FEOracle

# --- Realtime ---
from flask_socketio import SocketIO, join_room, leave_room, emit

import mimetypes
# Force correct types (Windows can map .js to text/plain)
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("text/html", ".html")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("image/svg+xml", ".svg")


# -----------------------------
# Flask app + config
# -----------------------------
BASE_DIR = os.path.dirname(__file__)
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
ensure_dir(UPLOAD_DIR)


def _env_flag(name: str, default: bool = False) -> bool:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


APP_SECRET = os.getenv("APP_SECRET") or secrets.token_hex(32)
APP_DEBUG = _env_flag("APP_DEBUG", False)
ALPHA_REQUIRE_SIGNATURES = _env_flag("ALPHA_REQUIRE_SIGNATURES", False)
_cors_env = (os.getenv("CORS_ORIGINS") or "*").strip()
if not _cors_env:
    CORS_ALLOWED_ORIGINS = []
elif _cors_env == "*":
    CORS_ALLOWED_ORIGINS = "*"
else:
    CORS_ALLOWED_ORIGINS = [o.strip() for o in _cors_env.split(",") if o.strip()]

app = Flask(__name__)
app.secret_key = APP_SECRET
app.config["UPLOAD_FOLDER"] = UPLOAD_DIR
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024
app.config["DEBUG"] = APP_DEBUG
app.config["CORS_ALLOWED_ORIGINS"] = CORS_ALLOWED_ORIGINS


_TITLE_MAX = 120
_MESSAGE_MAX = 500
_BRANCH_MAX = 40
_DESCRIPTION_MAX = 500
_OPTION_MAX = 200
_USER_MAX = 80
_branch_pattern = re.compile(r"^[A-Za-z0-9_\-]+$")


def _bounded_text(value: str, limit: int, field: str) -> str:
    if len(value) > limit:
        raise ValueError(f"{field} too long (max {limit} chars).")
    return value


def _normalize_branch(name: str) -> str:
    name = (name or "main").strip() or "main"
    if len(name) > _BRANCH_MAX:
        raise ValueError(f"Branch name too long (max {_BRANCH_MAX} chars).")
    if not _branch_pattern.fullmatch(name):
        raise ValueError("Branch name may only contain letters, numbers, hyphen, and underscore.")
    return name


def _bounded_user(value: str, field: str) -> str:
    if len(value) > _USER_MAX:
        raise ValueError(f"{field} too long (max {_USER_MAX} chars).")
    return value

# -----------------------------
# Core singletons (order matters)
# -----------------------------
chain = Blockchain()
rep = ReputationSystem()
nft = NFTContract()
dao = DAOContract()
vc = VersionControl()
wallets = WalletManager()
consensus = PoCConsensus(rep)
collab = CollabRegistry()
ownership = OwnershipRegistry()

# ArcSketch agent bridge state containers
arc_bridge_sessions: dict = {}
arc_bridge_sid_map: dict = {}
arc_bridge_pending: dict = {}


def _arc_session_id(raw) -> str:
    """Normalize ArcSketch session identifiers."""
    val = str(raw).strip() if raw not in (None, "", False) else ""
    if not val:
        return "default"
    safe = re.sub(r"[^A-Za-z0-9_\-:]", "_", val)
    return safe[:64] or "default"


def _arc_room(session_id: str) -> str:
    return f"arcsketch:{session_id}"


def _resolve_arc_session(data: dict) -> str:
    session_raw = data.get("session_id")
    project_id = data.get("project_id")
    if not session_raw and project_id is not None:
        session_raw = f"proj:{project_id}"
    return _arc_session_id(session_raw or "default")


def _arc_emit_error(message: str, session_id: str = None, req_id: str = None):
    emit("arcsketch:error", {"message": message, "session_id": session_id, "req_id": req_id})

# Node identity (ed25519). Falls back to ephemeral if env not provided.
try:
    node_identity = NodeIdentity.from_env()
except Exception as exc:
    node_identity = NodeIdentity.generate()
    print(f"[warn] NODE_SEED/NODE_PRIVATE_KEY missing or invalid ({exc}); generated transient node identity")


PEER_DB_PATH = os.getenv("PEER_DB_PATH", os.path.join(BASE_DIR, "data", "peers.json"))
peer_registry = PeerRegistry(Path(PEER_DB_PATH))

bootstrap_raw = os.getenv("BOOTSTRAP_PEERS", "").strip()
if bootstrap_raw:
    for item in bootstrap_raw.split(","):
        item = item.strip()
        if not item:
            continue
        if "|" in item:
            addr, pub = item.split("|", 1)
        else:
            addr, pub = item, ""
        if addr not in {p.address for p in peer_registry.all()}:
            peer_registry.add_or_update(Peer(address=addr, public_key=pub))


def _require_signature(action: str, wallet_addr: str, payload: dict, signature_b64: str):
    if not wallet_addr:
        raise ValueError("Wallet address missing for signature verification.")
    public_key = wallets.public_key_of(wallet_addr)
    if not public_key:
        raise ValueError("Wallet has no registered public key.")
    ok = verify_action_signature(action, payload, public_key, signature_b64 or "")
    if not ok:
        raise ValueError("Invalid signature.")

# Tools registry (needs rep, dao, vc)
fe_oracle = FEOracle(rep)
fe_registry = FrontendAppRegistry(fe_oracle, dao, vc)
oracle = ReputationOracle(rep)
tools = ToolRegistryContract(oracle, dao, vc)
tools.set_guardian("AdminUser", True)  # optional guardian

# Register the Tools blueprint (needs app + all singletons)
app.register_blueprint(
    create_tools_blueprint(tools, dao, rep, wallets, chain, consensus, oracle),
    url_prefix="/tools"
)
app.register_blueprint(create_apps_blueprint(fe_registry, dao, rep, wallets, chain, fe_oracle), url_prefix="/apps")
if circuit_bp:
    app.register_blueprint(circuit_bp)
app.register_blueprint(create_p2p_blueprint(node_identity, peer_registry, chain), url_prefix="")


# SocketIO (after app)
CORS_PARAM = CORS_ALLOWED_ORIGINS if CORS_ALLOWED_ORIGINS else []
socketio = SocketIO(app, cors_allowed_origins=CORS_PARAM)

# -----------------------------
# Jinja filters
# -----------------------------
@app.template_filter("datetime")
def _dt(ts):
    try:
        return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        return str(ts)

# -----------------------------
# Helpers
# -----------------------------
known_users: List[str] = []
def register_user(username: str):
    if username and username not in known_users:
        known_users.append(username)

@app.route("/signing-helper")
def signing_helper():
    return render_template("signing_helper.html")

# -----------------------------
# Routes
# -----------------------------
@app.route("/")
def index():
    projects = list(vc.projects.values())
    leaders = rep.top(10)
    return render_template("index.html", projects=projects, leaders=leaders, chain_len=len(chain.chain))

@app.route("/uploads/<path:filename>")
def uploaded_file(filename):
    return send_from_directory(app.config["UPLOAD_FOLDER"], filename, as_attachment=False)

ARC_SKETCH_DIR = os.path.join(BASE_DIR, "arcSketch")

@app.route("/arcSketch/<path:filename>")
def arcsketch_static(filename):
    return send_from_directory(ARC_SKETCH_DIR, filename)

@app.route("/arcSketch/")
@app.route("/arcSketch/index.html")
def arcsketch_index():
    return send_from_directory(ARC_SKETCH_DIR, "index.html")


# ---------- Wallets ----------
@app.route("/wallets", methods=["GET", "POST"])
def manage_wallets():
    if request.method == "POST":
        action = request.form.get("action", "create")
        if action == "register_key":
            wallet_addr = request.form.get("wallet_addr", "").strip()
            public_key = (request.form.get("public_key") or "").strip()
            owner = wallets.owner_of(wallet_addr)
            if not wallet_addr or not owner:
                flash("Unknown wallet address.")
                return redirect(url_for("manage_wallets"))
            if not public_key:
                flash("Public key required.")
                return redirect(url_for("manage_wallets"))
            if not all(c in "0123456789abcdefABCDEF" for c in public_key) or len(public_key) != 64:
                flash("Public key must be a 64-character hex string.")
                return redirect(url_for("manage_wallets"))
            wallets.register_public_key(wallet_addr, public_key.lower())
            flash(f"Registered public key for {wallet_addr[:10]}...")
            return redirect(url_for("manage_wallets"))
        owner = request.form.get("owner", "").strip()
        public_key = (request.form.get("public_key") or "").strip()
        if not owner:
            flash("Owner name required.")
            return redirect(url_for("manage_wallets"))
        try:
            owner = _bounded_user(owner, "Owner")
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("manage_wallets"))
        register_user(owner)
        addr = wallets.create_wallet(owner, public_key.lower() if public_key else None)
        flash(f"Wallet created for {owner}: {addr}")
        return redirect(url_for("manage_wallets"))
    items = []
    for user in known_users:
        addrs = [(addr, wallets.public_key_of(addr)) for addr in wallets.addresses_of(user)]
        items.append((user, addrs))
    return render_template("wallets.html", items=items, require_sigs=ALPHA_REQUIRE_SIGNATURES)

# ---------- Projects ----------
@app.route("/projects/new", methods=["GET", "POST"])
def new_project():
    if request.method == "POST":
        title = request.form.get("title", "").strip()
        creator = request.form.get("creator", "").strip()
        if not title or not creator:
            flash("Title and Creator are required.")
            return redirect(url_for("new_project"))
        try:
            title = _bounded_text(title, _TITLE_MAX, "Title")
            creator = _bounded_user(creator, "Creator")
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("new_project"))
        register_user(creator)
        token_id = nft.mint(owner=creator, metadata=f"project:{title}")
        proj = vc.create_project(title=title, creator=creator, nft_token_id=token_id)
        creator_wallets = wallets.addresses_of(creator)
        if creator_wallets:
            creator_wallet = creator_wallets[0]
        else:
            creator_wallet = wallets.create_wallet(creator)
        vc.commit(
            proj.project_id,
            creator,
            author_addr=creator_wallet,
            message="Project created",
            content_ref=text_ref(f"init:{title}")
        )
        rep.add_user(creator, 1000)
        validator = consensus.select_validator([creator])
        chain.add_block([{
            "type": "PROJECT_CREATE",
            "project_id": proj.project_id,
            "title": title,
            "creator": creator,
            "nft": token_id,
            "validator": validator
        }])
        return redirect(url_for("view_project", project_id=proj.project_id))
    return render_template("new_project.html")

@app.route("/projects/<int:project_id>")
def view_project(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Project not found", 404
    history = {br: vc.history(project_id, br) for br in proj.branches.keys()}
    proposals = dao.list_for_project(project_id)
    return render_template("project.html", proj=proj, history=history, proposals=proposals, rep=rep)

@app.route("/projects/<int:project_id>/fork", methods=["POST"])
def fork_branch(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Not found", 404
    new_branch = request.form.get("new_branch", "").strip()
    base = request.form.get("base_branch", "main").strip()
    if not new_branch:
        flash("Branch name required.")
        return redirect(url_for("view_project", project_id=project_id))
    try:
        new_branch = _normalize_branch(new_branch)
        base = _normalize_branch(base)
    except ValueError as exc:
        flash(str(exc))
        return redirect(url_for("view_project", project_id=project_id))
    if proj.fork_branch(new_branch, base):
        chain.add_block([{"type": "BRANCH_FORK", "project_id": project_id, "base": base, "new": new_branch}])
    else:
        flash("Cannot create branch (exists or invalid).")
    return redirect(url_for("view_project", project_id=project_id))

# ---------- Realtime Studio ----------
@app.route("/projects/<int:project_id>/studio")
def studio(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Project not found", 404
    session = collab.get(project_id)
    return render_template("studio.html", proj=proj, session=session)

# ---------- WebSocket events ----------
@socketio.on("webrtc:join")
def webrtc_join(data):
    project_id = int(data.get("project_id"))
    room = f"proj:{project_id}"
    join_room(room)
    sid = request.sid
    emit("webrtc:peer-joined", {"sid": sid}, room=room, include_self=False)
    emit("webrtc:room-hello", {"you": sid}, room=sid)

@socketio.on("webrtc:leave")
def webrtc_leave(data):
    project_id = int(data.get("project_id"))
    room = f"proj:{project_id}"
    sid = request.sid
    leave_room(room)
    emit("webrtc:peer-left", {"sid": sid}, room=room, include_self=True)

@socketio.on("webrtc:offer")
def webrtc_offer(data):
    to_sid = data.get("to")
    emit("webrtc:offer", data, room=to_sid)

@socketio.on("webrtc:answer")
def webrtc_answer(data):
    to_sid = data.get("to")
    emit("webrtc:answer", data, room=to_sid)

@socketio.on("webrtc:ice")
def webrtc_ice(data):
    to_sid = data.get("to")
    emit("webrtc:ice", data, room=to_sid)

@socketio.on("join_studio")
def on_join(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    join_room(f"proj:{project_id}")
    collab.get(project_id).active_users.add(user or "anon")
    s = collab.get(project_id)
    emit("studio_state", {"lyrics": s.lyrics, "mix": s.mix, "users": list(s.active_users)}, room=request.sid)
    emit("presence", {"users": list(s.active_users)}, room=f"proj:{project_id}")

@socketio.on("leave_studio")
def on_leave(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    leave_room(f"proj:{project_id}")
    try:
        collab.get(project_id).active_users.discard(user or "anon")
    except Exception:
        pass
    s = collab.get(project_id)
    emit("presence", {"users": list(s.active_users)}, room=f"proj:{project_id}")

@socketio.on("lyrics_update")
def lyrics_update(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    wallet = data.get("wallet", "")
    text = data.get("text", "")
    collab.get(project_id).set_lyrics(text)
    emit("lyrics_updated", {"user": user, "wallet": wallet, "text": text}, room=f"proj:{project_id}", include_self=False)

@socketio.on("mix_update")
def mix_update(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    wallet = data.get("wallet", "")
    track = data.get("track", "mix")
    key = data.get("key", "vol")
    value = data.get("value", 0.75)
    collab.get(project_id).set_mix_param(track, key, value)
    emit("mix_updated", {"user": user, "wallet": wallet, "track": track, "key": key, "value": value}, room=f"proj:{project_id}", include_self=False)

@socketio.on("track_notes")
def track_notes(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    wallet = data.get("wallet", "")
    track = data.get("track", "")
    notes = data.get("notes", "")
    collab.get(project_id).set_track_notes(track, notes)
    emit("notes_updated", {"user": user, "wallet": wallet, "track": track, "notes": notes}, room=f"proj:{project_id}", include_self=False)

@socketio.on("announce_upload")
def announce_upload(data):
    project_id = int(data.get("project_id"))
    emit("uploaded", data, room=f"proj:{project_id}", include_self=False)

@socketio.on("arcsketch:join")
def arcsketch_join(data):
    session_id = _resolve_arc_session(data or {})
    room = _arc_room(session_id)
    join_room(room)
    arc_bridge_sessions.setdefault(session_id, set()).add(request.sid)
    arc_bridge_sid_map[request.sid] = session_id
    emit("arcsketch:joined", {"session_id": session_id, "room": room}, room=request.sid)

@socketio.on("arcsketch:leave")
def arcsketch_leave(data):
    session_id = arc_bridge_sid_map.pop(request.sid, None)
    if not session_id:
        return
    room = _arc_room(session_id)
    try:
        leave_room(room)
    except Exception:
        pass
    members = arc_bridge_sessions.get(session_id)
    if members:
        members.discard(request.sid)
        if not members:
            arc_bridge_sessions.pop(session_id, None)

def _arc_has_clients(session_id: str) -> bool:
    return bool(arc_bridge_sessions.get(session_id))

@socketio.on("arcsketch:script")
def arcsketch_script(data):
    payload = data or {}
    session_id = _resolve_arc_session(payload)
    steps = payload.get("steps")
    if not isinstance(steps, list):
        _arc_emit_error("steps must be a list", session_id=session_id)
        return
    if not _arc_has_clients(session_id):
        _arc_emit_error("No ArcSketch client attached to session", session_id=session_id)
        return
    req_id = payload.get("req_id") or secrets.token_hex(8)
    arc_bridge_pending[req_id] = {"sid": request.sid, "type": "script", "session_id": session_id}
    emit("arcsketch:apply", {
        "req_id": req_id,
        "session_id": session_id,
        "steps": steps,
        "context": payload.get("context"),
    }, room=_arc_room(session_id))

@socketio.on("arcsketch:snapshot")
def arcsketch_snapshot(data):
    payload = data or {}
    session_id = _resolve_arc_session(payload)
    if not _arc_has_clients(session_id):
        _arc_emit_error("No ArcSketch client attached to session", session_id=session_id)
        return
    req_id = payload.get("req_id") or secrets.token_hex(8)
    arc_bridge_pending[req_id] = {"sid": request.sid, "type": "snapshot", "session_id": session_id}
    emit("arcsketch:snapshot:request", {
        "req_id": req_id,
        "session_id": session_id,
    }, room=_arc_room(session_id))

@socketio.on("arcsketch:script:result")
def arcsketch_script_result(data):
    req_id = (data or {}).get("req_id")
    if not req_id:
        return
    pending = arc_bridge_pending.pop(req_id, None)
    if not pending:
        return
    emit("arcsketch:script:result", data, room=pending["sid"])

@socketio.on("arcsketch:snapshot:result")
def arcsketch_snapshot_result(data):
    req_id = (data or {}).get("req_id")
    if not req_id:
        return
    pending = arc_bridge_pending.pop(req_id, None)
    if not pending:
        return
    emit("arcsketch:snapshot:result", data, room=pending["sid"])

@socketio.on("disconnect")
def arcsketch_disconnect():
    sid = request.sid
    session_id = arc_bridge_sid_map.pop(sid, None)
    if session_id:
        members = arc_bridge_sessions.get(session_id)
        if members:
            members.discard(sid)
            if not members:
                arc_bridge_sessions.pop(session_id, None)

@socketio.on("checkpoint_commit")
def checkpoint_commit(data):
    project_id = int(data.get("project_id"))
    user = data.get("user", "")
    wallet = data.get("wallet", "")
    kind = data.get("kind", "lyrics")
    branch_raw = data.get("branch", "main")
    try:
        user = _bounded_user(user, "User")
        branch = _normalize_branch(branch_raw)
    except ValueError as exc:
        emit("error", {"message": str(exc)}, room=request.sid)
        return
    register_user(user)

    if not wallets.is_owned_by(wallet, user):
        emit("error", {"message": "Wallet address is not owned by user"}, room=request.sid)
        return

    s = collab.get(project_id)
    if kind == "lyrics":
        content_ref = text_ref(s.lyrics or "")
        message = f"Studio checkpoint: lyrics by {user}"
    else:
        content_obj = {"mix": s.mix, "notes": {k: v.get("notes","") for k, v in s.mix.items()}}
        content_ref = json_ref(content_obj)
        message = f"Studio checkpoint: mix by {user}"

    commit = vc.commit(project_id, user, wallet, message, content_ref, branch)
    if not commit:
        emit("error", {"message": "Commit failed (branch?)."}, room=request.sid)
        return

    if commit.parent_hash:
        lineage = vc.lineage_up(project_id, commit.parent_hash)
        lineage_reward(rep, wallets, lineage)

    validator = consensus.select_validator([user])
    chain.add_block([{
        "type": "STUDIO_CHECKPOINT",
        "project_id": project_id,
        "kind": kind,
        "branch": branch,
        "author": user,
        "author_addr": wallet,
        "hash": commit.commit_hash,
        "content": commit.content_ref,
        "validator": validator
    }])

    emit("checkpoint_saved", {
        "hash": commit.commit_hash,
        "author": user,
        "wallet": wallet,
        "message": message,
        "branch": branch
    }, room=f"proj:{project_id}")

# ---------- Traditional commit ----------
@app.route("/projects/<int:project_id>/commit", methods=["POST"])
def add_commit(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Not found", 404

    author = request.form.get("author", "").strip()
    author_addr = request.form.get("author_addr", "").strip()
    message = request.form.get("message", "").strip()
    branch = request.form.get("branch", "main").strip()
    signature = request.form.get("signature", "").strip()

    if not author or not author_addr or not message:
        flash("Author, wallet address, and message are required.")
        return redirect(url_for("view_project", project_id=project_id))
    try:
        author = _bounded_user(author, "Author")
        message = _bounded_text(message, _MESSAGE_MAX, "Message")
        branch = _normalize_branch(branch)
    except ValueError as exc:
        flash(str(exc))
        return redirect(url_for("view_project", project_id=project_id))
    register_user(author)
    if not wallets.is_owned_by(author_addr, author):
        flash("Wallet address does not belong to the specified author.")
        return redirect(url_for("view_project", project_id=project_id))
    sign_payload = {
        "project_id": project_id,
        "author": author,
        "wallet": author_addr,
        "branch": branch,
        "message": message,
    }
    if signature:
        try:
            _require_signature("COMMIT", author_addr, sign_payload, signature)
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("view_project", project_id=project_id))
    elif ALPHA_REQUIRE_SIGNATURES:
        flash("Signature required. Sign the indicated string with your wallet key.")
        return redirect(url_for("view_project", project_id=project_id))

    file = request.files.get("file")
    content_ref = None
    if file and file.filename and allowed_file(file.filename):
        content_ref = save_and_hash_upload(file, app.config["UPLOAD_FOLDER"], allowed_ext=ALLOWED_EXT)
    elif file and file.filename:
        flash("File type not allowed.")
        return redirect(url_for("view_project", project_id=project_id))
    else:
        text_content = request.form.get("text_content", "").strip()
        if text_content:
            content_ref = text_ref(text_content)
    if not content_ref:
        flash("Please upload a file or paste text content.")
        return redirect(url_for("view_project", project_id=project_id))

    commit = vc.commit(project_id, author, author_addr, message, content_ref, branch)
    if not commit:
        flash("Commit failed. Check branch exists.")
        return redirect(url_for("view_project", project_id=project_id))

    rep.add_user(author, 1)
    if commit.parent_hash:
        lineage = vc.lineage_up(project_id, commit.parent_hash)
        lineage_reward(rep, wallets, lineage)

    validator = consensus.select_validator([author])
    chain.add_block([{
        "type": "COMMIT",
        "project_id": project_id,
        "branch": branch,
        "author": author,
        "author_addr": author_addr,
        "hash": commit.commit_hash,
        "content": commit.content_ref,
        "validator": validator
    }])

    socketio.emit("uploaded", {
        "project_id": project_id,
        "author": author,
        "wallet": author_addr,
        "hash": commit.commit_hash,
        "message": message
    }, room=f"proj:{project_id}")

    flash("Commit added and recorded on-chain. Ancestors rewarded for reuse.")
    return redirect(url_for("view_project", project_id=project_id))

# ---------- Endorsements ----------
@app.route("/projects/<int:project_id>/endorse", methods=["POST"])
def endorse_commit(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Not found", 404
    endorser = request.form.get("endorser", "").strip()
    wallet = request.form.get("wallet", "").strip()
    signature = request.form.get("signature", "").strip()
    commit_hash = request.form.get("commit_hash", "").strip()
    try:
        endorser = _bounded_user(endorser, "Endorser")
    except ValueError as exc:
        flash(str(exc))
        return redirect(url_for("view_project", project_id=project_id))
    register_user(endorser)
    c = proj.commits.get(commit_hash)
    if not c:
        flash("Commit not found.")
        return redirect(url_for("view_project", project_id=project_id))

    if endorser == c.author:
        flash("Self-endorsement is ignored.")
        return redirect(url_for("view_project", project_id=project_id))
    if endorser in c.endorsers:
        flash("You already endorsed this commit.")
        return redirect(url_for("view_project", project_id=project_id))
    if not wallet or not wallets.is_owned_by(wallet, endorser):
        flash("Wallet does not belong to endorser.")
        return redirect(url_for("view_project", project_id=project_id))
    payload = {
        "project_id": project_id,
        "commit": commit_hash,
        "endorser": endorser,
        "wallet": wallet,
    }
    if signature:
        try:
            _require_signature("ENDORSE", wallet, payload, signature)
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("view_project", project_id=project_id))
    elif ALPHA_REQUIRE_SIGNATURES:
        flash("Signature required for endorsements.")
        return redirect(url_for("view_project", project_id=project_id))

    c.endorsers.add(endorser)
    before = commit_score(c)
    c.endorsements += 1
    after = commit_score(c)
    delta = max(0.0, after - before)

    reward_wallet_for_commit(rep, wallets, c, delta)

    chain.add_block([{
        "type": "ENDORSE",
        "project_id": project_id,
        "commit": c.commit_hash,
        "endorser": endorser,
        "delta_score": round(delta, 4)
    }])

    flash("Endorsement recorded. Commit wallet reputation updated.")
    return redirect(url_for("view_project", project_id=project_id))

# ---------- DAO ----------
@app.route("/projects/<int:project_id>/proposals/new", methods=["POST"])
def create_proposal(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Not found", 404
    creator = request.form.get("creator", "").strip()
    wallet = request.form.get("wallet", "").strip()
    description = request.form.get("description", "").strip()
    options_raw = request.form.get("options", "").strip()
    options = [o.strip() for o in options_raw.splitlines() if o.strip()]
    signature = request.form.get("signature", "").strip()
    if not creator or not description or not options:
        flash("Creator, description, and at least one option required.")
        return redirect(url_for("view_project", project_id=project_id))
    try:
        creator = _bounded_user(creator, "Creator")
        description = _bounded_text(description, _DESCRIPTION_MAX, "Description")
        options = [_bounded_text(opt, _OPTION_MAX, "Option") for opt in options]
    except ValueError as exc:
        flash(str(exc))
        return redirect(url_for("view_project", project_id=project_id))
    register_user(creator)
    if not wallet or not wallets.is_owned_by(wallet, creator):
        flash("Wallet must belong to creator.")
        return redirect(url_for("view_project", project_id=project_id))
    payload = {
        "project_id": project_id,
        "creator": creator,
        "wallet": wallet,
        "description": description,
        "options": "|".join(options),
    }
    if signature:
        try:
            _require_signature("PROPOSAL_CREATE", wallet, payload, signature)
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("view_project", project_id=project_id))
    elif ALPHA_REQUIRE_SIGNATURES:
        flash("Signature required to create proposals.")
        return redirect(url_for("view_project", project_id=project_id))
    pid = dao.create(project_id, creator, description, options)
    rep.add_user(creator, 2)
    chain.add_block([{"type": "PROPOSAL_CREATE", "project_id": project_id, "proposal_id": pid, "creator": creator}])
    return redirect(url_for("view_proposal", project_id=project_id, proposal_id=pid))

@app.route("/projects/<int:project_id>/proposals/<int:proposal_id>", methods=["GET", "POST"])
def view_proposal(project_id: int, proposal_id: int):
    prop = dao.get(proposal_id)
    if not prop or prop.project_id != project_id:
        return "Not found", 404

    if request.method == "POST":
        user = request.form.get("user", "").strip()
        wallet = request.form.get("wallet", "").strip()
        signature = request.form.get("signature", "").strip()
        try:
            choice = int(request.form.get("choice"))
        except:
            choice = -1
        try:
            user = _bounded_user(user, "User")
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
        register_user(user)
        if not wallet or not wallets.is_owned_by(wallet, user):
            flash("Wallet must belong to voter.")
            return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
        payload = {
            "project_id": project_id,
            "proposal_id": proposal_id,
            "user": user,
            "wallet": wallet,
            "choice": choice,
        }
        if signature:
            try:
                _require_signature("PROPOSAL_VOTE", wallet, payload, signature)
            except ValueError as exc:
                flash(str(exc))
                return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
        elif ALPHA_REQUIRE_SIGNATURES:
            flash("Signature required to vote.")
            return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
        if dao.vote(proposal_id, user, choice):
            rep.add_user(user, 1)
            chain.add_block([{"type": "VOTE", "project_id": project_id, "proposal_id": proposal_id, "user": user, "choice": choice}])
            flash("Vote recorded.")
        else:
            flash("Vote failed. Check selection and proposal status.")

    counts = dao.tally(proposal_id) or {}
    return render_template("proposal.html", prop=prop, counts=counts)

@app.route("/projects/<int:project_id>/proposals/<int:proposal_id>/close", methods=["POST"])
def close_and_execute(project_id: int, proposal_id: int):
    prop = dao.get(proposal_id)
    if not prop or prop.project_id != project_id:
        return "Not found", 404
    if not prop.open:
        flash("Proposal already closed.")
        return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
    user = request.form.get("user", "").strip()
    wallet = request.form.get("wallet", "").strip()
    signature = request.form.get("signature", "").strip()
    try:
        user = _bounded_user(user, "Closer")
    except ValueError as exc:
        flash(str(exc))
        return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
    register_user(user)
    if not wallet or not wallets.is_owned_by(wallet, user):
        flash("Wallet must belong to closer.")
        return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
    payload = {
        "project_id": project_id,
        "proposal_id": proposal_id,
        "user": user,
        "wallet": wallet,
    }
    if signature:
        try:
            _require_signature("PROPOSAL_CLOSE", wallet, payload, signature)
        except ValueError as exc:
            flash(str(exc))
            return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
    elif ALPHA_REQUIRE_SIGNATURES:
        flash("Signature required to close proposals.")
        return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))
    dao.close(proposal_id)
    counts = dao.tally(proposal_id) or {}
    events = [{"type": "PROPOSAL_CLOSE", "project_id": project_id, "proposal_id": proposal_id, "counts": counts, "user": user}]

    winning_idx, winning_votes = (-1, -1)
    for idx, cnt in counts.items():
        if cnt > winning_votes:
            winning_idx, winning_votes = idx, cnt

    if winning_idx >= 0:
        winner_opt = prop.options[winning_idx]
        events.append({"type": "PROPOSAL_WIN", "option": winner_opt})

        proj = vc.projects.get(project_id)
        if proj and winner_opt in proj.commits:
            commit = proj.commits[winner_opt]
            before = commit_score(commit)
            commit.times_selected += 1
            after = commit_score(commit)
            delta = max(0.0, after - before)

            reward_wallet_for_commit(rep, wallets, commit, delta)

            winner_user = commit.author
            winner_addr = commit.author_addr
            token_id = nft.mint(owner=winner_user, metadata=f"winning:{proj.title}:{winner_opt[:8]}@{winner_addr[:8]}")
            events.append({"type": "REWARD", "to": winner_user, "wallet": winner_addr, "nft": token_id, "rep_from_score": int(round(delta))})

    candidates = list(prop.votes.keys()) + [prop.creator]
    validator = consensus.select_validator(candidates)
    events.append({"type": "VALIDATOR", "user": validator})

    chain.add_block(events)
    flash("Proposal closed and results recorded on-chain.")
    return redirect(url_for("view_proposal", project_id=project_id, proposal_id=proposal_id))

# ---------- Publish Final ----------
@app.route("/projects/<int:project_id>/publish_final", methods=["POST"])
def publish_final(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj:
        return "Not found", 404
    raw = request.form.get("commit_hashes", "").strip()
    hashes = [h.strip() for h in raw.splitlines() if h.strip()]
    if not hashes:
        flash("Provide at least one commit hash.")
        return redirect(url_for("studio", project_id=project_id))

    rec = ownership.finalize(project_id, hashes, vc)
    owners_kv = ";".join([f"{w[:10]}:{share:.4f}" for w, share in rec.owners.items()])
    token_id = nft.mint(owner=proj.creator, metadata=f"master:{proj.title}|owners:{owners_kv}")
    rec.master_token_id = token_id

    for w in rec.owners.keys():
        user = wallets.owner_of(w)
        if user:
            rep.add_user(user, 2)

    chain.add_block([{
        "type": "PUBLISH_FINAL",
        "project_id": project_id,
        "commits": hashes,
        "owners": rec.owners,
        "master_token": token_id
    }])

    flash(f"Published final master. NFT #{token_id} minted with co-owners snapshot.")
    return redirect(url_for("studio", project_id=project_id))

# ---------- Studio take upload ----------
@app.route("/projects/<int:project_id>/take", methods=["POST"])
def submit_take(project_id: int):
    proj = vc.projects.get(project_id)
    if not proj: return "Not found", 404

    author = request.form.get("author", "").strip()
    wallet = request.form.get("wallet", "").strip()
    branch = request.form.get("branch", "main").strip()
    message = request.form.get("message", "Studio take").strip()

    if not author or not wallet:
        return ("Author & wallet required.", 400)
    try:
        author = _bounded_user(author, "Author")
        branch = _normalize_branch(branch)
        message = _bounded_text(message, _MESSAGE_MAX, "Message")
    except ValueError as exc:
        return (str(exc), 400)
    register_user(author)
    if not wallets.is_owned_by(wallet, author):
        return ("Wallet not owned by author.", 403)

    blob = request.files.get("file")
    if not blob:
        return ("No file uploaded.", 400)
    if not allowed_file(blob.filename):
        return ("File type not allowed.", 400)

    content_ref = save_and_hash_upload(blob, app.config["UPLOAD_FOLDER"], allowed_ext=ALLOWED_EXT)
    commit = vc.commit(project_id, author, wallet, message, content_ref, branch)
    if not commit:
        return ("Commit failed (branch?).", 400)

    if commit.parent_hash:
        lineage = vc.lineage_up(project_id, commit.parent_hash)
        lineage_reward(rep, wallets, lineage)

    validator = consensus.select_validator([author])
    chain.add_block([{
        "type": "STUDIO_TAKE",
        "project_id": project_id,
        "branch": branch,
        "author": author,
        "author_addr": wallet,
        "hash": commit.commit_hash,
        "content": commit.content_ref,
        "validator": validator
    }])

    # Broadcast a URL for mixers to load immediately
    fname = None
    if commit.content_ref.startswith("file:"):
        fname = commit.content_ref.split("#", 1)[0].split(":", 1)[1]
    file_url = url_for("uploaded_file", filename=fname, _external=False) if fname else None

    socketio.emit("take_committed", {
        "project_id": project_id,
        "author": author,
        "wallet": wallet,
        "hash": commit.commit_hash,
        "message": message,
        "branch": branch,
        "file": fname,
        "url": file_url
    }, room=f"proj:{project_id}")

    return ("ok", 200)

# ---------- Chain / Reputation ----------
@app.route("/chain")
def view_chain():
    return render_template("chain.html", blocks=chain.chain)

@app.route("/reputation")
def view_reputation():
    leaders = rep.top(100)
    return render_template("reputation.html", leaders=leaders)

# -----------------------------
# Run
# -----------------------------
if __name__ == "__main__":
    print("Starting Marketplace of Ideas MVP (realtime) at http://127.0.0.1:5000")
    socketio.run(app, debug=APP_DEBUG)
