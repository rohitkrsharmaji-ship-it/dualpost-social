/* DualPost Social · Web: captions + hashtags with the user's own AI key (any OpenAI-compatible API),
 * with a local template fallback when no key is set. The key stays in this browser. */
(function () {
  'use strict';
  const DP = (window.DP = window.DP || {});
  const { u } = DP;

  const cfg = () => { const s = DP.ls.get('settings', {}); return { key: s.aiKey || '', endpoint: (s.aiEndpoint || 'https://api.openai.com/v1').replace(/\/+$/, ''), model: s.aiModel || 'gpt-4o-mini' }; };
  const hasKey = () => !!cfg().key;

  function topicFromName(name) {
    return String(name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_\-.]+/g, ' ').replace(/\b(final|v\d+|copy|edit|new|hd|4k|1080p|720p|img|vid|reel|story)\b/gi, ' ').replace(/\d{3,}/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const KIND = { reel: 'Instagram/Facebook Reel', video: 'video post', photo: 'photo post', carousel: 'carousel (multi-image) post', story: 'story' };

  /* ---------- local fallback ---------- */
  const TPL = {
    Hinglish: ['{T} ka naya post aa gaya! Pura dekho aur share karo.', '{T} — ye wala aapko pakka pasand aayega. Comment mein batao!', 'Aaj ka special: {T}. Like karo aur doston ko tag karo!', '{T} vibes only. Save kar lo baad ke liye!'],
    Hindi: ['{T} — नया पोस्ट आ गया है! पूरा देखें और शेयर करें।', '{T} आपको ज़रूर पसंद आएगा। कमेंट में बताइए!', 'आज का खास: {T}। लाइक करें और दोस्तों को टैग करें!'],
    English: ['{T} is here! Watch till the end and share it.', 'New drop: {T}. Tell us what you think in the comments!', '{T} — save this one for later and tag a friend.'],
  };
  function localCaption({ fileName, lang = 'Hinglish', hint }) {
    const topic = (hint || topicFromName(fileName) || 'New post').replace(/\b\w/g, (c) => c.toUpperCase());
    const list = TPL[lang] || TPL.Hinglish;
    const cap = list[Math.floor(Math.random() * list.length)].replace('{T}', topic);
    const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && /^[a-z0-9]+$/.test(w)).slice(0, 4);
    const tags = [words.join(''), ...words, 'reels', 'trending', lang === 'English' ? 'viral' : 'india'].filter(Boolean);
    return { caption: cap, hashtags: u.normTags(tags.join(' ')), source: 'template' };
  }

  /* ---------- AI ---------- */
  async function aiCaption({ fileName, kind, lang = 'Hinglish', hint, current }) {
    const c = cfg();
    const sys = 'You write short, engaging social media captions for Indian creators posting on Facebook Pages and Instagram. Reply with JSON only: {"caption": string, "hashtags": string}. caption: 1-2 lines, at most 200 characters, 0-2 emojis, no hashtags inside it. hashtags: 8-15 relevant hashtags separated by spaces.';
    const langNote = lang === 'Hinglish' ? 'Hinglish (Hindi written in Roman/English letters, mixed with English)' : lang === 'Hindi' ? 'Hindi in Devanagari script' : 'English';
    const usr = `Post type: ${KIND[kind] || 'post'}\nFile name: ${fileName}\nTopic hint: ${hint || topicFromName(fileName) || '-'}\n${current ? 'Current caption (improve it): ' + current + '\n' : ''}Language: ${langNote}`;
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
    try {
      const res = await fetch(c.endpoint + '/chat/completions', {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.key },
        body: JSON.stringify({ model: c.model, temperature: 0.8, messages: [{ role: 'system', content: sys }, { role: 'user', content: usr }] }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error((j && j.error && (j.error.message || j.error)) || ('AI request failed (' + res.status + ')'));
      const txt = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '';
      const m = String(txt).replace(/```(json)?/g, '').match(/\{[\s\S]*\}/);
      if (!m) throw new Error('The AI reply was not in the expected format.');
      const o = JSON.parse(m[0]);
      return { caption: String(o.caption || '').replace(/#\S+/g, '').trim(), hashtags: u.normTags(o.hashtags || ''), source: 'ai' };
    } finally { clearTimeout(t); }
  }
  async function caption(args) {
    if (DP.admin && !DP.admin.isEnabled('ai')) return localCaption(args);
    if (!hasKey()) return localCaption(args);
    return aiCaption(args);
  }
  async function test() { return aiCaption({ fileName: 'test_lofi_song.mp4', kind: 'reel', lang: 'English' }); }
  DP.ai = { caption, localCaption, hasKey, test, topicFromName };
})();
