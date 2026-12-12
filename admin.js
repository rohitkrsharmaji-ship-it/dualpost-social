/* DualPost Social · Web: remote admin heartbeat (same Supabase RPC `app_ping` as DualPost Studio).
 * Sends only: app name, version, "web", browser locale, number of Pages/IG accounts, reason.
 * No tokens, names, captions or files. Every failure is silent. */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});
  const C = window.DPS_CONFIG;
  const { ls } = DP;
  const HEARTBEAT_MS = 5 * 60 * 1000;
  let timer = null; const listeners = new Set();
  const state = { last: ls.get('adminCache', null), online: false };

  async function ping(reason) {
    try {
      const counts = (DP.meta && DP.meta.S) ? DP.meta.S.pages : [];
      const payload = {
        app: C.APP_NAME, appVersion: C.VERSION, channel: 'stable', os: 'web',
        osRelease: (navigator.userAgentData && navigator.userAgentData.platform) || String(navigator.platform || '').slice(0, 32),
        arch: '', locale: String((Intl.DateTimeFormat().resolvedOptions().locale) || '').slice(0, 16),
        machineName: C.APP_NAME, ytChannels: 0, fbPages: Math.min(10000, counts.filter((p) => !p.missing).length),
        igAccounts: counts.filter((p) => p.ig).length, reason: ['start', 'heartbeat', 'manual'].includes(reason) ? reason : 'heartbeat',
      };
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(`${C.SUPABASE_URL}/rest/v1/rpc/app_ping`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.SUPABASE_KEY },
        body: JSON.stringify({ p_install_id: DP.meta.installId(), p_payload: payload }), signal: ctl.signal,
      });
      clearTimeout(t);
      if (!res.ok) throw new Error('ping ' + res.status);
      const j = await res.json();
      if (!j || j.ok !== true) throw new Error('bad response');
      state.last = j; state.online = true; ls.set('adminCache', j);
    } catch (_) { state.online = false; }
    listeners.forEach((f) => { try { f(state); } catch (_) {} });
    return state;
  }
  const flags = () => (state.last && state.last.flags) || {};
  DP.admin = {
    state,
    start() { if (timer) return; ping('start'); timer = setInterval(() => ping('heartbeat'), HEARTBEAT_MS); },
    ping,
    on(f) { listeners.add(f); },
    /** Missing flags count as enabled, so the app keeps working offline. */
    isEnabled(key, fallback = true) { const f = flags()[key]; return f ? f.enabled !== false : fallback; },
    flagValue(key, d = null) { const f = flags()[key]; return f && f.value != null ? f.value : d; },
    blocked() { return !!(state.last && state.last.blocked) ? String(state.last.blockMessage || 'This app has been disabled.') : null; },
    announcements() {
      const dis = ls.get('annDismissed', []);
      const list = (state.last && Array.isArray(state.last.announcements)) ? state.last.announcements : [];
      return list.filter((a) => a && a.title && (!a.endsAt || Date.parse(a.endsAt) > Date.now()) && !(a.dismissible !== false && dis.includes(a.id)));
    },
    dismiss(id) { const d = ls.get('annDismissed', []); if (!d.includes(id)) d.push(id); ls.set('annDismissed', d.slice(-200)); listeners.forEach((f) => f(state)); },
  };
})();
