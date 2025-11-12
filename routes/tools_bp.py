# routes/tools_bp.py
# routes/tools_bp.py
from flask import Blueprint, render_template, request, redirect, url_for, flash, jsonify, current_app
from core.utils import save_and_hash_upload  # uses UPLOAD_FOLDER from app config

TOOL_ALLOWED_EXT = {"py", "zip", "json", "txt", "md", "js", "wasm", "html", "css"}


def create_tools_blueprint(tools, dao, rep, wallets, chain, consensus, oracle) -> Blueprint:
    """
    Inject your singletons when registering:
      app.register_blueprint(
          create_tools_blueprint(tools, dao, rep, wallets, chain, consensus, oracle),
          url_prefix="/tools"
      )
    """
    bp = Blueprint("tools_bp", __name__, template_folder="../templates")

    @bp.route("/", methods=["GET"])
    def list_tools():
        all_tools = sorted(tools.tools.values(), key=lambda t: t.tool_id)
        return render_template("tools.html", tools=all_tools, oracle=oracle)

    @bp.route("/propose", methods=["GET", "POST"])
    def propose_tool():
        if request.method == "POST":
            user = request.form.get("user","").strip()
            wallet = request.form.get("wallet","").strip()
            name = request.form.get("name","").strip()
            version = request.form.get("version","").strip()
            permissions = [p.strip() for p in request.form.get("permissions","").split(",") if p.strip()]
            stake = int(request.form.get("stake","0") or "0")

            if not (user and wallet and name and version):
                flash("User, wallet, name, and version are required.")
                return redirect(url_for("tools_bp.propose_tool"))

            if not wallets.is_owned_by(wallet, user):
                flash("Wallet does not belong to user.")
                return redirect(url_for("tools_bp.propose_tool"))

            # Prefer uploaded file → code_ref; otherwise accept manual code_ref
            code_ref = request.form.get("code_ref","").strip()
            file = request.files.get("file")
            if file and file.filename:
                try:
                    upload_dir = current_app.config["UPLOAD_FOLDER"]
                    code_ref = save_and_hash_upload(file, upload_dir, allowed_ext=TOOL_ALLOWED_EXT)  # returns file:<name>#sha256
                except Exception as e:
                    flash(f"Upload failed: {e}")
                    return redirect(url_for("tools_bp.propose_tool"))
            if not code_ref:
                flash("Provide a tool file or a code_ref.")
                return redirect(url_for("tools_bp.propose_tool"))

            try:
                tid = tools.propose_tool(user, wallet, name, version, code_ref, permissions, stake)
            except Exception as e:
                flash(f"Propose failed: {e}")
                return redirect(url_for("tools_bp.propose_tool"))

            chain.add_block([{
                "type": "TOOL_PROPOSED",
                "tool_id": tid,
                "name": name,
                "version": version,
                "proposer": user,
                "wallet": wallet,
                "stake": stake,
                "code_ref": code_ref
            }])
            flash(f"Proposed tool #{tid}.")
            return redirect(url_for("tools_bp.view_tool", tool_id=tid))

        return render_template("tool_propose.html", min_stake=oracle.min_stake)

    @bp.route("/upload", methods=["POST"])
    def upload_artifact():
        """
        Optional JSON endpoint: accepts multipart 'file' and returns {"code_ref": "file:...#sha"}.
        Useful if you want to auto-fill the code_ref via JS before submitting the full form.
        """
        file = request.files.get("file")
        if not file or not file.filename:
            return jsonify({"error": "No file"}), 400
        try:
            upload_dir = current_app.config["UPLOAD_FOLDER"]
            code_ref = save_and_hash_upload(file, upload_dir, allowed_ext=TOOL_ALLOWED_EXT)
            return jsonify({"code_ref": code_ref}), 200
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    @bp.route("/<int:tool_id>", methods=["GET"])
    def view_tool(tool_id: int):
        t = tools.tools.get(tool_id)
        if not t:
            return "Not found", 404

        # --- Find related proposals without touching dao.proposals (encapsulated) ---
        related_proposals = []
        try:
            plist = dao.list_for_project(0) or []  # global governance proposals
            sid = str(tool_id)
            for p in plist:
                desc = (p.description or "")
                opts = " ".join(p.options or [])
                if (sid in desc) or (f":{sid}" in opts) or (sid in opts):
                    related_proposals.append(p)
        except Exception:
            related_proposals = []

        return render_template("tool_detail.html", t=t, oracle=oracle, related=related_proposals)

    @bp.route("/<int:tool_id>/activate", methods=["POST"])
    def activate_tool(tool_id: int):
        user = request.form.get("user","").strip()
        wallet = request.form.get("wallet","").strip()
        if not wallets.is_owned_by(wallet, user):
            flash("Wallet does not belong to user.")
            return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

        ok = tools.activate_tool(tool_id, user, wallet)
        if not ok:
            flash("Activation failed.")
            return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

        chain.add_block([{"type": ev.kind, **ev.data} for ev in tools.events[-1:]])
        flash("Activation started (fast-track or DAO proposal opened).")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    @bp.route("/<int:tool_id>/endorse", methods=["POST"])
    def endorse_tool(tool_id: int):
        user = request.form.get("user","").strip()
        if not user:
            flash("User required.")
            return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))
        if tools.endorse(tool_id, user):
            chain.add_block([{"type": "TOOL_ENDORSED", "tool_id": tool_id, "by": user}])
            rep.add_user(user, 1)
            flash("Endorsed tool.")
        else:
            flash("Cannot endorse (maybe already endorsed or invalid state).")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    @bp.route("/<int:tool_id>/use", methods=["POST"])
    def use_tool(tool_id: int):
        user = request.form.get("user","").strip()
        weight = int(request.form.get("weight","1") or "1")
        if tools.record_usage(tool_id, user, weight):
            chain.add_block([{"type": "TOOL_USED", "tool_id": tool_id, "by": user, "weight": weight}])
            flash("Usage recorded.")
        else:
            flash("Tool not active.")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    @bp.route("/<int:tool_id>/challenge", methods=["POST"])
    def challenge_tool(tool_id: int):
        user = request.form.get("user","").strip()
        reason = request.form.get("reason","").strip() or "unspecified"
        if tools.challenge_tool(tool_id, user, reason):
            chain.add_block([{"type": ev.kind, **ev.data} for ev in tools.events[-1:]])
            flash("Challenge opened via DAO.")
        else:
            flash("Challenge failed (wrong state or window closed).")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    @bp.route("/resolve/<int:proposal_id>", methods=["POST"])
    def resolve(proposal_id: int):
        ok = tools.resolve_activation(proposal_id) or tools.resolve_upgrade(proposal_id) or tools.resolve_challenge(proposal_id)
        if ok:
            chain.add_block([{"type": ev.kind, **ev.data} for ev in tools.events[-1:]])
            flash("Resolution applied.")
        else:
            flash("No matching resolution or proposal still open.")
        return redirect(url_for("tools_bp.list_tools"))

    @bp.route("/<int:tool_id>/upgrade", methods=["GET", "POST"])
    def upgrade_tool(tool_id: int):
        parent = tools.tools.get(tool_id)
        if not parent:
            return "Not found", 404
        if request.method == "POST":
            user = request.form.get("user","").strip()
            wallet = request.form.get("wallet","").strip()
            new_version = request.form.get("version","").strip()
            stake = int(request.form.get("stake","0") or "0")
            # accept file or code_ref
            code_ref = request.form.get("code_ref","").strip()
            file = request.files.get("file")
            if file and file.filename:
                try:
                    upload_dir = current_app.config["UPLOAD_FOLDER"]
                    code_ref = save_and_hash_upload(file, upload_dir, allowed_ext=TOOL_ALLOWED_EXT)
                except Exception as e:
                    flash(f"Upload failed: {e}")
                    return redirect(url_for("tools_bp.upgrade_tool", tool_id=tool_id))
            if not (user and wallet and new_version and code_ref):
                flash("User, wallet, new version and file or code_ref required.")
                return redirect(url_for("tools_bp.upgrade_tool", tool_id=tool_id))
            if not wallets.is_owned_by(wallet, user):
                flash("Wallet does not belong to user.")
                return redirect(url_for("tools_bp.upgrade_tool", tool_id=tool_id))
            try:
                child_tid = tools.upgrade_tool(tool_id, user, wallet, new_version, code_ref, stake)
            except Exception as e:
                flash(f"Upgrade proposal failed: {e}")
                return redirect(url_for("tools_bp.upgrade_tool", tool_id=tool_id))
            chain.add_block([{"type": ev.kind, **ev.data} for ev in tools.events[-1:]])
            flash(f"Upgrade proposed as tool #{child_tid}.")
            return redirect(url_for("tools_bp.view_tool", tool_id=child_tid))
        return render_template("tool_upgrade.html", parent=parent, min_stake=oracle.min_stake)

    @bp.route("/<int:tool_id>/pause", methods=["POST"])
    def pause_tool(tool_id: int):
        user = request.form.get("user","").strip()
        if tools.pause(tool_id, user):
            chain.add_block([{"type": "TOOL_PAUSED", "tool_id": tool_id, "by": user}])
            flash("Tool paused.")
        else:
            flash("Pause failed (not guardian or wrong state).")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    @bp.route("/<int:tool_id>/disable", methods=["POST"])
    def disable_tool(tool_id: int):
        user = request.form.get("user","").strip()
        if tools.disable(tool_id, user):
            chain.add_block([{"type": "TOOL_DISABLED", "tool_id": tool_id, "by": user, "guardian": True}])
            flash("Tool disabled.")
        else:
            flash("Disable failed (not guardian or wrong state).")
        return redirect(url_for("tools_bp.view_tool", tool_id=tool_id))

    return bp
