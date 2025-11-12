# routes/apps_bp.py
import io, os, zipfile, mimetypes, hashlib
from flask import Blueprint, render_template, request, redirect, url_for, flash, current_app, send_file, make_response, jsonify
from core.utils import save_and_hash_upload
from typing import Optional

APP_ALLOWED_EXT = {"zip"}


def create_apps_blueprint(fe_registry, dao, rep, wallets, chain, oracle) -> Blueprint:
    bp = Blueprint("apps_bp", __name__, template_folder="../templates")

    @bp.route("/", methods=["GET"])
    def list_apps():
        apps = sorted(fe_registry.apps.values(), key=lambda a: a.app_id)
        return render_template("apps.html", apps=apps, oracle=oracle)

    @bp.route("/propose", methods=["GET","POST"])
    def propose_app():
        if request.method == "POST":
            user = request.form.get("user","").strip()
            wallet = request.form.get("wallet","").strip()
            name = request.form.get("name","").strip()
            version = request.form.get("version","").strip()
            entrypoint = request.form.get("entrypoint","index.html").strip()
            scopes = [s.strip() for s in request.form.get("scopes","").split(",") if s.strip()]
            stake = int(request.form.get("stake","0") or "0")

            if not (user and wallet and name and version):
                flash("User, wallet, name, version required.")
                return redirect(url_for("apps_bp.propose_app"))
            if not wallets.is_owned_by(wallet, user):
                flash("Wallet does not belong to user.")
                return redirect(url_for("apps_bp.propose_app"))

            file = request.files.get("file")
            code_ref = request.form.get("code_ref","").strip()
            if file and file.filename:
                try:
                    code_ref = save_and_hash_upload(file, current_app.config["UPLOAD_FOLDER"], allowed_ext=APP_ALLOWED_EXT)
                except Exception as e:
                    flash(f"Upload failed: {e}")
                    return redirect(url_for("apps_bp.propose_app"))
            if not code_ref:
                flash("Upload a zip bundle or paste a code_ref.")
                return redirect(url_for("apps_bp.propose_app"))

            aid = fe_registry.propose(user, wallet, name, version, code_ref, entrypoint, scopes, stake)
            chain.add_block([{"type":"FE_PROPOSED", **fe_registry.events[-1].data}])
            flash(f"Proposed app #{aid}")
            return redirect(url_for("apps_bp.view_app", app_id=aid))
        return render_template("app_propose.html", min_stake=oracle.min_stake)

    @bp.route("/<int:app_id>", methods=["GET"])
    def view_app(app_id: int):
        app = fe_registry.apps.get(app_id)
        if not app: return "Not found", 404
        # find related proposals via DAO API (project_id 0)
        related = []
        for p in (dao.list_for_project(0) or []):
            sid = str(app_id)
            desc = p.description or ""
            opts = " ".join(p.options or [])
            if (sid in desc) or (f":{sid}" in opts) or (sid in opts):
                related.append(p)
        return render_template("app_detail.html", a=app, oracle=oracle, related=related)

    @bp.route("/<int:app_id>/activate", methods=["POST"])
    def activate_app(app_id: int):
        user = request.form.get("user","").strip()
        wallet = request.form.get("wallet","").strip()
        if not wallets.is_owned_by(wallet, user):
            flash("Wallet does not belong to user.")
            return redirect(url_for("apps_bp.view_app", app_id=app_id))
        ok = fe_registry.activate(app_id, user, wallet)
        if not ok:
            flash("Activation failed.")
            return redirect(url_for("apps_bp.view_app", app_id=app_id))
        chain.add_block([{"type": fe_registry.events[-1].kind, **fe_registry.events[-1].data}])
        flash("Activation started (fast track or DAO proposal opened).")
        return redirect(url_for("apps_bp.view_app", app_id=app_id))

    @bp.route("/resolve/<int:proposal_id>", methods=["POST"])
    def resolve(proposal_id: int):
        ok = fe_registry.resolve(proposal_id) or fe_registry.resolve_upgrade(proposal_id)
        if ok:
            chain.add_block([{"type": fe_registry.events[-1].kind, **fe_registry.events[-1].data}])
            flash("Resolution applied.")
        else:
            flash("No resolution (maybe proposal still open).")
        return redirect(url_for("apps_bp.list_apps"))

    @bp.route("/<int:app_id>/upgrade", methods=["GET","POST"])
    def upgrade_app(app_id: int):
        parent = fe_registry.apps.get(app_id)
        if not parent: return "Not found", 404
        if request.method == "POST":
            user = request.form.get("user","").strip()
            wallet = request.form.get("wallet","").strip()
            version = request.form.get("version","").strip()
            entrypoint = request.form.get("entrypoint","index.html").strip()
            stake = int(request.form.get("stake","0") or "0")
            file = request.files.get("file")
            code_ref = request.form.get("code_ref","").strip()
            if file and file.filename:
                try:
                    code_ref = save_and_hash_upload(file, current_app.config["UPLOAD_FOLDER"], allowed_ext=APP_ALLOWED_EXT)
                except Exception as e:
                    flash(f"Upload failed: {e}")
                    return redirect(url_for("apps_bp.upgrade_app", app_id=app_id))
            if not (user and wallet and version and code_ref):
                flash("Missing fields.")
                return redirect(url_for("apps_bp.upgrade_app", app_id=app_id))
            if not wallets.is_owned_by(wallet, user):
                flash("Wallet does not belong to user.")
                return redirect(url_for("apps_bp.upgrade_app", app_id=app_id))
            child = fe_registry.upgrade(app_id, user, wallet, version, code_ref, entrypoint, stake)
            chain.add_block([{"type": fe_registry.events[-1].kind, **fe_registry.events[-1].data}])
            flash(f"Upgrade proposed as app #{child}")
            return redirect(url_for("apps_bp.view_app", app_id=child))
        return render_template("app_upgrade.html", parent=parent, min_stake=oracle.min_stake)

    # ---------------- Sandbox runner & asset serving ----------------

    # --- replace the helper in routes/apps_bp.py ---


    

    def _resolve_file(code_ref: str):
      """
        Resolve a code_ref to an absolute path in UPLOAD_FOLDER.

    Accepts:
      - file:<name>#<sha256>  (canonical, from save_and_hash_upload)
      - <name>.zip            (fallback: plain filename that exists in UPLOAD_FOLDER)

    Raises ValueError if it cannot be resolved.
     """
      upload_root = current_app.config["UPLOAD_FOLDER"]

      if isinstance(code_ref, str) and code_ref.startswith("file:"):
        name_and_hash = code_ref.split(":", 1)[1]
        fname = name_and_hash.split("#", 1)[0]
        path = os.path.join(upload_root, fname)
        if os.path.isfile(path):
            return path
        raise ValueError(f"artifact not found: {fname}")

    # Fallback: plain filename in uploads
      if isinstance(code_ref, str) and code_ref and ":" not in code_ref:
          path = os.path.join(upload_root, code_ref)
          if os.path.isfile(path):
              return path
          raise ValueError(f"artifact not found: {code_ref}")

      raise ValueError(f"unsupported code_ref: {code_ref!r}")
    
    
    # Add this helper
    def _choose_member(z: zipfile.ZipFile, inner: str, entrypoint: str) -> Optional[str]:

        """
     Pick a member name from the zip, being tolerant of:
      - leading './'
      - a single top-level folder (e.g., 'dist/index.html' or 'myapp/index.html')
      - case differences on Windows zips (best-effort)
      - nested structures; will fallback to any file that endswith(entrypoint)
    Returns the member name or None.
      """
        names = z.namelist()

    # Quick candidates (exact matches)
        candidates = [
        inner,
        inner.lstrip("./"),
        entrypoint,
        entrypoint.lstrip("./"),
        ]
        for c in candidates:
            if c in names:
                return c

    # If there is exactly one top-level dir, try prefixing it
        roots = set(n.split("/", 1)[0] for n in names if "/" in n and not n.startswith("__MACOSX"))
        if len(roots) == 1:
            root = next(iter(roots))
            for base in [inner, entrypoint]:
                alt = f"{root}/{base.lstrip('./')}"
                if alt in names:
                    return alt

    # Fallback: any that endswith the entrypoint (case insensitive)
        ent_lower = entrypoint.lower().lstrip("./")
        for n in names:
            if n.lower().endswith(ent_lower):
                return n

        return None

    
     


    @bp.route("/<int:app_id>/run", methods=["GET"])
    def run_app(app_id: int):
        """Renders an iframe wrapper with strict CSP, loads /bundle entrypoint."""
        app = fe_registry.apps.get(app_id)
        if not app or app.status != "active":
            return "App not active", 400
        return render_template("app_runner.html", a=app)

    @bp.route("/<int:app_id>/bundle/<path:inner>", methods=["GET"])
    @bp.route("/<int:app_id>/bundle/<path:inner>", methods=["GET"])
    def serve_asset(app_id: int, inner: str):
        """Serve files from the submitted zip bundle, read-only, with SRI and safe headers."""
        app = fe_registry.apps.get(app_id)
        if not app:
            return "Not found", 404

        try:
            path = _resolve_file(app.code_ref)
        except ValueError as e:
            return (f"Artifact resolve error: {e}", 400)

        if not os.path.isfile(path):
            return "Artifact missing", 404

        try:
            with zipfile.ZipFile(path, "r") as z:
            # Resolve the actual member to serve (handles top-level folders, './', case, etc.)
                member = _choose_member(z, inner or app.entrypoint, app.entrypoint)
                if not member:
                    return (f"Asset not found. Requested '{inner or app.entrypoint}'. "
                            f"See /apps/{app_id}/bundle/manifest for bundle contents.", 404)
                data = z.read(member)
        except zipfile.BadZipFile:
            return "Invalid bundle (not a zip)", 400

    # MIME type by requested path (not the internal member), then fallback by member name
        mt = mimetypes.guess_type(inner)[0] or mimetypes.guess_type(member)[0] or "application/octet-stream"
        lower_inner = inner.lower()
        if lower_inner.endswith(".js"):
            mt = "application/javascript"
        elif lower_inner.endswith(".css"):
            mt = "text/css"
        elif lower_inner.endswith(".html") or lower_inner.endswith(".htm"):
            mt = "text/html"
        elif lower_inner.endswith(".wasm"):
            mt = "application/wasm"
        elif lower_inner.endswith(".glb"):
            mt = "model/gltf-binary"
        elif lower_inner.endswith(".svg"):
            mt = "image/svg+xml"

    # Small SRI for debugging
        h = hashlib.sha256(data).digest()
        import base64
        sri = "sha256-" + base64.b64encode(h).decode("ascii")

    # Text-like types: return a normal Response so DevTools shows content
        if mt.startswith("text/") or mt in ("application/javascript", "application/json"):
            from flask import Response
            resp = Response(data, mimetype=mt)
            resp.headers["Cache-Control"] = "no-store"
            resp.headers["X-Content-Type-Options"] = "nosniff"
            resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
            resp.headers["X-Asset-Integrity"] = sri
            return resp

    # Binary types: stream as a file
        resp = make_response(send_file(io.BytesIO(data), mimetype=mt, download_name=os.path.basename(member)))
        
        resp.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Cache-Control"] = "no-store"

        return resp



    @bp.route("/<int:app_id>/use", methods=["POST"])
    def mark_use(app_id: int):
        user = request.form.get("user","").strip()
        weight = int(request.form.get("weight","1") or "1")
        if fe_registry.record_usage(app_id, user, weight):
            chain.add_block([{"type": "FE_USED", **fe_registry.events[-1].data}])
            return jsonify({"ok": True})
        return jsonify({"ok": False}), 400
    @bp.route("/<int:app_id>/bundle/manifest", methods=["GET"])

    def bundle_manifest(app_id: int):
        app = fe_registry.apps.get(app_id)
        if not app:
            return jsonify({"error": "not found"}), 404
        try:
            path = _resolve_file(app.code_ref)
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        if not os.path.isfile(path):
            return jsonify({"error": "artifact missing"}), 404
        try:
            with zipfile.ZipFile(path, "r") as z:
                return jsonify({"files": z.namelist(), "entrypoint": app.entrypoint})
        except zipfile.BadZipFile:
            return jsonify({"error": "invalid zip"}), 400


    return bp
