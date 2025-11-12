from __future__ import annotations

from flask import Blueprint, jsonify, render_template, request

try:
    from storage.circuit_store import CircuitStore
except Exception:
    CircuitStore = None  # type: ignore


circuit_bp = Blueprint("circuit", __name__)
_store = CircuitStore() if CircuitStore else None


@circuit_bp.get("/circuit")
def circuit_page():
    # Basic collab page; the circuit sim can be opened separately or embedded
    return render_template("circuit_collab.html")


@circuit_bp.get("/api/circuit/projects")
def list_projects():
    if not _store:
        return jsonify({"error": "storage unavailable"}), 500
    return jsonify({"projects": _store.list_projects()})


@circuit_bp.get("/api/circuit/projects/<project_id>")
def get_project(project_id: str):
    if not _store:
        return jsonify({"error": "storage unavailable"}), 500
    proj = _store.get_project(project_id)
    if not proj:
        return jsonify({"error": "not_found"}), 404
    return jsonify({"project": proj})


@circuit_bp.post("/api/circuit/projects")
def save_project():
    if not _store:
        return jsonify({"error": "storage unavailable"}), 500

    body = request.get_json(silent=True) or {}
    project_id = body.get("id")
    name = body.get("name") or (project_id or "project")
    data = body.get("data")
    author = body.get("author")
    try:
        proj = _store.save_project(project_id=project_id, name=name, data=data, author=author)
        return jsonify({"project": proj})
    except Exception as e:
        return jsonify({"error": str(e)}), 400


def register(app):
    """Helper to register this blueprint without forcing app structure."""
    app.register_blueprint(circuit_bp)

