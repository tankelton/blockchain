# Marketplace of Ideas – Python MVP

A collaborative “marketplace of ideas” where contributors propose projects, submit commits, and earn reputation on a lightweight blockchain. The current focus is a virtual recording studio with Git-style version control, DAO governance, NFTs, and reputation-backed consensus.

## Features
- **Blockchain audit trail** – hash-linked blocks with Proof-of-Contribution validator selection.
- **Versioned collaboration** – Git-like commits, branch forking, endorsements, and proposal voting.
- **Reputation incentives** – wallet-scoped reputation flowed to users; lineage rewards for reused work.
- **Tool & app registries** – propose/activate/upgrade frontend bundles and tools via DAO workflows.
- **Realtime studio** – Socket.IO-powered collaborative lyric/mix editing and checkpointing.
- **Networking groundwork** – ed25519 node identity, peer registry, and signed peer-to-peer REST endpoints.

## Requirements
- Python 3.10+
- Recommended: virtual environment (`python -m venv .venv && .venv\Scripts\activate` or `source .venv/bin/activate`)

## Quick Start
```bash
pip install -r requirements.txt
copy env.example .env  # or set environment variables another way
python app.py
# Browse http://127.0.0.1:5000
```

## Wallet Keys & Signatures
- When you create a wallet you can now register a 64-character hex ed25519 public key. Use the Wallets page to add or update keys at any time.
- Generate a keypair with PyNaCl:
  ```bash
  python - <<'PY'
  from nacl.signing import SigningKey
  sk = SigningKey.generate()
  print("PRIVATE:", sk.encode().hex())
  print("PUBLIC :", sk.verify_key.encode().hex())
  PY
  ```
- To sign actions (commits, etc.), build the canonical string `ACTION|field=value|...` (fields sorted alphabetically) and sign it with your private key. Example commit payload:
  ```
  COMMIT|author=alice|branch=main|message=added intro|project_id=3|wallet=0xabc123...
  ```
  Base64-encode the signature and paste it into the form. When `ALPHA_REQUIRE_SIGNATURES=true`, unsigned/invalid requests are rejected.
- Need a quick signing UI? Browse to `/signing-helper` (local-only) to paste your private key and canonical string to receive a Base64 signature.

### Environment Variables
The app reads configuration from the environment (or `.env` if you choose to use one). Key variables:

| Variable | Description |
| --- | --- |
| `APP_SECRET` | Flask secret key; set to a strong random hex in production. |
| `APP_DEBUG` | `true/false` to control debug mode. |
| `CORS_ORIGINS` | Comma-separated allowlist for Socket.IO / REST origins (`*` for dev). |
| `NODE_SEED` or `NODE_PRIVATE_KEY` | 32-byte seed or 64-byte private key (hex) for node identity signing.
| `BOOTSTRAP_PEERS` | Comma list of `https://host:port|peer_pubkey` entries for initial peer discovery. |
| `PEER_DB_PATH` | Where to persist known peers (default `data/peers.json`). |
| `ALPHA_REQUIRE_SIGNATURES` | Enforce ed25519 signatures on user actions when `true` (future hardening). |
| `DATA_DIR` / `UPLOAD_FOLDER` | Override locations for persisted state and uploaded artifacts. |

See `env.example` for a starter template.

## Multi-Node Networking (Alpha)
- Each node loads or generates an ed25519 identity (`core/crypto.py`).
- Peer metadata persists to `data/peers.json` via `PeerRegistry` and can be seeded with `BOOTSTRAP_PEERS`.
- Exposed signed RPCs under `/p2p/*`:
  - `GET /p2p/node` – returns this node’s public key and a gossip subset of peers.
  - `GET /p2p/peers` – signed request listing known peers.
  - `POST /p2p/peers` – register/update a peer (requires `X-P2P-Key`, `X-P2P-Signature`, `X-P2P-Timestamp`).
  - `POST /p2p/peers/ping` – mark peer health.
  - `GET /p2p/blocks/latest` – fetch the most recent block header.

Next milestones (tracked in `TODO.md`): block sync pipeline, gossip discovery, and deployment templates for running multiple nodes.

### ArcSketch Agent Scripting
- The ArcSketch frontend (under `arcSketch/`) exposes `window.arcSketchAPI` for automation/AI agents.
- Key helpers: `snapshot()`, `run(cmd, args)`, `script([{cmd,args},...])`, `runPhysics()`, and `issues()`.
- Supported commands (`arcSketchAPI.commands` lists descriptions):
  - `addWall` – polyline wall with `{points:[{x,y},...], thicknessMm, heightMm, units}`.
  - `addRoom` – axis-aligned room rectangle `{origin:{}, size:{}, label, layer}`.
  - `addPolyline` – generic `poly`/floor plate with optional fill.
  - `addOpening` – door/window placeholder between two points.
  - `addDimension` – dimension marker between two points.
  - `setLayer` – create/select layers with optional extrusion depth.
- Example console usage:
  ```js
  await arcSketchAPI.script([
    { cmd: 'setLayer', args: { name: 'Level 1', extrudeMm: 3000 } },
    { cmd: 'addRoom', args: { origin:{x:0,y:0}, size:{width:6000,height:4000}, label:'Living', units:'mm' } },
    { cmd: 'addWall', args: { points:[{x:0,y:0},{x:6000,y:0},{x:6000,y:4000},{x:0,y:4000}], thicknessMm:150, heightMm:3200 } },
  ]);  
  arcSketchAPI.runPhysics();
  console.table(arcSketchAPI.issues());
  ```
- Socket bridge: ArcSketch automatically listens for Socket.IO events when `window.io` is available. Agents can connect to the Flask Socket.IO endpoint and emit:
  - `arcsketch:join` `{session_id?, user?, wallet?}` – browser joins a named session (defaults to `default` or `proj:<id>`).
  - `arcsketch:script` `{session_id, steps:[...]}` – server forwards to the browser, which runs `script()` and replies on `arcsketch:script:result`.
  - `arcsketch:snapshot` `{session_id}` – browser responds with the latest `snapshot()` on `arcsketch:snapshot:result`.
  This lets backend AIs drive drawings without manual copy/paste; see `app.py` for event payloads.

## Running Tests / Validation
- Compile-time sanity check: `python -m compileall core routes app.py`
- (Planned) Pytest suite for blockchain, reputation, registry modules – see `TODO.md` section 6.

## Project Structure
```
core/          # Blockchain, consensus, reputation, networking helpers
routes/        # Flask blueprints for tools/apps/p2p
templates/     # Jinja templates for UI
static/        # CSS and assets
storage/       # IPFS stub and future storage abstractions
uploads/       # User-generated content (ignored in git)
```

## Deployment Notes
- For production/alpha, disable debug (`APP_DEBUG=false`) and provide explicit secrets.
- Serve behind a WSGI server (e.g., `gunicorn`) with eventlet for Socket.IO compatibility.
- Use TLS and reverse proxies or container orchestration to expose the `/p2p` endpoints securely.
- Persist `data/` and `uploads/` volumes; avoid committing them (see `.gitignore`).

## License
Specify your chosen license here (e.g., MIT, Apache 2.0). Add a `LICENSE` file before publishing to GitHub.
