/* Minimal adapter for saving/loading circuit projects via the backend API.
 * Usage in your circuit_sim/index.html:
 * <script src="/static/circuit_collab_adapter.js"></script>
 * Then call: CircuitCollab.save({ id, name, data, author })
 */

const CircuitCollab = (() => {
  const base = "/api/circuit";

  async function json(r) {
    if (!r.ok) {
      let t;
      try { t = await r.json(); } catch (_) { t = { error: r.statusText }; }
      throw new Error(t.error || r.statusText);
    }
    return r.json();
  }

  return {
    async list() {
      const r = await fetch(`${base}/projects`, { headers: { "Accept": "application/json" } });
      const j = await json(r);
      return j.projects;
    },
    async get(id) {
      const r = await fetch(`${base}/projects/${encodeURIComponent(id)}`, { headers: { "Accept": "application/json" } });
      const j = await json(r);
      return j.project;
    },
    async save({ id = null, name, data, author = null }) {
      const r = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ id, name, data, author })
      });
      const j = await json(r);
      return j.project;
    }
  };
})();

window.CircuitCollab = CircuitCollab;

