/* DualPost Social · Web: Bulk Post screen, targets drawer, post editor. */
(function () {
  'use strict';
  const DP = window.DP;
  const { u, ls, engine, meta, ui, store, data, $, $$ } = DP;

  const sel = new Set();
  const aiBusy = new Set();
  let reorder = false;

  /* ---------- small formatters ---------- */
  function ratio(w, h) {
    if (!w || !h) return '';
    const r = w / h; const known = [[9 / 16, '9:16'], [16 / 9, '16:9'], [1, '1:1'], [4 / 5, '4:5'], [5 / 4, '5:4'], [4 / 3, '4:3'], [3 / 4, '3:4'], [1.91, '1.91:1'], [2 / 3, '2:3'], [3 / 2, '3:2']];
    const k = known.find(([v]) => Math.abs(v - r) / v < 0.03);
    return k ? k[1] : '';
  }
  function metaLine(p) {
    const f = p.fileMeta || [];
    if (p.kind === 'carousel' || f.length > 1) { const r = ratio(f[0] && f[0].width, f[0] && f[0].height); return `${f.length} images${r ? ' · ' + r : ''}`; }
    const m = f[0] || {};
    if (DP.isVid(m)) return [m.duration ? u.dur(m.duration) : null, ratio(m.width, m.height) || (m.width ? m.width + '×' + m.height : null), u.bytes(m.size)].filter(Boolean).join(' · ');
    return [m.width ? `${m.width} × ${m.height}` : null, u.bytes(m.size)].filter(Boolean).join(' · ');
  }
  function thumb(p) {
    const f = p.fileMeta || []; const img = p.thumb ? `<img src="${p.thumb}" alt="">` : '';
    const bg = `background:linear-gradient(160deg,${u.colorFor(p.id)},#1c1c25)`;
    if (p.kind === 'carousel' || f.length > 1) return `<span class="th sq stack" style="${bg}">${img}<i>1/${f.length}</i></span>`;
    if (DP.isVid(f[0])) return `<span class="th" style="${bg}">${img}<span class="pl">▶</span></span>`;
    return `<span class="th sq" style="${bg}">${img}</span>`;
  }
  function targetsBtn(p) {
    const fb = (p.targets || []).filter((k) => k.startsWith('fb:')).length; const ig = (p.targets || []).filter((k) => k.startsWith('ig:')).length;
    if (!fb && !ig) return `<span class="tgt none" data-r="targets">Choose targets<span class="car">▾</span></span>`;
    const parts = []; let icons = '';
    if (fb) { icons += ui.fb(); parts.push(u.plural(fb, 'Page')); }
    if (ig) { icons += ui.ig(); parts.push(`${ig} Instagram`); }
    return `<span class="tgt" data-r="targets">${icons}${parts.join(' <span class="pl2">+</span> ')}<span class="car">▾</span></span>`;
  }
  function statusChip(p, batch) {
    if (aiBusy.has(p.id)) return '<span class="x-chip x-chip--run"><span class="x-spin" style="width:10px;height:10px;border-width:1.5px"></span>Writing…</span>';
    const errs = engine.validate(p).filter((e) => e !== 'Choose where to post');
    if (errs.length) return `<span class="x-chip x-chip--bad" title="${u.esc(errs.join('\n'))}"><i></i>${u.esc(errs[0].length > 18 ? 'Fix needed' : errs[0])}</span>`;
    const d = DP.dupeInfo(p, batch);
    if (d) return `<span class="x-chip x-chip--warn" title="${u.esc(d)}"><i></i>Duplicate</span>`;
    if (!(p.targets || []).length) return '<span class="x-chip x-chip--warn"><i></i>No targets</span>';
    if (p.kind !== 'story' && !String(p.caption || '').trim()) return '<span class="x-chip x-chip--warn"><i></i>Needs caption</span>';
    if (p.aiCaption) return '<span class="x-chip x-chip--ai"><i></i>AI caption</span>';
    return '<span class="x-chip x-chip--ok"><i></i>Ready</span>';
  }
  function capCell(p) {
    if (p.kind === 'story') return '<p class="mut">Stories are posted without a caption</p><p class="ht" style="color:#5c5c66">No hashtags</p>';
    const c = String(p.caption || '').trim(); const t = engine.normTags(p.hashtags);
    if (!c && !t) return '<p class="mut">No caption yet</p><p><span class="aiw" data-r="ai">✦ Write with AI</span> <span style="color:#8e8e93">or type one</span></p>';
    return `<p title="${u.esc(c)}">${c ? u.esc(c) : '<span style="color:#8e8e93;font-style:italic">No caption</span>'}</p><p class="ht" title="${u.esc(t)}"${t ? '' : ' style="color:#5c5c66"'}>${t ? u.esc(t) : 'No hashtags'}</p>`;
  }
  const tz = u.tzShort();

  /* ---------- setup / connect card ---------- */
  function setupCard() {
    const st = meta.S.status;
    if (st === 'no-app') {
      return `<div class="x-card setup"><div>
        <h3>${ui.fb('lg')}${ui.ig('lg')} First, connect your Meta app (one time)</h3>
        <p class="x-muted" style="margin-top:6px">DualPost Social posts through <b>your own</b> Facebook app, so your Pages and Instagram stay under your control. You only do this once.</p>
        <ol><li>Open <a href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noopener" style="color:#b9a6ff">developers.facebook.com → Create app</a>, type <b>Business</b>.</li>
        <li>Add <b>Facebook Login for Business</b> and <b>Instagram</b> (API setup with Facebook login).</li>
        <li>In App settings → Basic, add <code>${u.esc(location.hostname || 'rohitsharmadigital9966-hub.github.io')}</code> to <b>App Domains</b>; in Facebook Login → Settings add <code>${u.esc(location.origin && location.origin.startsWith('http') ? location.origin + '/' : 'https://rohitsharmadigital9966-hub.github.io/')}</code> to <b>Allowed Domains for the JavaScript SDK</b> and <b>Valid OAuth Redirect URIs</b>.</li>
        <li>Copy the <b>App ID</b> (not the secret) and paste it here.</li></ol></div>
        <div class="side"><label class="lab">Facebook App ID</label><div class="row2"><input type="text" id="su-appid" inputmode="numeric" placeholder="e.g. 1234567890123456"><button class="x-btn x-btn--grad" data-b="saveapp">Save &amp; connect</button></div>
        <span class="alt">Full steps are in the README. Want to look around first? <a data-b="demo">Try demo mode</a> (sample Pages, nothing is posted).</span></div></div>`;
    }
    if (st === 'signed-out' || st === 'error') {
      return `<div class="x-card setup" style="grid-template-columns:1fr auto;align-items:center"><div><h3>${ui.fb('lg')} Connect your Facebook account</h3><p class="x-muted" style="margin-top:4px">${meta.S.error ? u.esc(meta.S.error) : (meta.S.profiles[0] ? 'One click to reconnect. Your Pages and settings are still here.' : 'Sign in with Facebook to load your Pages and the Instagram accounts linked to them. You stay signed in after closing the tab.')}</p></div>
        <div class="side"><button class="x-btn x-btn--fbb" data-b="login" style="min-height:42px;padding:0 20px">${ui.fb()} ${meta.S.profiles[0] ? 'Continue as ' + u.esc(String(meta.S.profiles[0].name || '').split(' ')[0]) : 'Continue with Facebook'}</button></div></div>`;
    }
    if ((st === 'connected') && !meta.S.pages.length) {
      return `<div class="x-card setup" style="grid-template-columns:1fr auto;align-items:center"><div><h3>No Pages found</h3><p class="x-muted" style="margin-top:4px">Your Facebook account has no Pages this app can post to. Reconnect and tick every Page (and its Instagram account) in the Facebook window.</p></div><div class="side"><button class="x-btn" data-b="relogin">Reconnect</button></div></div>`;
    }
    return '';
  }

  /* ---------- render ---------- */
  function render(el) {
    if (!el._wired) wire(el);
    const list = store.batch(); const cfg = DP.batchCfg(); const times = DP.batchTimes(list);
    for (const id of Array.from(sel)) if (!list.some((p) => p.id === id)) sel.delete(id);
    const nV = list.reduce((a, p) => a + (p.fileMeta || []).filter(DP.isVid).length, 0);
    const nI = list.reduce((a, p) => a + (p.fileMeta || []).filter(DP.isImg).length, 0);
    const nFiles = nV + nI;
    const seg = (key, val, opts) => opts.map(([v, l, vi]) => `<button data-seg="${key}" data-v="${v}" class="${val === v ? 'on' + (vi ? ' v' : '') : ''}">${l}</button>`).join('');
    const last = times.length && times[times.length - 1];
    const aiOff = DP.admin && !DP.admin.isEnabled('ai');
    const gapOpts = [[0, 'All at once'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [1440, '1 day']];
    const selN = sel.size; const hd = selN === 0 ? '' : selN === list.length ? 'on' : 'part';

    const rows = list.map((p, i) => {
      const isSel = sel.has(p.id);
      const fcToggle = p.kind === 'story' ? '<span class="tg na"><span class="m-toggle" style="opacity:.35"></span>n/a</span>' : `<span class="tg" data-r="fc"><span class="m-toggle${p.firstComment ? ' on' : ''}"></span>${p.firstComment ? 'On' : 'Off'}</span>`;
      const when = cfg.mode === 'now' ? '<b>Now</b><span>On Publish</span>' : `<b>${u.esc(u.when(times[i]))}</b><span>${u.esc(tz)}</span>`;
      const dupe = DP.dupeInfo(p, list);
      return `<div class="g row${isSel ? ' sel' : ''}" data-id="${p.id}"${reorder ? ' draggable="true"' : ''}>
        <span class="m-cb${isSel ? ' on' : ''}" data-r="sel">${isSel ? '✓' : ''}</span>
        <div class="fn">${reorder ? '<span class="grip">⠿</span>' : ''}${thumb(p)}<div><b title="${u.esc(p.title)}">${u.esc(p.title)}</b><span>${u.esc(metaLine(p))}</span>${DP.music ? DP.music.chip(p) : ''}${dupe ? `<span class="dupe" title="${u.esc(dupe)}">⚠ ${u.esc(dupe)}</span>` : ''}</div></div>
        <div><span data-r="type">${ui.kindChip(p.kind, p.kind === 'carousel' ? (p.fileMeta || []).length : 0)}</span><span class="auto">${p.kindAuto ? 'Auto-detected' : 'Set by you'}</span></div>
        <div class="cap" data-r="edit">${capCell(p)}</div>
        <div>${fcToggle}</div>
        <div>${targetsBtn(p)}</div>
        <div class="when">${when}</div>
        <div class="st">${statusChip(p, list)}</div>
        <span class="more" data-r="more" title="More">⋯</span></div>`;
    }).join('');

    // Instagram meters for accounts used in this batch
    const adds = {};
    list.forEach((p) => (p.targets || []).forEach((k) => { if (k.startsWith('ig:')) adds[k.slice(3)] = (adds[k.slice(3)] || 0) + 1; }));
    const igIds = Object.keys(adds).sort((a, b) => adds[b] - adds[a]);
    const shown = igIds.slice(0, igIds.length > 4 ? 3 : 4);
    const meters = shown.map((id) => {
      const info = meta.targetInfo('ig:' + id); const q = DP.igUsage(id); const a = adds[id];
      const up = Math.min(100, (q.used / q.total) * 100); const ap = Math.min(100 - up, (a / q.total) * 100); const warn = q.used + a > q.total * 0.85;
      return `<div class="meter${warn ? ' warn' : ''}" title="${u.esc(info.name)}: ${q.used} of ${q.total} used in the last 24 h, this batch adds ${a}"><div class="mh">${ui.ig()}<b>${u.esc(info.name)}</b></div>
        <div class="bar"><i style="width:${up}%"></i><u style="left:${up}%;width:${ap}%"></u></div><div class="mh"><em style="margin-left:0">${q.used} / ${q.total} today</em><em>+${a}</em></div></div>`;
    }).join('');

    const prevRows = $('#bk-rows', el); const keepTop = prevRows ? prevRows.scrollTop : 0;
    el.innerHTML = `
    <div class="x-head"><div><h2>Bulk Post <span class="cnt">${u.plural(list.length, 'post')}</span></h2><p>Publish photos, Reels, carousels and Stories to Facebook Pages and Instagram in one batch.</p></div>
      <div class="x-right"><button class="x-btn" data-b="load" title="${u.plural(store.drafts().length, 'saved draft')}">↺ Load saved batch</button><button class="x-btn" data-b="clear"${list.length ? '' : ' disabled'}>✕ Clear all</button></div></div>
    ${setupCard()}
    <div class="x-card set">
      <div class="drop" data-b="pick" title="Click or drop photos and videos here"><div class="dt"><span class="di">+</span><div><b>${nFiles ? u.plural(nFiles, 'file') + ' added' : 'Add files'}</b><span>${nFiles ? 'Add more files' : 'Drop or browse'}</span></div></div><span class="mix">${nFiles ? `${u.plural(nV, 'video')} · ${u.plural(nI, 'image')}` : 'Photos and videos'}</span></div>
      <div class="rows2">
        <div class="sr"><span class="lab">Post type</span><span class="seg">${seg('postType', cfg.postType, [['auto', '✦ Auto', 1], ['reel', 'Reel', 1], ['feed', 'Feed', 1], ['carousel', 'Carousel', 1], ['story', 'Story', 1]])}</span>
          <span class="lab n">Language</span><span class="seg">${seg('lang', cfg.lang, [['Hinglish', 'Hinglish'], ['Hindi', 'Hindi'], ['English', 'English']])}</span>
          <button class="x-btn ai" data-b="aiall"${aiOff ? ' disabled title="AI is turned off by the admin"' : ''}>✦ Write all captions with AI</button></div>
        <div class="sr"><span class="lab">Schedule</span><span class="seg">${seg('mode', cfg.mode, [['now', 'Publish now', 1], ['schedule', 'Schedule', 1]])}</span>
          ${cfg.mode === 'schedule' ? `<span class="lab n">First post</span><label class="fld"><span class="ic">◷</span><input type="datetime-local" id="bk-first" value="${u.toLocalInput(cfg.first)}"></label>
          <span class="lab n">Gap</span><label class="fld"><select id="bk-gap">${gapOpts.map(([v, l]) => `<option value="${v}"${+cfg.gap === v ? ' selected' : ''}>${l}</option>`).join('')}</select><span class="car">▾</span></label>
          <span class="x-tiny" style="margin-left:auto;white-space:nowrap">${last ? 'Last post ' + (u.dayLabel(last) === 'Today' ? 'at ' : u.dayLabel(last) + ' at ') + u.time(last) + ' ' + u.esc(tz) : ''}</span>`
          : '<span class="x-tiny" style="margin-left:14px">Everything starts publishing as soon as you click Publish. Keep this tab open until the Queue shows done.</span>'}</div>
      </div>
    </div>
    <div class="x-card tbl">
      <div class="tt"><h3>Posts</h3><span class="x-tiny">${selN ? selN + ' selected' : list.length ? 'Select rows to edit several at once' : ''}</span>
        <div class="r"><button class="x-btn x-btn--sm" data-b="targets"${list.length ? '' : ' disabled'}>Set targets for ${selN ? 'selected' : 'all'}</button><button class="x-btn x-btn--sm" data-b="tags"${list.length ? '' : ' disabled'}>Apply hashtag set ▾</button><button class="x-btn x-btn--sm" data-b="music"${list.some((p) => DP.music && DP.music.canMusic(p)) ? '' : ' disabled'}>♪ Song for ${selN ? 'selected' : 'all videos'}</button><button class="x-btn x-btn--sm${reorder ? ' on' : ''}" data-b="reorder"${list.length > 1 ? '' : ' disabled'}>⇅ ${reorder ? 'Done' : 'Reorder'}</button></div></div>
      <div class="g hd"><span class="m-cb ${hd}" data-b="selall">${hd === 'on' ? '✓' : hd === 'part' ? '–' : ''}</span><span>File</span><span>Type</span><span>Caption &amp; hashtags</span><span>1st comment</span><span>Post to</span><span>Scheduled</span><span>Status</span><span></span></div>
      ${list.length ? `<div class="rows" id="bk-rows">${rows}</div>` : `<div class="empty-drop" data-b="pick"><div><span class="di">+</span><b>Drop photos and videos here</b><span>or click to browse · MP4, MOV, WEBM, JPG, PNG, WEBP · many at once</span></div></div>`}
    </div>
    <div class="x-card foot">
      <div class="lim"><b>Instagram daily limits</b><span>${(DP.settings().igLimit || 100)} per account / 24 h · <span style="color:#c7c7cc">▨ this batch</span></span></div>
      ${shown.length ? `<div class="meters" style="--n:${shown.length}">${meters}</div>${igIds.length > shown.length ? `<span class="x-tiny" title="${u.esc(igIds.slice(shown.length).map((id) => meta.targetInfo('ig:' + id).name).join(', '))}" style="white-space:nowrap">+${igIds.length - shown.length} more</span>` : ''}` : '<span class="nometer">No Instagram accounts in this batch yet.</span>'}
      <div class="acts"><button class="x-btn" data-b="drafts"${list.length ? '' : ' disabled'}>Save as drafts</button><button class="x-btn x-btn--grad big" data-b="go"${list.length ? '' : ' disabled'}>${cfg.mode === 'now' ? '➤ Publish ' + u.plural(list.length, 'post') + ' now' : '◷ Schedule ' + u.plural(list.length, 'post')}</button></div>
    </div>`;
    const nr = $('#bk-rows', el); if (nr && keepTop) nr.scrollTop = keepTop;
  }

  /* ---------- events ---------- */
  function wire(el) {
    el._wired = true;
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-b]');
      const sg = e.target.closest('[data-seg]');
      const rEl = e.target.closest('[data-r]');
      const row = e.target.closest('.row[data-id]');
      if (sg) return onSeg(sg.dataset.seg, sg.dataset.v);
      if (rEl && row) return onRow(rEl.dataset.r, store.posts.get(row.dataset.id), rEl, e);
      if (!b) return;
      const act = b.dataset.b;
      if (act === 'pick') return $('#bk-file').click();
      if (act === 'selall') { const list = store.batch(); if (sel.size === list.length) sel.clear(); else list.forEach((p) => sel.add(p.id)); return DP.app.render(); }
      if (act === 'saveapp') { const v = $('#su-appid', el).value.trim(); if (!/^\d{5,20}$/.test(v)) return ui.toast('That does not look like an App ID (numbers only).', 'error'); DP.saveSettings({ appId: v }); meta.S.sdk = null; await meta.init(); if (meta.S.status === 'signed-out') { try { await meta.login(); } catch (err) { ui.toast(u.esc(err.message), 'error'); } } return DP.app.render(); }
      if (act === 'demo') return DP.app.setDemo(true);
      if (act === 'login' || act === 'relogin') { try { const ok = await meta.login({ rerequest: act === 'relogin' }); if (ok) { ui.toast('Connected to Meta.', 'ok'); DP.refreshQuotas(); } } catch (err) { ui.toast(u.esc(err.message), 'error'); } return; }
      if (act === 'load') return loadDrafts();
      if (act === 'clear') { if (await ui.confirm('Clear all posts?', 'This removes every post in this batch from Bulk Post. Saved drafts are not affected.', 'Clear all', true)) { for (const p of store.batch()) await store.remove(p); sel.clear(); DP.app.render(); } return; }
      if (act === 'aiall') return aiAll();
      if (act === 'targets') { const ids = sel.size ? Array.from(sel) : store.batch().map((p) => p.id); return drawer.open(ids); }
      if (act === 'tags') return tagsMenu(b);
      if (act === 'music') return DP.music.open(store.batch().filter((p) => !sel.size || sel.has(p.id)));
      if (act === 'reorder') { reorder = !reorder; return DP.app.render(); }
      if (act === 'drafts') return saveDrafts();
      if (act === 'go') return go();
    });
    // The file input lives outside the re-rendered screen, so a re-render while the file dialog is open cannot lose the pick.
    $('#bk-file').addEventListener('change', (e) => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) DP.addFiles(files); });
    el.addEventListener('change', (e) => {
      if (e.target.id === 'bk-first') { const t = u.fromLocalInput(e.target.value); if (t) { DP.setBatchCfg({ first: t }); DP.app.render(); } }
      if (e.target.id === 'bk-gap') { DP.setBatchCfg({ gap: +e.target.value }); DP.app.render(); }
    });
    // drag & drop files anywhere on the screen
    el.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); $$('.drop,.empty-drop', el).forEach((d) => d.classList.add('is-over')); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) $$('.drop,.empty-drop', el).forEach((d) => d.classList.remove('is-over')); });
    el.addEventListener('drop', (e) => {
      $$('.drop,.empty-drop', el).forEach((d) => d.classList.remove('is-over'));
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); DP.addFiles(e.dataTransfer.files); }
    });
    // reorder rows
    let dragId = null;
    el.addEventListener('dragstart', (e) => { const r = e.target.closest('.row[draggable]'); if (!r) return; dragId = r.dataset.id; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
    el.addEventListener('dragover', (e) => { if (!dragId) return; const r = e.target.closest('.row[data-id]'); if (!r) return; e.preventDefault(); $$('.row.drop-above', el).forEach((x) => x.classList.remove('drop-above')); r.classList.add('drop-above'); });
    el.addEventListener('drop', (e) => {
      if (!dragId) return; e.preventDefault();
      const r = e.target.closest('.row[data-id]'); const list = store.batch();
      const from = list.findIndex((p) => p.id === dragId); let to = r ? list.findIndex((p) => p.id === r.dataset.id) : list.length - 1;
      if (from >= 0 && to >= 0 && from !== to) { const [m] = list.splice(from, 1); list.splice(to, 0, m); list.forEach((p, i) => { p.order = i; store.save(p); }); }
      dragId = null; DP.app.render();
    });
    el.addEventListener('dragend', () => { dragId = null; $$('.dragging,.drop-above', el).forEach((x) => x.classList.remove('dragging', 'drop-above')); });
  }

  function onSeg(key, v) {
    if (key === 'lang') { DP.setBatchCfg({ lang: v }); return DP.app.render(); }
    if (key === 'mode') { DP.setBatchCfg({ mode: v }); return DP.app.render(); }
    if (key === 'postType') {
      DP.setBatchCfg({ postType: v });
      const scope = store.batch().filter((p) => !sel.size || sel.has(p.id));
      let changed = 0, skipped = 0;
      if (v === 'carousel') {
        const singles = scope.filter((p) => p.kind !== 'carousel' && (p.fileMeta || []).length === 1 && DP.isImg(p.fileMeta[0]));
        for (let i = 0; i + 1 < singles.length; i += 10) { mergeCarousel(singles.slice(i, i + 10)); changed++; }
        if (!changed) ui.toast('Carousel needs at least 2 single-image posts' + (sel.size ? ' selected.' : '.'));
      } else {
        scope.forEach((p) => {
          const f = p.fileMeta || []; let k = null;
          if (v === 'auto') k = engine.detectKind(f);
          else if (f.length === 1) { const vid = DP.isVid(f[0]); k = v === 'reel' ? (vid ? 'reel' : null) : v === 'feed' ? (vid ? 'video' : 'photo') : v === 'story' ? 'story' : null; }
          if (k) { p.kind = k; p.kindAuto = v === 'auto'; if (k === 'story') p.firstComment = false; store.save(p); changed++; } else skipped++;
        });
        if (skipped) ui.toast(`${u.plural(skipped, 'post')} kept their type (not possible for that media).`);
      }
      return DP.app.render();
    }
  }

  function setKind(p, k) { p.kind = k; p.kindAuto = false; if (k === 'story') p.firstComment = false; store.save(p); DP.app.render(); }
  function kindOptions(p) {
    const f = p.fileMeta || [];
    if (f.length > 1) return [['carousel', 'Carousel']];
    if (DP.isVid(f[0])) return [['reel', 'Reel'], ['video', 'Feed video'], ['story', 'Story']];
    return [['photo', 'Photo'], ['story', 'Story']];
  }
  function mergeCarousel(list) {
    if (list.length < 2) return null;
    const [first, ...rest] = list;
    first.files = list.flatMap((p) => p.files); first.fileMeta = list.flatMap((p) => p.fileMeta); first.thumbs = list.flatMap((p) => p.thumbs || [p.thumb]).slice(0, 10);
    first.kind = 'carousel'; first.kindAuto = false; first.title = first.title.replace(/\.[^.]+$/, '') + ' + ' + rest.length;
    first.targets = Array.from(new Set(list.flatMap((p) => p.targets || [])));
    store.save(first);
    rest.forEach((p) => { sel.delete(p.id); store.posts.delete(p.id); DP.db.del('posts', p.id); });
    return first;
  }
  function splitCarousel(p) {
    const n = (p.files || []).length; if (n < 2) return;
    const base = p.order;
    const others = store.batch().filter((o) => o.order > base); others.forEach((o) => { o.order += n - 1; store.save(o); });
    p.files.forEach((fid, i) => {
      const fm = p.fileMeta[i];
      const np = i === 0 ? p : { ...JSON.parse(JSON.stringify(p)), id: u.uid('p') };
      np.files = [fid]; np.fileMeta = [fm]; np.thumb = (p.thumbs || [])[i] || ''; np.thumbs = [np.thumb]; np.kind = 'photo'; np.kindAuto = true; np.title = fm.name; np.order = base + i;
      store.save(np);
    });
    DP.app.render();
  }

  async function onRow(r, p, anchor, e) {
    if (!p) return;
    if (r === 'sel') { sel.has(p.id) ? sel.delete(p.id) : sel.add(p.id); return DP.app.render(); }
    if (r === 'fc') { p.firstComment = !p.firstComment; store.save(p); return DP.app.render(); }
    if (r === 'targets') return drawer.open(sel.has(p.id) && sel.size > 1 ? Array.from(sel) : [p.id]);
    if (r === 'edit') return editPost(p);
    if (r === 'music') { const many = sel.has(p.id) && sel.size > 1 ? store.batch().filter((o) => sel.has(o.id)) : [p]; return DP.music.open(many); }
    if (r === 'ai') { e.stopPropagation(); return aiOne(p); }
    if (r === 'type') return ui.menu(anchor, [{ header: 'Post as' }, ...kindOptions(p).map(([k, l]) => ({ label: (p.kind === k ? '✓ ' : '　') + l, onClick: () => setKind(p, k) }))]);
    if (r === 'more') {
      const selImgs = store.batch().filter((o) => sel.has(o.id) && (o.fileMeta || []).length === 1 && DP.isImg(o.fileMeta[0]));
      return ui.menu(anchor, [
        { label: '✎ Edit caption &amp; settings', onClick: () => editPost(p) },
        { label: '✦ Write caption with AI', onClick: () => aiOne(p), disabled: p.kind === 'story' },
        { label: '◉ Choose where to post', onClick: () => drawer.open([p.id]) },
        DP.music && DP.music.canMusic(p) ? { label: p.music ? '♪ Change song' : '♪ Add song', onClick: () => DP.music.open([p]) } : null,
        p.music ? { label: '♪ Remove song', onClick: () => DP.music.removeFromPost(p) } : null,
        p.kind === 'carousel' ? { label: '⊟ Split carousel into photos', onClick: () => splitCarousel(p) } : null,
        selImgs.length >= 2 ? { label: `⊞ Merge ${selImgs.length} selected images into a carousel`, onClick: () => { mergeCarousel(selImgs.slice(0, 10)); DP.app.render(); } } : null,
        { label: '⧉ Duplicate post', onClick: () => { const c = { ...JSON.parse(JSON.stringify(p)), id: u.uid('p'), order: p.order + 0.5 }; store.save(c); store.batch().forEach((o, i) => { o.order = i; store.save(o); }); DP.app.render(); } },
        { sep: true },
        { label: '✕ Remove', danger: true, onClick: async () => { sel.delete(p.id); await store.remove(p); DP.app.render(); } },
      ]);
    }
  }

  function tagsMenu(anchor) {
    const sets = data.hashtagSets();
    const scope = () => store.batch().filter((p) => (!sel.size || sel.has(p.id)) && p.kind !== 'story');
    ui.menu(anchor, [
      { header: `Add to ${sel.size ? 'selected' : 'all'} posts` },
      ...(sets.length ? sets.map((s) => ({ label: `# ${u.esc(s.name)} <span style="color:#8e8e93;margin-left:6px">${u.esc(s.tags.split(/\s+/).slice(0, 3).join(' '))}…</span>`, onClick: () => { scope().forEach((p) => { p.hashtags = engine.normTags((p.hashtags || '') + ' ' + s.tags); store.save(p); }); DP.app.render(); ui.toast(`Added "${u.esc(s.name)}" to ${u.plural(scope().length, 'post')}.`, 'ok'); } })) : [{ label: 'No hashtag sets yet', disabled: true }]),
      { sep: true },
      { label: '✕ Remove hashtags from these posts', onClick: () => { scope().forEach((p) => { p.hashtags = ''; store.save(p); }); DP.app.render(); } },
      { label: '⚙ Manage hashtag sets', onClick: () => DP.app.go('hashtags') },
    ]);
  }

  /* ---------- AI ---------- */
  async function aiOne(p, quiet) {
    if (p.kind === 'story') return;
    aiBusy.add(p.id); DP.app.render();
    try {
      const r = await DP.ai.caption({ fileName: p.title || (p.fileMeta[0] || {}).name, kind: p.kind, lang: DP.batchCfg().lang, current: p.caption });
      p.caption = r.caption; p.hashtags = engine.normTags((p.hashtags ? p.hashtags + ' ' : '') + r.hashtags); p.aiCaption = r.source === 'ai';
      store.save(p);
      if (!quiet && r.source === 'template') ui.toast('Wrote a quick caption from the file name. Add your AI key in Settings for better captions.');
      return true;
    } catch (e) { if (!quiet) ui.toast('AI: ' + u.esc(e.message), 'error'); throw e; }
    finally { aiBusy.delete(p.id); DP.app.render(); }
  }
  async function aiAll() {
    const scope = store.batch().filter((p) => (!sel.size || sel.has(p.id)) && p.kind !== 'story');
    if (!scope.length) return ui.toast('Add some posts first.');
    let targets = scope.filter((p) => !String(p.caption || '').trim());
    if (!targets.length) { if (!(await ui.confirm('Rewrite all captions?', `All ${u.plural(scope.length, 'post')} already have a caption. Write new ones with AI?`, 'Rewrite'))) return; targets = scope; }
    let ok = 0, failed = 0; let err = null;
    const queue = targets.slice();
    const worker = async () => { while (queue.length) { const p = queue.shift(); try { await aiOne(p, true); ok++; } catch (e) { failed++; err = e; } } };
    await Promise.all([worker(), worker(), worker()]);
    ui.toast(failed ? `Captions: ${ok} written, ${failed} failed (${u.esc(err && err.message)}).` : `Wrote ${u.plural(ok, 'caption')}${DP.ai.hasKey() ? ' with AI' : ' from file names (add an AI key in Settings for better ones)'}.`, failed ? 'error' : 'ok');
  }

  /* ---------- drafts ---------- */
  async function saveDrafts() {
    const list = store.batch(); if (!list.length) return;
    list.forEach((p) => { p.status = 'draft'; p.savedAt = Date.now(); store.save(p); });
    sel.clear();
    const persisted = await DP.db.persist();
    ui.toast(`Saved ${u.plural(list.length, 'draft')} in this browser${persisted ? '' : ' (your browser may clear them if storage runs low)'}. Use "Load saved batch" to continue.`, 'ok');
    DP.app.render();
  }
  function loadDrafts() {
    const d = store.drafts().sort((a, b) => a.order - b.order);
    if (!d.length) return ui.toast('No saved drafts.');
    let order = Math.max(0, ...store.batch().map((p) => p.order + 1));
    d.forEach((p) => { p.status = 'batch'; p.order = order++; store.save(p); });
    ui.toast(`Loaded ${u.plural(d.length, 'draft')}.`, 'ok');
    DP.app.render();
  }

  /* ---------- schedule / publish ---------- */
  async function go() {
    const list = store.batch(); if (!list.length) return;
    const st = meta.S.status;
    if (st !== 'connected' && st !== 'demo' && !meta.S.pages.some(meta.pageReady)) { ui.toast(st === 'no-app' ? 'Set up your Meta app first (card above).' : 'Connect your Facebook account first.', 'error'); return; }
    const cfg = DP.batchCfg(); const now = Date.now(); const times = DP.batchTimes(list);
    if (cfg.mode === 'schedule' && times[0] < now + 60000) return ui.toast('The first post time is in the past. Pick a later time.', 'error');
    const bad = list.filter((p) => engine.validate(p).length);
    let goList = list.filter((p) => !bad.includes(p));
    if (!goList.length) return ui.toast(`Fix the posts first: ${u.esc(engine.validate(bad[0])[0])}.`, 'error');
    if (bad.length && !(await ui.confirm(`${bad.length === 1 ? '1 post needs' : bad.length + ' posts need'} attention`, `They stay here so you can fix them. ${cfg.mode === 'now' ? 'Publish' : 'Schedule'} the other ${goList.length} now?`, cfg.mode === 'now' ? 'Publish ' + goList.length : 'Schedule ' + goList.length))) return;
    const dupes = goList.filter((p) => DP.dupeInfo(p, list));
    if (dupes.length) {
      const choice = await new Promise((res) => ui.modal({ title: `${u.plural(dupes.length, 'post')} look like duplicates`, body: `<p class="x-muted">The same file was already posted from this browser (or is twice in this batch). Posting the same media again can hurt reach.</p>`, actions: [{ label: 'Cancel', onClick: () => res('cancel') }, { label: 'Skip duplicates', onClick: () => res('skip') }, { label: 'Post anyway', cls: 'x-btn--grad', onClick: () => res('all') }] }));
      if (choice === 'cancel') return; if (choice === 'skip') goList = goList.filter((p) => !dupes.includes(p));
      if (!goList.length) return;
    }
    const igOver = [];
    const adds = {}; goList.forEach((p) => p.targets.forEach((k) => { if (k.startsWith('ig:')) adds[k] = (adds[k] || 0) + 1; }));
    Object.entries(adds).forEach(([k, a]) => { const q = DP.igUsage(k.slice(3)); if (q.used + a > q.total) igOver.push(meta.targetInfo(k).name); });
    let nativeN = 0, tabN = 0;
    goList.forEach((p) => {
      const idx = list.indexOf(p);
      const when = cfg.mode === 'now' ? now : times[idx];
      p.when = when; p.results = engine.planTargets(p, when, now); p.status = engine.summarize(p, now); p.queuedAt = now; p.lang = cfg.lang;
      Object.values(p.results).forEach((r) => (r.mode === 'native' ? nativeN++ : tabN++));
      store.save(p); sel.delete(p.id);
    });
    ls.set('lastTargets', goList[goList.length - 1].targets);
    DP.runner.kick();
    if (cfg.mode === 'now') { ui.toast(`Publishing ${u.plural(goList.length, 'post')}. Keep this tab open until Queue shows done.`, 'ok'); DP.app.go('queue'); }
    else {
      ui.toast(`Scheduled ${u.plural(goList.length, 'post')}. ${nativeN ? `${nativeN} Facebook ${nativeN === 1 ? 'post goes' : 'posts go'} to Meta's scheduler (works with this tab closed). ` : ''}${tabN ? `${tabN} ${tabN === 1 ? 'publish runs' : 'publishes run'} from this tab: keep it open.` : ''}${igOver.length ? ' Over the Instagram limit: ' + u.esc(igOver.join(', ')) + ' (extra posts wait for a free slot).' : ''}`, 'ok');
      DP.app.render();
    }
  }

  /* =====================================================================
   * Targets drawer
   * ===================================================================== */
  const drawer = {
    st: null,
    open(ids) {
      if (!ids.length) return;
      if (!meta.S.pages.length) { ui.toast('Connect your Facebook account first (Accounts).', 'error'); return; }
      const posts = ids.map((id) => store.posts.get(id)).filter(Boolean);
      const union = new Set(posts.flatMap((p) => p.targets || []));
      const groups = DP.data.groups();
      this.st = { ids, sel: union, tab: 'fb', q: '', open: new Set(groups.length ? [groups[0].id] : ['__other', '__fav']), setId: '' };
      this.render();
    },
    close() { this.st = null; $('#drawer-root').innerHTML = ''; document.removeEventListener('keydown', drawer._esc); },
    _esc(e) { if (e.key === 'Escape') drawer.close(); },
    blocks(tab) {
      const pages = meta.S.pages; const groups = data.groups(); const favs = data.favs();
      const inGroup = new Set(groups.flatMap((g) => g.members || []));
      const blocks = [];
      if (favs.size) blocks.push({ id: '__fav', name: '★ Favourites', color: '#ffd43b', pages: pages.filter((p) => favs.has(p.id)) });
      groups.forEach((g) => blocks.push({ id: g.id, name: g.name, color: g.color || u.colorFor(g.id), pages: pages.filter((p) => (g.members || []).includes(p.id)) }));
      const other = pages.filter((p) => !inGroup.has(p.id));
      if (other.length) blocks.push({ id: '__other', name: groups.length ? 'Other Pages' : 'All Pages', color: '#8e8e93', pages: other });
      return blocks.map((b) => ({ ...b, items: (tab === 'fb' ? b.pages.map((p) => ({ key: 'fb:' + p.id, name: p.name, pic: p.picture, sub: p.ig ? `${ui.ig()}<span>@${u.esc(p.ig.username)}</span>` : (p.missing ? '<span style="color:#ffb470">Needs reconnect</span>' : 'No Instagram linked'), fl: p.followers, dis: p.missing || p.canPost === false }))
        : b.pages.filter((p) => p.ig).map((p) => ({ key: 'ig:' + p.ig.id, name: '@' + p.ig.username, pic: p.ig.picture, sub: `${ui.fb()}<span>${u.esc(p.name)}</span>`, fl: p.ig.followers, dis: p.missing }))) })).filter((b) => b.items.length);
    },
    render() {
      const s = this.st; if (!s) return;
      const q = s.q.toLowerCase();
      const blocks = this.blocks(s.tab).map((b) => ({ ...b, items: q ? b.items.filter((it) => it.name.toLowerCase().includes(q) || b.name.toLowerCase().includes(q)) : b.items })).filter((b) => b.items.length);
      const fbAll = meta.S.pages.length; const igAll = meta.S.pages.filter((p) => p.ig).length;
      const fbSel = Array.from(s.sel).filter((k) => k.startsWith('fb:')).length; const igSel = Array.from(s.sel).filter((k) => k.startsWith('ig:')).length;
      const cb = (state, ig) => `<span class="m-cb ${state === 'all' ? 'on ' + (ig ? 'g2' : 'b') : state === 'part' ? 'part ' + (ig ? 'g2' : 'b') : ''}">${state === 'all' ? '✓' : state === 'part' ? '–' : ''}</span>`;
      const ig = s.tab === 'ig';
      const body = blocks.map((b) => {
        const keys = b.items.filter((i) => !i.dis).map((i) => i.key); const n = keys.filter((k) => s.sel.has(k)).length;
        const state = n === 0 ? 'none' : n === keys.length ? 'all' : 'part'; const open = s.open.has(b.id) || !!q;
        const rows = open ? b.items.map((it) => { const on = s.sel.has(it.key); return `<div class="ac${on ? ' on' : ''}${it.dis ? ' dis' : ''}" data-k="${u.esc(it.key)}">${cb(on ? 'all' : 'none', ig)}${ui.av(it.name.replace(/^@/, ''), it.pic, 26)}<div><b>${u.esc(it.name)}</b><span class="s">${it.sub}</span></div><span class="fl">${it.fl ? u.fmtK(it.fl) + ' followers' : ''}</span></div>`; }).join('') : '';
        return `<div class="gr"><div class="gh" data-g="${u.esc(b.id)}"><span class="cv">${open ? '▾' : '▸'}</span><span data-gall="${u.esc(b.id)}">${cb(state, ig)}</span><span class="gi" style="background:${b.color}"></span><b>${u.esc(b.name)}</b><span class="m-cnt">${b.items.length}</span><span class="sc">${n === 0 ? 'None selected' : `${n} of ${keys.length} selected`}</span><button class="sw" data-gall="${u.esc(b.id)}">${state === 'all' ? 'Clear group' : 'Select whole group'}</button></div>${rows}</div>`;
      }).join('') || `<div class="x-empty">${q ? 'Nothing matches “' + u.esc(s.q) + '”.' : ig ? 'None of your Pages has an Instagram professional account linked. Link one in Instagram or Meta Business Suite, then click Refresh in Accounts.' : 'No Pages yet.'}</div>`;
      // limit warning
      const batch = store.batch(); let warn = '';
      for (const k of Array.from(s.sel).filter((x) => x.startsWith('ig:'))) {
        const id = k.slice(3); const q2 = DP.igUsage(id);
        const adds = batch.filter((p) => s.ids.includes(p.id) || (p.targets || []).includes(k)).length;
        if (q2.used + adds > q2.total * 0.85) { warn = `<div class="wn"><span class="ico">!</span><div><b>${u.esc(meta.targetInfo(k).name)} is close to its Instagram limit.</b> ${q2.used} of ${q2.total} used in the last 24 h and this batch adds ${adds}. Extra posts wait for a free slot.</div></div>`; break; }
      }
      const posts = s.ids.map((id) => store.posts.get(id)).filter(Boolean);
      const sets = data.targetSets();
      const oldGrs = $('#drawer-root .grs'); const grsTop = oldGrs ? oldGrs.scrollTop : 0;
      const still = oldGrs ? ' still' : '';
      $('#drawer-root').innerHTML = `<div class="ov${still}" data-d="close"></div>
      <aside class="dr${still}" role="dialog" aria-label="Choose Pages and Instagram accounts">
        <div class="dh"><div><h3>Choose Pages &amp; Instagram accounts</h3><p>For ${u.plural(posts.length, 'post')} · ${u.esc((posts[0] || {}).title || '')}${posts.length > 1 ? ` and ${posts.length - 1} more` : ''}</p></div><button class="x" data-d="close" title="Close">✕</button></div>
        <div class="db">
          <div class="ss"><span class="lab">Saved set</span><label class="fld" style="flex:1"><span class="ic">★</span><select id="dr-set"><option value="">${sets.length ? 'Choose a saved set…' : 'No saved sets yet'}</option>${sets.map((t) => `<option value="${t.id}"${s.setId === t.id ? ' selected' : ''}>${u.esc(t.name)} (${t.targets.length})</option>`).join('')}</select><span class="car" style="margin-left:auto">▾</span></label><button class="x-btn x-btn--sm" data-d="saveset">Save current as set</button></div>
          <div class="x-tabs dtabs"><button data-tab="fb" aria-selected="${!ig}">${ui.fb()}Facebook Pages <em>${fbAll}</em><em class="sel">${fbSel} selected</em></button><button data-tab="ig" aria-selected="${ig}">${ui.ig()}Instagram <em>${igAll}</em><em class="sel">${igSel} selected</em></button></div>
          <div class="m-search"><input type="search" id="dr-q" style="min-height:38px;padding-top:7px;padding-bottom:7px" placeholder="Search ${ig ? igAll + ' Instagram accounts' : fbAll + ' Pages'} by name or group" value="${u.esc(s.q)}"></div>
          <div class="grs">${body}</div>
          ${warn}
        </div>
        <div class="df">
          <div class="sum"><span class="x-chip x-chip--fb">${ui.fb()}${u.plural(fbSel, 'Page')}</span><span class="eq">+</span><span class="x-chip" style="color:#ff9ad5;border-color:#6b2a4e;background:#3a1630">${ui.ig()}${igSel} Instagram</span><span class="eq">=</span><span class="x-chip tot">${u.plural(fbSel + igSel, 'target')}</span><button class="clr" data-d="clearsel">Clear all</button></div>
          <div class="da"><button class="x-btn" data-d="close">Cancel</button><button class="x-btn x-btn--grad" data-d="apply">Apply to ${posts.length === 1 ? 'this post' : posts.length + ' ' + (posts.length === store.batch().length && posts.length > 1 ? 'posts' : 'selected posts')}</button></div>
        </div>
      </aside>`;
      const root = $('#drawer-root');
      if (grsTop) $('.grs', root).scrollTop = grsTop;
      if (!root._wired) {
        root._wired = true;
        root.addEventListener('click', (e) => drawer.click(e));
        root.addEventListener('input', (e) => { if (e.target.id === 'dr-q') { drawer.st.q = e.target.value; const pos = e.target.selectionStart; drawer.render(); const i = $('#dr-q'); i.focus(); i.setSelectionRange(pos, pos); } });
        root.addEventListener('change', (e) => { if (e.target.id === 'dr-set') { const t = data.targetSets().find((x) => x.id === e.target.value); drawer.st.setId = e.target.value; if (t) drawer.st.sel = new Set(t.targets); drawer.render(); } });
      }
      document.addEventListener('keydown', drawer._esc);
    },
    async click(e) {
      const s = this.st; if (!s) return;
      const d = e.target.closest('[data-d]'); const tab = e.target.closest('[data-tab]'); const gall = e.target.closest('[data-gall]'); const gh = e.target.closest('[data-g]'); const row = e.target.closest('[data-k]');
      if (d) {
        const a = d.dataset.d;
        if (a === 'close') return this.close();
        if (a === 'clearsel') { s.sel.clear(); return this.render(); }
        if (a === 'saveset') {
          if (!s.sel.size) return ui.toast('Select some Pages or Instagram accounts first.');
          const name = await ui.prompt('Save target set', 'Name', '', 'e.g. Evening music set'); if (!name) return;
          const sets = data.targetSets(); const id = u.uid('ts'); sets.push({ id, name, targets: Array.from(s.sel) }); ls.set('targetSets', sets); s.setId = id; ui.toast(`Saved "${u.esc(name)}".`, 'ok'); return this.render();
        }
        if (a === 'apply') {
          const t = Array.from(s.sel);
          s.ids.forEach((id) => { const p = store.posts.get(id); if (p) { p.targets = t.slice(); store.save(p); } });
          ls.set('lastTargets', t);
          ui.toast(`Targets set for ${u.plural(s.ids.length, 'post')}: ${u.plural(t.length, 'target')}.`, 'ok');
          this.close(); return DP.app.render();
        }
      }
      if (tab) { s.tab = tab.dataset.tab; return this.render(); }
      if (gall) {
        e.stopPropagation();
        const b = this.blocks(s.tab).find((x) => x.id === gall.dataset.gall); if (!b) return;
        const keys = b.items.filter((i) => !i.dis).map((i) => i.key); const all = keys.every((k) => s.sel.has(k));
        keys.forEach((k) => (all ? s.sel.delete(k) : s.sel.add(k))); s.open.add(b.id); return this.render();
      }
      if (gh) { const id = gh.dataset.g; s.open.has(id) ? s.open.delete(id) : s.open.add(id); return this.render(); }
      if (row) { if (row.classList.contains('dis')) return; const k = row.dataset.k; s.sel.has(k) ? s.sel.delete(k) : s.sel.add(k); return this.render(); }
    },
  };

  /* =====================================================================
   * Post editor
   * ===================================================================== */
  function editPost(p) {
    delete p._rm;
    const sets = data.hashtagSets();
    const isStory = p.kind === 'story';
    const vid = DP.isVid((p.fileMeta || [])[0]);
    const thumbs = (p.thumbs && p.thumbs.length ? p.thumbs : [p.thumb]).map((t, i) => `<div style="${t ? `background-image:url(${t})` : ''}">${p.kind === 'carousel' ? `<button class="rm" data-rm="${i}" title="Remove from carousel">✕</button>` : ''}</div>`).join('');
    const m = ui.modal({
      title: 'Edit post', wide: true,
      body: `<div class="media">${thumbs}</div>
        <div class="row3"><div class="x-field"><label>Post type</label><select id="ed-kind">${kindOptions(p).map(([k, l]) => `<option value="${k}"${p.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        ${vid && !isStory ? `<div class="x-field"><label>Cover frame (seconds)</label><input type="number" id="ed-thumb" min="0" step="0.5" value="${u.esc(p.thumbOffset)}" placeholder="auto"></div>` : ''}</div>
        <div class="x-field"><label>Caption <span class="cnt2" id="ed-cc"></span></label><textarea id="ed-cap"${isStory ? ' disabled placeholder="Stories are posted without a caption"' : ' placeholder="Write a caption…"'}>${u.esc(p.caption)}</textarea>
          <div><button class="x-btn x-btn--sm" id="ed-ai"${isStory ? ' disabled' : ''}>✦ Write with AI</button></div></div>
        <div class="x-field"><label>Hashtags <span class="cnt2" id="ed-hc"></span></label><input type="text" id="ed-tags" value="${u.esc(p.hashtags)}" placeholder="#lofi #music"${isStory ? ' disabled' : ''}>
          ${sets.length && !isStory ? `<div class="hchips">${sets.map((s) => `<span class="x-chip x-chip--ai" data-hs="${s.id}">+ ${u.esc(s.name)}</span>`).join('')}</div>` : ''}</div>
        ${isStory ? '' : `<label class="x-switch"><input type="checkbox" id="ed-fc"${p.firstComment ? ' checked' : ''}><span class="x-track"></span>Put hashtags in the first comment (instead of the caption)</label>`}
        ${p.kind === 'reel' ? `<label class="x-switch"><input type="checkbox" id="ed-stf"${p.shareToFeed !== false ? ' checked' : ''}><span class="x-track"></span>Instagram: also show the Reel in the profile grid (share to feed)</label>` : ''}
        <p class="hint" style="margin-top:6px">Instagram: max 2,200 characters and 30 hashtags. Facebook Reels: up to 90 seconds, vertical.</p>`,
      actions: [{ label: 'Cancel' }, {
        label: 'Save', cls: 'x-btn--grad', onClick: (el) => {
          p.kind = $('#ed-kind', el).value; p.kindAuto = false;
          if (!isStory) { p.caption = $('#ed-cap', el).value; p.hashtags = engine.normTags($('#ed-tags', el).value); const fc = $('#ed-fc', el); if (fc) p.firstComment = fc.checked; }
          if (p.kind === 'story') p.firstComment = false;
          const th = $('#ed-thumb', el); if (th) p.thumbOffset = th.value;
          const stf = $('#ed-stf', el); if (stf) p.shareToFeed = stf.checked;
          if (p._rm && p._rm.length) { const keep = (i) => !p._rm.includes(i); p.files = p.files.filter((_, i) => keep(i)); p.fileMeta = p.fileMeta.filter((_, i) => keep(i)); p.thumbs = (p.thumbs || []).filter((_, i) => keep(i)); p.thumb = p.thumbs[0] || p.thumb; if (p.files.length === 1) p.kind = 'photo'; }
          delete p._rm; p.aiCaption = false;
          store.save(p); DP.app.render();
        },
      }],
      onOpen(el) {
        const cnt = () => { const c = $('#ed-cap', el).value; const t = engine.normTags($('#ed-tags', el).value); $('#ed-cc', el).textContent = (c.length + (t && !($('#ed-fc', el) || {}).checked ? t.length + 2 : 0)) + ' / 2200'; $('#ed-hc', el).textContent = ((t.match(/#/g) || []).length) + ' / 30'; };
        el.addEventListener('input', cnt); el.addEventListener('change', cnt); cnt();
        el.addEventListener('click', async (e) => {
          const hs = e.target.closest('[data-hs]'); if (hs) { const s = sets.find((x) => x.id === hs.dataset.hs); $('#ed-tags', el).value = engine.normTags($('#ed-tags', el).value + ' ' + s.tags); cnt(); }
          const rm = e.target.closest('[data-rm]'); if (rm) { p._rm = (p._rm || []).concat(+rm.dataset.rm); rm.parentElement.style.opacity = '.25'; }
          if (e.target.id === 'ed-ai') {
            const b = e.target; b.disabled = true; b.innerHTML = '<span class="x-spin"></span> Writing…';
            try { const r = await DP.ai.caption({ fileName: p.title, kind: $('#ed-kind', el).value, lang: DP.batchCfg().lang, current: $('#ed-cap', el).value }); $('#ed-cap', el).value = r.caption; $('#ed-tags', el).value = engine.normTags($('#ed-tags', el).value + ' ' + r.hashtags); cnt(); }
            catch (err) { ui.toast('AI: ' + u.esc(err.message), 'error'); }
            finally { b.disabled = false; b.textContent = '✦ Write with AI'; }
          }
        });
      },
    });
    return m;
  }

  DP.app.views.bulk = { render };
  DP.bulk = { drawer, editPost, sel, mergeCarousel, splitCarousel };
})();
