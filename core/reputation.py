from typing import Dict, Tuple, List

class ReputationSystem:
    """
    Dual-scope reputation:
      - wallet_scores: reputation tied to wallet addresses (primary)
      - user_scores: mirrored reputation for UI leaderboards
    """
    def __init__(self):
        self.wallet_scores: Dict[str, int] = {}
        self.user_scores: Dict[str, int] = {}

    # ---- Wallet-scoped ----
    def get_wallet(self, wallet: str) -> int:
        return self.wallet_scores.get(wallet, 0)

    def add_wallet(self, wallet: str, points: int):
        self.wallet_scores[wallet] = self.get_wallet(wallet) + max(0, points)

    def sub_wallet(self, wallet: str, points: int):
        self.wallet_scores[wallet] = max(0, self.get_wallet(wallet) - max(0, points))

    # ---- User-scoped (mirrored for UI) ----
    def get_user(self, user: str) -> int:
        return self.user_scores.get(user, 0)

    def add_user(self, user: str, points: int):
        self.user_scores[user] = self.get_user(user) + max(0, points)

    def sub_user(self, user: str, points: int):
        self.user_scores[user] = max(0, self.get_user(user) - max(0, points))

    # ---- Leaderboard ----
    def top(self, limit: int = 20) -> List[Tuple[str, int]]:
        return sorted(self.user_scores.items(), key=lambda kv: kv[1], reverse=True)[:limit]
    
    def get_score(self, user: str) -> int:
        """Return the mirrored user score used by external oracles."""
        return int(self.user_scores.get(user, 0))

