"""Peer registry for node discovery and health tracking."""

import json
import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Dict, List, Optional


@dataclass
class Peer:
    address: str              # e.g. https://host:port
    public_key: str           # hex encoded verify key
    last_seen: float = 0.0
    healthy: bool = True
    meta: Optional[dict] = None

    def touch(self, healthy: bool = True) -> None:
        self.last_seen = time.time()
        self.healthy = healthy


class PeerRegistry:
    def __init__(self, storage_path: Optional[Path] = None):
        self._peers: Dict[str, Peer] = {}
        self.storage_path = storage_path
        if storage_path:
            self._load()

    def add_or_update(self, peer: Peer) -> None:
        existing = self._peers.get(peer.address)
        if existing:
            existing.public_key = peer.public_key
            existing.meta = peer.meta or existing.meta
            existing.touch(peer.healthy)
        else:
            peer.touch(peer.healthy)
            self._peers[peer.address] = peer
        self._persist()

    def mark(self, address: str, healthy: bool) -> None:
        peer = self._peers.get(address)
        if peer:
            peer.touch(healthy)
            self._persist()

    def remove(self, address: str) -> None:
        if address in self._peers:
            self._peers.pop(address)
            self._persist()

    def all(self) -> List[Peer]:
        return list(self._peers.values())

    def peers_for_gossip(self, limit: int = 16) -> List[Peer]:
        peers = sorted(self._peers.values(), key=lambda p: p.last_seen or 0.0, reverse=True)
        return peers[:limit]

    def _persist(self) -> None:
        if not self.storage_path:
            return
        data = [asdict(peer) for peer in self._peers.values()]
        self.storage_path.parent.mkdir(parents=True, exist_ok=True)
        self.storage_path.write_text(json.dumps(data, indent=2))

    def _load(self) -> None:
        if self.storage_path and self.storage_path.exists():
            try:
                raw = json.loads(self.storage_path.read_text())
                for entry in raw:
                    peer = Peer(**entry)
                    self._peers[peer.address] = peer
            except Exception:
                # Start fresh if the file cannot be parsed.
                self._peers = {}
