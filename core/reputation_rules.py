import math, time
from typing import Iterable, Optional
from core.version_control import Commit
from core.reputation import ReputationSystem
from core.wallets import WalletManager

# Tunable weights
W_ENDORSE   = 1.0     # each endorsement
W_SELECTED  = 5.0     # each time the commit wins/selected
W_CHILD     = 0.6     # each direct child (downstream usage)
LINEAGE_FALLOFF = 0.5 # geometric falloff up the ancestor chain

# Time decay (half-life in days)
HALF_LIFE_DAYS = 30.0
HALF_LIFE_SECS = HALF_LIFE_DAYS * 24 * 3600

def time_decay_factor(ts: float, now: Optional[float] = None) -> float:
    if now is None: now = time.time()
    age = max(0.0, now - ts)
    return 0.5 ** (age / HALF_LIFE_SECS)

def commit_score(c: Commit, now: Optional[float] = None) -> float:
    d = time_decay_factor(c.timestamp, now)
    base = (W_ENDORSE * c.endorsements) + (W_SELECTED * c.times_selected) + (W_CHILD * c.descendants)
    return d * base

def reward_wallet_for_commit(rep: ReputationSystem,
                             wallets: WalletManager,
                             commit: Commit,
                             score_delta: float,
                             mirror_user: bool = True):
    pts = max(1, int(round(score_delta)))
    owner_user = wallets.owner_of(commit.author_addr) or commit.author
    rep.add_wallet(commit.author_addr, pts)
    if mirror_user and owner_user:
        rep.add_user(owner_user, pts)

def lineage_reward(rep: ReputationSystem,
                   wallets: WalletManager,
                   lineage: Iterable[Commit]):
    fall = 1.0
    for c in lineage:
        pts = max(0, int(round(W_CHILD * fall)))
        if pts > 0:
            owner_user = wallets.owner_of(c.author_addr) or c.author
            rep.add_wallet(c.author_addr, pts)
            if owner_user:
                rep.add_user(owner_user, pts)
        fall *= LINEAGE_FALLOFF
