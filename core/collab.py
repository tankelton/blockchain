# core/collab.py
import time
from typing import Dict, Any, Set

class CollabSession:
    """
    In-memory live room state for a project.
    - lyrics: full text buffer
    - mix: dict track_id -> {vol, pan, mute}
    - active_users: usernames currently connected
    """
    def __init__(self, project_id: int):
        self.project_id = project_id
        self.lyrics: str = ""
        self.mix: Dict[str, Dict[str, Any]] = {}     # e.g., {"vocals": {"vol":0.8,"pan":0,"mute":False}, ...}
        self.active_users: Set[str] = set()
        self.updated_at = time.time()

    def set_lyrics(self, text: str):
        self.lyrics = text
        self.updated_at = time.time()

    def set_mix_param(self, track_id: str, key: str, value):
        t = self.mix.setdefault(track_id, {"vol": 0.75, "pan": 0.0, "mute": False, "notes": ""})
        t[key] = value
        self.updated_at = time.time()

    def set_track_notes(self, track_id: str, notes: str):
        t = self.mix.setdefault(track_id, {"vol": 0.75, "pan": 0.0, "mute": False, "notes": ""})
        t["notes"] = notes
        self.updated_at = time.time()

class CollabRegistry:
    """
    Holds live sessions for all projects (in-memory).
    """
    def __init__(self):
        self.sessions: Dict[int, CollabSession] = {}

    def get(self, project_id: int) -> CollabSession:
        if project_id not in self.sessions:
            self.sessions[project_id] = CollabSession(project_id)
        return self.sessions[project_id]
