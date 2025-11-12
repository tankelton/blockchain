import json
import os
import threading
from datetime import datetime


class _NullIPFS:
    def add(self, data: str) -> str:
        # Fallback hash: timestamp-based deterministic-ish identifier
        ts = datetime.utcnow().strftime("%Y%m%d%H%M%S%f")
        return f"nullipfs-{len(data)}-{ts}"


class CircuitStore:
    """Lightweight JSON-backed store for collaborative circuit projects.

    Structure on disk (storage/circuit_projects.json):
    {
      "projects": {
        "<id>": {
          "id": "<id>",
          "name": "My Project",
          "created_at": "2025-01-01T00:00:00Z",
          "updated_at": "2025-01-01T00:01:00Z",
          "version": 3,
          "versions": [
            {"n":1, "hash":"<ipfs>", "author":"alice", "at":"..."},
            {"n":2, "hash":"<ipfs>", "author":"bob", "at":"..."}
          ]
        }
      }
    }
    """

    def __init__(self, path: str = os.path.join("storage", "circuit_projects.json")):
        self.path = path
        self._lock = threading.Lock()

        try:
            from storage.ipfs_stub import IPFSStub  # type: ignore
            self._ipfs = IPFSStub()
        except Exception:
            self._ipfs = _NullIPFS()

        # Ensure directory exists
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        if not os.path.exists(self.path):
            self._save({"projects": {}})

    def _now(self) -> str:
        return datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")

    def _load(self) -> dict:
        with open(self.path, "r", encoding="utf-8") as f:
            return json.load(f)

    def _save(self, obj: dict) -> None:
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f, indent=2, ensure_ascii=False)
        os.replace(tmp, self.path)

    def list_projects(self) -> list:
        with self._lock:
            data = self._load()
            projects = list(data.get("projects", {}).values())
            # Minimal metadata for listing
            return [
                {
                    "id": p["id"],
                    "name": p.get("name", p["id"]),
                    "updated_at": p.get("updated_at"),
                    "version": p.get("version", 0),
                }
                for p in projects
            ]

    def get_project(self, project_id: str) -> dict | None:
        with self._lock:
            data = self._load()
            return data.get("projects", {}).get(project_id)

    def save_project(self, *, project_id: str | None, name: str, data: str, author: str | None = None) -> dict:
        """Create or update a project by pushing a new version to IPFS stub.

        Returns the updated project dict.
        """
        if not name:
            raise ValueError("name is required")
        if not isinstance(data, str) or not data:
            raise ValueError("data must be a non-empty string (serialize your circuit)")

        with self._lock:
            root = self._load()
            projects = root.setdefault("projects", {})

            # Determine ID
            if not project_id:
                base = name.strip().lower().replace(" ", "-")
                candidate = base or "project"
                idx = 1
                while candidate in projects:
                    idx += 1
                    candidate = f"{base}-{idx}"
                project_id = candidate

            proj = projects.get(project_id)
            now = self._now()

            # Store data via IPFS stub
            try:
                ipfs_hash = self._ipfs.add(data)
            except Exception:
                ipfs_hash = _NullIPFS().add(data)

            if not proj:
                proj = {
                    "id": project_id,
                    "name": name,
                    "created_at": now,
                    "updated_at": now,
                    "version": 1,
                    "versions": [
                        {"n": 1, "hash": ipfs_hash, "author": author, "at": now}
                    ],
                }
                projects[project_id] = proj
            else:
                ver = int(proj.get("version", 0)) + 1
                proj["name"] = name or proj.get("name", project_id)
                proj["updated_at"] = now
                proj["version"] = ver
                proj.setdefault("versions", []).append(
                    {"n": ver, "hash": ipfs_hash, "author": author, "at": now}
                )

            self._save(root)
            return proj

