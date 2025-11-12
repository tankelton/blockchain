import hashlib, time
from dataclasses import dataclass, field
from typing import Optional, Dict, List

@dataclass
class Commit:
    commit_hash: str
    author: str           # display name (human)
    author_addr: str      # wallet address (ownership)
    branch: str
    message: str
    content_ref: str
    parent_hash: Optional[str] = None
    timestamp: float = field(default_factory=time.time)
    # --- Reputation-related counters ---
    endorsements: int = 0
    times_selected: int = 0
    descendants: int = 0
    endorsers: set = field(default_factory=set)

@dataclass
class Project:
    project_id: int
    title: str
    creator: str
    nft_token_id: int
    branches: Dict[str, Optional[str]] = field(default_factory=lambda: {"main": None})
    commits: Dict[str, Commit] = field(default_factory=dict)
    children: Dict[str, List[str]] = field(default_factory=dict)   # parent_hash -> [child_hash]

    def head(self, branch: str = "main") -> Optional[str]:
        return self.branches.get(branch)

    def fork_branch(self, new_branch: str, base_branch: str = "main") -> bool:
        if new_branch in self.branches or base_branch not in self.branches:
            return False
        self.branches[new_branch] = self.branches[base_branch]
        return True

class VersionControl:
    def __init__(self):
        self.projects: Dict[int, Project] = {}
        self._next_id = 1

    def _hash_commit(self, content_ref: str, parent_hash: Optional[str], author_addr: str, branch: str, message: str) -> str:
        payload = f"{content_ref}|{parent_hash or ''}|{author_addr}|{branch}|{message}|{time.time()}"
        return hashlib.sha256(payload.encode()).hexdigest()

    def create_project(self, title: str, creator: str, nft_token_id: int) -> Project:
        pid = self._next_id
        self._next_id += 1
        proj = Project(project_id=pid, title=title, creator=creator, nft_token_id=nft_token_id)
        self.projects[pid] = proj
        return proj

    def commit(self, project_id: int, author: str, author_addr: str, message: str, content_ref: str, branch: str = "main") -> Optional[Commit]:
        proj = self.projects.get(project_id)
        if not proj or branch not in proj.branches:
            return None
        parent_hash = proj.branches[branch]
        chash = self._hash_commit(content_ref, parent_hash, author_addr, branch, message)
        commit = Commit(
            commit_hash=chash,
            author=author,
            author_addr=author_addr,
            branch=branch,
            message=message,
            content_ref=content_ref,
            parent_hash=parent_hash
        )
        proj.commits[chash] = commit
        proj.branches[branch] = chash
        if parent_hash:
            proj.children.setdefault(parent_hash, []).append(chash)
            proj.commits[parent_hash].descendants += 1
        return commit

    def history(self, project_id: int, branch: str = "main") -> List[Commit]:
        proj = self.projects.get(project_id)
        out: List[Commit] = []
        if not proj or branch not in proj.branches:
            return out
        h = proj.branches[branch]
        while h:
            c = proj.commits[h]
            out.append(c)
            h = c.parent_hash
        return list(reversed(out))

    def lineage_up(self, project_id: int, start_hash: Optional[str]) -> List[Commit]:
        proj = self.projects.get(project_id)
        res: List[Commit] = []
        if not proj or not start_hash:
            return res
        h = start_hash
        while h:
            c = proj.commits.get(h)
            if not c: break
            res.append(c)
            h = c.parent_hash
        return res
