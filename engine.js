/* DualPost Social · Web: publishing engine (Facebook Pages + Instagram via Graph API).
 * Pure logic with injected I/O so it runs in the browser and in Node tests.
 *   deps.graph(path, {method, params, form, token, host, onProgress}) -> Promise<json>   (throws GraphError)
 *   deps.fetchRaw(url, {method, headers, body}) -> Promise<{ok, status, json()}>          (rupload.facebook.com)
 *   deps.uploadPublic(file, {onProgress}) -> Promise<{url, path}>                       (temporary public URL for Instagram)
 *   deps.deletePublic(paths[]) -> Promise
 *   deps.toJpeg(file) -> Promise<file>   (Instagram accepts JPEG images only)
 *   deps.sleep(ms), deps.now()
 * A "file" is {id, blob, name, type, size, width, height, duration}. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else (root.DP = root.DP || {}).engine = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_NATIVE_MS = 10 * 60 * 1000;          // Meta: at least 10 minutes ahead
  const MAX_NATIVE_MS = 30 * 24 * 3600 * 1000;    // and at most 30 days ahead
  const NATIVE_BUFFER_MS = 2 * 60 * 1000;         // safety margin for upload time
  const CHUNK_THRESHOLD = 50 * 1024 * 1024;       // FB Page videos above this use the chunked upload
  const IG_LIMIT_DEFAULT = 100;

  class GraphError extends Error {
    constructor(message, code, subcode, status) { super(message); this.name = 'GraphError'; this.code = code; this.subcode = subcode; this.status = status; }
  }

  const isVideo = (f) => /^video\//.test(f && f.type || '');
  const normTags = (s) => {
    const out = []; const seen = new Set();
    String(s || '').split(/[\s,]+/).forEach((t) => { t = t.trim().replace(/^#+/, ''); if (!t) return; t = '#' + t.replace(/[^\p{L}\p{N}_]/gu, ''); if (t.length > 1 && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); } });
    return out.join(' ');
  };
  /** Caption that goes on the post itself (hashtags appended unless they go in the first comment). */
  function captionFor(post) {
    if (post.kind === 'story') return '';
    let c = String(post.caption || '').trim();
    const tags = normTags(post.hashtags);
    if (tags && !post.firstComment) c = c ? c + '\n\n' + tags : tags;
    return c;
  }
  function commentFor(post) {
    if (post.kind === 'story' || !post.firstComment) return '';
    return normTags(post.hashtags);
  }
  /** Can this Facebook target be scheduled on Meta's servers (works with the tab closed)? */
  function nativeOK(post, whenMs, nowMs) {
    if (post.kind === 'story') return false;            // Page stories cannot be scheduled
    const d = whenMs - nowMs;
    return d >= MIN_NATIVE_MS + NATIVE_BUFFER_MS && d <= MAX_NATIVE_MS;
  }
  /** Auto-detect the post type from its files. */
  function detectKind(files) {
    if (!files || !files.length) return 'photo';
    if (files.length > 1) return 'carousel';
    const f = files[0];
    if (isVideo(f)) {
      const vertical = (f.height || 0) > (f.width || 0);
      return vertical && (f.duration || 0) > 0 && f.duration <= 90 ? 'reel' : 'video';
    }
    return 'photo';
  }
  /** Problems that block publishing (shown on the row). */
  function validate(post) {
    const errs = [];
    const files = post.fileMeta || [];
    if (!files.length) errs.push('No media');
    if (post.kind === 'carousel') {
      if (files.length < 2) errs.push('A carousel needs 2 to 10 images');
      if (files.length > 10) errs.push('A carousel can have at most 10 items');
      if (files.some(isVideo)) errs.push('Carousels here are images only');
    } else if (files.length > 1) errs.push('Only carousels can have several files');
    if ((post.kind === 'reel' || post.kind === 'video') && files[0] && !isVideo(files[0])) errs.push('Reels and videos need a video file');
    if (post.kind === 'reel' && files[0] && files[0].duration > 900) errs.push('Reels can be at most 15 minutes');
    if (post.kind === 'story' && files[0] && isVideo(files[0]) && files[0].duration > 60) errs.push('Story videos can be at most 60 seconds');
    if (!(post.targets || []).length) errs.push('Choose where to post');
    const cap = captionFor(post);
    if (cap.length > 2200 && (post.targets || []).some((k) => k.startsWith('ig:'))) errs.push('Instagram captions can be at most 2,200 characters');
    if ((normTags(post.hashtags).match(/#/g) || []).length > 30 && (post.targets || []).some((k) => k.startsWith('ig:'))) errs.push('Instagram allows at most 30 hashtags');
    return errs;
  }

  /** Build the per-target plan when a post is scheduled or published now. */
  function planTargets(post, whenMs, nowMs) {
    const results = {};
    for (const key of post.targets || []) {
      const fb = key.startsWith('fb:');
      const native = fb && nativeOK(post, whenMs, nowMs);
      results[key] = { key, platform: fb ? 'fb' : 'ig', mode: native ? 'native' : 'page', at: native ? nowMs : whenMs, when: whenMs, status: 'waiting', attempts: 0 };
    }
    return results;
  }

  /** Overall post status from its targets. */
  function summarize(post, nowMs) {
    if (post.paused) return 'paused';
    const rs = Object.values(post.results || {});
    if (!rs.length) return post.status || 'draft';
    const c = (s) => rs.filter((r) => r.status === s).length;
    if (c('running')) return 'publishing';
    if (c('waiting') || c('retry')) return c('done') || c('scheduled') ? 'publishing' : 'queued';
    const failed = c('failed');
    const sched = rs.filter((r) => r.status === 'scheduled' && r.when > nowMs).length;
    if (failed === rs.length) return 'failed';
    if (failed) return 'partial';
    if (sched) return 'scheduled';
    return 'done';
  }
  const isFinished = (post, nowMs) => ['done', 'failed', 'partial'].includes(summarize(post, nowMs)) && !Object.values(post.results || {}).some((r) => r.commentPending);

  const NON_RETRIABLE = new Set([10, 200, 'NO_ACCOUNT', 'BAD_POST', 'TOO_BIG']);
  const retriable = (e) => !(e && (NON_RETRIABLE.has(e.code) || (e.code >= 200 && e.code < 300)));

  function fbUrl(kind, r) {
    if (kind === 'reel' && r.videoId) return 'https://www.facebook.com/reel/' + r.videoId;
    if (r.postId) return 'https://www.facebook.com/' + r.postId;
    if (r.videoId) return 'https://www.facebook.com/watch/?v=' + r.videoId;
    return r.objectId ? 'https://www.facebook.com/' + r.objectId : '';
  }

  function createPublisher(deps) {
    const graph = deps.graph;
    const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = deps.now || Date.now;
    const pollMs = deps.pollMs || 3000;
    const pollTimeoutMs = deps.pollTimeoutMs || 20 * 60 * 1000;
    const toJpeg = deps.toJpeg || (async (f) => f);
    const chunkThreshold = deps.chunkThreshold || CHUNK_THRESHOLD;
    const unix = (ms) => String(Math.floor(ms / 1000));
    const prog = (o, p) => { try { o && o.onProgress && o.onProgress(Math.max(0, Math.min(100, Math.round(p)))); } catch (_) {} };

    function form(fields, file, fileField) {
      const f = new FormData();
      Object.entries(fields).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') f.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v)); });
      if (file) f.append(fileField || 'source', file.blob, file.name || 'upload');
      return f;
    }
    function schedFields(scheduleAt) { return scheduleAt ? { published: 'false', scheduled_publish_time: unix(scheduleAt) } : {}; }

    /* ---------- Facebook ---------- */
    async function fbPhoto(page, file, message, scheduleAt, o, extra) {
      const r = await graph(`${page.id}/photos`, { method: 'POST', token: page.token, form: form({ message, ...schedFields(scheduleAt), ...(extra || {}) }, file), onProgress: (p) => prog(o, p) });
      return { objectId: r.id, postId: r.post_id || null };
    }
    async function fbCarousel(page, files, message, scheduleAt, o) {
      const ids = [];
      for (let i = 0; i < files.length; i++) {
        const r = await graph(`${page.id}/photos`, { method: 'POST', token: page.token, form: form({ published: 'false', temporary: scheduleAt ? 'true' : undefined }, files[i]), onProgress: (p) => prog(o, ((i + p / 100) / files.length) * 90) });
        ids.push(r.id);
      }
      const params = { message, attached_media: ids.map((id) => ({ media_fbid: id })), ...schedFields(scheduleAt) };
      const r = await graph(`${page.id}/feed`, { method: 'POST', token: page.token, params });
      prog(o, 100);
      return { objectId: r.id, postId: r.id };
    }
    async function fbVideoSimple(page, file, message, scheduleAt, o) {
      const r = await graph(`${page.id}/videos`, { method: 'POST', host: 'video', token: page.token, form: form({ description: message, ...schedFields(scheduleAt) }, file), onProgress: (p) => prog(o, p) });
      return { objectId: r.id, videoId: r.id };
    }
    async function fbVideoChunked(page, file, message, scheduleAt, o) {
      const st = await graph(`${page.id}/videos`, { method: 'POST', host: 'video', token: page.token, params: { upload_phase: 'start', file_size: file.size } });
      let start = +st.start_offset, end = +st.end_offset; const session = st.upload_session_id;
      let guard = 0;
      while (start < end) {
        if (++guard > 10000) throw new GraphError('Upload did not finish.', 'UPLOAD');
        const chunk = { blob: file.blob.slice(start, end), name: 'chunk' };
        const r = await graph(`${page.id}/videos`, { method: 'POST', host: 'video', token: page.token, form: form({ upload_phase: 'transfer', upload_session_id: session, start_offset: start }, chunk, 'video_file_chunk') });
        start = +r.start_offset; end = +r.end_offset;
        prog(o, (start / file.size) * 98);
      }
      await graph(`${page.id}/videos`, { method: 'POST', host: 'video', token: page.token, params: { upload_phase: 'finish', upload_session_id: session, description: message, ...schedFields(scheduleAt) } });
      prog(o, 100);
      return { objectId: st.video_id, videoId: st.video_id };
    }
    /** rupload step shared by Reels and video Stories: binary upload, falling back to a hosted URL. */
    async function rupload(uploadUrl, page, file, o, publicCache) {
      const headers = { Authorization: 'OAuth ' + page.token };
      let res = null, err = null;
      try {
        res = await deps.fetchRaw(uploadUrl, { method: 'POST', headers: { ...headers, offset: '0', file_size: String(file.size) }, body: file.blob, onProgress: (p) => prog(o, p * 0.9) });
        if (!res.ok) err = new GraphError('Facebook upload failed (' + res.status + ')', 'UPLOAD', null, res.status);
      } catch (e) { err = e; }
      if (err && deps.uploadPublic) {
        // Browser could not send the bytes (e.g. CORS): give Facebook a temporary public URL instead.
        const pub = await publicUrl(file, publicCache, o);
        res = await deps.fetchRaw(uploadUrl, { method: 'POST', headers: { ...headers, file_url: pub.url } });
        if (!res.ok) throw new GraphError('Facebook upload failed (' + res.status + ')', 'UPLOAD', null, res.status);
      } else if (err) throw err;
      prog(o, 92);
    }
    const isNet = (e) => e && (e.code === 'NETWORK' || e.code === 'TIMEOUT');
    /** rupload.facebook.com rejects browser CORS preflight, so from a web page a Reel upload can fail.
     *  Then post the same vertical video through graph-video /videos (CORS-enabled); Facebook shows short vertical videos as Reels. */
    async function fbVideoFallback(page, file, message, scheduleAt, o) {
      const r = file.size > chunkThreshold ? await fbVideoChunked(page, file, message, scheduleAt, o) : await fbVideoSimple(page, file, message, scheduleAt, o);
      r.fallback = 'video';
      return r;
    }
    async function fbReel(page, file, message, scheduleAt, o, publicCache) {
      const st = await graph(`${page.id}/video_reels`, { method: 'POST', token: page.token, params: { upload_phase: 'start' } });
      const videoId = st.video_id;
      try {
        await rupload(st.upload_url || `https://rupload.facebook.com/video-upload/${deps.graphVersion || 'v23.0'}/${videoId}`, page, file, o, publicCache);
      } catch (e) {
        if (!isNet(e)) throw e;
        return fbVideoFallback(page, file, message, scheduleAt, o);
      }
      const params = { upload_phase: 'finish', video_id: videoId, video_state: scheduleAt ? 'SCHEDULED' : 'PUBLISHED', description: message };
      if (scheduleAt) params.scheduled_publish_time = unix(scheduleAt);
      const fin = await graph(`${page.id}/video_reels`, { method: 'POST', token: page.token, params });
      if (fin && fin.success === false) throw new GraphError('Facebook did not accept the Reel.', 'REEL');
      prog(o, 100);
      return { objectId: videoId, videoId, postId: fin && fin.post_id || null };
    }
    async function fbStory(page, file, o, publicCache) {
      if (isVideo(file)) {
        const st = await graph(`${page.id}/video_stories`, { method: 'POST', token: page.token, params: { upload_phase: 'start' } });
        try { await rupload(st.upload_url, page, file, o, publicCache); }
        catch (e) { if (isNet(e)) throw new GraphError('Facebook video Stories cannot be uploaded from a web browser (Facebook blocks it). Post it as a Reel/Video, or use a photo Story.', 'STORY_VIDEO'); throw e; }
        const fin = await graph(`${page.id}/video_stories`, { method: 'POST', token: page.token, params: { upload_phase: 'finish', video_id: st.video_id } });
        prog(o, 100);
        return { objectId: fin.post_id || st.video_id, postId: fin.post_id || null, videoId: st.video_id };
      }
      const ph = await graph(`${page.id}/photos`, { method: 'POST', token: page.token, form: form({ published: 'false' }, file), onProgress: (p) => prog(o, p * 0.9) });
      const r = await graph(`${page.id}/photo_stories`, { method: 'POST', token: page.token, params: { photo_id: ph.id } });
      prog(o, 100);
      return { objectId: r.post_id || ph.id, postId: r.post_id || null };
    }
    /** Publish (or natively schedule) one post on one Facebook Page. */
    async function fbPublish(page, post, files, o = {}) {
      const msg = captionFor(post); const at = o.scheduleAt || null;
      let r;
      switch (post.kind) {
        case 'photo': r = await fbPhoto(page, files[0], msg, at, o); break;
        case 'carousel': r = await fbCarousel(page, files, msg, at, o); break;
        case 'reel': r = await fbReel(page, files[0], msg, at, o, o.publicCache); break;
        case 'video': r = files[0].size > chunkThreshold ? await fbVideoChunked(page, files[0], msg, at, o) : await fbVideoSimple(page, files[0], msg, at, o); break;
        case 'story': r = await fbStory(page, files[0], o, o.publicCache); break;
        default: throw new GraphError('Unknown post type: ' + post.kind, 'BAD_POST');
      }
      r.url = fbUrl(post.kind, r);
      r.commentOn = r.postId || r.objectId;
      return r;
    }

    /* ---------- Instagram ---------- */
    async function publicUrl(file, cache, o) {
      const key = file.id || file.name;
      if (cache && cache.has(key)) return cache.get(key);
      const p = (async () => {
        let f = file;
        if (!isVideo(file) && !/jpe?g/i.test(file.type)) f = await toJpeg(file);
        return deps.uploadPublic(f, { onProgress: (p) => prog(o, p * 0.6) });
      })();
      if (cache) cache.set(key, p);
      return p;
    }
    async function waitContainer(id, token, label) {
      const t0 = now(); let delay = pollMs;
      for (;;) {
        const r = await graph(id, { token, params: { fields: 'status_code,status' } });
        const sc = r && r.status_code;
        if (sc === 'FINISHED' || sc === 'PUBLISHED') return r;
        if (sc === 'ERROR' || sc === 'EXPIRED') throw new GraphError(`Instagram could not process the ${label}: ${(r && r.status) || sc}`, 'IG_' + sc);
        if (now() - t0 > pollTimeoutMs) throw new GraphError('Instagram took too long to process the media.', 'IG_TIMEOUT');
        await sleep(delay); delay = Math.min(Math.round(delay * 1.5), 15000);
      }
    }
    async function igContainer(ig, params) {
      const r = await graph(`${ig.id}/media`, { method: 'POST', token: ig.token, params });
      return r.id;
    }
    async function igPublish(ig, post, files, o = {}) {
      const cache = o.publicCache || new Map();
      const caption = captionFor(post);
      let creation;
      if (post.kind === 'carousel') {
        const kids = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i]; const pub = await publicUrl(f, cache, o);
          const params = isVideo(f) ? { media_type: 'VIDEO', video_url: pub.url, is_carousel_item: 'true' } : { image_url: pub.url, is_carousel_item: 'true' };
          kids.push(await igContainer(ig, params));
        }
        for (const k of kids) await waitContainer(k, ig.token, 'carousel item');
        creation = await igContainer(ig, { media_type: 'CAROUSEL', children: kids.join(','), caption });
      } else {
        const f = files[0]; const pub = await publicUrl(f, cache, o);
        let params;
        if (post.kind === 'story') params = isVideo(f) ? { media_type: 'STORIES', video_url: pub.url } : { media_type: 'STORIES', image_url: pub.url };
        else if (isVideo(f)) {
          params = { media_type: 'REELS', video_url: pub.url, caption, share_to_feed: post.kind === 'reel' ? String(post.shareToFeed !== false) : 'true' };
          if (post.coverFileId && o.coverFile) params.cover_url = (await publicUrl(o.coverFile, cache, o)).url;
          else if (post.thumbOffset != null && post.thumbOffset !== '') params.thumb_offset = String(Math.max(0, Math.round(+post.thumbOffset * 1000)));
        } else params = { image_url: pub.url, caption };
        creation = await igContainer(ig, params);
      }
      prog(o, 70);
      await waitContainer(creation, ig.token, post.kind === 'carousel' ? 'carousel' : post.kind === 'story' ? 'story' : isVideo(files[0]) ? 'video' : 'image');
      prog(o, 90);
      const pub = await graph(`${ig.id}/media_publish`, { method: 'POST', token: ig.token, params: { creation_id: creation } });
      let url = '';
      try { const p = await graph(pub.id, { token: ig.token, params: { fields: 'permalink' } }); url = (p && p.permalink) || ''; } catch (_) {}
      prog(o, 100);
      return { objectId: pub.id, mediaId: pub.id, containerId: creation, url, commentOn: pub.id };
    }
    async function comment(token, objectId, message) {
      return graph(`${objectId}/comments`, { method: 'POST', token, params: { message } });
    }
    async function igQuota(ig) {
      const r = await graph(`${ig.id}/content_publishing_limit`, { token: ig.token, params: { fields: 'quota_usage,config' } });
      const d = (r && r.data && r.data[0]) || {};
      return { used: +d.quota_usage || 0, total: (d.config && +d.config.quota_total) || IG_LIMIT_DEFAULT };
    }
    async function updateSchedule(page, result, whenMs) {
      return graph(result.postId || result.objectId, { method: 'POST', token: page.token, params: { scheduled_publish_time: unix(whenMs) } });
    }
    async function deleteObject(token, id) { return graph(id, { method: 'DELETE', token }); }

    /* ---------- job runner ---------- */
    /**
     * Run every due target of one post. Mutates post.results and returns {changed}.
     * lookup(key) -> {page} | {ig} account objects with tokens, or null when not connected.
     * opts: {retries=2, retryDelays=[30000,120000], onChange(post), igQuotaCheck=true, coverFile}
     */
    async function runDue(post, files, lookup, opts = {}) {
      const t = now();
      const retries = opts.retries == null ? 2 : opts.retries;
      const delays = opts.retryDelays || [30000, 120000];
      const changed = () => { post.status = summarize(post, now()); try { opts.onChange && opts.onChange(post); } catch (_) {} };
      if (post.paused) return { changed: false };
      const rs = Object.values(post.results || {});
      const due = rs.filter((r) => (r.status === 'waiting' || r.status === 'retry') && r.at <= t);
      const comments = rs.filter((r) => r.commentPending && r.commentAt <= t);
      if (!due.length && !comments.length) return { changed: false };
      const publicCache = new Map();
      try {
        for (const r of due) {
          const acc = lookup(r.key);
          r.status = 'running'; r.error = null; r.startedAt = now(); r.progress = 0; changed();
          const o = { publicCache, coverFile: opts.coverFile, onProgress: (p) => { r.progress = p; opts.onProgress && opts.onProgress(post, r); } };
          try {
            if (!acc) throw new GraphError('This account is not connected any more. Reconnect it in Accounts.', 'NO_ACCOUNT');
            const v = validate({ ...post, targets: [r.key] });
            if (v.length) throw new GraphError(v[0], 'BAD_POST');
            if (r.platform === 'fb') {
              let scheduleAt = null;
              if (r.mode === 'native') {
                if (nativeOK(post, r.when, now())) scheduleAt = r.when;
                else { r.mode = 'page'; if (r.when > now()) { r.status = 'waiting'; r.at = r.when; changed(); continue; } }
              }
              const res = await fbPublish(acc.page, post, files, { ...o, scheduleAt });
              Object.assign(r, { objectId: res.objectId, postId: res.postId || null, videoId: res.videoId || null, url: res.url, commentOn: res.commentOn, status: scheduleAt ? 'scheduled' : 'done', doneAt: now(), progress: 100 });
              const msg = commentFor(post);
              if (msg) {
                if (scheduleAt) { r.commentPending = true; r.commentAt = r.when + 3 * 60 * 1000; r.commentTries = 0; }
                else { try { await comment(acc.page.token, res.commentOn, msg); r.commentDone = true; } catch (e) { r.commentError = e.message; } }
              }
            } else {
              if (opts.igQuotaCheck !== false) {
                try {
                  const q = await igQuota(acc.ig);
                  r.quota = q;
                  if (q.used >= q.total) { r.status = 'waiting'; r.at = now() + 30 * 60 * 1000; r.note = 'Waiting for a free Instagram slot (' + q.used + '/' + q.total + ' in 24 h)'; changed(); continue; }
                } catch (_) { /* quota endpoint is advisory */ }
              }
              const res = await igPublish(acc.ig, post, files, o);
              Object.assign(r, { objectId: res.objectId, mediaId: res.mediaId, url: res.url, commentOn: res.commentOn, status: 'done', doneAt: now(), progress: 100, note: null });
              const msg = commentFor(post);
              if (msg) { try { await comment(acc.ig.token, res.commentOn, msg); r.commentDone = true; } catch (e) { r.commentError = e.message; } }
            }
          } catch (e) {
            r.attempts = (r.attempts || 0) + 1;
            r.error = (e && e.message) || String(e);
            r.errorCode = e && e.code;
            if (r.attempts <= retries && retriable(e)) { r.status = 'retry'; r.at = now() + (delays[r.attempts - 1] || delays[delays.length - 1]); }
            else r.status = 'failed';
          }
          changed();
        }
        for (const r of comments) {
          const acc = lookup(r.key);
          try {
            if (!acc) throw new GraphError('Account not connected', 'NO_ACCOUNT');
            await comment(acc.page ? acc.page.token : acc.ig.token, r.commentOn || r.postId || r.objectId, commentFor(post));
            r.commentPending = false; r.commentDone = true;
          } catch (e) {
            r.commentTries = (r.commentTries || 0) + 1; r.commentError = e.message;
            if (r.commentTries >= 3) r.commentPending = false; else r.commentAt = now() + 5 * 60 * 1000;
          }
          changed();
        }
      } finally {
        const paths = [];
        for (const p of publicCache.values()) { try { const v = await p; if (v && v.path) paths.push(v.path); } catch (_) {} }
        if (paths.length && deps.deletePublic) { try { await deps.deletePublic(paths); } catch (_) {} }
      }
      return { changed: true };
    }

    return { fbPublish, igPublish, comment, igQuota, updateSchedule, deleteObject, runDue, waitContainer };
  }

  return { createPublisher, GraphError, captionFor, commentFor, nativeOK, planTargets, summarize, isFinished, detectKind, validate, normTags, fbUrl, isVideo, MIN_NATIVE_MS, MAX_NATIVE_MS, IG_LIMIT_DEFAULT };
});
