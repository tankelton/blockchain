import hashlib, time
from dataclasses import dataclass, field
from typing import List, Dict, Any

@dataclass
class Block:
    index: int
    prev_hash: str
    events: List[Dict[str, Any]]
    timestamp: float = field(default_factory=time.time)
    hash: str = field(init=False)

    def __post_init__(self):
        self.hash = self.compute_hash()

    def compute_hash(self) -> str:
        content = f"{self.index}|{self.prev_hash}|{self.timestamp}|{self.events}"
        return hashlib.sha256(content.encode()).hexdigest()

class Blockchain:
    def __init__(self):
        self.chain: List[Block] = []
        self._genesis()

    def _genesis(self):
        self.chain.append(Block(index=0, prev_hash="0", events=[{"type": "GENESIS"}]))

    @property
    def last_block(self) -> Block:
        return self.chain[-1]

    def add_block(self, events: List[Dict[str, Any]]) -> Block:
        block = Block(
            index=self.last_block.index + 1,
            prev_hash=self.last_block.hash,
            events=events
        )
        self.chain.append(block)
        return block

    def is_valid(self) -> bool:
        for i in range(1, len(self.chain)):
            prev = self.chain[i-1]
            curr = self.chain[i]
            if curr.prev_hash != prev.hash:
                return False
            if curr.compute_hash() != curr.hash:
                return False
        return True
