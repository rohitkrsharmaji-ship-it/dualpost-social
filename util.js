/* DualPost Social · Web: helpers + local storage (localStorage for settings, IndexedDB for drafts/files) */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});

  const u = {};
  u.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  u.uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  u.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  u.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  u.bytes = (n) => { n = +n || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; return (n / 1073741824).toFixed(2) + ' GB'; };
  u.dur = (s) => { s = Math.round(+s || 0); const m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0'); };
  u.initials = (name) => String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const PAL = ['#1c7ed6', '#2b8a3e', '#f08c00', '#3b5bdb', '#ae3ec9', '#d6336c', '#0c8599', '#e8590c', '#5f3dc4', '#c2255c', '#087f5b', '#1971c2'];
  u.colorFor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
  u.fmtK = (n) => { n = +n || 0; if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M'; if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K'; return String(n); };
  u.tzShort = () => { try { const p = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName'); const v = p ? p.value : ''; if (/GMT\+5:30/.test(v)) return 'IST'; return v; } catch (_) { return ''; } };
  u.time = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  u.dayLabel = (ms) => {
    const d = new Date(ms); const t = new Date(); const s = (a) => new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
    const diff = Math.round((s(d) - s(t)) / 86400000);
    if (diff === 0) return 'Today'; if (diff === 1) return 'Tomorrow'; if (diff === -1) return 'Yesterday';
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  };
  u.when = (ms) => u.dayLabel(ms) + ', ' + u.time(ms);
  u.fullDate = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  u.toLocalInput = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  u.fromLocalInput = (s) => { const t = new Date(s).getTime(); return Number.isFinite(t) ? t : null; };
  u.startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  u.startOfWeek = (ms) => { const d = new Date(u.startOfDay(ms)); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return d.getTime(); };
  u.addDays = (ms, n) => { const d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); };
  u.normTags = (s) => {
    const out = []; const seen = new Set();
    String(s || '').split(/[\s,]+/).forEach((t) => { t = t.trim().replace(/^#+/, ''); if (!t) return; t = '#' + t.replace(/[^\p{L}\p{N}_]/gu, ''); if (t.length > 1 && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); } });
    return out.join(' ');
  };
  u.download = (name, text, type = 'text/plain') => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  u.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  u.plural = (n, w, pl) => n + ' ' + (n === 1 ? w : (pl || w + 's'));
  DP.u = u;

  /* ---------- localStorage JSON ---------- */
  const PFX = 'dps.';
  DP.ls = {
    get(k, d) { try { const v = localStorage.getItem(PFX + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); return true; } catch (e) { console.warn('localStorage', e); return false; } },
    del(k) { try { localStorage.removeItem(PFX + k); } catch (_) {} },
    keys() { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PFX)) out.push(k.slice(PFX.length)); } return out; },
  };

  /* ---------- IndexedDB: files (Blob) + posts ---------- */
  const DB_NAME = 'dualpost-social', DB_VER = 2;
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' });
        // v2: My Songs live in their own store, so post clean-ups never touch them.
        if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return open().then((db) => new Promise((res, rej) => {
      const t = db.transaction(store, mode); const s = t.objectStore(store); let out;
      Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    }));
  }
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  DP.db = {
    put: (store, obj) => tx(store, 'readwrite', (s) => { s.put(obj); return obj; }),
    putMany: (store, list) => tx(store, 'readwrite', (s) => { list.forEach((o) => s.put(o)); return list.length; }),
    get: (store, id) => tx(store, 'readonly', (s) => reqP(s.get(id))),
    del: (store, id) => tx(store, 'readwrite', (s) => { s.delete(id); }),
    all: (store) => tx(store, 'readonly', (s) => reqP(s.getAll())),
    clear: (store) => tx(store, 'readwrite', (s) => { s.clear(); }),
    async persist() {
      try { if (navigator.storage && navigator.storage.persist) { const already = await navigator.storage.persisted(); return already || (await navigator.storage.persist()); } } catch (_) {}
      return false;
    },
    async estimate() { try { return await navigator.storage.estimate(); } catch (_) { return null; } },
  };
})();
