import base64
from typing import Dict

from core.crypto import verify_signature


def canonical_message(action: str, payload: Dict[str, str]) -> str:
    parts = [action.upper()]
    for key in sorted(payload.keys()):
        value = "" if payload[key] is None else str(payload[key])
        parts.append(f"{key}={value}")
    return "|".join(parts)


def verify_action_signature(action: str,
                            payload: Dict[str, str],
                            public_key_hex: str,
                            signature_b64: str) -> bool:
    if not signature_b64:
        return False
    message = canonical_message(action, payload).encode("utf-8")
    try:
        return verify_signature(public_key_hex, message, signature_b64)
    except Exception:
        return False
