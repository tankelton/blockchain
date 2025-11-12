# core/ownership.py
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Optional
from core.version_control import VersionControl

@dataclass
class OwnershipRecord:
    project_id: int
    owners: Dict[str, float] = field(default_factory=dict)  # wallet -> share fraction
    master_token_id: Optional[int] = None
    commit_hashes: List[str] = field(default_factory=list)

class OwnershipRegistry:
    """
    Tracks co-ownership snapshots per project.
    """
    def __init__(self):
        self.records: Dict[int, OwnershipRecord] = {}

    def finalize(self, project_id: int, commit_hashes: List[str], vc: VersionControl) -> OwnershipRecord:
        rec = self.records.get(project_id) or OwnershipRecord(project_id=project_id)
        # equal shares for wallets that authored included commits
        wallets = []
        proj = vc.projects.get(project_id)
        for h in commit_hashes:
            if proj and h in proj.commits:
                wallets.append(proj.commits[h].author_addr)
        uniq = list(dict.fromkeys([w for w in wallets if w]))  # preserve order, dedupe
        n = max(1, len(uniq))
        rec.owners = {w: 1.0 / n for w in uniq}
        rec.commit_hashes = commit_hashes[:]
        self.records[project_id] = rec
        return rec
