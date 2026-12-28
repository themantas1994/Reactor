// The 600 MW plant's saves stay under their old 'unit1.' names, unused and untouched.
// localStorage that may throw (sandboxed iframe): fall back to memory for the session.
const mem = new Map();
export const store = {
  persistent: true,
  get(k) {
    let s = mem.get(k);
    if (s === undefined) { try { s = localStorage.getItem('epr.' + k); } catch { this.persistent = false; } }
    try { return s ? JSON.parse(s) : null; } catch { return null; }
  },
  set(k, v) {
    const s = JSON.stringify(v);
    mem.set(k, s);
    try { localStorage.setItem('epr.' + k, s); this.persistent = true; } catch { this.persistent = false; }
  },
};
