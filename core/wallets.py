import secrets, hashlib
from typing import Dict, List, Optional

class WalletManager:
    """
    Minimal wallet registry (pseudo-addresses).
    Upgrade path: replace with ed25519 public keys + signature verification.
    """
    def __init__(self):
        self.addr_to_owner: Dict[str, str] = {}
        self.user_to_addrs: Dict[str, List[str]] = {}

    def _new_address(self) -> str:
        raw = secrets.token_bytes(32)
        h = hashlib.sha256(raw).hexdigest()[:40]
        return "0x" + h

    def create_wallet(self, owner: str) -> str:
        addr = self._new_address()
        self.addr_to_owner[addr] = owner
        self.user_to_addrs.setdefault(owner, []).append(addr)
        return addr

    def addresses_of(self, owner: str) -> List[str]:
        return self.user_to_addrs.get(owner, [])

    def owner_of(self, addr: str) -> Optional[str]:
        return self.addr_to_owner.get(addr)

    def is_owned_by(self, addr: str, owner: str) -> bool:
        return self.addr_to_owner.get(addr) == owner
