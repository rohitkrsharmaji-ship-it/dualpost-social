/* DualPost Social · Web: Calendar, Queue, Accounts, Hashtag sets, History, Settings. */
(function () {
  'use strict';
  const DP = window.DP;
  const { u, ls, engine, meta, ui, store, data, $, $$ } = DP;
  const tz = u.tzShort();
  const KCLS = { reel: 'reel', video: 'feed', photo: 'feed', story: 'story', carousel: 'car' };
  const KCHIP = { reel: 'reel', video: 'feed', photo: 'feed', story: 'story', carousel: 'car' };
  const KLABEL = { reel: 'Reel', video: 'Feed', photo: 'Feed', story: 'Story', carousel: 'Carousel' };
  const cleanTitle = (p) => String(p.title || 'Post').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ');
  const scheduledPosts = () => store.all().filter((p) => !['batch', 'draft'].includes(p.status) && p.when);
  const has = (p, k) => (p.targets || []).some((t) => t.startsWith(k + ':'));
  const results = (p) => Object.values(p.results || {});

  /* =====================================================================
   * Shared post actions
   * ===================================================================== */
  const actions = {
    async reschedule(p, when) {
      if (when < Date.now() + 60000) { ui.toast('Pick a time in the future.', 'error'); return false; }
      const now = Date.now(); const errs = [];
      const onMeta = results(p).filter((r) => r.status === 'scheduled' && r.when > now);
      let pub = null;
      if (onMeta.length) { if (!(await meta.ensureFresh())) { ui.toast('Sign in to Facebook again to move posts that are already on Meta.', 'error'); return false; } pub = engine.createPublisher(DP.publisherDeps()); }
      for (const r of results(p)) {
        if (r.status === 'waiting' || r.status === 'retry') {
          r.when = when;
          if (r.platform === 'fb' && engine.nativeOK(p, when, now)) { r.mode = 'native'; r.at = now; } else { r.mode = 'page'; r.at = when; }
        } else if (r.status === 'scheduled' && r.when > now) {
          const acc = meta.lookup(r.key);
          try {
            if (!acc) throw new Error('Page not connected');
            if (!engine.nativeOK(p, when, now)) throw new Error('Meta only schedules 10 minutes to 30 days ahead');
            await pub.updateSchedule(acc.page, r, when); r.when = when; r.at = when;
            if (r.commentPending) r.commentAt = when + 3 * 60000;
          } catch (e) { errs.push(meta.targetInfo(r.key).name + ': ' + e.message); }
        }
      }
      p.when = when; p.status = engine.summarize(p, now); store.save(p); DP.runner.kick(); DP.app.render();
      if (errs.length) ui.toast('Moved, but not everywhere: ' + u.esc(errs.join('; ')), 'error');
      else ui.toast(`Moved to ${u.esc(u.fullDate(when))}.`, 'ok');
      return true;
    },
    publishNow(p) {
      const now = Date.now(); let n = 0;
      results(p).forEach((r) => { if (r.status === 'waiting' || r.status === 'retry') { r.mode = 'page'; r.at = now; r.when = now; n++; } });
      p.paused = false; p.status = engine.summarize(p, now); store.save(p); DP.runner.kick(); DP.app.render();
      ui.toast(n ? `Publishing ${u.plural(n, 'target')} now…` : 'Nothing left to publish here (Facebook posts already on Meta keep their time).');
    },
    pause(p) { p.paused = true; p.status = 'paused'; store.save(p); DP.app.render(); const onMeta = results(p).filter((r) => r.status === 'scheduled' && r.when > Date.now()).length; ui.toast(onMeta ? `Paused. ${u.plural(onMeta, 'Facebook post')} already on Meta will still publish; delete the post to cancel ${onMeta === 1 ? 'it' : 'them'}.` : 'Paused.'); },
    resume(p) { p.paused = false; const now = Date.now(); results(p).forEach((r) => { if ((r.status === 'waiting' || r.status === 'retry') && r.at < now) r.at = now; }); p.status = engine.summarize(p, now); store.save(p); DP.runner.kick(); DP.app.render(); },
    retry(p) {
      const now = Date.now(); let n = 0;
      if (p.filesRemoved || !(p.files || []).length) { ui.toast('The media for this post is no longer stored. Add the file again in Bulk Post.', 'error'); return; }
      results(p).forEach((r) => { if (r.status === 'failed') { r.status = 'waiting'; r.attempts = 0; r.error = null; r.mode = 'page'; r.at = Math.max(now, r.when > now ? r.when : now); n++; } });
      p.paused = false; p.status = engine.summarize(p, now); store.save(p); DP.runner.kick(); DP.app.render(); ui.toast(`Retrying ${u.plural(n, 'target')}.`);
    },
    async remove(p) {
      const onMeta = results(p).filter((r) => r.status === 'scheduled' && r.when > Date.now());
      const ok = await ui.confirm('Delete this post?', onMeta.length ? `It is removed from DualPost and the ${u.plural(onMeta.length, 'scheduled Facebook post')} on Meta ${onMeta.length === 1 ? 'is' : 'are'} cancelled.` : 'It is removed from the queue. Anything already published stays online.', 'Delete', true);
      if (!ok) return;
      const errs = [];
      if (onMeta.length) {
        if (!(await meta.ensureFresh())) { if (!(await ui.confirm('Not signed in', 'Could not reach Facebook to cancel the scheduled posts. Remove it from DualPost anyway? (They will still publish.)', 'Remove anyway', true))) return; }
        else {
          const pub = engine.createPublisher(DP.publisherDeps());
          for (const r of onMeta) { const acc = meta.lookup(r.key); try { if (!acc) throw new Error('Page not connected'); await pub.deleteObject(acc.page.token, r.postId || r.objectId); } catch (e) { errs.push(meta.targetInfo(r.key).name + ': ' + e.message); } }
        }
      }
      await store.remove(p); DP.app.render();
      ui.toast(errs.length ? 'Deleted here, but Facebook said: ' + u.esc(errs.join('; ')) : 'Deleted.', errs.length ? 'error' : 'ok');
    },
  };

  /* =====================================================================
   * Calendar
   * ===================================================================== */
  const cal = { view: 'week', anchor: Date.now(), fb: true, ig: true, group: '', scrolled: false };
  function evHtml(p, extra = '') {
    const done = p.status === 'done' || (results(p).length && results(p).every((r) => r.status === 'done'));
    const failed = results(p).some((r) => r.status === 'failed');
    const native = results(p).some((r) => r.status === 'scheduled');
    const movable = !done && results(p).some((r) => r.status === 'waiting' || r.status === 'retry' || (r.status === 'scheduled' && r.when > Date.now()));
    const ics = (has(p, 'fb') ? ui.fb() : '') + (has(p, 'ig') ? ui.ig() : '');
    return `<div class="ev ${KCLS[p.kind] || 'feed'}${done ? ' done' : ''}${failed ? ' failed' : ''}${native ? ' native' : ''} ${extra}" data-ev="${p.id}"${movable ? ' draggable="true"' : ''} title="${u.esc(cleanTitle(p))}"><div class="t">${u.time(p.when)}<span class="tc tc--${KCHIP[p.kind] || 'feed'}">${KLABEL[p.kind] || 'Feed'}</span></div><div class="nm"><b>${u.esc(cleanTitle(p))}</b><span class="ics">${ics}</span></div></div>`;
  }
  function filtered(list) {
    const g = cal.group ? data.groups().find((x) => x.id === cal.group) : null;
    const gKeys = g ? new Set((g.members || []).flatMap((pid) => { const pg = meta.S.pages.find((x) => x.id === pid); return ['fb:' + pid].concat(pg && pg.ig ? ['ig:' + pg.ig.id] : []); })) : null;
    return list.filter((p) => ((cal.fb && has(p, 'fb')) || (cal.ig && has(p, 'ig'))) && (!gKeys || (p.targets || []).some((k) => gKeys.has(k))));
  }
  function renderCalendar(el, screenChange) {
    if (!el._wired) wireCalendar(el);
    const all = scheduledPosts();
    const view = cal.view;
    let start, days, slot, rowsN;
    if (view === 'day') { start = u.startOfDay(cal.anchor); days = 1; slot = 1; rowsN = 24; }
    else { start = u.startOfWeek(cal.anchor); days = 7; slot = 2; rowsN = 12; }
    const end = view === 'month' ? 0 : u.addDays(start, days);
    const inRange = view === 'month' ? [] : all.filter((p) => p.when >= start && p.when < end);
    const vis = filtered(inRange);
    const fbN = inRange.filter((p) => has(p, 'fb')).length, igN = inRange.filter((p) => has(p, 'ig')).length;
    const today = u.startOfDay(Date.now());
    let title, count, grid;
    if (view === 'month') {
      const d0 = new Date(cal.anchor); const mStart = new Date(d0.getFullYear(), d0.getMonth(), 1).getTime(); const mEnd = new Date(d0.getFullYear(), d0.getMonth() + 1, 1).getTime();
      const gStart = u.startOfWeek(mStart); const weeks = Math.ceil((u.startOfDay(mEnd - 1) - gStart) / 86400000 / 7 + 0.01) || 5;
      const mList = filtered(all.filter((p) => p.when >= gStart && p.when < u.addDays(gStart, weeks * 7)));
      title = new Date(mStart).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); count = mList.filter((p) => p.when >= mStart && p.when < mEnd).length;
      let cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="mdh">${d}</div>`).join('');
      for (let i = 0; i < weeks * 7; i++) {
        const ds = u.addDays(gStart, i); const de = u.addDays(ds, 1); const evs = mList.filter((p) => p.when >= ds && p.when < de).sort((a, b) => a.when - b.when);
        cells += `<div class="mc${ds < mStart || ds >= mEnd ? ' out' : ''}${ds === today ? ' td' : ''}" data-day="${ds}"><b>${new Date(ds).getDate()}</b>${evs.slice(0, 4).map((p) => `<span class="mev ${p.kind}" data-ev="${p.id}">${u.time(p.when)} ${u.esc(cleanTitle(p))}</span>`).join('')}${evs.length > 4 ? `<span class="mo" data-day="${ds}">+${evs.length - 4} more</span>` : ''}</div>`;
      }
      grid = `<div class="x-card month" style="grid-template-rows:24px repeat(${weeks},minmax(96px,1fr))">${cells}</div>`;
    } else {
      const s0 = new Date(start), s1 = new Date(end - 1);
      title = days === 1 ? s0.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : (s0.getMonth() === s1.getMonth() ? `${s0.getDate()} – ${s1.getDate()} ${s1.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}` : `${s0.getDate()} ${s0.toLocaleDateString('en-GB', { month: 'short' })} – ${s1.getDate()} ${s1.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`);
      count = inRange.length;
      let cells = '<div class="dh0"></div>';
      for (let d = 0; d < days; d++) { const ds = u.addDays(start, d); const dt = new Date(ds); cells += `<div class="dh2${ds === today ? ' today' : ''}">${dt.toLocaleDateString('en-US', { weekday: 'short' })}<b>${dt.getDate()} ${dt.toLocaleDateString('en-GB', { month: 'short' })}</b></div>`; }
      for (let r = 0; r < rowsN; r++) {
        const h = r * slot;
        cells += `<div class="tm">${new Date(2020, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric' })}</div>`;
        for (let d = 0; d < days; d++) {
          const cs = u.addDays(start, d) + h * 3600000; const ce = cs + slot * 3600000;
          const evs = vis.filter((p) => p.when >= cs && p.when < ce).sort((a, b) => a.when - b.when);
          const maxShow = days === 1 ? 6 : 1;
          cells += `<div class="cc${u.addDays(start, d) === today ? ' td' : ''}" data-cs="${cs}" data-slot="${slot}">${evs.slice(0, maxShow).map((p) => evHtml(p)).join('')}${evs.length > maxShow ? `<span class="mo" data-dayview="${u.addDays(start, d)}">+${evs.length - maxShow} more</span>` : ''}</div>`;
        }
      }
      grid = `<div class="calwrap" id="calwrap"><div class="x-card cal" style="--rows:${rowsN};grid-template-columns:58px repeat(${days},minmax(0,1fr))">${cells}</div></div>`;
    }
    const pend = DP.runner.pendingInTab(24);
    const groups = data.groups();
    const sw = $('#calwrap', el); const keepScroll = sw ? sw.scrollTop : null;
    el.innerHTML = `
      <div class="x-head"><div><h2>Calendar</h2><p>Every scheduled post across your Facebook Pages and Instagram accounts. Drag a post to reschedule it.</p></div>
        <div class="x-right"><button class="x-btn" data-c="export">⇩ Export</button><button class="x-btn x-btn--grad" data-go="bulk">⇶ New bulk post</button></div></div>
      <div class="ctl"><div class="nv"><button data-c="prev" title="Previous">‹</button><button data-c="next" title="Next">›</button></div><button class="x-btn x-btn--sm" data-c="today">Today</button><span class="wk">${u.esc(title)}</span><span class="x-tiny">· ${u.plural(count, 'post')} ${view === 'month' ? 'this month' : view === 'day' ? 'this day' : 'this week'}</span>
        <span class="seg">${['day', 'week', 'month'].map((v) => `<button data-view="${v}" class="${view === v ? 'on v' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</span>
        <span class="m-fchip${cal.fb ? ' on' : ''}" data-c="fb">${ui.fb()}Facebook <em>${fbN}</em></span><span class="m-fchip${cal.ig ? ' on' : ''}" data-c="ig">${ui.ig()}Instagram <em>${igN}</em></span>
        <label class="fld"><select id="cal-group"><option value="">All groups</option>${groups.map((g) => `<option value="${g.id}"${cal.group === g.id ? ' selected' : ''}>${u.esc(g.name)}</option>`).join('')}</select><span class="car">▾</span></label></div>
      ${grid}
      <div class="x-card cal-lg">
        <span class="it"><span class="sw" style="background:#ff5fa8"></span>Reel</span><span class="it"><span class="sw" style="background:#3fd1a8"></span>Feed</span><span class="it"><span class="sw" style="background:#ffb020"></span>Carousel</span><span class="it"><span class="sw" style="background:#b07cff"></span>Story</span>
        <span class="sp"></span><span class="it"><span style="color:#39d98a">✓</span>Published</span>
        ${pend ? `<span class="kw"><span class="m-dot m-dot--amber"></span><b>Keep this tab open:</b> ${u.plural(pend, 'publish', 'publishes')} ${pend === 1 ? 'is' : 'are'} due in the next 24 hours.</span>` : '<span class="kw ok">Facebook posts scheduled on Meta publish even when this tab is closed.</span>'}
      </div>`;
    const w = $('#calwrap', el);
    if (w) {
      if (keepScroll != null && !screenChange) w.scrollTop = keepScroll;
      else { const tm = $$('.tm', w)[8 / slot]; if (tm) w.scrollTop = Math.max(0, tm.offsetTop - 42); }
    }
  }
  function slotLabel(cs) { return new Date(cs).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + u.time(cs); }
  function dropTime(p, cell) {
    const cs = +cell.dataset.cs; const slot = +cell.dataset.slot;
    const d = new Date(p.when); const off = ((d.getHours() % slot) * 60 + d.getMinutes()) * 60000;
    return cs + off;
  }
  function wireCalendar(el) {
    el._wired = true;
    el.addEventListener('click', (e) => {
      const c = e.target.closest('[data-c]'); const v = e.target.closest('[data-view]'); const ev = e.target.closest('[data-ev]'); const dv = e.target.closest('[data-dayview]'); const md = e.target.closest('.mo[data-day]');
      if (v) { cal.view = v.dataset.view; return DP.app.render(); }
      if (dv || md) { cal.view = 'day'; cal.anchor = +(dv ? dv.dataset.dayview : md.dataset.day); return DP.app.render(); }
      if (ev) return popover(store.posts.get(ev.dataset.ev), ev);
      if (!c) return;
      const a = c.dataset.c;
      const step = cal.view === 'day' ? 1 : cal.view === 'week' ? 7 : 0;
      if (a === 'prev' || a === 'next') { if (step) cal.anchor = u.addDays(cal.anchor, a === 'prev' ? -step : step); else { const d = new Date(cal.anchor); d.setMonth(d.getMonth() + (a === 'prev' ? -1 : 1)); cal.anchor = d.getTime(); } return DP.app.render(); }
      if (a === 'today') { cal.anchor = Date.now(); return DP.app.render(); }
      if (a === 'fb' || a === 'ig') { cal[a] = !cal[a]; if (!cal.fb && !cal.ig) cal[a === 'fb' ? 'ig' : 'fb'] = true; return DP.app.render(); }
      if (a === 'export') return exportCsv();
    });
    el.addEventListener('change', (e) => { if (e.target.id === 'cal-group') { cal.group = e.target.value; DP.app.render(); } });
    let dragId = null;
    el.addEventListener('dragstart', (e) => { const ev = e.target.closest('.ev[draggable]'); if (!ev) return; dragId = ev.dataset.ev; closePop(); e.dataTransfer.setData('text/plain', dragId); e.dataTransfer.effectAllowed = 'move'; setTimeout(() => ev.classList.add('drag-src'), 0); ev.style.opacity = '.45'; });
    el.addEventListener('dragover', (e) => {
      if (!dragId) return; const cc = e.target.closest('.cc[data-cs]'); if (!cc) return; e.preventDefault();
      if (!cc.classList.contains('over')) {
        $$('.cc.over', el).forEach((x) => { x.classList.remove('over'); const g = $('.ghost', x); if (g) g.remove(); });
        cc.classList.add('over'); const p = store.posts.get(dragId);
        const t = dropTime(p, cc); const g = document.createElement('div'); g.className = 'ghost'; g.textContent = (t < Date.now() + 60000 ? 'In the past' : 'Drop here · ' + u.time(t)); cc.appendChild(g);
      }
    });
    el.addEventListener('drop', async (e) => {
      if (!dragId) return; e.preventDefault(); const cc = e.target.closest('.cc[data-cs]'); const p = store.posts.get(dragId); dragId = null;
      $$('.cc.over', el).forEach((x) => x.classList.remove('over'));
      if (cc && p) { const t = dropTime(p, cc); if (t !== p.when) await actions.reschedule(p, t); else DP.app.render(); }
    });
    el.addEventListener('dragend', () => { dragId = null; DP.app.render(); });
  }
  function closePop() { const p = $('#cal-pop'); if (p) p.remove(); document.removeEventListener('mousedown', popAway); }
  function popAway(e) { const p = $('#cal-pop'); if (p && !p.contains(e.target) && !e.target.closest('[data-ev]')) closePop(); }
  function popover(p, anchor) {
    closePop(); if (!p) return;
    const rs = results(p); const now = Date.now();
    const fbR = rs.filter((r) => r.platform === 'fb'); const igR = rs.filter((r) => r.platform === 'ig');
    const names = (list) => list.map((r) => u.esc(meta.targetInfo(r.key).name)).join(', ');
    const box = (cls, icon, title, text) => `<div class="pr ${cls}">${icon}<div><b>${title}</b><span>${text}</span></div></div>`;
    const fbIcon = '<span class="fb" style="width:22px;height:22px;font-size:14px"></span>'; const igIcon = '<span class="ig lg" style="width:22px;height:22px"></span>';
    let html = '';
    const group = (list, plat) => {
      if (!list.length) return '';
      const ic = plat === 'fb' ? fbIcon : igIcon; const P = plat === 'fb' ? 'Facebook' : 'Instagram';
      const unit = (n) => (plat === 'fb' ? u.plural(n, 'Page') : u.plural(n, 'account'));
      const done = list.filter((r) => r.status === 'done'); const failed = list.filter((r) => r.status === 'failed'); const meta2 = list.filter((r) => r.status === 'scheduled');
      const waiting = list.filter((r) => ['waiting', 'retry', 'running'].includes(r.status));
      let h = '';
      if (done.length) h += box('ok', ic, `${P}: published`, done.map((r) => (r.url ? `<a href="${u.esc(r.url)}" target="_blank" rel="noopener" style="color:#9fe8c2">${u.esc(meta.targetInfo(r.key).name)}</a>` : u.esc(meta.targetInfo(r.key).name))).join(', '));
      if (meta2.length) h += box('ok', ic, `${P}: scheduled on Meta servers`, `${unit(meta2.length)} publish at ${u.time(meta2[0].when)} even if this tab is closed.${meta2.some((r) => r.commentPending) ? ' The first comment is added from this tab after publishing.' : ''}`);
      if (waiting.length) h += box('wa', ic, `${P}: app must stay open`, `${names(waiting)} publish${waiting.length === 1 ? 'es' : ''} from this tab at ${u.time(waiting[0].when || p.when)}. Keep DualPost Social open.${waiting.some((r) => r.note) ? ' ' + u.esc(waiting.find((r) => r.note).note) : ''}`);
      if (failed.length) h += box('bad', ic, `${P}: failed`, failed.map((r) => `${u.esc(meta.targetInfo(r.key).name)}: ${u.esc(r.error || 'error')}`).join('<br>'));
      return h;
    };
    html += group(fbR, 'fb') + group(igR, 'ig');
    const fbn = fbR.length, ign = igR.length;
    const canNow = rs.some((r) => r.status === 'waiting' || r.status === 'retry');
    const pop = document.createElement('div'); pop.className = 'pop'; pop.id = 'cal-pop';
    pop.innerHTML = `<h4>${ui.kindChip(p.kind)}${u.esc(cleanTitle(p))}</h4><p class="sub">${u.esc(new Date(p.when).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))} · ${u.time(p.when)} ${u.esc(tz)} · ${[fbn ? u.plural(fbn, 'Page') : '', ign ? ign + ' Instagram' : ''].filter(Boolean).join(' + ')}</p>${html}
      <div class="pa"><button class="x-btn x-btn--sm" data-pa="queue">Open in Queue</button>${canNow ? '<button class="x-btn x-btn--sm" data-pa="now">Publish now</button>' : ''}${rs.some((r) => r.status === 'failed') ? '<button class="x-btn x-btn--sm" data-pa="retry">Retry failed</button>' : ''}${p.status !== 'done' ? '<button class="x-btn x-btn--sm x-btn--danger" data-pa="del">Delete</button>' : ''}</div>`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect(); const w = pop.offsetWidth, h = pop.offsetHeight;
    let x = r.left - w - 12; if (x < 8) x = r.right + 12; if (x + w > innerWidth - 8) x = innerWidth - w - 8;
    let y = r.top - 30; if (y + h > innerHeight - 8) y = innerHeight - h - 8; if (y < 52) y = 52;
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pa]'); if (!b) return; closePop();
      if (b.dataset.pa === 'queue') DP.app.go('queue');
      if (b.dataset.pa === 'now') actions.publishNow(p);
      if (b.dataset.pa === 'retry') actions.retry(p);
      if (b.dataset.pa === 'del') actions.remove(p);
    });
    setTimeout(() => document.addEventListener('mousedown', popAway), 0);
  }
  function exportCsv() {
    const rows = [['When', 'Type', 'Title', 'Caption', 'Hashtags', 'Target', 'Platform', 'Status', 'Link']];
    scheduledPosts().sort((a, b) => a.when - b.when).forEach((p) => results(p).forEach((r) => rows.push([new Date(r.when || p.when).toISOString(), p.kind, cleanTitle(p), p.caption || '', p.hashtags || '', meta.targetInfo(r.key).name, r.platform === 'fb' ? 'Facebook' : 'Instagram', r.status, r.url || ''])));
    u.download('dualpost-social-schedule.csv', rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n'), 'text/csv');
  }

  /* =====================================================================
   * Queue
   * ===================================================================== */
  const q = { tab: 'all' };
  function tchip(r) {
    const info = meta.targetInfo(r.key); const icon = r.platform === 'fb' ? ui.fb() : ui.ig();
    const map = { done: ['ok', 'Done'], scheduled: ['sch', 'On Meta'], failed: ['bad', 'Failed'], running: ['run', r.progress ? `${r.progress}%` : 'Working'], retry: ['wait', 'Retry ' + u.time(r.at)], waiting: ['wait', r.mode === 'native' ? 'Sending' : 'Waiting'] };
    const [c, l] = map[r.status] || ['wait', r.status];
    const name = `<span class="n">${u.esc(info.name)}</span>`;
    const inner = `${icon}${name}<span style="opacity:.75">· ${l}</span>`;
    return `<span class="tchip ${c}" title="${u.esc(r.error || r.note || '')}">${r.url ? `<a href="${u.esc(r.url)}" target="_blank" rel="noopener" style="display:inline-flex;gap:5px;align-items:center">${inner}</a>` : inner}</span>`;
  }
  /** Compact target list: grouped by platform + status, expandable to every Page/account. */
  const openRows = new Set();
  function targetSummary(p) {
    const rs = results(p);
    if (rs.length <= 4 || openRows.has(p.id)) return rs.map(tchip).join('') + (rs.length > 4 ? `<button class="tchip" data-tsum="${p.id}">Less ▴</button>` : '');
    const LBL = { done: ['ok', 'Done'], scheduled: ['sch', 'On Meta'], failed: ['bad', 'Failed'], running: ['run', 'Publishing'], retry: ['wait', 'Retrying'], waiting: ['wait', 'Waiting'] };
    const groups = new Map();
    rs.forEach((r) => { const st = r.status === 'waiting' && r.mode === 'native' ? 'waiting' : r.status; const k = r.platform + '|' + st; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    let h = '';
    groups.forEach((list, k) => {
      const [plat, st] = k.split('|'); const [c, l] = LBL[st] || ['wait', st];
      if (st === 'failed') { h += list.map(tchip).join(''); return; }
      const what = plat === 'fb' ? u.plural(list.length, 'Page') : list.length + ' Instagram';
      const pr = st === 'running' && list[0].progress ? ' ' + list[0].progress + '%' : '';
      h += `<span class="tchip ${c}" title="${u.esc(list.map((r) => meta.targetInfo(r.key).name).join(', '))}">${plat === 'fb' ? ui.fb() : ui.ig()}<span class="n">${what}</span><span style="opacity:.75">· ${l}${pr}</span></span>`;
    });
    return h + `<button class="tchip" data-tsum="${p.id}">Details ▾</button>`;
  }
  document.addEventListener('click', (e) => { const t = e.target.closest('[data-tsum]'); if (!t) return; e.stopPropagation(); const id = t.dataset.tsum; openRows.has(id) ? openRows.delete(id) : openRows.add(id); DP.app.render(); }, true);

  function queueItems() {
    return store.all().filter((p) => !['batch', 'draft'].includes(p.status) && (['queued', 'scheduled', 'publishing', 'paused'].includes(p.status) || results(p).some((r) => ['waiting', 'retry', 'running', 'failed'].includes(r.status) || r.commentPending)) && !p.failedDismissed).sort((a, b) => a.when - b.when);
  }
  function renderQueue(el) {
    if (!el._wired) {
      el._wired = true;
      el.addEventListener('click', (e) => {
        const t = e.target.closest('[data-qt]'); if (t) { q.tab = t.dataset.qt; return DP.app.render(); }
        const b = e.target.closest('[data-qa]'); if (!b) return; const p = store.posts.get(b.closest('[data-id]').dataset.id); if (!p) return;
        const a = b.dataset.qa;
        if (a === 'pause') actions.pause(p); if (a === 'resume') actions.resume(p); if (a === 'now') actions.publishNow(p); if (a === 'retry') actions.retry(p); if (a === 'del') actions.remove(p);
        if (a === 'dismiss') { p.failedDismissed = true; store.save(p); DP.app.render(); }
        if (a === 'login') meta.login().catch((err) => ui.toast(u.esc(err.message), 'error'));
      });
      el.addEventListener('click', (e) => { if (e.target.closest('[data-qlogin]')) meta.login().then(() => DP.runner.kick()).catch((err) => ui.toast(u.esc(err.message), 'error')); });
    }
    const all = queueItems();
    const cat = {
      all: all,
      tab: all.filter((p) => results(p).some((r) => (r.status === 'waiting' || r.status === 'retry') && r.mode === 'page')),
      meta: all.filter((p) => results(p).some((r) => r.status === 'scheduled')),
      failed: all.filter((p) => results(p).some((r) => r.status === 'failed')),
      paused: all.filter((p) => p.paused),
    };
    const list = cat[q.tab] || all;
    const pend = DP.runner.pendingInTab(24);
    const rows = list.map((p) => {
      const rs = results(p); const failed = rs.filter((r) => r.status === 'failed'); const waiting = rs.some((r) => r.status === 'waiting' || r.status === 'retry');
      const running = rs.some((r) => r.status === 'running');
      const st = p.paused ? '<span class="x-chip x-chip--warn"><i></i>Paused</span>' : running ? '<span class="x-chip x-chip--run"><span class="x-spin" style="width:10px;height:10px;border-width:1.5px"></span>Publishing</span>' : failed.length && !waiting ? `<span class="x-chip x-chip--bad"><i></i>${failed.length === rs.length ? 'Failed' : 'Partly failed'}</span>` : waiting ? '<span class="x-chip"><i></i>Queued</span>' : '<span class="x-chip x-chip--fb"><i></i>On Meta</span>';
      return `<div class="qrow" data-id="${p.id}"><span class="th">${p.thumb ? `<img src="${p.thumb}" alt="">` : ''}</span>
        <div style="min-width:0"><b title="${u.esc(p.title)}">${u.esc(cleanTitle(p))}</b><div class="sub">${ui.kindChip(p.kind, p.kind === 'carousel' ? (p.fileMeta || []).length : 0)}<span>${u.plural(rs.length, 'target')}</span>${p.caption ? `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px">· ${u.esc(p.caption)}</span>` : ''}</div>${failed.length ? `<div class="err" title="${u.esc(failed[0].error || '')}">⚠ ${u.esc(failed[0].error || 'Failed')}</div>` : ''}</div>
        <div class="tl">${targetSummary(p)}</div>
        <div class="when"><b>${u.esc(u.when(p.when))}</b><span>${st}</span></div>
        <div class="acts">${waiting ? (p.paused ? '<button class="x-btn x-btn--sm" data-qa="resume">▶ Resume</button>' : '<button class="x-btn x-btn--sm" data-qa="pause">❚❚ Pause</button>') + '<button class="x-btn x-btn--sm" data-qa="now">Publish now</button>' : ''}${failed.length ? '<button class="x-btn x-btn--sm" data-qa="retry">↻ Retry</button>' : ''}${failed.length && !waiting && !running ? '<button class="x-btn x-btn--sm" data-qa="dismiss" title="Hide from Queue (stays in History)">Hide</button>' : ''}<button class="x-btn x-btn--sm x-btn--danger" data-qa="del" title="Delete">✕</button></div></div>`;
    }).join('');
    const T = (id, l) => `<button class="m-fchip${q.tab === id ? ' on' : ''}" data-qt="${id}">${l} <em>${cat[id].length}</em></button>`;
    el.innerHTML = `<div class="x-head"><div><h2>Queue</h2><p>Posts waiting to publish. Facebook posts scheduled on Meta publish by themselves; Instagram and anything marked “Waiting” publish from this tab.</p></div>
      <div class="x-right"><button class="x-btn" data-go="calendar">▦ Calendar</button><button class="x-btn x-btn--grad" data-go="bulk">⇶ New bulk post</button></div></div>
      ${DP.runner.signedOutWaiting ? `<div class="x-card" style="display:flex;align-items:center;gap:12px;margin-bottom:12px;border-color:#5a3418;background:#2e1c12"><span class="m-dot m-dot--amber"></span><span style="color:#ffd2a8"><b style="color:#ffb470">Facebook sign-in needed.</b> ${u.plural(DP.runner.signedOutWaiting, 'post is', 'posts are')} due but your session expired.</span><button class="x-btn x-btn--fbb" data-qlogin="1" style="margin-left:auto">${ui.fb()} Sign in again</button></div>` : ''}
      ${pend ? `<div class="x-card" style="display:flex;align-items:center;gap:10px;margin-bottom:12px;padding:10px 14px"><span class="m-dot m-dot--amber"></span><span class="x-muted"><b style="color:#ffb470">Keep this tab open:</b> ${u.plural(pend, 'publish', 'publishes')} ${pend === 1 ? 'is' : 'are'} due in the next 24 hours. Closing the tab pauses them until you open DualPost Social again.</span></div>` : ''}
      <div class="qtabs">${T('all', 'All')}${T('tab', 'Waiting in this tab')}${T('meta', 'On Meta')}${T('failed', 'Failed')}${T('paused', 'Paused')}</div>
      <div class="qlist">${rows || `<div class="x-card x-empty">${q.tab === 'failed' ? 'No failed posts. 🎉' : 'Nothing in the queue. Schedule posts from Bulk Post.'}</div>`}</div>`;
  }

  /* =====================================================================
   * Accounts
   * ===================================================================== */
  const acc = { q: '', filter: 'all' };
  function renderAccounts(el) {
    if (!el._wired) wireAccounts(el);
    const S = meta.S; const groups = data.groups(); const favs = data.favs();
    let pages = S.pages.slice();
    const counts = { all: pages.length, fav: pages.filter((p) => favs.has(p.id)).length, ig: pages.filter((p) => p.ig).length, warn: pages.filter((p) => p.missing || p.canPost === false).length };
    if (acc.filter === 'fav') pages = pages.filter((p) => favs.has(p.id));
    else if (acc.filter === 'ig') pages = pages.filter((p) => p.ig);
    else if (acc.filter === 'warn') pages = pages.filter((p) => p.missing || p.canPost === false);
    else if (acc.filter.startsWith('g:')) { const g = groups.find((x) => x.id === acc.filter.slice(2)); pages = g ? pages.filter((p) => (g.members || []).includes(p.id)) : pages; }
    if (acc.q) { const qq = acc.q.toLowerCase(); pages = pages.filter((p) => p.name.toLowerCase().includes(qq) || (p.ig && p.ig.username.toLowerCase().includes(qq)) || (p.category || '').toLowerCase().includes(qq)); }
    pages.sort((a, b) => (favs.has(b.id) - favs.has(a.id)) || a.name.localeCompare(b.name));
    const missingScopes = meta.missingScopes();
    const st = S.status;
    const activeG = acc.filter.startsWith('g:') ? groups.find((g) => g.id === acc.filter.slice(2)) : null;
    let top = '';
    if (st === 'no-app') top = `<div class="x-card setup" style="grid-template-columns:1fr auto;align-items:center"><div><h3>${ui.fb('lg')}${ui.ig('lg')} Add your Facebook App ID first</h3><p class="x-muted" style="margin-top:4px">Create a Meta app (type Business) with Facebook Login for Business + Instagram, then paste its App ID. Steps are on Bulk Post and in the README.</p></div><div class="side"><div class="row2"><input type="text" id="ac-appid" placeholder="App ID"><button class="x-btn x-btn--grad" data-a="saveapp">Save</button></div><span class="alt"><a data-a="demo">Try demo mode</a></span></div></div>`;
    else if (st === 'signed-out' || st === 'error') top = `<div class="x-card setup" style="grid-template-columns:1fr auto;align-items:center"><div><h3>${ui.fb('lg')} ${S.pages.length ? 'Reconnect Facebook' : 'Connect Facebook'}</h3><p class="x-muted" style="margin-top:4px">${S.error ? u.esc(S.error) : 'Sign in on Facebook\'s own page. Your password is never seen by this app; access tokens stay in this tab\'s memory only.'}</p></div><div class="side"><button class="x-btn x-btn--fbb" data-a="login" style="min-height:42px;padding:0 20px">${ui.fb()} Continue with Facebook</button></div></div>`;
    const rows = pages.map((p) => {
      const g = data.groupOf(p.id);
      const status = p.missing ? '<span class="x-chip x-chip--warn"><i></i>Needs reconnect</span>' : st !== 'demo' && !meta.pageReady(p) ? `<span class="x-chip x-chip--warn" title="Log in again with ${u.esc(p.ownerName || 'its Facebook account')}"><i></i>Login needed</span>` : p.canPost === false ? '<span class="x-chip x-chip--bad" title="Your role on this Page cannot create posts"><i></i>No post permission</span>' : '<span class="x-chip x-chip--ok"><i></i>Can post</span>';
      const igq = p.ig ? DP.igUsage(p.ig.id) : null;
      return `<tr data-id="${p.id}"><td style="width:36px"><button class="star${favs.has(p.id) ? ' on' : ''}" data-a="fav" title="Favourite">★</button></td>
        <td><div class="nm">${ui.av(p.name, p.picture, 32)}<div><b>${u.esc(p.name)}</b><span>${u.esc(p.category || 'Facebook Page')} · ${u.fmtK(p.followers)} followers${p.ownerName && (S.profiles || []).length > 1 ? ' · via ' + u.esc(p.ownerName) : ''}</span></div></div></td>
        <td>${p.ig ? `<div class="igcell">${ui.av(p.ig.username, p.ig.picture, 24)}<div><b style="font:var(--type-label);font-size:13px">@${u.esc(p.ig.username)}</b><div class="x-tiny">${u.fmtK(p.ig.followers)} followers · ${igq.used}/${igq.total} posts in 24 h</div></div></div>` : '<span class="x-tiny">Not linked</span>'}</td>
        <td><select data-a="group"><option value="">No group</option>${groups.map((x) => `<option value="${x.id}"${g && g.id === x.id ? ' selected' : ''}>${u.esc(x.name)}</option>`).join('')}</select></td>
        <td>${status}</td>
        <td style="text-align:right;white-space:nowrap">${p.missing ? '<button class="x-btn x-btn--sm" data-a="login">Reconnect</button> <button class="x-btn x-btn--sm x-btn--danger" data-a="forget">Remove</button>' : `<a class="x-btn x-btn--sm" href="https://www.facebook.com/${u.esc(p.id)}" target="_blank" rel="noopener">Open ↗</a>`}</td></tr>`;
    }).join('');
    const chip = (id, label, n, extra = '') => `<button class="m-fchip${acc.filter === id ? ' on' : ''}" data-f="${id}">${extra}${label} <em>${n}</em></button>`;
    el.innerHTML = `<div class="x-head"><div><h2>Accounts</h2><p>Your Facebook Pages and the Instagram professional accounts linked to them. Group them to pick many at once.</p></div>
      <div class="x-right">${st === 'connected' || st === 'demo' ? `<button class="x-btn" data-a="sync">↻ Refresh</button><button class="x-btn" data-a="rerequest">Reconnect / add Pages</button><button class="x-btn x-btn--danger" data-a="logout">Disconnect</button>` : ''}</div></div>
      ${top}
      ${S.user && (st === 'connected' || st === 'demo') ? `<div class="x-tiny" style="margin-bottom:10px">Signed in as <b style="color:#e5e5ea">${u.esc(S.user.name)}</b>${S.lastSync ? ' · synced ' + u.esc(u.when(S.lastSync)) : ''}${st === 'demo' ? ' · <span style="color:#c4b5ff">demo data, nothing is posted</span>' : ''}</div>` : ''}
      ${st !== 'demo' && (S.profiles || []).length ? `<div class="x-card prof"><div class="ph"><b>Facebook accounts</b><span class="x-tiny">${u.plural(S.profiles.length, 'account')} · Pages from all of them show below and in Bulk Post</span><button class="x-btn x-btn--sm x-btn--grad" data-a="addacct" style="margin-left:auto">+ Add another Facebook account</button></div>
        <div class="pl">${S.profiles.map((pr) => { const pg = S.pages.filter((p) => p.owner === pr.id); const ready = pg.filter(meta.pageReady).length; const active = S.auth && S.auth.userId === pr.id; return `<div class="pi${active ? ' on' : ''}" data-pid="${u.esc(pr.id)}">${ui.av(pr.name, pr.picture, 30)}<div><b>${u.esc(pr.name)}${active ? ' <span class="x-chip x-chip--ok" style="margin-left:4px"><i></i>Active</span>' : ''}</b><span>${u.plural(pg.length, 'Page')} · ${ready === pg.length && pg.length ? 'ready to post' : ready ? ready + ' ready, ' + (pg.length - ready) + ' need login' : 'login needed'}</span></div>${!active ? '<button class="x-btn x-btn--sm" data-a="useacct">Log in</button>' : ''}<button class="x-btn x-btn--sm x-btn--danger" data-a="rmacct" title="Remove this account and its Pages from this browser">✕</button></div>`; }).join('')}</div>
        <p class="x-tiny" style="margin-top:8px">To add an account: click the button, then "Continue with Facebook" and log in with the other ID. Logins last about 1-2 hours in this tab; Facebook posts you schedule still publish on time. While the app is in Development mode, each Facebook ID must be added as a Tester in your Meta app.</p></div>` : ''}
      ${missingScopes.length ? `<div class="x-card" style="margin-bottom:12px;border-color:#5a3418;background:#2e1c12;color:#ffd2a8;padding:10px 14px">Some permissions were not granted: <b>${u.esc(missingScopes.join(', '))}</b>. Posting may fail. <button class="x-btn x-btn--sm" data-a="rerequest" style="margin-left:8px">Grant them</button></div>` : ''}
      <div class="grpbar">${chip('all', 'All Pages', counts.all)}${chip('fav', '★ Favourites', counts.fav)}${chip('ig', 'With Instagram', counts.ig, ui.ig())}${counts.warn ? chip('warn', 'Needs attention', counts.warn) : ''}
        ${groups.map((g) => chip('g:' + g.id, u.esc(g.name), (g.members || []).filter((m) => S.pages.some((p) => p.id === m)).length, `<span class="gi" style="background:${g.color || u.colorFor(g.id)}"></span>`)).join('')}
        <button class="x-btn x-btn--sm" data-a="newgroup">+ New group</button>${activeG ? `<button class="x-btn x-btn--sm" data-a="rengroup">✎ Rename “${u.esc(activeG.name)}”</button><button class="x-btn x-btn--sm" data-a="colgroup">● Colour</button><button class="x-btn x-btn--sm x-btn--danger" data-a="delgroup">Delete group</button>` : ''}</div>
      <div class="acc-tools"><div class="m-search"><input type="search" id="ac-q" placeholder="Search Pages, Instagram usernames or categories" value="${u.esc(acc.q)}"></div><span class="x-tiny">${u.plural(pages.length, 'Page')} shown</span></div>
      ${S.pages.length ? `<table class="atbl"><thead><tr><th></th><th>Facebook Page</th><th>Instagram</th><th>Group</th><th>Status</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="x-empty">No Pages match.</td></tr>'}</tbody></table>` : (st === 'connected' ? '<div class="x-card x-empty">No Pages yet. Click “Reconnect / add Pages” and tick every Page and Instagram account in the Facebook window.</div>' : '')}`;
  }
  function wireAccounts(el) {
    el._wired = true;
    el.addEventListener('input', u.debounce((e) => { if (e.target.id === 'ac-q') { acc.q = e.target.value; const pos = e.target.selectionStart; DP.app.renderNow(); const i = $('#ac-q'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } } }, 150));
    el.addEventListener('change', (e) => { const s = e.target.closest('[data-a="group"]'); if (s) { data.assign(s.closest('tr').dataset.id, s.value); DP.app.render(); } });
    el.addEventListener('click', async (e) => {
      const f = e.target.closest('[data-f]'); if (f) { acc.filter = f.dataset.f; return DP.app.render(); }
      const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
      const a = b.dataset.a; const tr = b.closest('tr');
      try {
        if (a === 'fav') { data.toggleFav(tr.dataset.id); return DP.app.render(); }
        if (a === 'login' || a === 'rerequest') { const ok = await meta.login({ rerequest: a === 'rerequest' }); if (ok) { ui.toast(`Loaded ${u.plural(meta.S.pages.filter((p) => !p.missing).length, 'Page')}.`, 'ok'); DP.refreshQuotas(); } return; }
        if (a === 'sync') { b.disabled = true; await meta.ensureFresh(true); await meta.syncAccounts(); DP.refreshQuotas(); ui.toast('Accounts refreshed.', 'ok'); return; }
        if (a === 'logout') { if (await ui.confirm('Disconnect Facebook?', 'Scheduled Facebook posts on Meta still publish. Instagram posts waiting in this tab cannot publish until you connect again.', 'Disconnect', true)) await meta.logout(); return; }
        if (a === 'forget') { meta.forgetPage(tr.dataset.id); return; }
        if (a === 'addacct' || a === 'useacct') { await meta.switchAccount(); ui.toast('Signed out of the current ID. Now click "Continue with Facebook" and log in with the other Facebook ID.', 'ok'); return DP.app.render(); }
        if (a === 'rmacct') { const pid = b.closest('[data-pid]').dataset.pid; const pr = meta.S.profiles.find((x) => x.id === pid); if (await ui.confirm('Remove account?', `Removes ${u.esc(pr ? pr.name : 'this account')} and its Pages from this browser. Posts already scheduled on Facebook still publish.`, 'Remove', true)) { meta.removeProfile(pid); DP.app.render(); } return; }
        if (a === 'saveapp') { const v = $('#ac-appid', el).value.trim(); if (!/^\d{5,20}$/.test(v)) return ui.toast('That does not look like an App ID (numbers only).', 'error'); DP.saveSettings({ appId: v }); meta.S.sdk = null; await meta.init(); return; }
        if (a === 'demo') return DP.app.setDemo(true);
        if (a === 'newgroup') { const name = await ui.prompt('New group', 'Group name', '', 'e.g. Music'); if (!name) return; const gs = data.groups(); const id = u.uid('g'); const cols = ['#7c5cff', '#ff6b9a', '#ff922b', '#20c997', '#4dabf7', '#ffd43b', '#e599f7', '#69db7c']; gs.push({ id, name, color: cols[gs.length % cols.length], members: [] }); data.setGroups(gs); acc.filter = 'g:' + id; ui.toast('Group created. Use the Group column to add Pages.', 'ok'); return DP.app.render(); }
        const gid = acc.filter.slice(2);
        if (a === 'rengroup') { const g = data.groups().find((x) => x.id === gid); const name = await ui.prompt('Rename group', 'Group name', g.name); if (!name) return; data.setGroups(data.groups().map((x) => (x.id === gid ? { ...x, name } : x))); return DP.app.render(); }
        if (a === 'colgroup') { const cols = ['#7c5cff', '#ff6b9a', '#ff922b', '#20c997', '#4dabf7', '#ffd43b', '#e599f7', '#69db7c', '#ff6b6b']; ui.menu(b, cols.map((c) => ({ label: `<span class="m-dot" style="background:${c}"></span> ${c}`, onClick: () => { data.setGroups(data.groups().map((x) => (x.id === gid ? { ...x, color: c } : x))); DP.app.render(); } }))); return; }
        if (a === 'delgroup') { if (await ui.confirm('Delete group?', 'The Pages stay connected; only the group is removed.', 'Delete', true)) { data.setGroups(data.groups().filter((x) => x.id !== gid)); acc.filter = 'all'; DP.app.render(); } return; }
      } catch (err) { ui.toast(u.esc(err.message), 'error'); } finally { b.disabled = false; }
    });
  }

  /* =====================================================================
   * Hashtag sets
   * ===================================================================== */
  function editSet(s) {
    ui.modal({
      title: s ? 'Edit hashtag set' : 'New hashtag set',
      body: `<div class="x-field"><label>Name</label><input type="text" id="hs-name" value="${u.esc(s ? s.name : '')}" placeholder="e.g. Lofi"></div>
        <div class="x-field"><label>Hashtags</label><textarea id="hs-tags" placeholder="#lofi #lofihindi #chill">${u.esc(s ? s.tags : '')}</textarea><span class="x-hint">Separate with spaces. Instagram allows up to 30 per post.</span></div>`,
      actions: [{ label: 'Cancel' }, { label: 'Save', cls: 'x-btn--grad', onClick: (el) => {
        const name = $('#hs-name', el).value.trim(); const tags = engine.normTags($('#hs-tags', el).value);
        if (!name || !tags) { ui.toast('Add a name and at least one hashtag.', 'error'); return false; }
        const sets = data.hashtagSets(); if (s) Object.assign(sets.find((x) => x.id === s.id), { name, tags }); else sets.push({ id: u.uid('hs'), name, tags });
        ls.set('hashtagSets', sets); DP.app.render();
      } }],
    });
  }
  function renderHashtags(el) {
    if (!el._wired) {
      el._wired = true;
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-h]'); if (!b) return;
        const sets = data.hashtagSets(); const s = sets.find((x) => x.id === (b.closest('[data-id]') || {}).dataset?.id);
        if (b.dataset.h === 'new') return editSet(null);
        if (b.dataset.h === 'edit') return editSet(s);
        if (b.dataset.h === 'copy') { try { await navigator.clipboard.writeText(s.tags); ui.toast('Copied.', 'ok'); } catch (_) { ui.toast('Could not copy.', 'error'); } return; }
        if (b.dataset.h === 'del') { if (await ui.confirm('Delete hashtag set?', u.esc(s.name), 'Delete', true)) { ls.set('hashtagSets', sets.filter((x) => x.id !== s.id)); DP.app.render(); } }
      });
    }
    const sets = data.hashtagSets();
    el.innerHTML = `<div class="x-head"><div><h2>Hashtag sets</h2><p>Save groups of hashtags once and add them to many posts from Bulk Post (“Apply hashtag set”).</p></div><div class="x-right"><button class="x-btn x-btn--grad" data-h="new">+ New set</button></div></div>
      ${sets.length ? `<div class="hsets">${sets.map((s) => { const n = (s.tags.match(/#/g) || []).length; return `<div class="x-card hset" data-id="${s.id}"><div class="hh"><b>${u.esc(s.name)}</b><span class="m-cnt">${n}</span>${n > 30 ? '<span class="x-chip x-chip--warn">over 30 for Instagram</span>' : ''}<div class="r"><button class="x-btn x-btn--sm" data-h="copy">Copy</button><button class="x-btn x-btn--sm" data-h="edit">Edit</button><button class="x-btn x-btn--sm x-btn--danger" data-h="del">✕</button></div></div><div class="tags">${u.esc(s.tags)}</div></div>`; }).join('')}</div>` : '<div class="x-card x-empty">No hashtag sets yet. Create one for each kind of content, for example “Lofi”, “Bhakti”, “Couple”.</div>'}`;
  }

  /* =====================================================================
   * History
   * ===================================================================== */
  const hist = { q: '', plat: '', status: '' };
  function histItems() {
    return store.all().filter((p) => !['batch', 'draft'].includes(p.status) && results(p).some((r) => r.status === 'done' || (r.status === 'failed' && !results(p).some((x) => x.status === 'waiting' || x.status === 'retry' || x.status === 'running')) || (r.status === 'scheduled' && r.when <= Date.now())))
      .sort((a, b) => b.when - a.when);
  }
  async function refreshInsights(btn) {
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="x-spin"></span> Refreshing…'; }
    try {
      if (!(await meta.ensureFresh())) { ui.toast('Sign in to Facebook to refresh stats.', 'error'); return; }
      let n = 0;
      for (const p of histItems().slice(0, 60)) {
        for (const r of results(p)) {
          if (!(r.status === 'done' || (r.status === 'scheduled' && r.when <= Date.now()))) continue;
          const a = meta.lookup(r.key); if (!a) continue;
          try {
            if (r.platform === 'ig' && r.mediaId) { const j = await meta.graph(r.mediaId, { token: a.ig.token, params: { fields: 'like_count,comments_count,permalink' } }); r.stats = { likes: j.like_count || 0, comments: j.comments_count || 0, at: Date.now() }; if (j.permalink) r.url = j.permalink; n++; }
            else if (r.platform === 'fb') {
              let j;
              if (r.postId) j = await meta.graph(r.postId, { token: a.page.token, params: { fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares,permalink_url' } });
              else j = await meta.graph(r.videoId || r.objectId, { token: a.page.token, params: { fields: 'likes.summary(true).limit(0),comments.summary(true).limit(0),permalink_url' } });
              const sum = (x) => (x && x.summary && (x.summary.total_count || 0)) || 0;
              r.stats = { likes: sum(j.reactions) || sum(j.likes), comments: sum(j.comments), shares: (j.shares && j.shares.count) || 0, at: Date.now() };
              if (j.permalink_url) r.url = /^https?:/.test(j.permalink_url) ? j.permalink_url : 'https://www.facebook.com' + j.permalink_url;
              if (r.status === 'scheduled') r.status = 'done';
              n++;
            }
          } catch (_) {}
        }
        store.save(p);
      }
      ui.toast(`Updated stats for ${u.plural(n, 'post')}.`, 'ok');
    } finally { DP.app.render(); }
  }
  function renderHistory(el) {
    if (!el._wired) {
      el._wired = true;
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-hi]'); if (!b) return;
        if (b.dataset.hi === 'refresh') return refreshInsights(b);
        if (b.dataset.hi === 'export') {
          const rows = [['Date', 'Type', 'Title', 'Target', 'Platform', 'Status', 'Likes', 'Comments', 'Shares', 'Link', 'Error']];
          histItems().forEach((p) => results(p).forEach((r) => rows.push([new Date(r.doneAt || p.when).toISOString(), p.kind, cleanTitle(p), meta.targetInfo(r.key).name, r.platform, r.status, r.stats ? r.stats.likes : '', r.stats ? r.stats.comments : '', r.stats ? r.stats.shares || '' : '', r.url || '', r.error || ''])));
          u.download('dualpost-social-history.csv', rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n'), 'text/csv');
        }
        if (b.dataset.hi === 'clear') ui.confirm('Clear history?', 'Removes finished posts from this browser. Nothing is deleted on Facebook or Instagram.', 'Clear', true).then(async (ok) => { if (ok) { for (const p of histItems()) if (!results(p).some((r) => ['waiting', 'retry', 'running'].includes(r.status) || (r.status === 'scheduled' && r.when > Date.now()))) await store.remove(p); DP.app.render(); } });
      });
      el.addEventListener('input', u.debounce((e) => { if (e.target.id === 'hi-q') { hist.q = e.target.value; DP.app.renderNow(); const i = $('#hi-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } }, 200));
      el.addEventListener('change', (e) => { if (e.target.id === 'hi-plat') { hist.plat = e.target.value; DP.app.render(); } if (e.target.id === 'hi-st') { hist.status = e.target.value; DP.app.render(); } });
    }
    let list = histItems();
    if (hist.q) { const qq = hist.q.toLowerCase(); list = list.filter((p) => (p.title + ' ' + (p.caption || '')).toLowerCase().includes(qq)); }
    if (hist.plat) list = list.filter((p) => has(p, hist.plat));
    if (hist.status) list = list.filter((p) => p.status === hist.status);
    const rows = list.map((p) => {
      const rs = results(p); const sum = (k) => rs.reduce((a, r) => a + ((r.stats && r.stats[k]) || 0), 0); const hasStats = rs.some((r) => r.stats);
      const st = p.status === 'failed' ? '<span class="x-chip x-chip--bad"><i></i>Failed</span>' : p.status === 'partial' ? '<span class="x-chip x-chip--warn"><i></i>Partial</span>' : '<span class="x-chip x-chip--ok"><i></i>Published</span>';
      return `<tr><td><div class="nm"><span class="m-av" style="width:36px;height:44px;border-radius:8px;background:#2c2c36 ${p.thumb ? `url(${p.thumb}) center/cover` : ''}"></span><div style="min-width:0"><b style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${u.esc(cleanTitle(p))}</b><span>${ui.kindChip(p.kind)}</span></div></div></td>
        <td class="stat">${u.esc(u.when(p.when))}</td><td><div class="tl" style="display:flex;flex-wrap:wrap;gap:5px">${targetSummary(p)}</div></td>
        <td class="stat">${hasStats ? u.fmtK(sum('likes')) : '—'}</td><td class="stat">${hasStats ? u.fmtK(sum('comments')) : '—'}</td><td class="stat">${hasStats ? u.fmtK(sum('shares')) : '—'}</td><td>${st}</td></tr>`;
    }).join('');
    el.innerHTML = `<div class="x-head"><div><h2>History</h2><p>Everything published from this browser, with links and basic stats (likes, comments, shares).</p></div>
      <div class="x-right"><button class="x-btn" data-hi="refresh">↻ Refresh stats</button><button class="x-btn" data-hi="export">⇩ Export CSV</button><button class="x-btn x-btn--danger" data-hi="clear">Clear</button></div></div>
      <div class="acc-tools"><div class="m-search"><input type="search" id="hi-q" placeholder="Search titles and captions" value="${u.esc(hist.q)}"></div>
        <label class="fld"><select id="hi-plat"><option value="">All platforms</option><option value="fb"${hist.plat === 'fb' ? ' selected' : ''}>Facebook</option><option value="ig"${hist.plat === 'ig' ? ' selected' : ''}>Instagram</option></select><span class="car">▾</span></label>
        <label class="fld"><select id="hi-st"><option value="">All status</option><option value="done"${hist.status === 'done' ? ' selected' : ''}>Published</option><option value="partial"${hist.status === 'partial' ? ' selected' : ''}>Partial</option><option value="failed"${hist.status === 'failed' ? ' selected' : ''}>Failed</option></select><span class="car">▾</span></label>
        <span class="x-tiny">${u.plural(list.length, 'post')}</span></div>
      ${list.length ? `<table class="atbl hist"><thead><tr><th>Post</th><th>Date</th><th>Where</th><th>Likes</th><th>Comments</th><th>Shares</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="x-card x-empty">Nothing published yet.</div>'}`;
  }

  /* =====================================================================
   * Settings
   * ===================================================================== */
  async function renderSettings(el, screenChange) {
    if (!el._wired) wireSettings(el);
    if (!screenChange && el.childElementCount && el.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const s = DP.settings(); const C = window.DPS_CONFIG;
    const est = await DP.db.estimate();
    const persisted = ls.get('persisted', false);
    const origin = location.origin && location.origin.startsWith('http') ? location.origin : 'https://rohitsharmadigital9966-hub.github.io';
    const sw = (k, label, hint) => `<div class="x-set"><div class="x-set__t"><b>${label}</b>${hint ? `<div class="x-tiny">${hint}</div>` : ''}</div><label class="x-switch"><input type="checkbox" data-s="${k}"${s[k] ? ' checked' : ''}><span class="x-track"></span></label></div>`;
    const adm = DP.admin && DP.admin.state;
    if (app.screen !== 'settings') return;
    el.innerHTML = `<div class="x-head"><div><h2>Settings</h2><p>Changes are saved automatically in this browser.</p></div></div>
    <div class="setgrid">
      <div class="x-card"><h3>${ui.fb('lg')} Meta app</h3>
        ${C.APP_ID ? '' : `        <div class="x-field"><label>Facebook App ID</label><input type="text" data-s="appId" value="${u.esc(s.appId || C.APP_ID)}" placeholder="1234567890123456" inputmode="numeric"><span class="x-hint">From developers.facebook.com → your app → App settings → Basic. Never paste the App Secret anywhere in this app.</span></div>
        <div class="x-field"><label>Login configuration ID <span class="x-tiny">(optional)</span></label><input type="text" data-s="configId" value="${u.esc(s.configId || C.CONFIG_ID)}" placeholder="Facebook Login for Business → Configurations"><span class="x-hint">Leave empty to use the standard permission list.</span></div>`}
        <div class="kv" style="margin-bottom:12px"><span>Graph API</span><b>${u.esc(C.GRAPH_VERSION)}</b>${C.APP_ID ? '' : `<span>Domain to allow</span><b class="x-code">${u.esc(origin)}</b>`}<span>Permissions</span><b style="font-weight:400">${u.esc(C.SCOPES.join(', '))}</b></div>
        <div class="inl"><button class="x-btn x-btn--grad" data-x="connect">${meta.S.status === 'connected' ? 'Reconnect' : 'Save &amp; connect'}</button><button class="x-btn" data-x="check">Check setup</button></div>
        <div class="x-set" style="margin-top:8px"><div class="x-set__t"><b>Demo mode</b><div class="x-tiny">Sample Pages and a simulated Graph API. Nothing is sent to Meta.</div></div><label class="x-switch"><input type="checkbox" id="st-demo"${ls.get('demo', false) ? ' checked' : ''}><span class="x-track"></span></label></div>
      </div>
      <div class="x-card"><h3>✦ AI captions</h3>
        <p class="x-tiny" style="margin-bottom:10px">Use your own key with any OpenAI-compatible API (OpenAI, Groq, OpenRouter, Together, a local server…). Without a key, captions come from simple templates.</p>
        <div class="x-field"><label>API endpoint</label><input type="text" data-s="aiEndpoint" value="${u.esc(s.aiEndpoint)}" placeholder="https://api.openai.com/v1"></div>
        <div class="inl"><div class="x-field"><label>Model</label><input type="text" data-s="aiModel" value="${u.esc(s.aiModel)}" placeholder="gpt-4o-mini"></div>
        <div class="x-field"><label>API key</label><input type="password" data-s="aiKey" value="${u.esc(s.aiKey)}" placeholder="sk-…" autocomplete="off"></div></div>
        <p class="x-tiny" style="margin:-4px 0 12px">The key is stored only in this browser and sent only to the endpoint above.</p>
        <div class="inl"><div class="x-field"><label>Default caption language</label><select data-s="lang">${['Hinglish', 'Hindi', 'English'].map((l) => `<option${s.lang === l ? ' selected' : ''}>${l}</option>`).join('')}</select></div><div class="x-field"><label>&nbsp;</label><button class="x-btn" data-x="aitest" style="min-height:42px">Test AI</button></div></div>
      </div>
      <div class="x-card"><h3>◷ Publishing</h3>
        <div class="inl"><div class="x-field"><label>Default gap between posts</label><select data-s="gap" data-num="1">${[[0, 'All at once'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [1440, '1 day']].map(([v, l]) => `<option value="${v}"${+s.gap === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="x-field"><label>Auto-retry failed posts</label><select data-s="retries" data-num="1">${[0, 1, 2, 3].map((v) => `<option value="${v}"${+s.retries === v ? ' selected' : ''}>${v === 0 ? 'Off' : v + (v === 1 ? ' time' : ' times')}</option>`).join('')}</select></div></div>
        <div class="x-field"><label>Instagram posts per account per 24 h</label><input type="number" data-s="igLimit" data-num="1" min="1" max="100" value="${+s.igLimit}"><span class="x-hint">Meta's limit is 100 API posts per account in a rolling 24 hours. The app also reads the live count from Meta.</span></div>
        ${sw('firstCommentDefault', 'Hashtags in first comment by default', 'New rows start with “1st comment” on.')}
        ${sw('duplicateCheck', 'Warn about duplicates', 'Flags files already posted from this browser.')}
        ${sw('keepOpenWarning', 'Warn before closing the tab', 'When Instagram or other in-tab posts are due in the next 24 hours.')}
      </div>
      <div class="x-card"><h3>⛁ Storage</h3>
        <div class="x-field"><label>Max file size for Instagram (MB)</label><input type="number" data-s="maxUploadMB" data-num="1" min="1" max="1024" value="${+s.maxUploadMB}"><span class="x-hint">Instagram needs a temporary public copy (Supabase bucket “${u.esc(C.BUCKET)}”, deleted right after publishing). Supabase Free plan allows 50 MB per file; on Pro you can raise it to 1 GB in Storage settings, then here.</span></div>
        <div class="kv" style="margin-bottom:10px"><span>Drafts kept after closing</span><b>${persisted ? 'Yes (persistent storage granted)' : 'Best effort (browser may clear when low on space)'}</b>${est ? `<span>Used by this app</span><b>${u.bytes(est.usage)} of ${u.bytes(est.quota)}</b>` : ''}<span>Drafts / queue</span><b>${store.drafts().length} drafts · ${store.all().filter((p) => !['batch', 'draft'].includes(p.status)).length} scheduled or published</b></div>
        <div class="inl"><button class="x-btn" data-x="persist">Keep drafts permanently</button><button class="x-btn" data-x="cleanup">Delete temporary files now</button></div>
      </div>
      <div class="x-card"><h3>⇅ Backup</h3>
        <p class="x-tiny" style="margin-bottom:10px">Groups, favourites, saved sets, hashtag sets and settings (the AI key is left out). Media files stay in this browser.</p>
        <div class="inl"><button class="x-btn" data-x="export">⇩ Export</button><button class="x-btn" data-x="import">⇧ Import</button><input type="file" id="st-import" accept="application/json" hidden></div>
        <div class="inl" style="margin-top:10px"><button class="x-btn x-btn--danger" data-x="wipe">Delete all local data</button></div>
      </div>
      <div class="x-card"><h3>ⓘ About</h3>
        <div class="kv"><span>App</span><b>DualPost Social · Web v${u.esc(C.VERSION)}</b><span>Developer</span><b>Rohit Sharma</b><span>Install ID</span><b class="x-mono">${u.esc(meta.installId().slice(0, 8))}…</b><span>Admin server</span><b>${adm && adm.online ? 'Connected' : 'Offline (the app works without it)'}</b></div>
        <p class="x-tiny" style="margin-top:10px">Anonymous usage ping: app version, browser locale and the number of connected Pages. No names, tokens, captions or files are sent.</p>
      </div>
    </div>`;
  }
  const app = DP.app;
  function wireSettings(el) {
    el._wired = true;
    el.addEventListener('change', async (e) => {
      const t = e.target;
      if (t.id === 'st-demo') { await DP.app.setDemo(t.checked); return; }
      if (t.id === 'st-import') {
        const f = t.files[0]; if (!f) return;
        try { const j = JSON.parse(await f.text()); if (j.app !== 'dualpost-social-web') throw new Error('Not a DualPost Social backup'); ['groups', 'favs', 'targetSets', 'hashtagSets'].forEach((k) => { if (j[k]) ls.set(k, j[k]); }); if (j.settings) DP.saveSettings(j.settings); ui.toast('Backup imported.', 'ok'); DP.app.render(); }
        catch (err) { ui.toast('Import failed: ' + u.esc(err.message), 'error'); }
        t.value = ''; return;
      }
      const k = t.dataset.s; if (!k) return;
      let v = t.type === 'checkbox' ? t.checked : t.value.trim();
      if (t.dataset.num) v = +v;
      if (k === 'igLimit') v = u.clamp(v || 100, 1, 100);
      if (k === 'maxUploadMB') v = u.clamp(v || 50, 1, 1024);
      if (k === 'appId' && v && !/^\d{5,20}$/.test(v)) { ui.toast('An App ID has only numbers.', 'error'); return; }
      DP.saveSettings({ [k]: v });
      if (k === 'appId' || k === 'configId') { meta.S.sdk = null; }
      ui.toast('Saved.', 'ok');
    });
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      const a = b.dataset.x;
      try {
        if (a === 'connect') { if (!meta.appId()) return ui.toast('Enter your App ID first.', 'error'); if (ls.get('demo', false)) await DP.app.setDemo(false, true); meta.S.sdk = null; await meta.init(); if (meta.S.status !== 'connected') await meta.login(); if (meta.S.status === 'connected') ui.toast('Connected to Meta.', 'ok'); return; }
        if (a === 'check') {
          const out = [];
          out.push(meta.appId() ? '✓ App ID is set' : '✗ No App ID');
          out.push(location.protocol === 'https:' ? '✓ Page is on https' : '✗ Facebook Login needs https (open the GitHub Pages address, not the file)');
          if (meta.appId()) { try { meta.S.sdk = null; await DP.meta.init(); out.push(meta.S.status === 'error' ? '✗ ' + meta.S.error : '✓ Facebook SDK loaded (' + meta.S.status + ')'); } catch (err) { out.push('✗ ' + err.message); } }
          try { const r = await fetch(window.DPS_CONFIG.SUPABASE_URL + '/storage/v1/bucket/' + window.DPS_CONFIG.BUCKET, { headers: { apikey: window.DPS_CONFIG.SUPABASE_KEY } }); out.push(r.ok || r.status === 400 || r.status === 404 ? '✓ Temporary storage reachable' : '✗ Storage returned ' + r.status); } catch (err) { out.push('✗ Storage not reachable'); }
          ui.modal({ title: 'Setup check', body: `<div style="display:grid;gap:6px;font:var(--type-small)">${out.map((x) => `<div style="color:${x[0] === '✓' ? '#39d98a' : '#ff8085'}">${u.esc(x)}</div>`).join('')}</div>`, actions: [{ label: 'OK', cls: 'x-btn--grad' }] });
          return;
        }
        if (a === 'aitest') { if (!DP.ai.hasKey()) return ui.toast('Add an API key first.', 'error'); b.disabled = true; b.innerHTML = '<span class="x-spin"></span> Testing…'; const r = await DP.ai.test(); ui.toast('AI works: “' + u.esc(r.caption) + '”', 'ok'); return; }
        if (a === 'persist') { const ok = await DP.db.persist(); ls.set('persisted', ok); ui.toast(ok ? 'Drafts will be kept.' : 'The browser did not allow it. Bookmark the site or install it as an app, then try again.', ok ? 'ok' : 'error'); DP.app.render(); return; }
        if (a === 'cleanup') { const all = ls.get('pendingPublic', []).map((p) => p.path); if (all.length) await meta.deletePublic(all); ui.toast(`Removed ${u.plural(all.length, 'temporary file')}.`, 'ok'); return; }
        if (a === 'export') { const { aiKey, ...settings } = DP.settings(); u.download('dualpost-social-backup.json', JSON.stringify({ app: 'dualpost-social-web', version: window.DPS_CONFIG.VERSION, exportedAt: new Date().toISOString(), settings, groups: data.groups(), favs: Array.from(data.favs()), targetSets: data.targetSets(), hashtagSets: data.hashtagSets() }, null, 2), 'application/json'); return; }
        if (a === 'import') { $('#st-import', el).click(); return; }
        if (a === 'wipe') { if (await ui.confirm('Delete all local data?', 'Removes drafts, queue, history, groups and settings from this browser. Your My Songs library is kept (remove songs in My Songs). Facebook posts already scheduled on Meta still publish.', 'Delete everything', true)) { await DP.db.clear('posts'); await DP.db.clear('files'); ls.keys().filter((k) => k !== 'songs').forEach((k) => ls.del(k)); location.reload(); } return; }
      } catch (err) { ui.toast(u.esc(err.message), 'error'); } finally { if (a === 'aitest') { b.disabled = false; b.textContent = 'Test AI'; } }
    });
  }

  Object.assign(DP.app.views, {
    calendar: { render: renderCalendar },
    queue: { render: renderQueue },
    accounts: { render: renderAccounts },
    hashtags: { render: renderHashtags },
    history: { render: renderHistory },
    settings: { render: renderSettings, onShow() {} },
  });
  DP.actions = actions;
})();
