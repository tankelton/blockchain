# core/contracts_frontend.py
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set
import time
from core.contracts import DAOContract
from core.reputation import ReputationSystem
from core.version_control import VersionControl

@dataclass
class FrontendApp:
    app_id: int
    name: str
    version: str
    code_ref: str          # file:<zip>#sha256 (bundle with index.html at root)
    entrypoint: str        # e.g. "index.html"
    added_by: str          # wallet
    maintainers: Set[str] = field(default_factory=set)
    status: str = "proposed"  # proposed | active | paused | disabled
    stake: int = 0
    created_at: float = field(default_factory=lambda: time.time())
    challenge_until: float = 0.0
    usage_count: int = 0
    requested_scopes: List[str] = field(default_factory=list)  # e.g., ["read:project","read:assets"]
    parent_app_id: Optional[int] = None

@dataclass
class FEEvent:
    kind: str
    data: dict
    ts: float = field(default_factory=lambda: time.time())

class FEOracle:
    def __init__(self, rep: ReputationSystem):
        self.rep = rep
        self.min_direct_activate = 25
        self.min_maintainer_update = 35
        self.challenge_window_secs = 48*3600
        self.min_stake = 10

    def _get_score(self, user: str) -> int:
        # Try common shapes without assuming `rep.scores`
        if hasattr(self.rep, "get_score"):
            return int(self.rep.get_score(user) or 0)
        if hasattr(self.rep, "score_of"):
            return int(self.rep.score_of(user) or 0)
        if hasattr(self.rep, "get"):
            return int(self.rep.get(user) or 0)
        if hasattr(self.rep, "scores"):
            return int(getattr(self.rep, "scores").get(user, 0))
        # Fallback: zero
        return 0

    def score(self, user: str) -> int:
        return self._get_score(user)


class FrontendAppRegistry:
    """
    Registry for sandboxed frontend apps.
    Bundle format: a single zip with index.html + assets. Served read-only.
    """
    def __init__(self, oracle: FEOracle, dao: DAOContract, vc: VersionControl):
        self.oracle = oracle
        self.dao = dao
        self.vc = vc
        self.apps: Dict[int, FrontendApp] = {}
        self._next_id = 1
        self.events: List[FEEvent] = []

    def _emit(self, kind: str, **data):
        ev = FEEvent(kind=kind, data=data)
        self.events.append(ev)
        return ev

    def propose(self, proposer_user: str, proposer_wallet: str, name: str, version: str,
                code_ref: str, entrypoint: str, scopes: List[str], stake: int) -> int:
        if stake < self.oracle.min_stake: raise ValueError("insufficient stake")
        aid = self._next_id; self._next_id += 1
        app = FrontendApp(aid, name, version, code_ref, entrypoint, proposer_wallet,
                          stake=stake, requested_scopes=scopes)
        app.maintainers.add(proposer_wallet)
        self.apps[aid] = app
        self._emit("FE_PROPOSED", app_id=aid, name=name, version=version,
                   wallet=proposer_wallet, code_ref=code_ref, scopes=scopes, stake=stake)
        return aid

    def activate(self, app_id: int, activator_user: str, activator_wallet: str) -> bool:
        app = self.apps.get(app_id)
        if not app or app.status not in ("proposed","paused"): return False
        if self.oracle.score(activator_user) >= self.oracle.min_direct_activate:
            app.status = "active"
            app.challenge_until = time.time() + self.oracle.challenge_window_secs
            self._emit("FE_ACTIVATED", app_id=app_id, fast_track=True,
                       challenge_until=app.challenge_until, by=activator_user)
            return True
        pid = self.dao.create(0, activator_user, f"Activate app {app.name} v{app.version}",
                              [f"fe:activate:{app_id}", f"fe:reject:{app_id}"])
        self._emit("FE_ACTIVATION_PROPOSAL", app_id=app_id, proposal_id=pid)
        return True

    def challenge(self, app_id: int, challenger: str, reason: str) -> bool:
        app = self.apps.get(app_id)
        if not app or app.status != "active": return False
        if time.time() > app.challenge_until: return False
        pid = self.dao.create(0, challenger, f"Challenge app {app.name}: {reason}",
                              [f"fe:disable:{app_id}", f"fe:keep:{app_id}"])
        self._emit("FE_CHALLENGED", app_id=app_id, proposal_id=pid, reason=reason)
        return True

    def resolve(self, proposal_id: int) -> bool:
        prop = self.dao.get(proposal_id)
        if not prop or prop.open: return False
        counts = self.dao.tally(proposal_id) or {}
        if not counts: return False
        winner = max(counts, key=lambda i: counts[i])
        opt = prop.options[winner]
        if opt.startswith("fe:activate:"):
            aid = int(opt.split(":")[2])
            app = self.apps.get(aid)
            if app and app.status in ("proposed","paused"):
                app.status = "active"
                app.challenge_until = time.time() + self.oracle.challenge_window_secs
                self._emit("FE_ACTIVATED", app_id=aid, fast_track=False,
                           challenge_until=app.challenge_until, by=prop.creator)
                return True
        if opt.startswith("fe:reject:"):
            aid = int(opt.split(":")[2])
            app = self.apps.get(aid)
            if app and app.status == "proposed":
                app.status = "disabled"
                app.stake = max(0, app.stake - min(app.stake, self.oracle.min_stake))
                self._emit("FE_REJECTED", app_id=aid)
                return True
        if opt.startswith("fe:disable:"):
            aid = int(opt.split(":")[2])
            app = self.apps.get(aid)
            if app and app.status == "active":
                app.status = "disabled"
                self._emit("FE_DISABLED", app_id=aid)
                return True
        if opt.startswith("fe:keep:"):
            aid = int(opt.split(":")[2])
            app = self.apps.get(aid)
            if app and app.status == "active":
                self._emit("FE_VALIDATED", app_id=aid)
                return True
        return False

    def upgrade(self, parent_id: int, upgrader_user: str, upgrader_wallet: str,
                new_version: str, new_code_ref: str, entrypoint: str, stake: int) -> int:
        parent = self.apps.get(parent_id)
        if not parent or parent.status not in ("active","paused"):
            raise ValueError("invalid parent")
        aid = self.propose(upgrader_user, upgrader_wallet, parent.name, new_version,
                           new_code_ref, entrypoint, parent.requested_scopes, stake)
        child = self.apps[aid]
        child.parent_app_id = parent_id

        if (upgrader_wallet in parent.maintainers) and \
           (self.oracle.score(upgrader_user) >= self.oracle.min_maintainer_update):
            child.status = "active"
            child.challenge_until = time.time() + self.oracle.challenge_window_secs
            parent.status = "paused"
            self._emit("FE_UPGRADED", parent=parent_id, child=aid, fast_track=True, by=upgrader_user)
        else:
            pid = self.dao.create(0, upgrader_user, f"Upgrade app {parent.name} to {new_version}",
                                  [f"fe:upgrade:{aid}", f"fe:reject:{aid}"])
            self._emit("FE_UPGRADE_PROPOSAL", parent=parent_id, child=aid, proposal_id=pid)
        return aid

    def resolve_upgrade(self, proposal_id: int) -> bool:
        prop = self.dao.get(proposal_id)
        if not prop or prop.open: return False
        counts = self.dao.tally(proposal_id) or {}
        if not counts: return False
        winner = max(counts, key=lambda i: counts[i])
        opt = prop.options[winner]
        if opt.startswith("fe:upgrade:"):
            aid = int(opt.split(":")[2])
            child = self.apps.get(aid)
            parent = self.apps.get(child.parent_app_id) if child else None
            if child and parent and child.status == "proposed" and parent.status in ("active","paused"):
                child.status = "active"
                child.challenge_until = time.time() + self.oracle.challenge_window_secs
                parent.status = "paused"
                self._emit("FE_UPGRADED", parent=parent.app_id, child=aid, fast_track=False, by=prop.creator)
                return True
        if opt.startswith("fe:reject:"):
            aid = int(opt.split(":")[2])
            app = self.apps.get(aid)
            if app and app.status == "proposed":
                app.status = "disabled"
                app.stake = max(0, app.stake - min(app.stake, self.oracle.min_stake))
                self._emit("FE_REJECTED", app_id=aid)
                return True
        return False

    def record_usage(self, app_id: int, user: str, weight: int = 1) -> bool:
        app = self.apps.get(app_id)
        if not app or app.status != "active": return False
        app.usage_count += max(1, int(weight))
        self._emit("FE_USED", app_id=app_id, by=user, weight=weight, usage=app.usage_count)
        return True
