# Alpha Release TODO

Use this checklist to drive the alpha hardening work. Each section has a top-level checkbox you can tick once all items in that section are complete.

Legend: [ ] = pending, [x] = done

## [x] 1) Immediate Fixes
- [x] Fix `core/reputation.py:get_score` to read from `user_scores` (not `self.users`).
- [x] Read Flask secret from env: `APP_SECRET`; add `DEBUG`, `CORS_ORIGINS` env toggles in `app.py`.
- [x] Bound inputs: title (<=120), message (<=500), branch (<=40), proposal description (<=500).
- [x] Tighten uploads: keep allow-list, reject unlisted types; ensure duplicate-handling OK; surface upload errors.
- [x] Remove/replace dev placeholders (e.g., addresses like `0xINIT`) in user-facing flows.

- [x] Add optional ed25519 signatures (env `ALPHA_REQUIRE_SIGNATURES=true`).
  - [ ] Verify signatures for critical flows:
    - [x] Commits
    - [x] Endorsements
    - [x] DAO proposals / votes / close
    - [ ] Tool/App propose/activate/upgrade
- [x] Document signing flow and provide a lightweight client helper.
- [ ] Enforce max-size and charset sanity on all form fields.
- [ ] Document signing flow and provide a lightweight client helper.

## [ ] 3) Blockchain Hardening
- [ ] Add canonical event hashing + `merkle_root` per block.
- [ ] Extend `Block` with: `version`, `merkle_root`, `validator`, `nonce` (PoW optional: 0).
- [ ] Update `compute_hash()` to use canonical JSON with sorted keys.
- [ ] Extend `is_valid()` to verify `prev_hash`, `hash`, `merkle_root`.
- [ ] Deterministic validator tie-break (e.g., by username/wallet lexicographic order) in `PoCConsensus`.

## [ ] 4) Persistence (JSON-based)
- [ ] Create `storage/state_store.py` with atomic JSON read/write helpers.
- [ ] Persist chain to `data/chain.jsonl` (append-only); load on start.
- [ ] Persist VC (projects/commits) to `data/vc.json`; autosave on mutation.
- [ ] Persist reputation to `data/rep.json`; autosave on mutation.
- [ ] Persist wallets to `data/wallets.json`; autosave on mutation.
- [ ] Support `DATA_DIR` env and `--fresh` flag to start clean.

## [ ] 5) APIs & UX
- [ ] Add `GET /health` (chain height, validity, data dir).
- [ ] Add `GET /dump` (redacted snapshot; excludes secrets and large blobs).
- [ ] Add admin-only `POST /reset_alpha` gated by env and simple password.
- [ ] JSON endpoints for: commit, endorse, propose/vote/close, tool/app flows.
- [ ] Enforce CSP in `templates/app_runner.html` and restrict `cors_allowed_origins` by env.

## [ ] 6) Testing
- [ ] Configure pytest; add CI-style `pytest -q` script.
- [ ] Unit: blockchain (genesis/add/validate, merkle), VC (history/lineage/fork), reputation rules, tools/apps registry.
- [ ] Integration: project → commit → endorse → propose → vote → close → reward block written.
- [ ] Smoke seed script to populate demo data for manual QA.

## [ ] 7) Ops
- [ ] Structured logging for major actions and block writes (JSON to `logs/app.log`).
- [ ] Dockerfile with gunicorn+eventlet; mount `uploads/` and `data/`.
- [ ] Basic rate limiting for write endpoints (e.g., Flask-Limiter).
- [ ] README: setup, run, env vars, test, Docker usage.

## [ ] 8) Rollout
- [ ] Tag alpha `v0.1.0` and archive seed bundle.
- [ ] Verify on a fresh machine (Docker + bare Python).
- [ ] Host limited trial; collect feedback → open issues for beta.

## [ ] 9) Networking & Multi-Node
- [x] Add signed RPC/REST layer for inter-node communication (block/peer exchange).
- [x] Implement peer registry: bootstrap list + persisted peer set with auth and health checks.
- [ ] Support block sync pipeline (header exchange, merkle validation, longest-chain selection).
- [ ] Gossip-based peer discovery with configurable bootstrap seeds and quarantine logic.
- [ ] Provide container/compose template and docs for launching multiple secure nodes.

---

Notes
- Check off the section header when all bullets in that section are done.
- If scope changes, add sub-bullets under the relevant section to track deltas.
