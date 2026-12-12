/* DualPost Social · Web: app core (state, posts store, media probing, runner, shell, UI helpers). */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});
  const { u, ls, db, engine, meta } = DP;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* =====================================================================
   * Settings
   * ===================================================================== */
  const DEFAULT_SETTINGS = { appId: '', configId: '', aiKey: '', aiEndpoint: 'https://api.openai.com/v1', aiModel: 'gpt-4o-mini', lang: 'Hinglish', gap: 30, retries: 2, duplicateCheck: true, igLimit: 100, maxUploadMB: 50, firstCommentDefault: true, keepOpenWarning: true };
  const settings = () => ({ ...DEFAULT_SETTINGS, ...ls.get('settings', {}) });
  const saveSettings = (patch) => { ls.set('settings', { ...ls.get('settings', {}), ...patch }); };

  /* =====================================================================
   * Posts store (IndexedDB) - batch rows, drafts, queue, history
   * ===================================================================== */
  const posts = new Map();
  const saveQ = new Map();
  const flushSave = u.debounce(() => { const list = Array.from(saveQ.values()); saveQ.clear(); if (list.length) db.putMany('posts', list).catch((e) => console.warn('save', e)); }, 250);
  const store = {
    posts,
    all: () => Array.from(posts.values()),
    batch: () => store.all().filter((p) => p.status === 'batch').sort((a, b) => a.order - b.order),
    drafts: () => store.all().filter((p) => p.status === 'draft'),
    save(p) { posts.set(p.id, p); saveQ.set(p.id, JSON.parse(JSON.stringify(p))); flushSave(); },
    async remove(p, keepFiles) {
      posts.delete(p.id); saveQ.delete(p.id);
      await db.del('posts', p.id).catch(() => {});
      if (!keepFiles && p.music && p.music.origFile) await db.del('files', p.music.origFile).catch(() => {});
      if (!keepFiles) for (const id of p.files || []) { if (!store.all().some((o) => (o.files || []).includes(id))) await db.del('files', id).catch(() => {}); }
    },
    async load() { const list = await db.all('posts'); list.forEach((p) => posts.set(p.id, p)); },
    async files(p) {
      const out = [];
      for (let i = 0; i < (p.files || []).length; i++) {
        const rec = await db.get('files', p.files[i]);
        if (!rec) throw new engine.GraphError('The media file for this post is no longer stored in this browser. Add it again.', 'BAD_POST');
        const m = (p.fileMeta || [])[i] || {};
        out.push({ id: rec.id, blob: rec.blob, name: rec.name, type: rec.type, size: rec.blob.size, width: m.width, height: m.height, duration: m.duration });
      }
      return out;
    },
  };

  /* =====================================================================
   * Media: probe, thumbnail, fingerprint
   * ===================================================================== */
  async function thumbFrom(src, w, h) {
    const H = 120; const W = Math.max(1, Math.round((w / h) * H));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    c.getContext('2d').drawImage(src, 0, 0, W, H);
    return c.toDataURL('image/jpeg', 0.72);
  }
  async function probe(file) {
    const m = { name: file.name, type: file.type || '', size: file.size, lastModified: file.lastModified };
    if (!m.type) { const ext = (file.name.split('.').pop() || '').toLowerCase(); m.type = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[ext] || ''; }
    try {
      if (m.type.startsWith('image/')) {
        const bmp = await createImageBitmap(file);
        m.width = bmp.width; m.height = bmp.height; m.thumb = await thumbFrom(bmp, bmp.width, bmp.height);
      } else if (m.type.startsWith('video/')) {
        const url = URL.createObjectURL(file);
        try {
          const v = document.createElement('video'); v.muted = true; v.preload = 'metadata'; v.playsInline = true; v.src = url;
          await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('cannot read video')); setTimeout(() => rej(new Error('timeout')), 10000); });
          m.duration = v.duration; m.width = v.videoWidth; m.height = v.videoHeight;
          try {
            v.currentTime = Math.min(1, (v.duration || 2) / 3);
            await new Promise((res, rej) => { v.onseeked = res; setTimeout(() => rej(new Error('seek timeout')), 6000); });
            if (v.videoWidth) m.thumb = await thumbFrom(v, v.videoWidth, v.videoHeight);
          } catch (_) {}
        } finally { URL.revokeObjectURL(url); }
      }
    } catch (e) { m.probeError = e.message; }
    try {
      const buf = await file.slice(0, 1048576).arrayBuffer();
      const h = await crypto.subtle.digest('SHA-256', buf);
      m.fp = Array.from(new Uint8Array(h)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('') + ':' + file.size;
    } catch (_) { m.fp = file.name + ':' + file.size; }
    return m;
  }
  const isImg = (m) => /^image\//.test(m && m.type || '');
  const isVid = (m) => /^video\//.test(m && m.type || '');
  /** Base name used to auto-group images into a carousel: "cover_1.jpg", "cover_2.jpg" -> "cover". */
  const groupKey = (name) => String(name).replace(/\.[^.]+$/, '').replace(/[\s_\-.]*\(?\d{1,3}\)?$/, '').toLowerCase();

  /* duplicate fingerprints of already published files */
  const fps = () => ls.get('fps', {});
  function rememberFingerprints(p) {
    const map = fps();
    (p.fileMeta || []).forEach((m) => { if (m.fp) map[m.fp] = { at: Date.now(), title: p.title || m.name, n: Object.values(p.results || {}).filter((r) => r.status === 'done' || r.status === 'scheduled').length }; });
    const keys = Object.keys(map); if (keys.length > 3000) keys.sort((a, b) => map[a].at - map[b].at).slice(0, keys.length - 3000).forEach((k) => delete map[k]);
    ls.set('fps', map);
  }
  function dupeInfo(p, batch) {
    if (!settings().duplicateCheck) return null;
    const map = fps();
    for (const m of p.fileMeta || []) {
      if (m.fp && map[m.fp]) return 'Already posted ' + u.dayLabel(map[m.fp].at).toLowerCase().replace(/^(\w)/, (c) => c);
      if (batch) { const first = batch.find((o) => (o.fileMeta || []).some((x) => x.fp === m.fp)); if (first && first.id !== p.id) return 'Same file is already in this batch'; }
    }
    return null;
  }

  /** Add dropped/picked files to the batch as new rows. */
  async function addFiles(fileList, { postType } = {}) {
    const files = Array.from(fileList || []).filter((f) => /^(image|video)\//.test(f.type) || /\.(mp4|mov|m4v|webm|jpe?g|png|webp|gif)$/i.test(f.name));
    if (!files.length) { ui.toast('Please add photos or videos (JPG, PNG, WEBP, MP4, MOV, WEBM).', 'error'); return 0; }
    ui.toast(`Reading ${u.plural(files.length, 'file')}…`);
    const s = settings(); const cfg = batchCfg();
    const metas = [];
    for (const f of files) {
      const id = u.uid('f');
      const m = await probe(f); m.id = id;
      await db.put('files', { id, blob: f, name: f.name, type: m.type, size: f.size, addedAt: Date.now() });
      metas.push(m);
    }
    // grouping
    const groups = [];
    const type = postType || cfg.postType;
    if (type === 'carousel') {
      const imgs = metas.filter(isImg); const rest = metas.filter((m) => !isImg(m));
      for (let i = 0; i < imgs.length; i += 10) groups.push(imgs.slice(i, i + 10));
      rest.forEach((m) => groups.push([m]));
    } else if (type === 'auto') {
      const byKey = new Map();
      metas.forEach((m) => { if (isImg(m)) { const k = groupKey(m.name); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(m); } });
      const used = new Set();
      metas.forEach((m) => {
        if (used.has(m.id)) return;
        const k = isImg(m) ? groupKey(m.name) : null;
        const g = k && byKey.get(k);
        if (g && g.length > 1 && k.length >= 3) { for (let i = 0; i < g.length; i += 10) groups.push(g.slice(i, i + 10)); g.forEach((x) => used.add(x.id)); }
        else { groups.push([m]); used.add(m.id); }
      });
    } else metas.forEach((m) => groups.push([m]));

    let order = Math.max(0, ...store.batch().map((p) => p.order + 1));
    const lastTargets = ls.get('lastTargets', []);
    for (const g of groups) {
      const fm = g.map(({ thumb, ...rest }) => rest);
      let kind = engine.detectKind(fm);
      if (type === 'reel' && isVid(fm[0]) && g.length === 1) kind = 'reel';
      if (type === 'feed' && g.length === 1) kind = isVid(fm[0]) ? 'video' : 'photo';
      if (type === 'story' && g.length === 1) kind = 'story';
      const p = {
        id: u.uid('p'), status: 'batch', order: order++, createdAt: Date.now(),
        files: g.map((m) => m.id), fileMeta: fm, thumb: g[0].thumb || '', thumbs: g.slice(0, 10).map((m) => m.thumb || ''),
        kind, kindAuto: type === 'auto', title: g.length > 1 ? groupKey(g[0].name).replace(/[_-]+/g, ' ') : g[0].name,
        caption: '', hashtags: '', firstComment: kind !== 'story' && s.firstCommentDefault, shareToFeed: true, thumbOffset: '',
        targets: lastTargets.slice(), results: {}, lang: cfg.lang,
      };
      store.save(p);
    }
    ui.toast(`Added ${u.plural(files.length, 'file')} as ${u.plural(groups.length, 'post')}.`, 'ok');
    app.render();
    return groups.length;
  }

  /* batch-level settings */
  function batchCfg() {
    const d = ls.get('batchCfg', {});
    const s = settings();
    let first = d.first;
    if (!first || first < Date.now() + 5 * 60000) { const t = new Date(Date.now() + 60 * 60000); t.setMinutes(t.getMinutes() < 30 ? 30 : 60, 0, 0); first = t.getTime(); }
    return { postType: d.postType || 'auto', lang: d.lang || s.lang, mode: d.mode || 'schedule', first, gap: d.gap == null ? s.gap : d.gap };
  }
  const setBatchCfg = (patch) => ls.set('batchCfg', { ...ls.get('batchCfg', {}), ...patch });
  function batchTimes(list) {
    const c = batchCfg();
    return list.map((p, i) => (c.mode === 'now' ? null : c.first + i * c.gap * 60000));
  }

  /* =====================================================================
   * IG quota (Meta's count + this browser's own history)
   * ===================================================================== */
  const quota = ls.get('igQuota', {});
  function localIgCount(igId) {
    const since = Date.now() - 86400000; let n = 0;
    store.all().forEach((p) => Object.values(p.results || {}).forEach((r) => { if (r.key === 'ig:' + igId && r.status === 'done' && r.doneAt > since) n++; }));
    return n;
  }
  function igUsage(igId) {
    const q = quota[igId]; const local = localIgCount(igId);
    const total = (q && q.total) || settings().igLimit || 100;
    const used = q && Date.now() - q.at < 30 * 60000 ? Math.max(q.used, local) : local;
    return { used, total };
  }
  async function refreshQuotas() {
    if (!(meta.S.status === 'connected' || meta.S.status === 'demo')) return;
    const pub = engine.createPublisher(publisherDeps());
    for (const ig of meta.igAccounts()) {
      const acc = meta.lookup('ig:' + ig.id); if (!acc) continue;
      try { const q = await pub.igQuota(acc.ig); quota[ig.id] = { ...q, at: Date.now() }; } catch (_) {}
    }
    ls.set('igQuota', quota);
    app.render();
  }

  /* =====================================================================
   * Runner: executes due targets (Instagram, publish-now, retries, comments)
   * ===================================================================== */
  function publisherDeps() {
    return {
      graph: meta.graph, fetchRaw: meta.fetchRaw, uploadPublic: meta.uploadPublic, deletePublic: meta.deletePublic,
      toJpeg: meta.toJpeg, graphVersion: window.DPS_CONFIG.GRAPH_VERSION,
    };
  }
  const runner = {
    busy: false, timer: null, signedOutWaiting: 0,
    start() { if (this.timer) return; this.timer = setInterval(() => this.tick(), 15000); setTimeout(() => this.tick(), 1500); },
    kick() { setTimeout(() => this.tick(), 50); },
    due(p, t) { return !p.paused && Object.values(p.results || {}).some((r) => ((r.status === 'waiting' || r.status === 'retry') && r.at <= t) || (r.commentPending && r.commentAt <= t)); },
    async tick() {
      if (this.busy) return;
      if (DP.admin && DP.admin.blocked()) return;
      const t = Date.now();
      const list = store.all().filter((p) => !['batch', 'draft'].includes(p.status) && this.due(p, t));
      if (!list.length) { this.signedOutWaiting = 0; return; }
      this.busy = true;
      try {
        const ok = await meta.ensureFresh();
        if (!ok) { this.signedOutWaiting = list.length; app.render(); return; }
        this.signedOutWaiting = 0;
        const pub = engine.createPublisher(publisherDeps());
        const s = settings();
        for (const p of list) {
          let files;
          try { files = await store.files(p); }
          catch (e) { Object.values(p.results).forEach((r) => { if ((r.status === 'waiting' || r.status === 'retry') && r.at <= t) { r.status = 'failed'; r.error = e.message; } }); p.status = engine.summarize(p, Date.now()); store.save(p); continue; }
          let last = 0;
          await pub.runDue(p, files, meta.lookup, {
            retries: +s.retries,
            onChange: (post) => { store.save(post); app.render(); },
            onProgress: () => { if (Date.now() - last > 400) { last = Date.now(); app.renderLive(); } },
          });
          p.status = engine.summarize(p, Date.now());
          if (engine.isFinished(p, Date.now()) || p.status === 'scheduled') {
            rememberFingerprints(p);
            if (!Object.values(p.results).some((r) => ['failed', 'waiting', 'retry'].includes(r.status) || r.commentPending)) {
              for (const id of p.files || []) await db.del('files', id).catch(() => {});
              if (p.music && p.music.origFile) await db.del('files', p.music.origFile).catch(() => {});
              p.files = []; p.filesRemoved = true;
            }
            const done = Object.values(p.results).filter((r) => r.status === 'done' || r.status === 'scheduled').length;
            const failed = Object.values(p.results).filter((r) => r.status === 'failed').length;
            if (failed) ui.toast(`"${u.esc(p.title)}": ${done} done, ${failed} failed. See Queue → Failed.`, 'error');
          }
          store.save(p);
        }
      } catch (e) { console.error('runner', e); }
      finally { this.busy = false; app.render(); }
    },
    /** Next 24 h of jobs that need this tab open. */
    pendingInTab(hours = 24) {
      const lim = Date.now() + hours * 3600000; let n = 0;
      store.all().forEach((p) => { if (p.paused || ['batch', 'draft'].includes(p.status)) return; Object.values(p.results || {}).forEach((r) => { if ((r.status === 'waiting' || r.status === 'retry') && r.mode === 'page' && r.at <= lim) n++; if (r.commentPending && r.commentAt <= lim) n++; }); });
      return n;
    },
  };

  /* =====================================================================
   * UI helpers: toast, modal, menu, confirm, prompt, icons
   * ===================================================================== */
  const ui = {
    fb: (c = 'sm') => `<span class="fb ${c}"></span>`,
    ig: (c = 'sm') => `<span class="ig ${c}"></span>`,
    av(name, pic, size = 26, color) {
      const st = `width:${size}px;height:${size}px;font-size:${Math.max(9, Math.round(size * 0.38))}px;background:${color || u.colorFor(name)}`;
      return `<span class="m-av" style="${st}">${pic ? `<img src="${u.esc(pic)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${pic ? '' : u.esc(u.initials(name))}</span>`;
    },
    kindChip(kind, n) {
      const map = { reel: ['reel', 'Reel'], video: ['feed', 'Video'], photo: ['photo', 'Photo'], carousel: ['car', 'Carousel' + (n ? ' ' + n : '')], story: ['story', 'Story'] };
      const [c, l] = map[kind] || ['photo', kind];
      return `<span class="tc tc--${c}">${l}</span>`;
    },
    toast(msg, type) {
      const box = $('#toasts'); if (!box) return;
      const el = document.createElement('div'); el.className = 'x-toast' + (type ? ' x-toast--' + type : ''); el.innerHTML = msg;
      box.appendChild(el); setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, type === 'error' ? 7000 : 3800);
    },
    modal({ title, body, actions = [], wide, onOpen }) {
      ui.closeMenu();
      const bg = document.createElement('div'); bg.className = 'x-modal-bg';
      bg.innerHTML = `<div class="x-modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><h3>${title}</h3><div class="mb">${body || ''}</div><div class="x-actions"></div></div>`;
      const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
      const onKey = (e) => { if (e.key === 'Escape') close(); };
      document.addEventListener('keydown', onKey);
      const act = $('.x-actions', bg);
      actions.forEach((a) => {
        const b = document.createElement('button'); b.className = 'x-btn ' + (a.cls || ''); b.innerHTML = a.label;
        b.onclick = async () => { if (a.onClick) { b.disabled = true; let r; try { r = await a.onClick(bg); } finally { b.disabled = false; } if (r === false) return; } close(); };
        act.appendChild(b);
      });
      bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
      document.body.appendChild(bg);
      if (onOpen) onOpen(bg);
      const f = $('input,textarea,select', bg); if (f) setTimeout(() => f.focus(), 30);
      return { el: bg, close };
    },
    confirm(title, text, okLabel = 'OK', danger) {
      return new Promise((res) => ui.modal({ title, body: `<p class="x-muted">${text}</p>`, actions: [{ label: 'Cancel', onClick: () => res(false) }, { label: okLabel, cls: danger ? 'x-btn--danger' : 'x-btn--grad', onClick: () => res(true) }] }));
    },
    prompt(title, label, value = '', placeholder = '') {
      return new Promise((res) => {
        let done = false;
        const m = ui.modal({
          title, body: `<div class="x-field"><label>${label}</label><input type="text" id="pr-in" value="${u.esc(value)}" placeholder="${u.esc(placeholder)}"></div>`,
          actions: [{ label: 'Cancel', onClick: () => { done = true; res(null); } }, { label: 'Save', cls: 'x-btn--grad', onClick: (el) => { const v = $('#pr-in', el).value.trim(); if (!v) return false; done = true; res(v); } }],
        });
        $('#pr-in', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = e.target.value.trim(); if (v) { done = true; res(v); m.close(); } } });
        const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) res(null); } }); obs.observe(document.body, { childList: true });
      });
    },
    menu(anchor, items) {
      ui.closeMenu();
      const m = document.createElement('div'); m.className = 'menu'; m.id = 'menu';
      items.forEach((it) => {
        if (!it) return;
        if (it.sep) { m.appendChild(document.createElement('hr')); return; }
        if (it.header) { const h = document.createElement('div'); h.className = 'mh'; h.textContent = it.header; m.appendChild(h); return; }
        const b = document.createElement('button'); b.innerHTML = it.label; if (it.danger) b.className = 'danger'; if (it.disabled) b.disabled = true;
        b.onclick = (e) => { e.stopPropagation(); ui.closeMenu(); it.onClick && it.onClick(); };
        m.appendChild(b);
      });
      document.body.appendChild(m);
      const r = anchor.getBoundingClientRect(); const mw = m.offsetWidth, mh = m.offsetHeight;
      let x = r.right - mw; if (x < 8) x = r.left; let y = r.bottom + 6; if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 6);
      m.style.left = Math.min(x, innerWidth - mw - 8) + 'px'; m.style.top = y + 'px';
      setTimeout(() => document.addEventListener('mousedown', ui._menuAway), 0);
      return m;
    },
    _menuAway(e) { const m = $('#menu'); if (m && !m.contains(e.target)) ui.closeMenu(); },
    closeMenu() { const m = $('#menu'); if (m) m.remove(); document.removeEventListener('mousedown', ui._menuAway); },
  };

  /* =====================================================================
   * Groups, favourites, sets
   * ===================================================================== */
  const data = {
    groups: () => ls.get('groups', []),
    setGroups: (g) => ls.set('groups', g),
    favs: () => new Set(ls.get('favs', [])),
    toggleFav(id) { const f = data.favs(); f.has(id) ? f.delete(id) : f.add(id); ls.set('favs', Array.from(f)); },
    groupOf(pageId) { return data.groups().find((g) => (g.members || []).includes(pageId)) || null; },
    assign(pageId, groupId) { const gs = data.groups().map((g) => ({ ...g, members: (g.members || []).filter((m) => m !== pageId) })); const g = gs.find((x) => x.id === groupId); if (g) g.members.push(pageId); data.setGroups(gs); },
    targetSets: () => ls.get('targetSets', []),
    hashtagSets: () => ls.get('hashtagSets', []),
  };

  /* =====================================================================
   * Shell
   * ===================================================================== */
  const SCREENS = [
    ['bulk', '⇶', 'Bulk Post'], ['songs', '♪', 'My Songs'], ['calendar', '▦', 'Calendar'], ['queue', '▤', 'Queue'], ['accounts', '◉', 'Accounts'],
    ['hashtags', '#', 'Hashtag sets'], ['history', '↻', 'History'], ['settings', '⚙', 'Settings'],
  ];
  const app = {
    screen: 'bulk', views: {},
    go(s) { if (!SCREENS.some((x) => x[0] === s)) s = 'bulk'; const changed = app.screen !== s; app.screen = s; const scr = $('#s-' + s); if (scr && changed) scr.scrollTop = 0; if (location.hash !== '#' + s) history.replaceState(null, '', '#' + s); ui.closeMenu(); app.render(true); const v = app.views[s]; if (v && v.onShow) v.onShow(); },
    render: u.debounce(() => app._render(false), 30),
    renderNow() { app._render(false); },
    _render(screenChange) {
      renderHeader(); renderSide(); renderAnn();
      SCREENS.forEach(([id]) => { const el = $('#s-' + id); if (el) el.classList.toggle('is-on', id === app.screen); });
      const v = app.views[app.screen];
      if (v) { try { v.render($('#s-' + app.screen), screenChange); } catch (e) { console.error(e); } }
    },
    /** Light refresh for upload progress. */
    renderLive() { const v = app.views[app.screen]; if (v && v.live) v.live(); else app.render(); },
  };

  function renderHeader() {
    const S = meta.S; const pill = $('#meta-pill'); const av = $('#user-av');
    const map = {
      connected: ['', 'Meta connected', 'm-dot--green'], demo: ['demo', 'Demo mode', 'm-dot--green'],
      'signed-out': ['off', 'Connect Meta', 'm-dot--amber'], 'no-app': ['off', 'Set up Meta app', 'm-dot--amber'],
      error: ['off', 'Meta: retry', 'm-dot--amber'], unknown: ['off', 'Connecting…', 'm-dot--amber'],
    };
    const [cls, label, dot] = map[S.status] || map.unknown;
    pill.className = 'b-meta ' + cls; pill.innerHTML = `<span class="m-dot ${dot}"></span>${label}`;
    pill.title = S.error || '';
    const name = S.user && S.user.name;
    av.innerHTML = S.user && S.user.picture && S.status === 'connected' ? `<img src="${u.esc(S.user.picture)}" alt="" referrerpolicy="no-referrer">` : u.esc(name ? u.initials(name) : 'DS');
    av.title = name ? 'Signed in as ' + name : 'Not signed in';
    $('#demo-pill').hidden = S.status !== 'demo';
  }
  function renderSide() {
    const S = meta.S; const live = S.pages.filter((p) => !p.missing);
    const igs = live.filter((p) => p.ig).length; const groups = data.groups().length;
    const missing = S.pages.filter((p) => p.missing).length + (S.status === 'signed-out' && S.pages.length ? 1 : 0);
    const queueN = store.all().filter((p) => ['queued', 'scheduled', 'publishing', 'paused'].includes(p.status) || (p.status === 'partial' && Object.values(p.results || {}).some((r) => r.status === 'waiting' || r.status === 'retry'))).length;
    $('#nav').innerHTML = SCREENS.map(([id, ic, label]) => `<button data-go="${id}"${id === app.screen ? ' aria-current="true"' : ''}><span class="x-ico">${ic}</span> ${label}${id === 'queue' && queueN ? `<span class="x-badge-n">${queueN}</span>` : ''}</button>`).join('');
    let h = '';
    if (S.pages.length) {
      h += `<div class="m-ss" data-go="accounts"><span class="fb lg"></span><div><b>${u.plural(live.length, 'Facebook Page')}</b><span>${groups ? u.plural(groups, 'group') : 'No groups yet'}</span></div></div>`;
      h += `<div class="m-ss" data-go="accounts"><span class="ig lg"></span><div><b>${u.plural(igs, 'Instagram account')}</b><span>Linked to Pages</span></div></div>`;
    } else {
      h += `<div class="m-ss" data-go="accounts"><span class="fb lg"></span><div><b>No Pages yet</b><span>Connect in Accounts</span></div></div>`;
    }
    if (missing) h += `<div class="m-ss m-ss--warn" data-go="accounts"><span class="m-dot m-dot--amber"></span><div><b>${missing} needs reconnect</b><span>Open Accounts</span></div></div>`;
    else if (runner.signedOutWaiting) h += `<div class="m-ss m-ss--warn" data-go="accounts"><span class="m-dot m-dot--amber"></span><div><b>Sign in to publish</b><span>${u.plural(runner.signedOutWaiting, 'post')} waiting</span></div></div>`;
    $('#side-sum').innerHTML = h;
  }
  function renderAnn() {
    const box = $('#ann'); if (!box || !DP.admin) return;
    const list = DP.admin.announcements();
    box.innerHTML = list.slice(0, 2).map((a) => `<div class="ann ${a.type === 'warning' ? 'warning' : ''}"><b>${u.esc(a.title)}</b><span>${u.esc(a.body || '')}</span>${a.linkUrl && /^https:\/\//.test(a.linkUrl) ? `<a href="${u.esc(a.linkUrl)}" target="_blank" rel="noopener">${u.esc(a.linkLabel || 'Open')}</a>` : ''}${a.dismissible !== false ? `<button class="x" data-ann="${u.esc(a.id)}" title="Dismiss">✕</button>` : ''}</div>`).join('');
    const blocked = DP.admin.blocked();
    const off = !blocked && DP.admin.isEnabled('social_web') === false;
    let bl = $('#blocked');
    if (!blocked && !off) { if (bl) bl.remove(); return; }
    if (!bl) { bl = document.createElement('div'); bl.id = 'blocked'; bl.className = 'blocked'; document.body.appendChild(bl); }
    const msg = blocked || (typeof DP.admin.flagValue('social_web', '') === 'string' && DP.admin.flagValue('social_web', '')) || 'Please check back soon.';
    bl.innerHTML = `<div><h2 style="font:var(--type-heading)">${blocked ? 'DualPost Social is unavailable' : 'Down for maintenance'}</h2><p class="x-muted">${u.esc(msg)}</p></div>`;
  }

  /* =====================================================================
   * Boot
   * ===================================================================== */
  async function boot() {
    document.addEventListener('click', (e) => {
      const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); app.go(g.dataset.go); return; }
      const a = e.target.closest('[data-ann]'); if (a) { DP.admin.dismiss(a.dataset.ann); renderAnn(); }
    });
    $('#meta-pill').addEventListener('click', async () => {
      const st = meta.S.status;
      if (st === 'no-app') return app.go('settings');
      if (st === 'signed-out' || st === 'error') { try { await meta.login(); ui.toast('Connected to Meta.', 'ok'); refreshQuotas(); } catch (e) { ui.toast(u.esc(e.message), 'error'); } return; }
      app.go('accounts');
    });
    window.addEventListener('hashchange', () => app.go(location.hash.slice(1)));
    window.addEventListener('beforeunload', (e) => {
      if (!settings().keepOpenWarning) return;
      if (runner.pendingInTab(24) || store.all().some((p) => p.status === 'publishing')) { e.preventDefault(); e.returnValue = ''; return ''; }
    });
    // demo via URL ?demo=1
    const qs = new URLSearchParams(location.search);
    if (qs.get('demo') === '1' && !ls.get('demo', false)) await app.setDemo(true, true);

    await store.load().catch((e) => ui.toast('Could not open local storage: ' + u.esc(e.message), 'error'));
    if (DP.music) DP.music.load();
    // posts interrupted mid-publish: put their running targets back in the queue
    store.all().forEach((p) => { let ch = false; Object.values(p.results || {}).forEach((r) => { if (r.status === 'running') { r.status = 'waiting'; r.at = Date.now(); ch = true; } }); if (ch) { p.status = engine.summarize(p, Date.now()); store.save(p); } });
    db.persist().then((ok) => ls.set('persisted', !!ok));
    meta.on(() => app.render());
    app.go((location.hash || '#bulk').slice(1));
    await meta.init();
    app.render();
    runner.start();
    meta.cleanupLeftovers();
    if (DP.admin) { DP.admin.on(() => app.render()); DP.admin.start(); }
    refreshQuotas();
    setInterval(refreshQuotas, 15 * 60000);
    setInterval(() => { if (app.screen === 'bulk' || app.screen === 'calendar' || app.screen === 'queue') app.render(); }, 60000);
  }

  app.setDemo = async function (on, silent) {
    ls.set('demo', !!on);
    if (on) {
      DP.demo.install(meta.S); meta.S.status = 'demo';
      const existing = await db.all('posts').catch(() => []);
      if (!existing.some((p) => p.demo)) { const list = DP.demo.samplePosts(); await db.putMany('posts', list); list.forEach((p) => posts.set(p.id, p)); }
    } else {
      store.all().filter((p) => p.demo).forEach((p) => store.remove(p, true));
      meta.S.pages = meta.S.pages.filter((p) => !/^d\d+$/.test(p.id)); ls.set('pages', meta.S.pages);
      ls.set('groups', data.groups().filter((g) => !g.demo));
      meta.S.status = meta.appId() ? 'signed-out' : 'no-app'; meta.S.user = null; meta.S.tokens = {};
      meta.init();
    }
    if (!silent) { app.render(); ui.toast(on ? 'Demo mode on: sample Pages, nothing is sent to Meta.' : 'Demo mode off.', 'ok'); }
  };

  Object.assign(DP, { app, ui, store, data, runner, settings, saveSettings, batchCfg, setBatchCfg, batchTimes, addFiles, dupeInfo, igUsage, refreshQuotas, publisherDeps, rememberFingerprints, isImg, isVid, $, $$ });
  document.addEventListener('DOMContentLoaded', boot);
})();
