"""Blueprint exposing minimal peer-to-peer RPC endpoints."""

import time
from typing import Callable

from flask import Blueprint, request, jsonify

from core.crypto import verify_signature, NodeIdentity
from core.network import PeerRegistry, Peer


def _canonical_payload(ts: str, method: str, path: str, body: bytes) -> bytes:
    body_text = body.decode("utf-8") if body else ""
    return f"{ts}|{method.upper()}|{path}|{body_text}".encode("utf-8")


def _verify_request() -> Callable[[str], bool]:
    def inner(body: bytes) -> bool:
        ts = request.headers.get("X-P2P-Timestamp", "")
        key = request.headers.get("X-P2P-Key", "")
        sig = request.headers.get("X-P2P-Signature", "")
        if not (ts and key and sig):
            return False
        try:
            ts_float = float(ts)
        except ValueError:
            return False
        if abs(time.time() - ts_float) > 120.0:
            return False
        payload = _canonical_payload(ts, request.method, request.path, body)
        return verify_signature(key, payload, sig)

    return inner


def create_p2p_blueprint(node_identity: NodeIdentity,
                         peer_registry: PeerRegistry,
                         chain) -> Blueprint:
    bp = Blueprint("p2p_bp", __name__)

    @bp.route("/p2p/node", methods=["GET"])
    def node_info():
        return jsonify({
            "public_key": node_identity.public_key_hex,
            "peers": [peer.address for peer in peer_registry.peers_for_gossip(8)],
        })

    @bp.route("/p2p/peers", methods=["GET"])
    def list_peers():
        validator = _verify_request()
        if not validator(b""):
            return ("unauthorized", 401)
        peers = [
            {
                "address": peer.address,
                "public_key": peer.public_key,
                "last_seen": peer.last_seen,
                "healthy": peer.healthy,
            }
            for peer in peer_registry.all()
        ]
        return jsonify({"peers": peers})

    @bp.route("/p2p/peers", methods=["POST"])
    def register_peer():
        payload = request.get_data() or b""
        validator = _verify_request()
        if not validator(payload):
            return ("unauthorized", 401)
        data = request.get_json(force=True, silent=True) or {}
        address = data.get("address", "").strip()
        public_key = data.get("public_key", "").strip()
        meta = data.get("meta") if isinstance(data.get("meta"), dict) else None
        if not (address and public_key):
            return ("invalid payload", 400)
        peer_registry.add_or_update(Peer(address=address, public_key=public_key, meta=meta or {}))
        return jsonify({
            "status": "ok",
            "node_public_key": node_identity.public_key_hex,
            "peers": [peer.address for peer in peer_registry.peers_for_gossip(8)],
        })

    @bp.route("/p2p/peers/ping", methods=["POST"])
    def ping():
        payload = request.get_data() or b""
        validator = _verify_request()
        if not validator(payload):
            return ("unauthorized", 401)
        data = request.get_json(force=True, silent=True) or {}
        address = data.get("address")
        healthy = bool(data.get("healthy", True))
        if address:
            peer_registry.mark(address, healthy)
        return jsonify({"status": "ok"})

    @bp.route("/p2p/blocks/latest", methods=["GET"])
    def latest_block():
        validator = _verify_request()
        if not validator(b""):
            return ("unauthorized", 401)
        block = chain.last_block
        return jsonify({
            "index": block.index,
            "hash": block.hash,
            "prev_hash": block.prev_hash,
            "timestamp": block.timestamp,
            "events": block.events,
        })

    return bp
