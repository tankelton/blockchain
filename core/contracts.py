from typing import Dict, List, Optional
from dataclasses import dataclass, field

@dataclass
class NFT:
    token_id: int
    owner: str
    metadata: str = ""

class NFTContract:
    def __init__(self):
        self._next_id = 1
        self._tokens: Dict[int, NFT] = {}

    def mint(self, owner: str, metadata: str = "") -> int:
        tid = self._next_id
        self._next_id += 1
        self._tokens[tid] = NFT(token_id=tid, owner=owner, metadata=metadata)
        return tid

    def owner_of(self, token_id: int) -> Optional[str]:
        return self._tokens.get(token_id).owner if token_id in self._tokens else None

    def transfer(self, token_id: int, new_owner: str) -> bool:
        if token_id not in self._tokens:
            return False
        self._tokens[token_id].owner = new_owner
        return True

    def token(self, token_id: int) -> Optional[NFT]:
        return self._tokens.get(token_id)

@dataclass
class Proposal:
    proposal_id: int
    project_id: int
    creator: str
    description: str
    options: List[str]          # e.g., commit hashes or labels
    open: bool = True
    votes: Dict[str, int] = field(default_factory=dict)  # user -> option_index

class DAOContract:
    def __init__(self):
        self._next_id = 1
        self._proposals: Dict[int, Proposal] = {}

    def create(self, project_id: int, creator: str, description: str, options: List[str]) -> int:
        pid = self._next_id
        self._next_id += 1
        self._proposals[pid] = Proposal(
            proposal_id=pid,
            project_id=project_id,
            creator=creator,
            description=description,
            options=options,
        )
        return pid

    def list_for_project(self, project_id: int) -> List[Proposal]:
        return [p for p in self._proposals.values() if p.project_id == project_id]

    def get(self, proposal_id: int) -> Optional[Proposal]:
        return self._proposals.get(proposal_id)

    def vote(self, proposal_id: int, user: str, option_index: int) -> bool:
        prop = self._proposals.get(proposal_id)
        if not prop or not prop.open: 
            return False
        if option_index < 0 or option_index >= len(prop.options):
            return False
        prop.votes[user] = option_index
        return True

    def tally(self, proposal_id: int) -> Optional[Dict[int, int]]:
        prop = self._proposals.get(proposal_id)
        if not prop:
            return None
        counts: Dict[int, int] = {}
        for _, idx in prop.votes.items():
            counts[idx] = counts.get(idx, 0) + 1
        return counts

    def close(self, proposal_id: int) -> bool:
        prop = self._proposals.get(proposal_id)
        if not prop: 
            return False
        prop.open = False
        return True
