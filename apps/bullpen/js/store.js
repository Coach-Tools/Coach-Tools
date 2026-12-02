// On-device storage (IndexedDB). Every pitch is saved here first; uploading is a second step.
// Falls back to memory only if the browser blocks IndexedDB (e.g. some private modes).
const NAME = 'bullpen', VERSION = 1;
let dbp = null, memory = null;

function open() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('kv');
      d.createObjectStore('sessions', { keyPath: 'id' }).createIndex('team', 'team_id');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }).catch(e => { console.warn('IndexedDB unavailable, keeping data in memory only', e); memory = { kv: new Map(), sessions: new Map() }; return null; });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(d => {
    if (!d) return fn(null);
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      let out; const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  });
}

const clone = v => (v === undefined ? v : structuredClone(v));

export const kv = {
  get: k => tx('kv', 'readonly', s => s ? s.get(k) : (memory.kv.get(k))).then(clone),
  set: (k, v) => tx('kv', 'readwrite', s => { if (s) return s.put(clone(v), k); memory.kv.set(k, clone(v)); }),
  del: k => tx('kv', 'readwrite', s => { if (s) return s.delete(k); memory.kv.delete(k); }),
};

export const sessions = {
  forTeam: team => tx('sessions', 'readonly', s => s ? s.index('team').getAll(team) : [...memory.sessions.values()].filter(x => x.team_id === team)).then(a => clone(a || [])),
  put: v => tx('sessions', 'readwrite', s => { if (s) return s.put(clone(v)); memory.sessions.set(v.id, clone(v)); }),
  del: id => tx('sessions', 'readwrite', s => { if (s) return s.delete(id); memory.sessions.delete(id); }),
};

export const persistent = () => !memory;

// ask the browser not to clear our data when space is short (installed apps usually get it)
export async function askPersist() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) { /* ignore */ }
}
