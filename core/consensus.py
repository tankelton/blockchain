from typing import List, Optional
from core.reputation import ReputationSystem

class PoCConsensus:
    """
    Proof-of-Contribution: current MVP uses username-based selection
    (optional: switch to wallet-based by using rep.get_wallet and passing wallet list).
    """
    def __init__(self, rep: ReputationSystem):
        self.rep = rep

    def select_validator(self, candidates: List[str]) -> Optional[str]:
        if not candidates:
            return None
        best = None
        best_score = -1
        for u in candidates:
            s = self.rep.get_user(u)  # or self.rep.get_wallet(w) for wallet-based
            if s > best_score:
                best, best_score = u, s
        return best
