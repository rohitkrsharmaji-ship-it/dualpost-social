/* DualPost Social · Web: demo mode. Sample Pages/Instagram accounts and a simulated Graph API,
 * so the app can be explored before the Meta app exists. Nothing is sent to Facebook in demo mode. */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});
  const P = (id, name, followers, ig, igf, group) => ({ id: 'd' + id, name, category: 'Musician/band', followers, picture: '', tasks: ['CREATE_CONTENT', 'MANAGE'], canPost: true, ig: ig ? { id: 'di' + id, username: ig, name, picture: '', followers: igf } : null, _group: group });
  const PAGES = [
    P(1, 'Lofi Hindi Beats', 412000, 'lofihindibeats', 220000, 'music'),
    P(2, 'Bollywood Unplugged', 1100000, 'bollywoodunplugged', 610000, 'music'),
    P(3, 'Desi Lofi Nights', 268000, 'desilofinights', 98000, 'music'),
    P(4, 'Retro Hindi Gaane', 530000, null, 0, 'music'),
    P(5, 'Punjabi Beats Studio', 189000, 'punjabibeats.studio', 77000, 'music'),
    P(6, 'Sad Shayari Status', 96000, null, 0, 'music'),
    P(7, 'Arijit Fan Club Hindi', 740000, 'arijitfans.hindi', 305000, 'music'),
    P(8, 'Old Is Gold Melodies', 322000, null, 0, 'music'),
    P(9, 'RN Love Couple', 251000, 'rnlovecouple', 412000, 'couple'),
    P(10, 'RN Couple Vlogs', 88000, 'rn.couple.vlogs', 132000, 'couple'),
    P(11, 'Couple Goals Hindi', 64000, null, 0, 'couple'),
    P(12, 'Bhakti Sagar', 905000, 'bhaktisagar', 350000, 'devotional'),
    P(13, 'Jai Mata Di Bhajan', 212000, null, 0, 'devotional'),
    P(14, 'Hanuman Chalisa Daily', 157000, null, 0, 'devotional'),
    P(15, 'Shiv Bhakti Songs', 133000, null, 0, 'devotional'),
    P(16, 'Kids Rhymes Hindi', 98000, null, 0, 'kids'),
    P(17, 'Chhota Bheem Rhymes', 41000, null, 0, 'kids'),
    P(18, 'Shayari Ki Duniya', 72000, null, 0, 'shayari'),
  ];
  const GROUPS = [
    { id: 'music', name: 'Music', color: '#7c5cff' }, { id: 'couple', name: 'Couple Vlogs', color: '#ff6b9a' },
    { id: 'devotional', name: 'Devotional', color: '#ff922b' }, { id: 'kids', name: 'Kids', color: '#20c997' },
    { id: 'shayari', name: 'Shayari', color: '#4dabf7' },
  ];
  let n = 1000;
  const nid = (p) => p + (++n) + Math.random().toString().slice(2, 8);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const usage = {};

  async function graph(path, o = {}) {
    const m = (o.method || 'GET').toUpperCase();
    const prm = o.params || {};
    const get = (k) => (o.form ? o.form.get(k) : prm[k]);
    if (o.onProgress) { for (const p of [20, 45, 70, 100]) { await wait(120); o.onProgress(p); } } else await wait(150);
    if (/\/photos$/.test(path)) return { id: nid('ph'), post_id: get('published') === 'false' && !get('scheduled_publish_time') ? undefined : nid('post_') };
    if (/\/feed$/.test(path)) return { id: nid('post_') };
    if (/\/videos$/.test(path)) {
      const ph = get('upload_phase');
      if (ph === 'start') return { upload_session_id: nid('s'), video_id: nid('v'), start_offset: '0', end_offset: String(get('file_size')) };
      if (ph === 'transfer') return { start_offset: '1', end_offset: '1' };
      if (ph === 'finish') return { success: true };
      return { id: nid('v') };
    }
    if (/\/(video_reels|video_stories)$/.test(path)) {
      if (get('upload_phase') === 'start') { const v = nid('v'); return { video_id: v, upload_url: 'https://rupload.demo/' + v }; }
      return { success: true, post_id: nid('post_') };
    }
    if (/\/photo_stories$/.test(path)) return { success: true, post_id: nid('post_') };
    if (/\/media$/.test(path)) return { id: nid('c') };
    if (/\/media_publish$/.test(path)) { const ig = path.split('/')[0]; usage[ig] = (usage[ig] || 0) + 1; return { id: nid('m') }; }
    if (/\/comments$/.test(path)) return { id: nid('cm') };
    if (/content_publishing_limit$/.test(path)) { const ig = path.split('/')[0]; return { data: [{ quota_usage: (usage[ig] || 0) + (ig === 'di1' ? 88 : 12), config: { quota_total: 100 } }] }; }
    if (m === 'DELETE') return { success: true };
    if (m === 'POST') return { success: true };
    const f = String(prm.fields || '');
    if (f.includes('status_code')) return { status_code: 'FINISHED', status: 'Finished: Media has been uploaded and it is ready to be published.' };
    if (f.includes('permalink')) return { permalink: 'https://www.instagram.com/p/' + path.slice(-10) + '/' };
    if (f.includes('like_count')) return { like_count: Math.floor(Math.random() * 900), comments_count: Math.floor(Math.random() * 60) };
    if (f.includes('reactions')) return { reactions: { summary: { total_count: Math.floor(Math.random() * 1500) } }, comments: { summary: { total_count: Math.floor(Math.random() * 80) } }, shares: { count: Math.floor(Math.random() * 40) } };
    return { id: path };
  }
  async function fetchRaw(url, o = {}) { if (o.onProgress) for (const p of [30, 60, 100]) { await wait(120); o.onProgress(p); } return { ok: true, status: 200, json: async () => ({ success: true }) }; }
  async function uploadPublic(file, o = {}) { if (o.onProgress) for (const p of [35, 70, 100]) { await wait(120); o.onProgress(p); } return { url: 'https://example.invalid/demo/' + encodeURIComponent(file.name || 'f'), path: 'demo/' + (file.name || 'f') }; }

  function install(S) {
    S.user = { id: 'demo', name: 'Demo user', picture: '' };
    S.pages = PAGES.map(({ _group, ...p }) => p);
    S.tokens = {}; S.pages.forEach((p) => (S.tokens[p.id] = 'demo'));
    const groups = DP.ls.get('groups', null);
    if (!groups || !groups.length) {
      DP.ls.set('groups', GROUPS.map((g) => ({ ...g, members: PAGES.filter((p) => p._group === g.id).map((p) => p.id), demo: true })));
    }
    if (!DP.ls.get('favs', null)) DP.ls.set('favs', ['d1', 'd9', 'd12']);
    if (!DP.ls.get('hashtagSets', null)) DP.ls.set('hashtagSets', [
      { id: 'hs1', name: 'Lofi', tags: '#lofi #lofihindi #slowedandreverb #lofimusic #chillvibes' },
      { id: 'hs2', name: 'Bhakti', tags: '#bhakti #bhajan #jaimatadi #harharmahadev #aarti' },
      { id: 'hs3', name: 'Couple', tags: '#couplegoals #reelsindia #love #trendingreels' },
    ]);
    if (!DP.ls.get('targetSets', null)) DP.ls.set('targetSets', [{ id: 'ts1', name: 'Evening music set', targets: ['fb:d1', 'fb:d2', 'fb:d3', 'fb:d4', 'ig:di1', 'ig:di2'] }]);
  }
  /** Sample week of posts for the calendar/queue (marked demo, removed when demo mode is turned off). */
  function samplePosts() {
    const U = DP.u; const wk = U.startOfWeek(Date.now());
    const T = (d, h, m) => wk + d * 86400000 + (h * 60 + (m || 0)) * 60000;
    const mk = (d, h, m, kind, title, targets) => {
      const when = T(d, h, m); const past = when < Date.now();
      const results = {};
      targets.forEach((k) => {
        const fb = k.startsWith('fb:');
        results[k] = { key: k, platform: fb ? 'fb' : 'ig', mode: fb && kind !== 'story' ? 'native' : 'page', at: when, when, status: past ? 'done' : (fb && kind !== 'story' ? 'scheduled' : 'waiting'), attempts: 0, url: past ? (fb ? 'https://www.facebook.com/' : 'https://www.instagram.com/') : '' };
      });
      return { id: U.uid('demo'), demo: true, title, kind, caption: title, hashtags: '', firstComment: false, targets, when, results, status: past ? 'done' : 'scheduled', fileMeta: [{ name: title.toLowerCase().replace(/\W+/g, '_') + (kind === 'photo' || kind === 'carousel' ? '.jpg' : '.mp4'), type: kind === 'photo' || kind === 'carousel' ? 'image/jpeg' : 'video/mp4', size: 0 }], files: [], createdAt: Date.now() };
    };
    return [
      mk(0, 8, 0, 'reel', 'Bhakti Sagar · Aarti', ['fb:d12', 'ig:di12']), mk(0, 13, 0, 'photo', 'Lofi Hindi Beats', ['fb:d1']),
      mk(0, 16, 30, 'reel', 'Desi Lofi Nights', ['fb:d3', 'ig:di3']), mk(0, 18, 0, 'reel', 'RN Love Couple · Goa', ['fb:d9', 'ig:di9']),
      mk(0, 20, 0, 'photo', 'Sad Shayari Status', ['fb:d6']), mk(1, 10, 30, 'story', 'Kids Rhymes · Poll', ['ig:di9']),
      mk(2, 8, 30, 'reel', 'Morning Shiv Bhajan', ['fb:d15', 'ig:di12']), mk(2, 15, 0, 'carousel', 'Retro Gaane picks', ['fb:d4']),
      mk(2, 21, 0, 'reel', 'Arijit Fan Club', ['fb:d7', 'ig:di7']), mk(3, 11, 0, 'photo', 'Kids Rhymes poster', ['fb:d16', 'ig:di10']),
      mk(3, 18, 0, 'reel', 'Lofi rain visualizer', ['fb:d1', 'ig:di1']), mk(4, 8, 0, 'reel', 'Bhakti Sagar · Aarti', ['fb:d12', 'ig:di12']),
      mk(4, 12, 30, 'story', 'RN Love Couple · Q&A', ['ig:di9']), mk(4, 15, 0, 'reel', 'Couple Vlog · Kasol', ['fb:d10', 'ig:di10']),
      mk(4, 18, 0, 'reel', 'RN Love Couple · Goa sunset', ['fb:d9', 'fb:d10', 'fb:d11', 'ig:di9', 'ig:di10']),
      mk(5, 10, 0, 'carousel', 'Lofi cover set · 4', ['fb:d1', 'ig:di1']), mk(5, 14, 0, 'photo', 'Kids Rhymes poster', ['fb:d16', 'ig:di9']),
      mk(5, 20, 30, 'reel', 'Lofi Hindi Beats', ['fb:d1', 'ig:di1']), mk(6, 9, 0, 'photo', 'Sunday Hanuman Chalisa', ['fb:d14']),
      mk(6, 13, 0, 'reel', 'Couple Vlog · Manali', ['fb:d10', 'ig:di10']), mk(6, 17, 0, 'story', 'Bhakti Sagar · Live', ['ig:di12']),
      mk(6, 19, 0, 'photo', 'Old Is Gold Melodies', ['fb:d8']), mk(6, 21, 0, 'carousel', 'Weekend lofi set · 5', ['fb:d1', 'ig:di2']),
    ];
  }
  DP.demo = { graph, fetchRaw, uploadPublic, install, samplePosts, GROUPS };
})();
