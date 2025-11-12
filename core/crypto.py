"""Basic ed25519 helpers for node- and message-signing."""

import base64
import os
from dataclasses import dataclass
from typing import Optional

from nacl import exceptions
from nacl.encoding import HexEncoder
from nacl.signing import SigningKey, VerifyKey


NODE_SEED_ENV = "NODE_SEED"
NODE_PRIV_ENV = "NODE_PRIVATE_KEY"


def _load_signing_key(seed_hex: Optional[str] = None, priv_hex: Optional[str] = None) -> SigningKey:
    if seed_hex:
        seed_hex = seed_hex.strip().lower().replace("0x", "")
        seed_bytes = bytes.fromhex(seed_hex)
        if len(seed_bytes) != 32:
            raise ValueError("NODE_SEED must be exactly 32 bytes (64 hex chars)")
        return SigningKey(seed_bytes)
    if priv_hex:
        priv_hex = priv_hex.strip().lower().replace("0x", "")
        priv_bytes = bytes.fromhex(priv_hex)
        if len(priv_bytes) != 64:
            raise ValueError("NODE_PRIVATE_KEY must be exactly 64 bytes (128 hex chars)")
        return SigningKey(priv_bytes[:32])
    raise ValueError("Provide NODE_SEED (32-byte hex) or NODE_PRIVATE_KEY (64-byte hex)")


@dataclass
class NodeIdentity:
    signing_key: SigningKey
    verify_key: VerifyKey

    @classmethod
    def from_env(cls,
                 seed_env: str = NODE_SEED_ENV,
                 priv_env: str = NODE_PRIV_ENV) -> "NodeIdentity":
        seed_hex = os.getenv(seed_env)
        priv_hex = os.getenv(priv_env)
        sk = _load_signing_key(seed_hex, priv_hex)
        return cls(signing_key=sk, verify_key=sk.verify_key)

    @classmethod
    def generate(cls) -> "NodeIdentity":
        sk = SigningKey.generate()
        return cls(signing_key=sk, verify_key=sk.verify_key)

    def as_dict(self) -> dict:
        return {
            "public_key": self.public_key_hex,
            "private_key": self.private_key_hex,
        }

    @property
    def public_key_hex(self) -> str:
        return self.verify_key.encode(HexEncoder).decode("ascii")

    @property
    def private_key_hex(self) -> str:
        return self.signing_key.encode(HexEncoder).decode("ascii")

    def sign(self, payload: bytes) -> str:
        sig = self.signing_key.sign(payload).signature
        return base64.b64encode(sig).decode("ascii")


def verify_signature(public_key_hex: str, payload: bytes, signature_b64: str) -> bool:
    try:
        vk = VerifyKey(public_key_hex, encoder=HexEncoder)
        sig = base64.b64decode(signature_b64)
        vk.verify(payload, sig)
        return True
    except (exceptions.BadSignatureError, ValueError):
        return False
