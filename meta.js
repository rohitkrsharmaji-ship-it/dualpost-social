/* DualPost Social · Web: Facebook Login (JS SDK), Graph API wrapper, Supabase temp storage.
 * Tokens live in memory only. They are refreshed silently with FB.getLoginStatus(…, true);
 * no app secret is ever used in the browser. */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});
  const C = window.DPS_CONFIG;
  const { u, ls } = DP;
  const GraphError = DP.engine.GraphError;

  const S = {
    sdk: null,                // Promise of the loaded SDK
    auth: null,               // {userId, token, expiresAt, grantedScopes}
    user: ls.get('user', null),
    pages: ls.get('pages', []), // [{id,name,category,followers,picture,tasks,ig:{...}|null,missing?}]
    tokens: loadTokens(),     // pageId -> page access token (this tab only: memory + sessionStorage)
    tokenExp: {},             // fb user id -> when its page tokens expire
    profiles: ls.get('profiles', []), // Facebook accounts used in this browser [{id,name,picture,lastLogin}]
    lastSync: ls.get('lastSync', 0),
    status: 'unknown',        // unknown | no-app | signed-out | connected | demo | error
    error: null,
  };
  /* Sign-in is remembered in this browser (localStorage) until Facebook's token expires, so closing the tab
   * or the browser does not log you out. With the optional "fb-exchange" server function the token lasts ~60 days. */
  function readTok() { try { return JSON.parse(localStorage.getItem('dps.tokens') || sessionStorage.getItem('dps.tokens') || '{}'); } catch (_) { return {}; } }
  function loadTokens() { return readTok().t || {}; }
  function keepTokens() { try { localStorage.setItem('dps.tokens', JSON.stringify({ t: S.tokens, e: S.tokenExp, a: S.auth })); } catch (_) {} }
  try { S.tokenExp = readTok().e || {}; } catch (_) {}
  function savedAuth() { const a = readTok().a; return a && a.token && a.expiresAt > Date.now() + 5 * 60000 ? a : null; }
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => { try { f(S); } catch (e) { console.error(e); } });

  const settings = () => DP.ls.get('settings', {});
  const appId = () => String(C.APP_ID || settings().appId || '').trim();   // built-in App ID wins, so users never see setup
  const configId = () => String(C.APP_ID ? (C.CONFIG_ID || '') : (settings().configId || C.CONFIG_ID || '')).trim();
  const ver = () => C.GRAPH_VERSION || 'v23.0';
  const isDemo = () => !!ls.get('demo', false);

  /* ---------- low-level HTTP with upload progress ---------- */
  function xhr(method, url, { headers = {}, body = null, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, url, true);
      Object.entries(headers).forEach(([k, v]) => x.setRequestHeader(k, v));
      if (onProgress && x.upload) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress((e.loaded / e.total) * 100); };
      x.onload = () => {
        let json = null; try { json = x.responseText ? JSON.parse(x.responseText) : null; } catch (_) { json = null; }
        resolve({ ok: x.status >= 200 && x.status < 300, status: x.status, json: async () => json, data: json, text: x.responseText });
      };
      x.onerror = () => reject(new GraphError('Network error (the request was blocked or you are offline).', 'NETWORK'));
      x.ontimeout = () => reject(new GraphError('The request timed out.', 'TIMEOUT'));
      x.send(body);
    });
  }

  /** Graph API call. Throws GraphError. */
  async function graph(path, o = {}) {
    if (isDemo()) return DP.demo.graph(path, o);
    const host = o.host === 'video' ? 'https://graph-video.facebook.com' : 'https://graph.facebook.com';
    const url = new URL(`${host}/${ver()}/${String(path).replace(/^\//, '')}`);
    const method = (o.method || 'GET').toUpperCase();
    const token = o.token || (S.auth && S.auth.token);
    const enc = (v) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
    let body = null;
    if (method === 'GET' || method === 'DELETE') {
      Object.entries(o.params || {}).forEach(([k, v]) => { if (v != null) url.searchParams.set(k, enc(v)); });
      if (token) url.searchParams.set('access_token', token);
    } else if (o.form) {
      body = o.form; if (token) body.append('access_token', token);
    } else {
      body = new URLSearchParams();
      Object.entries(o.params || {}).forEach(([k, v]) => { if (v != null) body.append(k, enc(v)); });
      if (token) body.append('access_token', token);
    }
    const res = await xhr(method, url.toString(), { body, onProgress: o.onProgress });
    const j = res.data;
    if (!res.ok || (j && j.error)) {
      const e = (j && j.error) || {};
      if (e.code === 190) { if (S.auth && token === S.auth.token) { S.auth = null; keepTokens(); } S.status = 'signed-out'; S.error = 'Your Facebook session expired. Click Connect to sign in again.'; emit(); }
      throw new GraphError(e.error_user_msg || e.message || `Facebook returned ${res.status}`, e.code || res.status, e.error_subcode, res.status);
    }
    return j;
  }
  async function fetchRaw(url, o = {}) {
    if (isDemo()) return DP.demo.fetchRaw(url, o);
    return xhr(o.method || 'POST', url, { headers: o.headers, body: o.body || null, onProgress: o.onProgress });
  }

  /* ---------- SDK ---------- */
  function loadSdk() {
    if (S.sdk) return S.sdk;
    const id = appId();
    if (!id) return Promise.reject(new Error('No Facebook App ID yet. Add it in Settings.'));
    S.sdk = new Promise((resolve, reject) => {
      const done = () => {
        try { window.FB.init({ appId: id, cookie: true, xfbml: false, version: ver() }); resolve(window.FB); }
        catch (e) { reject(e); }
      };
      if (window.FB && window.FB.init) return done();
      window.fbAsyncInit = done;
      const s = document.createElement('script');
      s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
      s.src = 'https://connect.facebook.net/en_US/sdk.js';
      s.onerror = () => { S.sdk = null; reject(new Error('Could not load the Facebook SDK (blocked by an ad blocker or offline?).')); };
      document.head.appendChild(s);
      setTimeout(() => { if (!window.FB) { S.sdk = null; reject(new Error('The Facebook SDK did not load in time.')); } }, 20000);
    });
    return S.sdk;
  }
  function setAuth(ar) {
    if (!ar) { S.auth = null; return; }
    S.auth = { userId: ar.userID, token: ar.accessToken, expiresAt: Date.now() + (+ar.expiresIn || 3600) * 1000, grantedScopes: ar.grantedScopes ? String(ar.grantedScopes).split(',') : (S.auth && S.auth.grantedScopes) || null };
  }
  const status = (force) => new Promise((res) => window.FB.getLoginStatus(res, !!force));

  /** Start-up: restore the session silently if the user already authorised the app. */
  async function init() {
    if (isDemo()) { DP.demo.install(S); S.status = 'demo'; emit(); return; }
    if (!appId()) { S.status = 'no-app'; emit(); return; }
    const saved = savedAuth();
    if (saved) {
      // Remembered sign-in: show as connected straight away, then refresh Pages in the background.
      S.auth = saved; S.status = 'connected'; S.error = null; emit();
      syncAccounts().catch((e) => { if (S.status === 'connected') { S.error = e.message; emit(); } });
      loadSdk().catch(() => {});
      return;
    }
    try {
      await loadSdk();
      const r = await withTimeout(status(true), 8000, { status: 'unknown' });
      if (r.status === 'connected') { setAuth(r.authResponse); S.status = 'connected'; await upgradeToken(); await syncAccounts(); }
      else { S.status = 'signed-out'; if (S.profiles.length) S.error = null; }
    } catch (e) { S.status = 'error'; S.error = e.message; }
    emit();
  }
  const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

  /** Optional: swap the short (1-2 h) token for a ~60-day one through the Supabase function "fb-exchange"
   *  (it holds the App Secret on the server; never in the browser). Silently skipped if not deployed. */
  async function upgradeToken() {
    if (isDemo() || !S.auth || S.auth.long) return;
    try {
      const sb = SB();
      const res = await withTimeout(xhr('POST', `${sb.url}/functions/v1/fb-exchange`, { headers: { apikey: sb.key, Authorization: 'Bearer ' + sb.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: S.auth.token }) }), 10000, null);
      const j = res && res.ok && res.data;
      if (j && j.access_token) { S.auth.token = j.access_token; S.auth.expiresAt = Date.now() + (+j.expires_in || 60 * 86400) * 1000; S.auth.long = true; }
    } catch (_) {}
  }
  /** Interactive login (must run from a click). */
  async function login({ rerequest = false } = {}) {
    if (isDemo()) return true;
    const opts = configId() ? { config_id: configId() } : { scope: C.SCOPES.join(','), return_scopes: true };
    if (rerequest && !configId()) opts.auth_type = 'rerequest';
    // FB.login must run in the same tick as the click, or browsers block the popup. Only wait for the SDK if it is not loaded yet.
    const call = () => new Promise((res) => window.FB.login(res, opts));
    let r;
    if (window.FB && window.FB.login && S.sdk) r = await call();
    else { await loadSdk(); r = await call(); }
    if (!r || r.status !== 'connected') { S.status = 'signed-out'; S.error = 'Facebook login was closed or blocked. If no window opened, allow pop-ups for this site and click Continue with Facebook again.'; emit(); return false; }
    setAuth(r.authResponse); S.status = 'connected'; S.error = null; emit();
    await upgradeToken();
    await syncAccounts();
    emit();
    return true;
  }
  /** Step 1 of adding another Facebook account: sign out of the current one but keep its Pages + tokens in this tab. */
  async function switchAccount() {
    if (isDemo()) return;
    await loadSdk();
    await new Promise((res) => { let done = false; const fin = () => { if (!done) { done = true; res(); } }; try { window.FB.logout(fin); } catch (_) { fin(); } setTimeout(fin, 4000); });
    S.auth = null; keepTokens(); S.status = 'signed-out'; S.error = 'Now click "Continue with Facebook" and log in with the other Facebook account. Pages from your other accounts stay connected in this tab.';
    emit();
  }
  function removeProfile(id) {
    S.profiles = S.profiles.filter((p) => p.id !== id); ls.set('profiles', S.profiles);
    S.pages.filter((p) => p.owner === id).forEach((p) => delete S.tokens[p.id]);
    S.pages = S.pages.filter((p) => p.owner !== id); ls.set('pages', S.pages); delete S.tokenExp[id]; keepTokens(); emit();
  }
  /** Is this Page usable right now (token in this tab and not expired)? */
  function pageReady(p) { if (isDemo()) return true; if (!S.tokens[p.id]) return false; const exp = S.tokenExp[p.owner]; return !exp || exp > Date.now() + 60000; }
  async function logout() {
    S.auth = null; S.tokens = {}; S.tokenExp = {}; try { localStorage.removeItem('dps.tokens'); sessionStorage.removeItem('dps.tokens'); } catch (_) {} S.status = isDemo() ? 'demo' : (appId() ? 'signed-out' : 'no-app');
    try { if (window.FB && !isDemo()) window.FB.logout(() => {}); } catch (_) {}
    emit();
  }
  /** Make sure tokens are fresh before publishing (silent; no popup). */
  async function ensureFresh(force) {
    if (isDemo()) return true;
    if (!appId()) return false;
    if (!force && S.auth && S.auth.expiresAt - Date.now() > 10 * 60 * 1000 && S.pages.some((p) => p.owner === S.auth.userId && S.tokens[p.id])) return true;
    if (S.auth && S.auth.long && S.auth.expiresAt - Date.now() > 10 * 60 * 1000) { try { await syncAccounts(); return true; } catch (_) {} }
    try {
      await loadSdk();
      const r = await withTimeout(status(true), 8000, { status: 'unknown' });
      if (r.status !== 'connected') { if (!S.pages.some(pageReady)) S.status = 'signed-out'; emit(); return S.pages.some(pageReady); }
      setAuth(r.authResponse); S.status = 'connected';
      await upgradeToken();
      await syncAccounts();
      return true;
    } catch (e) { S.error = e.message; emit(); return false; }
  }
  const missingScopes = () => (S.auth && S.auth.grantedScopes ? C.SCOPES.filter((s) => !S.auth.grantedScopes.includes(s)) : []);

  /* ---------- accounts ---------- */
  const PAGE_FIELDS = 'id,name,category,access_token,tasks,fan_count,followers_count,picture.width(96).height(96){url},instagram_business_account{id,username,name,profile_picture_url,followers_count}';
  async function allPages(path, params) {
    const out = []; let after = null; let guard = 0;
    do {
      const r = await graph(path, { params: { ...params, limit: 100, after: after || undefined } });
      (r.data || []).forEach((x) => out.push(x));
      after = r.paging && r.paging.next && r.paging.cursors ? r.paging.cursors.after : null;
    } while (after && ++guard < 20);
    return out;
  }
  async function syncAccounts() {
    if (isDemo()) return S.pages;
    const me = await graph('me', { params: { fields: 'id,name,picture.width(64).height(64){url}' } });
    S.user = { id: me.id, name: me.name, picture: me.picture && me.picture.data && me.picture.data.url };
    let raw = await allPages('me/accounts', { fields: PAGE_FIELDS });
    // Pages owned through Business Manager (business_management) that are not in /me/accounts.
    try {
      const biz = await allPages('me/businesses', { fields: 'id,name' });
      for (const b of biz) {
        for (const edge of ['owned_pages', 'client_pages']) {
          try { const extra = await allPages(`${b.id}/${edge}`, { fields: PAGE_FIELDS }); extra.forEach((p) => { if (p.access_token && !raw.some((x) => x.id === p.id)) raw.push(p); }); } catch (_) {}
        }
      }
    } catch (_) {}
    const owner = me.id;
    const others = S.pages.filter((p) => p.owner && p.owner !== owner && !raw.some((x) => x.id === p.id));
    const prev = new Map(S.pages.filter((p) => !others.includes(p)).map((p) => [p.id, p]));
    const seen = new Set();
    prev.forEach((p, id) => { delete S.tokens[id]; });
    const pages = raw.map((p) => {
      seen.add(p.id); S.tokens[p.id] = p.access_token;
      const ig = p.instagram_business_account;
      return {
        id: p.id, name: p.name, category: p.category || '', tasks: p.tasks || [], owner, ownerName: me.name,
        followers: p.followers_count || p.fan_count || 0,
        picture: p.picture && p.picture.data && p.picture.data.url,
        canPost: !p.tasks || !p.tasks.length || p.tasks.includes('CREATE_CONTENT') || p.tasks.includes('MANAGE'),
        ig: ig ? { id: ig.id, username: ig.username, name: ig.name || '', picture: ig.profile_picture_url || '', followers: ig.followers_count || 0 } : null,
      };
    });
    // Keep Pages we knew before but no longer have access to, flagged for reconnect.
    prev.forEach((p, id) => { if (!seen.has(id)) pages.push({ ...p, missing: true }); });
    S.pages = pages.concat(others); S.lastSync = Date.now();
    if (S.auth) S.tokenExp[owner] = S.auth.expiresAt;
    const prof = { id: owner, name: me.name, picture: S.user.picture, lastLogin: Date.now(), pages: pages.length };
    S.profiles = [prof].concat(S.profiles.filter((x) => x.id !== owner)); ls.set('profiles', S.profiles);
    keepTokens();
    ls.set('pages', pages); ls.set('user', S.user); ls.set('lastSync', S.lastSync);
    emit();
    return pages;
  }
  function forgetPage(id) { S.pages = S.pages.filter((p) => p.id !== id); ls.set('pages', S.pages); emit(); }

  /** Target key -> account object with token, used by the engine. */
  function lookup(key) {
    const [kind, id] = String(key).split(':');
    if (kind === 'fb') {
      const p = S.pages.find((x) => x.id === id && !x.missing && pageReady(x));
      const token = S.tokens[id] || (isDemo() ? 'demo' : null);
      return p && token ? { page: { id, token, name: p.name } } : null;
    }
    const p = S.pages.find((x) => x.ig && x.ig.id === id && !x.missing && pageReady(x));
    const token = p && (S.tokens[p.id] || (isDemo() ? 'demo' : null));
    return p && token ? { ig: { id, token, username: p.ig.username }, page: { id: p.id, token, name: p.name } } : null;
  }
  const igAccounts = () => S.pages.filter((p) => p.ig).map((p) => ({ ...p.ig, pageId: p.id, missing: p.missing }));
  function targetInfo(key) {
    const [kind, id] = String(key).split(':');
    if (kind === 'fb') { const p = S.pages.find((x) => x.id === id); return p ? { kind, id, name: p.name, picture: p.picture, missing: p.missing } : { kind, id, name: 'Unknown Page', missing: true }; }
    const p = S.pages.find((x) => x.ig && x.ig.id === id);
    return p ? { kind, id, name: '@' + p.ig.username, picture: p.ig.picture, pageId: p.id, missing: p.missing } : { kind, id, name: 'Unknown Instagram', missing: true };
  }

  /* ---------- Supabase temporary storage (public URL for Instagram) ---------- */
  const SB = () => ({ url: (settings().supabaseUrl || C.SUPABASE_URL).replace(/\/+$/, ''), key: settings().supabaseKey || C.SUPABASE_KEY, bucket: C.BUCKET });
  function installId() {
    let id = ls.get('installId', null);
    if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : u.uid('i')); ls.set('installId', id); }
    return id;
  }
  async function uploadPublic(file, o = {}) {
    if (isDemo()) return DP.demo.uploadPublic(file, o);
    const max = (+settings().maxUploadMB || 50) * 1048576;
    const blob = file.blob || file;
    if (blob.size > max) throw new GraphError(`${file.name} is ${u.bytes(blob.size)}. Instagram needs a public copy and your storage limit is ${u.bytes(max)} (Supabase Free plan: 50 MB). Use a smaller file or raise the limit (see README).`, 'TOO_BIG');
    const sb = SB();
    const safe = String(file.name || 'file').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-60);
    const path = `${installId()}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
    const pend = ls.get('pendingPublic', []); pend.push({ path, at: Date.now() }); ls.set('pendingPublic', pend);
    const res = await xhr('POST', `${sb.url}/storage/v1/object/${sb.bucket}/${path}`, {
      headers: { apikey: sb.key, 'Content-Type': blob.type || file.type || 'application/octet-stream', 'x-upsert': 'true', 'cache-control': 'no-cache' },
      body: blob, onProgress: o.onProgress,
    });
    if (!res.ok) {
      const m = res.data && (res.data.message || res.data.error);
      throw new GraphError('Temporary upload failed: ' + (m || res.status) + (res.status === 413 ? ' (file too large for storage)' : ''), res.status === 413 ? 'TOO_BIG' : 'STORAGE', null, res.status);
    }
    return { url: `${sb.url}/storage/v1/object/public/${sb.bucket}/${path}`, path };
  }
  async function deletePublic(paths) {
    if (isDemo() || !paths || !paths.length) return;
    const sb = SB();
    const res = await xhr('DELETE', `${sb.url}/storage/v1/object/${sb.bucket}`, { headers: { apikey: sb.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) });
    if (res.ok) ls.set('pendingPublic', ls.get('pendingPublic', []).filter((p) => !paths.includes(p.path)));
  }
  /** Remove temp objects left behind by a closed tab (older than 2 h). */
  async function cleanupLeftovers() {
    const old = ls.get('pendingPublic', []).filter((p) => Date.now() - p.at > 2 * 3600 * 1000).map((p) => p.path);
    if (old.length) { try { await deletePublic(old); } catch (_) {} }
  }

  /** Instagram accepts JPEG only: convert PNG/WEBP/GIF in the browser. */
  async function toJpeg(file) {
    const blob = file.blob || file;
    const bmp = await createImageBitmap(blob);
    const maxSide = 2160; const sc = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    return { ...file, blob: out, type: 'image/jpeg', size: out.size, name: String(file.name || 'image').replace(/\.\w+$/, '') + '.jpg', id: (file.id || '') + ':jpg' };
  }

  DP.meta = {
    S, on: (f) => { listeners.add(f); return () => listeners.delete(f); }, emit,
    init, login, logout, switchAccount, removeProfile, pageReady, ensureFresh, syncAccounts, forgetPage, missingScopes,
    graph, fetchRaw, lookup, igAccounts, targetInfo, appId, isDemo, installId,
    uploadPublic, deletePublic, cleanupLeftovers, toJpeg, xhr,
  };
})();
