# core/contracts_tools.py
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set
import time
from core.reputation import ReputationSystem
from core.contracts import DAOContract  # reuse your existing DAO
from core.version_control import VersionControl

@dataclass
class Tool:
    tool_id: int
    name: str
    version: str
    code_ref: str          # content ref (file:/ json:/ etc from your VC/storage)
    permissions: List[str] # e.g. ["audio.read", "mix.write"]
    added_by: str          # wallet address
    maintainers: Set[str] = field(default_factory=set)  # wallet addrs
    stake: int = 0
    status: str = "proposed"  # proposed | active | paused | disabled
    created_at: float = field(default_factory=lambda: time.time())
    challenge_until: float = 0.0
    usage_count: int = 0
    endorsers: Set[str] = field(default_factory=set)  # wallets endorsing tool
    parent_tool_id: Optional[int] = None  # if this version is an upgrade

@dataclass
class ToolEvent:
    kind: str
    data: dict
    ts: float = field(default_factory=lambda: time.time())

class ReputationOracle:
    def __init__(self, rep: ReputationSystem):
        self.rep = rep
        self.min_direct_activate = 25
        self.min_maintainer_update = 35
        self.challenge_window_secs = 48 * 3600
        self.min_stake = 10

    def score_of_user(self, user: str) -> int:
        if hasattr(self.rep, "get_score"):
            return int(self.rep.get_score(user) or 0)
        if hasattr(self.rep, "score_of"):
            return int(self.rep.score_of(user) or 0)
        if hasattr(self.rep, "get"):
            return int(self.rep.get(user) or 0)
        if hasattr(self.rep, "scores"):
            return int(getattr(self.rep, "scores").get(user, 0))
        return 0


class ToolRegistryContract:
    """
    Registry of tools (plugins). Supports:
      - propose_tool (anyone)
      - activate_tool (high-rep fast track or DAO)
      - challenge_tool (anyone, during window)
      - resolve_challenge (DAO closes proposal and slashes if needed)
      - upgrade_tool (new code_ref/version; same gates)
      - record_usage (increments usage, can feed rewards)
      - pause/disable (guardian/DAO)
    """
    def __init__(self, rep_oracle: ReputationOracle, dao: DAOContract, vc: VersionControl):
        self.oracle = rep_oracle
        self.dao = dao
        self.vc = vc
        self.tools: Dict[int, Tool] = {}
        self.events: List[ToolEvent] = []
        self._next_id = 1
        self.guardians: Set[str] = set()  # usernames (or wallets) allowed to emergency pause

    # --- helpers ---
    def _emit(self, kind: str, **data):
        ev = ToolEvent(kind=kind, data=data)
        self.events.append(ev)
        return ev

    def _tool_by_id(self, tool_id: int) -> Optional[Tool]:
        return self.tools.get(tool_id)
    

    # --- core API ---
    def propose_tool(self, proposer_user: str, proposer_wallet: str, name: str, version: str,
                     code_ref: str, permissions: List[str], stake: int) -> int:
        if stake < self.oracle.min_stake:
            raise ValueError("insufficient stake ")
        tid = self._next_id; self._next_id += 1
        t = Tool(tool_id=tid, name=name, version=version, code_ref=code_ref,
                 permissions=permissions, added_by=proposer_wallet, stake=stake)
        # Default: proposer is maintainer
        t.maintainers.add(proposer_wallet)
        self.tools[tid] = t
        self._emit("TOOL_PROPOSED", tool_id=tid, proposer=proposer_user, wallet=proposer_wallet,
                   code_ref=code_ref, version=version, stake=stake)
        return tid

    def activate_tool(self, tool_id: int, activator_user: str, activator_wallet: str) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status not in ("proposed", "paused"):
            return False
        score = self.oracle.score_of_user(activator_user)
        # High-rep fast track
        if score >= self.oracle.min_direct_activate:
            t.status = "active"
            t.challenge_until = time.time() + self.oracle.challenge_window_secs
            self._emit("TOOL_ACTIVATED", tool_id=tool_id, by=activator_user,
                       fast_track=True, challenge_until=t.challenge_until)
            return True
        # Otherwise, open DAO vote
        pid = self.dao.create(project_id=0, creator=activator_user,  # 0 = global governance
                              description=f"Activate tool {t.name} v{t.version}",
                              options=[f"activate:{tool_id}", f"reject:{tool_id}"])
        self._emit("TOOL_ACTIVATION_PROPOSAL", tool_id=tool_id, proposal_id=pid)
        return True

    def challenge_tool(self, tool_id: int, challenger_user: str, reason: str) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status != "active":
            return False
        if time.time() > t.challenge_until:
            return False
        pid = self.dao.create(project_id=0, creator=challenger_user,
                              description=f"Challenge tool {t.name} (reason: {reason})",
                              options=[f"disable:{tool_id}", f"keep:{tool_id}"])
        self._emit("TOOL_CHALLENGED", tool_id=tool_id, by=challenger_user, proposal_id=pid, reason=reason)
        return True

    def resolve_activation(self, proposal_id: int):
        prop = self.dao.get(proposal_id)
        if not prop or prop.open:
            return False
        counts = self.dao.tally(proposal_id) or {}
        winner = max(counts, key=lambda i: counts[i]) if counts else None
        opt = prop.options[winner] if (winner is not None) else ""
        if opt.startswith("activate:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            if t and t.status in ("proposed", "paused"):
                t.status = "active"
                t.challenge_until = time.time() + self.oracle.challenge_window_secs
                self._emit("TOOL_ACTIVATED", tool_id=tid, by=prop.creator,
                           fast_track=False, challenge_until=t.challenge_until)
                return True
        elif opt.startswith("reject:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            if t and t.status == "proposed":
                t.status = "disabled"
                # optional: burn part of stake for spam
                burn = min(5, t.stake)
                t.stake -= burn
                self._emit("TOOL_REJECTED", tool_id=tid, burn=burn)
                return True
        return False

    def resolve_challenge(self, proposal_id: int):
        prop = self.dao.get(proposal_id)
        if not prop or prop.open:
            return False
        counts = self.dao.tally(proposal_id) or {}
        winner = max(counts, key=lambda i: counts[i]) if counts else None
        opt = prop.options[winner] if (winner is not None) else ""
        if opt.startswith("disable:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            if t and t.status == "active":
                t.status = "disabled"
                slash = min(t.stake, self.oracle.min_stake)  # slash nominal stake
                t.stake -= slash
                self._emit("TOOL_DISABLED", tool_id=tid, slash=slash, by=prop.creator)
                return True
        elif opt.startswith("keep:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            if t and t.status == "active":
                self._emit("TOOL_VALIDATED", tool_id=tid)
                return True
        return False

    def upgrade_tool(self, parent_tool_id: int, upgrader_user: str, upgrader_wallet: str,
                     new_version: str, new_code_ref: str, stake: int) -> int:
        parent = self._tool_by_id(parent_tool_id)
        if not parent or parent.status not in ("active", "paused"):
            raise ValueError("invalid parent")
        score = self.oracle.score_of_user(upgrader_user)
        tid = self.propose_tool(upgrader_user, upgrader_wallet, parent.name, new_version,
                                new_code_ref, parent.permissions, stake)
        self.tools[tid].parent_tool_id = parent_tool_id

        # If a maintainer with higher rep upgrades, allow direct upgrade + auto-pause parent
        if (upgrader_wallet in parent.maintainers) and (score >= self.oracle.min_maintainer_update):
            self.tools[tid].status = "active"
            self.tools[tid].challenge_until = time.time() + self.oracle.challenge_window_secs
            parent.status = "paused"
            self._emit("TOOL_UPGRADED", parent=parent_tool_id, child=tid,
                       by=upgrader_user, fast_track=True)
        else:
            pid = self.dao.create(project_id=0, creator=upgrader_user,
                                  description=f"Upgrade tool {parent.name} to {new_version}",
                                  options=[f"upgrade:{tid}", f"reject:{tid}"])
            self._emit("TOOL_UPGRADE_PROPOSAL", parent=parent_tool_id, child=tid, proposal_id=pid)
        return tid

    def resolve_upgrade(self, proposal_id: int):
        prop = self.dao.get(proposal_id)
        if not prop or prop.open:
            return False
        counts = self.dao.tally(proposal_id) or {}
        winner = max(counts, key=lambda i: counts[i]) if counts else None
        opt = prop.options[winner] if (winner is not None) else ""
        if opt.startswith("upgrade:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            parent = self._tool_by_id(t.parent_tool_id) if t else None
            if t and parent and parent.status in ("active", "paused") and t.status == "proposed":
                t.status = "active"
                t.challenge_until = time.time() + self.oracle.challenge_window_secs
                parent.status = "paused"
                self._emit("TOOL_UPGRADED", parent=parent.tool_id, child=tid,
                           by=prop.creator, fast_track=False)
                return True
        elif opt.startswith("reject:"):
            tid = int(opt.split(":")[1])
            t = self._tool_by_id(tid)
            if t and t.status == "proposed":
                t.status = "disabled"
                burn = min(5, t.stake)
                t.stake -= burn
                self._emit("TOOL_REJECTED", tool_id=tid, burn=burn)
                return True
        return False

    def record_usage(self, tool_id: int, caller_user: str, weight: int = 1) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status != "active":
            return False
        t.usage_count += max(1, int(weight))
        self._emit("TOOL_USED", tool_id=tool_id, by=caller_user, weight=weight, usage=t.usage_count)
        # reward authors/maintainers reputationally (very small bump)
        # you can convert usage -> rep via ReputationSystem externally, or here:
        return True

    def endorse(self, tool_id: int, endorser_user: str) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status not in ("active", "paused"):
            return False
        if endorser_user in t.endorsers:
            return False
        t.endorsers.add(endorser_user)
        self._emit("TOOL_ENDORSED", tool_id=tool_id, by=endorser_user, total=len(t.endorsers))
        return True

    # Admin/guardian
    def set_guardian(self, user: str, enable: bool):
        if enable: self.guardians.add(user)
        else: self.guardians.discard(user)

    def pause(self, tool_id: int, by_user: str) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status != "active":
            return False
        if by_user not in self.guardians:
            return False
        t.status = "paused"
        self._emit("TOOL_PAUSED", tool_id=tool_id, by=by_user)
        return True

    def disable(self, tool_id: int, by_user: str) -> bool:
        t = self._tool_by_id(tool_id)
        if not t or t.status in ("disabled", "proposed"):
            return False
        if by_user not in self.guardians:
            return False
        t.status = "disabled"
        self._emit("TOOL_DISABLED", tool_id=tool_id, by=by_user, guardian=True)
        return True
