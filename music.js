/* DualPost Social · Web: "My Songs" library + mixing a song into videos (ffmpeg.wasm, video stream copied, no quality loss). */
(function () {
  'use strict';
  const DP = window.DP;
  const { u, ls, db, store, ui, $ } = DP;

  const CORE = ['https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd', 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd'];
  /* My Songs: saved permanently in their own IndexedDB store ('songs'), one record per song
   * with the audio blob + details. Nothing else in the app deletes from this store. */
  let cache = ls.get('songs', []);            // quick list for sync reads; IndexedDB is the source of truth
  const songs = () => cache;
  const setCache = (l) => { cache = l.slice().sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0)); ls.set('songs', cache); };
  const songMeta = (r) => ({ id: r.id, name: r.title || String(r.name || 'Song').replace(/\.[^.]+$/, ''), size: r.size || (r.blob && r.blob.size) || 0, duration: r.duration || 0, addedAt: r.addedAt || 0 });
  let ready = null;
  /** Load the library at start-up (and move songs saved by older versions out of the shared 'files' store). */
  function load() {
    if (ready) return ready;
    ready = (async () => {
      try {
        const old = ls.get('songs', []);
        for (const s of old) {
          if (await db.get('songs', s.id).catch(() => null)) continue;
          const f = await db.get('files', s.id).catch(() => null);
          if (f && f.blob) { await db.put('songs', { id: s.id, blob: f.blob, name: f.name, title: s.name, type: f.type, size: f.blob.size, duration: s.duration || 0, addedAt: s.addedAt || Date.now() }); await db.del('files', s.id).catch(() => {}); }
        }
        const rows = await db.all('songs');
        setCache(rows.map(songMeta));
        if (rows.length) db.persist().then((ok) => ls.set('persisted', !!ok));
      } catch (e) { console.warn('songs', e); }
      if (DP.app) DP.app.render();
      return cache;
    })();
    return ready;
  }

  /* ---------- library ---------- */
  function audioDuration(blob) {
    return new Promise((res) => {
      const a = document.createElement('audio'); const url = URL.createObjectURL(blob);
      let fin = false; const done = (d) => { if (fin) return; fin = true; URL.revokeObjectURL(url); res(d); };
      a.preload = 'metadata'; a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0); a.onerror = () => done(0);
      setTimeout(() => done(0), 8000); a.src = url;
    });
  }
  async function addSongs(fileList) {
    const files = Array.from(fileList || []).filter((f) => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(f.name));
    if (!files.length) { ui.toast('Please choose audio files (MP3, M4A, WAV, AAC).', 'error'); return 0; }
    await load();
    const have = new Set(cache.map((s) => s.name + '|' + s.size));
    let added = 0, skipped = 0;
    for (const f of files) {
      const title = f.name.replace(/\.[^.]+$/, '');
      if (have.has(title + '|' + f.size)) { skipped++; continue; }
      const id = u.uid('song');
      // Store a copy of the bytes (not the File handle) so it survives closing the tab or the browser.
      const blob = new Blob([await f.arrayBuffer()], { type: f.type || 'audio/mpeg' });
      const rec = { id, blob, name: f.name, title, type: blob.type, size: blob.size, duration: await audioDuration(blob), addedAt: Date.now() };
      await db.put('songs', rec);
      cache = cache.concat(songMeta(rec)); have.add(title + '|' + f.size); added++;
    }
    setCache(cache);
    const ok = await db.persist(); ls.set('persisted', !!ok);
    if (added) ui.toast(`Saved ${u.plural(added, 'song')} in My Songs${skipped ? ` (${skipped} already there)` : ''}. They stay until you remove them.`, 'ok');
    else if (skipped) ui.toast('These songs are already in My Songs.', 'ok');
    DP.app && DP.app.render();
    return added;
  }
  async function removeSong(id) { setCache(cache.filter((s) => s.id !== id)); await db.del('songs', id).catch(() => {}); await db.del('files', id).catch(() => {}); DP.app && DP.app.render(); }
  async function renameSong(id, title) {
    const r = await db.get('songs', id); if (!r) return;
    r.title = title; await db.put('songs', r); setCache(cache.map((s) => (s.id === id ? { ...s, name: title } : s))); DP.app && DP.app.render();
  }
  async function songRec(id) { return (await db.get('songs', id).catch(() => null)) || (await db.get('files', id).catch(() => null)); }
  async function songBlob(id) { const r = await songRec(id); if (!r) throw new Error('This song is no longer stored in this browser. Add it again in My Songs.'); return r.blob; }

  /* ---------- ffmpeg ---------- */
  let ffp = null;
  async function blobURL(url, type) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type })); }
  function ff() {
    if (ffp) return ffp;
    ffp = (async () => {
      if (!window.FFmpegWASM) throw new Error('Music mixer files are missing (ffmpeg.js).');
      const f = new window.FFmpegWASM.FFmpeg();
      let err;
      for (const base of CORE) {
        try {
          await f.load({ coreURL: await blobURL(base + '/ffmpeg-core.js', 'text/javascript'), wasmURL: await blobURL(base + '/ffmpeg-core.wasm', 'application/wasm') });
          return f;
        } catch (e) { err = e; }
      }
      throw new Error('Could not load the music mixer (' + (err && err.message || 'network') + '). Check your internet or ad-blocker and try again.');
    })();
    ffp.catch(() => { ffp = null; });
    return ffp;
  }
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  /** Mix a song into one video blob. cfg = { start, musicVol (0-100), videoVol (0-100), fade } */
  function mixBlob(videoBlob, videoName, songB, songName, cfg, duration, onProgress) {
    return serial(async () => {
      const f = await ff();
      const vExt = (videoName.match(/\.(mp4|mov|m4v)$/i) || ['', 'mp4'])[1].toLowerCase();
      const sExt = (songName.match(/\.(mp3|m4a|aac|wav|ogg|flac)$/i) || ['', 'mp3'])[1].toLowerCase();
      const vin = 'in.' + vExt, sin = 'song.' + sExt, out = 'out.mp4';
      await f.writeFile(vin, new Uint8Array(await videoBlob.arrayBuffer()));
      await f.writeFile(sin, new Uint8Array(await songB.arrayBuffer()));
      let log = '';
      const onLog = ({ message }) => { log += message + '\n'; };
      const onProg = ({ progress }) => { if (onProgress && progress >= 0 && progress <= 1) onProgress(progress); };
      f.on('log', onLog); f.on('progress', onProg);
      try {
        await f.exec(['-hide_banner', '-i', vin]).catch(() => {});
        const hasAudio = /Stream #0:\d+.*Audio:/.test(log);
        const dm = log.match(/Duration: (\d+):(\d+):([\d.]+)/);
        const dur = duration || (dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]) : 0);
        const mv = Math.max(0, Math.min(100, +cfg.musicVol || 0)) / 100; const vv = Math.max(0, Math.min(100, +cfg.videoVol || 0)) / 100;
        const fade = cfg.fade !== false && dur > 4 ? `,afade=t=in:st=0:d=0.5,afade=t=out:st=${(dur - 1.5).toFixed(2)}:d=1.5` : '';
        const music = `[1:a]aresample=48000,volume=${mv}${fade}`;
        const filter = hasAudio && vv > 0
          ? `${music}[m];[0:a]aresample=48000,volume=${vv}[v];[v][m]amix=inputs=2:duration=first:dropout_transition=0,volume=2[a]`
          : `${music}[a]`;
        const args = ['-hide_banner', '-y', '-i', vin, '-stream_loop', '-1', '-ss', String(+cfg.start || 0), '-i', sin, '-filter_complex', filter,
          '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000'];
        if (dur) args.push('-t', dur.toFixed(2)); else args.push('-shortest');
        args.push('-movflags', '+faststart', out);
        log = '';
        const code = await f.exec(args);
        if (code !== 0) throw new Error('Mixing failed: ' + (log.trim().split('\n').slice(-2).join(' ') || 'code ' + code));
        const data = await f.readFile(out);
        return new Blob([data.buffer], { type: 'video/mp4' });
      } finally {
        f.off('log', onLog); f.off('progress', onProg);
        for (const n of [vin, sin, out]) await f.deleteFile(n).catch(() => {});
      }
    });
  }

  /* ---------- posts ---------- */
  const canMusic = (p) => p && (p.fileMeta || []).length === 1 && DP.isVid(p.fileMeta[0]) && !/webm/i.test(p.fileMeta[0].type || '') && !/\.webm$/i.test(p.fileMeta[0].name || '');
  const busy = new Map(); // postId -> progress 0..1

  async function applyToPost(p, cfg) {
    if (!canMusic(p)) throw new Error('Music can be added to MP4 or MOV videos only.');
    const song = songs().find((s) => s.id === cfg.songId); if (!song) throw new Error('Pick a song first.');
    const origId = p.music ? p.music.origFile : p.files[0];
    const origMeta = p.music ? p.music.origMeta : p.fileMeta[0];
    const vrec = await db.get('files', origId); if (!vrec) throw new Error('The original video is no longer stored in this browser. Add it again.');
    const sRec = await songRec(song.id); if (!sRec) throw new Error('"' + song.name + '" is no longer stored. Add it again in My Songs.');
    busy.set(p.id, 0); DP.app.render();
    try {
      const blob = await mixBlob(vrec.blob, vrec.name, sRec.blob, sRec.name, cfg, origMeta.duration, (x) => { busy.set(p.id, x); const t = Date.now(); if (t - (applyToPost._t || 0) > 500) { applyToPost._t = t; DP.app.render(); } });
      const old = p.music && p.music.mixedFile;
      const id = u.uid('f'); const name = (origMeta.name || 'video').replace(/\.[^.]+$/, '') + ' ♪.mp4';
      await db.put('files', { id, blob, name, type: 'video/mp4', size: blob.size, addedAt: Date.now() });
      p.music = { songId: song.id, songName: song.name, start: +cfg.start || 0, musicVol: +cfg.musicVol, videoVol: +cfg.videoVol, fade: cfg.fade !== false, origFile: origId, origMeta, mixedFile: id };
      p.files = [id]; p.fileMeta = [{ ...origMeta, name, type: 'video/mp4', size: blob.size, fp: (origMeta.fp || '') + '♪' + song.id + ':' + p.music.start }];
      store.save(p);
      if (old && old !== origId) await db.del('files', old).catch(() => {});
      return true;
    } finally { busy.delete(p.id); DP.app.render(); }
  }
  async function removeFromPost(p) {
    if (!p.music) return;
    const m = p.music; p.files = [m.origFile]; p.fileMeta = [m.origMeta]; delete p.music; store.save(p);
    if (m.mixedFile) await db.del('files', m.mixedFile).catch(() => {});
    DP.app.render();
  }

  /* ---------- UI ---------- */
  const fmt = (s) => { s = Math.max(0, Math.round(+s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function chip(p) {
    if (!canMusic(p)) return '';
    if (busy.has(p.id)) return `<span class="mus run">♪ Mixing… ${Math.round(busy.get(p.id) * 100)}%</span>`;
    if (p.music) return `<span class="mus on" data-r="music" title="${u.esc(p.music.songName)} from ${fmt(p.music.start)}">♪ ${u.esc(p.music.songName)}</span>`;
    return '<span class="mus" data-r="music">♪ Add song</span>';
  }

  function songOptions(sel) { const l = songs(); return l.length ? l.map((s) => `<option value="${s.id}"${s.id === sel ? ' selected' : ''}>${u.esc(s.name)}${s.duration ? ' (' + fmt(s.duration) + ')' : ''}</option>`).join('') : '<option value="">No songs yet, add some ↓</option>'; }

  /** posts: one or many video posts. */
  function open(posts) {
    posts = posts.filter(canMusic);
    if (!posts.length) return ui.toast('Select MP4 or MOV videos to add a song.', 'error');
    const one = posts.length === 1 ? posts[0] : null; const cur = (one && one.music) || ls.get('musicLast', { musicVol: 90, videoVol: 30, start: 0, fade: true });
    let previewUrl = null;
    const libHtml = () => songs().map((s) => `<div class="sg" data-sid="${s.id}"><b>♪ ${u.esc(s.name)}</b><span>${s.duration ? fmt(s.duration) : ''} · ${u.bytes(s.size)}</span><button class="x-btn x-btn--sm" data-ms="play" data-sid="${s.id}">▶</button><button class="x-btn x-btn--sm" data-ms="del" data-sid="${s.id}" title="Remove from library">✕</button></div>`).join('') || '<p class="x-muted">No songs yet. Add your own MP3/WAV files (songs you own the rights to).</p>';
    ui.modal({
      title: one ? '♪ Song for this video' : `♪ Song for ${u.plural(posts.length, 'video')}`, wide: true,
      body: `<div class="mus-m">
        ${one ? '' : `<div class="x-field"><label>How to pick songs</label><select id="mu-mode"><option value="same">Same song for every video</option><option value="rotate">Rotate: song 1, song 2, song 3… across videos</option><option value="random">Random song for each video</option></select></div>`}
        <div class="x-field"><label>Song</label><div class="row2"><select id="mu-song">${songOptions(cur.songId)}</select><button class="x-btn" data-ms="add">+ Add songs</button></div></div>
        <div class="row3">
          <div class="x-field"><label>Start song from (seconds)</label><input type="number" id="mu-start" min="0" step="1" value="${+cur.start || 0}">${one ? '' : '<label class="x-switch" style="margin-top:6px"><input type="checkbox" id="mu-rstart"><span class="x-track"></span>Random start point</label>'}</div>
          <div class="x-field"><label>Song volume <span id="mu-mvv">${+cur.musicVol}%</span></label><input type="range" id="mu-mv" min="0" max="100" value="${+cur.musicVol}"></div>
          <div class="x-field"><label>Video's own sound <span id="mu-vvv">${+cur.videoVol}%</span></label><input type="range" id="mu-vv" min="0" max="100" value="${+cur.videoVol}"></div>
        </div>
        <label class="x-switch"><input type="checkbox" id="mu-fade"${cur.fade !== false ? ' checked' : ''}><span class="x-track"></span>Fade in and out</label>
        <audio id="mu-audio" controls style="width:100%;margin-top:10px;display:none"></audio>
        <h4 style="margin:14px 0 6px">My Songs <a href="#songs" data-go="songs" style="font-size:12px;font-weight:400;color:#b9a6ff;margin-left:6px">Manage →</a></h4><div class="sgl" id="mu-lib">${libHtml()}</div>
        <p class="hint" style="margin-top:8px">The song is mixed into the video file in your browser before posting, so it works for Facebook Pages and Instagram. First use downloads the mixer (~30 MB, once). Use only songs you own; whitelist your Pages with your distributor to avoid Content ID claims.</p>
      </div>`,
      actions: [
        one && one.music ? { label: 'Remove song', cls: 'x-btn--danger', onClick: () => removeFromPost(one) } : null,
        { label: 'Cancel' },
        {
          label: one ? 'Add to video' : `Add to ${u.plural(posts.length, 'video')}`, cls: 'x-btn--grad', onClick: (el) => {
            const lib = songs(); if (!lib.length) { ui.toast('Add a song first.', 'error'); return false; }
            const base = { songId: $('#mu-song', el).value, start: +$('#mu-start', el).value || 0, musicVol: +$('#mu-mv', el).value, videoVol: +$('#mu-vv', el).value, fade: $('#mu-fade', el).checked };
            ls.set('musicLast', base);
            const mode = one ? 'same' : $('#mu-mode', el).value; const rstart = !one && $('#mu-rstart', el).checked;
            const jobs = posts.map((p, i) => {
              const s = mode === 'rotate' ? lib[(lib.findIndex((x) => x.id === base.songId) + i) % lib.length] : mode === 'random' ? lib[Math.floor(Math.random() * lib.length)] : lib.find((x) => x.id === base.songId);
              const vd = (p.music ? p.music.origMeta : p.fileMeta[0]).duration || 30;
              const start = rstart && s.duration > vd + 5 ? Math.floor(Math.random() * (s.duration - vd - 2)) : base.start;
              return [p, { ...base, songId: s.id, start }];
            });
            run(jobs); if (previewUrl) URL.revokeObjectURL(previewUrl);
          },
        },
      ].filter(Boolean),
      onOpen(el) {
        const pick = document.createElement('input'); pick.type = 'file'; pick.multiple = true; pick.accept = 'audio/*,.mp3,.m4a,.wav,.aac'; pick.hidden = true; el.appendChild(pick);
        const refresh = () => { const v = $('#mu-song', el).value; $('#mu-song', el).innerHTML = songOptions(v || (songs().slice(-1)[0] || {}).id); $('#mu-lib', el).innerHTML = libHtml(); };
        pick.onchange = async () => { const n = await addSongs(pick.files); pick.value = ''; if (n) refresh(); };
        el.addEventListener('input', (e) => { if (e.target.id === 'mu-mv') $('#mu-mvv', el).textContent = e.target.value + '%'; if (e.target.id === 'mu-vv') $('#mu-vvv', el).textContent = e.target.value + '%'; });
        el.addEventListener('click', async (e) => {
          if (e.target.closest('[data-go]')) { if (previewUrl) URL.revokeObjectURL(previewUrl); el.remove(); return; }
          const b = e.target.closest('[data-ms]'); if (!b) return;
          if (b.dataset.ms === 'add') return pick.click();
          if (b.dataset.ms === 'del') { if (await ui.confirm('Remove song?', 'Videos already mixed keep their sound.', 'Remove', true)) { await removeSong(b.dataset.sid); refresh(); } return; }
          if (b.dataset.ms === 'play') { try { const a = $('#mu-audio', el); if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = URL.createObjectURL(await songBlob(b.dataset.sid)); a.src = previewUrl; a.style.display = 'block'; a.currentTime = +$('#mu-start', el).value || 0; a.play(); $('#mu-song', el).value = b.dataset.sid; } catch (err) { ui.toast(u.esc(err.message), 'error'); } }
        });
      },
    });
  }

  async function run(jobs) {
    ui.toast(`Adding songs to ${u.plural(jobs.length, 'video')}. The first time can take a minute while the mixer loads.`);
    let ok = 0, failed = 0, err = null;
    for (const [p, cfg] of jobs) { try { await applyToPost(p, cfg); ok++; } catch (e) { failed++; err = e; console.error('music', e); } }
    ui.toast(failed ? `Songs: ${ok} done, ${failed} failed (${u.esc(err && err.message)}).` : `Song added to ${u.plural(ok, 'video')}. ✓`, failed ? 'error' : 'ok');
  }


  /* ---------- "My Songs" screen (sidebar tab) ---------- */
  let playing = null, playUrl = null;
  function stopPlay() { if (playing) { playing.pause(); playing = null; } if (playUrl) { URL.revokeObjectURL(playUrl); playUrl = null; } }
  function renderScreen(el) {
    if (!el._wired) {
      el._wired = true;
      const pick = document.createElement('input'); pick.type = 'file'; pick.multiple = true; pick.accept = 'audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac'; pick.hidden = true;
      document.body.appendChild(pick); // outside the screen, so a re-render never loses the pick
      pick.onchange = async () => { const f = pick.files; await addSongs(f); pick.value = ''; };
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-sg]'); if (!b) return;
        const id = (b.closest('[data-sid]') || {}).dataset?.sid; const s = cache.find((x) => x.id === id);
        const a = b.dataset.sg;
        if (a === 'add') return pick.click();
        if (a === 'persist') { const ok = await db.persist(); ls.set('persisted', !!ok); ui.toast(ok ? 'Done. The browser will keep your songs.' : 'The browser did not allow it. Bookmark this site (or install it as an app) and try again. Songs are still saved.', ok ? 'ok' : 'error'); return DP.app.render(); }
        if (!s) return;
        if (a === 'play') {
          if (playing && playing._id === id) { stopPlay(); return DP.app.render(); }
          stopPlay();
          try { playUrl = URL.createObjectURL(await songBlob(id)); playing = new Audio(playUrl); playing._id = id; playing.onended = () => { stopPlay(); DP.app.render(); }; await playing.play(); } catch (err) { ui.toast(u.esc(err.message), 'error'); stopPlay(); }
          return DP.app.render();
        }
        if (a === 'rename') { const t = await ui.prompt('Rename song', 'Song name', s.name); if (t) await renameSong(id, t); return; }
        if (a === 'del') { if (await ui.confirm('Remove song?', `“${u.esc(s.name)}” will be removed from My Songs. Videos already mixed keep their sound.`, 'Remove', true)) { if (playing && playing._id === id) stopPlay(); await removeSong(id); } }
      });
      el.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); const d = $('.drop', el); if (d) d.classList.add('is-over'); } });
      el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) { const d = $('.drop', el); if (d) d.classList.remove('is-over'); } });
      el.addEventListener('drop', (e) => { if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); const d = $('.drop', el); if (d) d.classList.remove('is-over'); addSongs(e.dataTransfer.files); });
    }
    const list = cache; const total = list.reduce((a, s) => a + (s.size || 0), 0);
    const persisted = ls.get('persisted', false);
    el.innerHTML = `<div class="x-head"><div><h2>My Songs</h2><p>Add once, saved forever. Closing the tab won't remove them. Use them from Bulk Post → “♪ Add song”.</p></div><div class="x-right"><button class="x-btn x-btn--grad" data-sg="add">+ Add songs</button></div></div>
      <div class="drop x-card songs-drop" data-sg="add" title="Click or drop audio files here"><div class="dt"><span class="di">♪</span><div><b>${list.length ? u.plural(list.length, 'song') + ' saved' : 'Add songs'}</b><span>Drop MP3, M4A, WAV or AAC files here, or click to browse</span></div></div><span class="mix">${list.length ? u.bytes(total) : 'Saved permanently'}</span></div>
      ${persisted ? '' : `<div class="x-card" style="display:flex;align-items:center;gap:12px;margin:10px 0;border-color:#5a3418;background:#2e1c12"><span class="m-dot m-dot--amber"></span><span style="flex:1;color:#ffd2a8">Your browser has not promised to keep this site's data yet. Click once so songs are never cleared when space runs low.</span><button class="x-btn x-btn--sm" data-sg="persist">Keep songs permanently</button></div>`}
      ${list.length ? `<div class="sgl songs-list">${list.map((s) => `<div class="sg" data-sid="${s.id}"><button class="x-btn x-btn--sm" data-sg="play" title="Play">${playing && playing._id === s.id ? '❚❚' : '▶'}</button><b title="${u.esc(s.name)}">♪ ${u.esc(s.name)}</b><span>${s.duration ? fmt(s.duration) + ' · ' : ''}${u.bytes(s.size)}</span><button class="x-btn x-btn--sm" data-sg="rename" title="Rename">✎</button><button class="x-btn x-btn--sm x-btn--danger" data-sg="del" title="Remove">✕</button></div>`).join('')}</div>`
        : '<div class="x-card x-empty" style="margin-top:10px">No songs yet. Add the songs you use most; they will be here every time you open DualPost Social.</div>'}
      <p class="hint" style="margin-top:12px">Songs are stored only in this browser on this device. Use only songs you own the rights to.</p>`;
  }
  if (DP.app && DP.app.views) DP.app.views.songs = { render: renderScreen, onShow: () => load() };

  DP.music = { songs, load, addSongs, removeSong, renameSong, songBlob, open, chip, canMusic, applyToPost, removeFromPost, busy, mixBlob };
})();
