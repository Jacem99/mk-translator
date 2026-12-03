/* MK Translator - offline EN<->AR dictionary */
'use strict';

const POS_AR = {
  noun: 'اسم', verb: 'فعل', adj: 'صفة', adv: 'ظرف', phrase: 'عبارة',
  prep_phrase: 'شبه جملة', prep: 'حرف جر', conj: 'حرف عطف', pron: 'ضمير',
  intj: 'تعجب', num: 'عدد', proverb: 'مثل', name: 'اسم علم', det: 'أداة',
  contraction: 'اختصار'
};

let DICT = {}, WORDS = [], WORDS_LC = [], AR_INDEX = {}, AR_KEYS = [], FORMS = {};
let history_ = JSON.parse(localStorage.getItem('mkt_history') || '[]');
let favs = new Set(JSON.parse(localStorage.getItem('mkt_favs') || '[]'));
let currentTab = 'search';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- Arabic normalization (mirrors the data pipeline) ---------- */
const AR_DIAC = /[ً-ْٰـ]/g;
function normAr(s) {
  return String(s).replace(AR_DIAC, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
}
const isAr = s => /[؀-ۿ]/.test(s);

/* ---------- loading ---------- */
async function fetchWithProgress(url, bar, from, to) {
  // Inside the APK, read packaged assets through the native bridge:
  // file:// XHR is blocked on some WebView generations.
  if (window.AndroidAssets && window.AndroidAssets.read) {
    const txt = window.AndroidAssets.read(url);
    if (txt == null) throw new Error('asset read failed ' + url);
    bar.style.width = to + '%';
    return JSON.parse(txt);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error('fetch failed ' + url);
  const total = +(r.headers.get('Content-Length') || 0);
  const rd = r.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const {done, value} = await rd.read();
    if (done) break;
    chunks.push(value); got += value.length;
    if (total) bar.style.width = (from + (to - from) * got / total).toFixed(1) + '%';
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function load() {
  const bar = $('progressBar');
  try {
    DICT = await fetchWithProgress('data/dict-en.json', bar, 0, 70);
    AR_INDEX = await fetchWithProgress('data/index-ar.json', bar, 70, 90);
    FORMS = await fetchWithProgress('data/forms.json', bar, 90, 98);
  } catch (e) {
    $('loader').querySelector('p').textContent = 'حصلت مشكلة في تحميل القاموس. جرّب تعيد فتح التطبيق.';
    return;
  }
  WORDS = Object.keys(DICT).sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
  WORDS_LC = WORDS.map(w => w.toLowerCase());
  AR_KEYS = Object.keys(AR_INDEX).sort();
  bar.style.width = '100%';
  $('loader').classList.add('hidden');
  renderHome();
}

/* ---------- search ---------- */
function lowerBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = [];
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function firstMeaning(w) {
  const e = DICT[w];
  if (!e) return '';
  for (const b of e.b) for (const s of b.senses) if (s.ar.length) return s.ar[0][0];
  return '';
}
function firstPos(w) {
  const e = DICT[w];
  return e && e.b.length ? (POS_AR[e.b[0].pos] || e.b[0].pos) : '';
}

function searchEn(qRaw) {
  const q = qRaw.toLowerCase().trim();
  const out = [];
  // exact
  const exact = WORDS.find(w => w.toLowerCase() === q);
  if (exact) out.push({w: exact, tag: ''});
  // prefix
  let i = lowerBound(WORDS_LC, q);
  while (i < WORDS_LC.length && WORDS_LC[i].startsWith(q) && out.length < 12) {
    if (!out.some(o => o.w === WORDS[i])) out.push({w: WORDS[i], tag: ''});
    i++;
  }
  // inflected form redirect
  if (!out.length && FORMS[q]) {
    for (const w of FORMS[q]) out.push({w, tag: `تصريف لـ ${q}`});
  }
  // fuzzy
  if (!out.length && q.length > 2) {
    const maxD = q.length <= 4 ? 1 : 2;
    const scored = [];
    for (const w of WORDS) {
      const lw = w.toLowerCase();
      if (lw[0] !== q[0]) continue;
      const d = lev(q, lw, maxD);
      if (d <= maxD) scored.push([d, lw.length, w]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const s of scored.slice(0, 8)) out.push({w: s[2], tag: 'هل تقصد؟'});
  }
  return out;
}

function searchAr(qRaw) {
  const q = normAr(qRaw.trim());
  const out = [];
  let i = lowerBound(AR_KEYS, q);
  let count = 0;
  while (i < AR_KEYS.length && AR_KEYS[i].startsWith(q) && count < 8) {
    const term = AR_KEYS[i];
    const ws = AR_INDEX[term];
    for (const w of ws.slice(0, 3)) {
      out.push({w, term, tag: ''});
      count++;
      if (count >= 8) break;
    }
    i++;
  }
  return out;
}

function renderResults(q) {
  const box = $('results');
  if (!q.trim()) { box.innerHTML = ''; return; }
  const rows = isAr(q) ? searchAr(q) : searchEn(q);
  if (!rows.length) {
    box.innerHTML = `<div class="notfound">الكلمة <span class="nf-word">«${esc(q)}»</span> مش موجودة في القاموس المحلي.<br>جرّب تهجية تانية.</div>`;
    return;
  }
  box.innerHTML = rows.map(r => {
    const mean = firstMeaning(r.w);
    const sub = r.tag ? esc(r.tag) : (r.term ? `«${esc(r.term)}»` : esc(mean));
    return `<button class="result-row" data-w="${esc(r.w)}">
      <span><span class="en">${esc(r.w)}</span><br><span class="hint">${sub}</span></span>
      <span class="pos-tag">${esc(firstPos(r.w))}</span>
    </button>`;
  }).join('');
  box.querySelectorAll('.result-row').forEach(b =>
    b.addEventListener('click', () => showWord(b.dataset.w)));
}

/* ---------- speech ---------- */
let voices = [];
function refreshVoices() { try { voices = speechSynthesis.getVoices(); } catch (e) { voices = []; } }
if ('speechSynthesis' in window) { refreshVoices(); speechSynthesis.onvoiceschanged = () => { refreshVoices(); const st = $('settingsSection'); if (st && !st.classList.contains('hidden')) fillVoiceSelects(); }; }

function normLang(l) { return (l || '').replace('_', '-').toLowerCase(); }

function ttsVoices() {
  if (window.AndroidTTS && window.AndroidTTS.getVoices) {
    try {
      return JSON.parse(AndroidTTS.getVoices()).map(v => ({name: v.name, lang: (v.lang || '').replace('_', '-')}));
    } catch (e) { return []; }
  }
  return voices;
}

function speak(text, lang) {
  const rate = parseFloat(localStorage.getItem('mkt_rate') || '1');
  const key = lang === 'en-GB' ? 'mkt_voice_uk' : lang === 'en-US' ? 'mkt_voice_us' : 'mkt_voice_ar';
  const saved = localStorage.getItem(key) || '';
  if (window.AndroidTTS && window.AndroidTTS.speak) { AndroidTTS.speak(text, lang, rate, saved); return; }
  if (!('speechSynthesis' in window)) { toast('النطق الصوتي مش متاح على الجهاز ده'); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = rate;
  const pref = normLang(lang);
  let v = saved ? voices.find(x => x.name === saved) : null;
  if (!v) v = voices.find(x => normLang(x.lang) === pref) ||
             voices.find(x => normLang(x.lang).startsWith(pref.split('-')[0]));
  if (v) u.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

/* ---------- settings ---------- */
const VOICE_DEFS = [
  {sel: 'voiceUk', note: 'voiceUkNote', store: 'mkt_voice_uk', match: l => normLang(l) === 'en-gb', label: 'بريطاني'},
  {sel: 'voiceUs', note: 'voiceUsNote', store: 'mkt_voice_us', match: l => normLang(l) === 'en-us', label: 'أمريكي'},
  {sel: 'voiceAr', note: 'voiceArNote', store: 'mkt_voice_ar', match: l => normLang(l).startsWith('ar'), label: 'عربي'}
];

function fillVoiceSelects() {
  const vs = ttsVoices();
  for (const d of VOICE_DEFS) {
    const el = $(d.sel), note = $(d.note);
    const list = vs.filter(v => d.match(v.lang));
    const saved = localStorage.getItem(d.store) || '';
    el.innerHTML = '<option value="">تلقائي (أقرب صوت متاح)</option>' +
      list.map(v => `<option value="${esc(v.name)}"${v.name === saved ? ' selected' : ''}>${esc(v.name)}</option>`).join('');
    if (!(saved && list.some(v => v.name === saved))) el.value = '';
    note.textContent = list.length
      ? `${list.length.toLocaleString('ar-EG')} صوت متاح على الجهاز`
      : `مفيش صوت ${d.label} منفصل متاح على الجهاز — هيتم استخدام أقرب صوت موجود.`;
    el.onchange = () => localStorage.setItem(d.store, el.value);
  }
}

function showSettings() {
  $('homeSection').classList.add('hidden');
  $('aboutSection').classList.add('hidden');
  $('wordSection').classList.add('hidden');
  $('settingsSection').classList.remove('hidden');
  fillVoiceSelects();
  window.scrollTo(0, 0);
}

/* ---------- word view ---------- */
function highlight(sentence, token) {
  const re = new RegExp('\\b(' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')\\b', 'i');
  return esc(sentence).replace(re, '<mark>$1</mark>');
}

function showWord(w) {
  const e = DICT[w];
  if (!e) return;
  addHistory(w);
  $('homeSection').classList.add('hidden');
  $('aboutSection').classList.add('hidden');
  $('results').innerHTML = '';
  const sec = $('wordSection');
  sec.classList.remove('hidden');

  const blocks = e.b.map(b => {
    const posAr = POS_AR[b.pos] || b.pos;
    const forms = [];
    if (b.pos === 'verb') {
      forms.push(`<span class="form-chip">V1 <b>${esc(e.w)}</b></span>`);
      if (b.f && b.f.v2) forms.push(`<span class="form-chip">V2 <b>${esc(b.f.v2)}</b></span>`);
      if (b.f && b.f.v3) forms.push(`<span class="form-chip">V3 <b>${esc(b.f.v3)}</b></span>`);
      if (b.f && b.f.ing) forms.push(`<span class="form-chip">-ing <b>${esc(b.f.ing)}</b></span>`);
    } else if (b.f && b.f.pl) {
      forms.push(`<span class="form-chip">الجمع <b>${esc(b.f.pl)}</b></span>`);
    }
    const senses = b.senses.map((s, i) => `
      <div class="sense-card">
        <div class="sense-head">
          <span class="sense-num">${(i + 1).toLocaleString('ar-EG')}</span>
          <span class="sense-gloss">${esc(s.g || 'معنى')}</span>
        </div>
        <div class="sense-ar">${s.ar.map(a =>
          `<span class="ar-meaning">${esc(a[0])}${a[1] ? `<small>${esc(a[1])}</small>` : ''}</span>`).join('')}
        </div>
      </div>`).join('');
    return `<span class="pos-chip">${posAr}</span>
      ${forms.length ? `<div class="forms-row">${forms.join('')}</div>` : ''}
      ${senses}`;
  }).join('');

  const uk = e.b.find(b => b.uk);
  const ipaHtml = uk ? `<div class="ipa-row">
      <span class="ipa">🇬🇧 <b>${esc(uk.uk)}</b></span>
      ${uk.us && uk.us !== uk.uk ? `<span class="ipa">🇺🇸 <b>${esc(uk.us)}</b></span>` : ''}
    </div>` : '';

  sec.innerHTML = `
    <div class="head">
      <div class="word-title-row">
        <span class="word-title">${esc(e.w)}</span>
        <button class="fav-btn" id="favBtn" aria-label="مفضلة">${favs.has(w) ? '★' : '♡'}</button>
      </div>
      ${ipaHtml}
      <div class="say-row">
        <button class="say-btn" id="sayUk">🔊 🇬🇧 نطق بريطاني</button>
        <button class="say-btn us" id="sayUs">🔊 🇺🇸 نطق أمريكي</button>
      </div>
    </div>
    ${blocks}
    <button class="ex-btn" id="exBtn">📖 أمثلة${e.ex ? ' (' + e.ex.length.toLocaleString('ar-EG') + ')' : ''}</button>
    <div id="examplesBox"></div>`;

  sec.querySelectorAll('.ar-meaning').forEach(el =>
    el.addEventListener('click', () => speak(el.firstChild.textContent.trim(), 'ar')));
  $('sayUk').addEventListener('click', () => speak(e.w, 'en-GB'));
  $('sayUs').addEventListener('click', () => speak(e.w, 'en-US'));
  $('favBtn').addEventListener('click', ev => {
    if (favs.has(w)) { favs.delete(w); ev.target.textContent = '♡'; }
    else { favs.add(w); ev.target.textContent = '★'; }
    localStorage.setItem('mkt_favs', JSON.stringify([...favs]));
    renderHome();
  });
  $('exBtn').addEventListener('click', () => {
    const box = $('examplesBox');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    if (!e.ex || !e.ex.length) {
      box.innerHTML = '<div class="no-ex">مفيش أمثلة مترجمة متاحة للكلمة دي في القاعدة المحلية لحد دلوقتي.</div>';
      return;
    }
    box.innerHTML = '<div class="examples">' + e.ex.map((x, i) => `
      <div class="example-card">
        <div class="example-en">${highlight(x[0], x[2])}</div>
        <div class="example-ar">${esc(x[1])} <button class="mini-say" data-i="${i}" aria-label="استمع">🔊</button></div>
      </div>`).join('') + '</div>';
    box.querySelectorAll('.mini-say').forEach(b =>
      b.addEventListener('click', () => speak(e.ex[+b.dataset.i][1], 'ar')));
  });
  switchTab('search', true);
  sec.scrollIntoView();
}

/* ---------- history & favourites ---------- */
function addHistory(w) {
  history_ = [w, ...history_.filter(x => x !== w)].slice(0, 40);
  localStorage.setItem('mkt_history', JSON.stringify(history_));
  renderHome();
}

function chipList(el, words, emptyEl) {
  el.innerHTML = words.map(w => `<button class="chip" data-w="${esc(w)}"><span style="direction:ltr">${esc(w)}</span></button>`).join('');
  el.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => showWord(c.dataset.w)));
  if (emptyEl) emptyEl.classList.toggle('hidden', words.length > 0);
}

function renderHome() {
  chipList($('favList'), [...favs].slice(-24).reverse(), $('favEmpty'));
  chipList($('historyList'), history_.slice(0, 24), $('historyEmpty'));
}

function renderListPage(title, words, emptyMsg) {
  const sec = $('wordSection');
  $('homeSection').classList.add('hidden');
  $('aboutSection').classList.add('hidden');
  sec.classList.remove('hidden');
  sec.innerHTML = `<h2 style="color:var(--teal);font-size:1.05rem;margin-bottom:10px">${title}</h2>` +
    (words.length
      ? `<div class="results">${words.map(w =>
          `<button class="result-row" data-w="${esc(w)}">
             <span><span class="en">${esc(w)}</span><br><span class="hint">${esc(firstMeaning(w))}</span></span>
             <span class="pos-tag">${esc(firstPos(w))}</span>
           </button>`).join('')}</div>`
      : `<p class="empty-note">${emptyMsg}</p>`);
  sec.querySelectorAll('.result-row').forEach(b =>
    b.addEventListener('click', () => showWord(b.dataset.w)));
}

/* ---------- tabs ---------- */
function switchTab(tab, keepWord) {
  currentTab = tab;
  $('settingsSection').classList.add('hidden');
  $('translateSection').classList.toggle('hidden', tab !== 'translate');
  if (tab === 'translate') {
    $('wordSection').classList.add('hidden');
    $('homeSection').classList.add('hidden');
    showTranslate();
  }
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('aboutSection').classList.toggle('hidden', tab !== 'about');
  if (tab === 'search') {
    if (!keepWord) {
      $('wordSection').classList.add('hidden');
      $('homeSection').classList.remove('hidden');
    }
  } else if (tab === 'favs') {
    renderListPage('⭐ الكلمات المفضلة', [...favs].reverse(), 'لسه مفيش كلمات مفضلة.');
  } else if (tab === 'history') {
    renderListPage('🕘 سجل البحث', history_, 'لسه مفيش بحث سابق.');
  } else if (tab === 'about') {
    $('wordSection').classList.add('hidden');
    $('homeSection').classList.add('hidden');
  }
}

/* ---------- misc ---------- */
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
}

/* ---------- theme & font ---------- */
const FONT_STEPS = [14, 15.5, 17, 19, 21];
function applyFont(px) {
  document.documentElement.style.setProperty('--fs', px + 'px');
  localStorage.setItem('mkt_font', String(px));
}
function stepFont(dir) {
  const cur = parseFloat(localStorage.getItem('mkt_font') || '17');
  let i = FONT_STEPS.findIndex(s => Math.abs(s - cur) < .6);
  if (i < 0) i = 2;
  i = Math.min(FONT_STEPS.length - 1, Math.max(0, i + dir));
  applyFont(FONT_STEPS[i]);
}
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $('themeToggle').textContent = t === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('mkt_theme', t);
  document.querySelector('meta[name="theme-color"]').content = t === 'dark' ? '#101a19' : '#0d5c56';
}

/* ---------- wire up ---------- */
$('searchInput').addEventListener('input', e => {
  $('clearSearch').classList.toggle('hidden', !e.target.value);
  $('wordSection').classList.add('hidden');
  $('homeSection').classList.toggle('hidden', !!e.target.value);
  renderResults(e.target.value);
});
$('searchInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const first = $('results').querySelector('.result-row');
    if (first) showWord(first.dataset.w);
  }
});
$('clearSearch').addEventListener('click', () => {
  $('searchInput').value = '';
  $('searchInput').dispatchEvent(new Event('input'));
  $('searchInput').focus();
});
$('fontPlus').addEventListener('click', () => stepFont(1));
$('fontMinus').addEventListener('click', () => stepFont(-1));
$('themeToggle').addEventListener('click', () =>
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
document.querySelectorAll('.nav-btn').forEach(b =>
  b.addEventListener('click', () => switchTab(b.dataset.tab)));
$('settingsBtn').addEventListener('click', showSettings);

const rateRange = $('rateRange');
rateRange.value = parseFloat(localStorage.getItem('mkt_rate') || '1');
function updRateLabel() {
  $('rateVal').textContent = parseFloat(rateRange.value).toLocaleString('ar-EG', {minimumFractionDigits: 1, maximumFractionDigits: 2}) + 'x';
}
rateRange.addEventListener('input', () => { localStorage.setItem('mkt_rate', rateRange.value); updRateLabel(); });
updRateLabel();
document.querySelectorAll('.test-btn').forEach(b => b.addEventListener('click', () => {
  const t = b.dataset.test;
  if (t === 'uk') speak('This is a test of the British voice.', 'en-GB');
  else if (t === 'us') speak('This is a test of the American voice.', 'en-US');
  else speak('مرحبًا! هذا اختبار للصوت العربي.', 'ar');
}));

let lastY = window.scrollY;
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  const tb = document.querySelector('.topbar');
  if (y > 80 && y > lastY + 4) tb.classList.add('top-hidden');
  else if (y < lastY - 4 || y <= 80) tb.classList.remove('top-hidden');
  lastY = y;
}, {passive: true});

applyFont(parseFloat(localStorage.getItem('mkt_font') || '17'));
applyTheme(localStorage.getItem('mkt_theme') ||
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

// No service worker inside the APK: assets are already local, and an active SW
// intercepting appassets.androidplatform.net can break WebView asset loading.
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !window.AndroidTTS) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
load();

/* ---------- sentence translation (OPUS-MT, on-device) ---------- */
const TR_MODELS = {
  'en-ar': { id: 'Xenova/opus-mt-en-ar', label: 'إنجليزي ← عربي', outLang: 'ar' },
  'ar-en': { id: 'Xenova/opus-mt-ar-en', label: 'عربي ← إنجليزي', outLang: 'en-US' }
};
const TR_SIZE_MB = 111;
let trDir = localStorage.getItem('mkt_tr_dir') || 'en-ar';
let trPipes = {};
let trLibPromise = null;
let trReady = { 'en-ar': localStorage.getItem('mkt_tr_ready_en-ar') === '1',
                'ar-en': localStorage.getItem('mkt_tr_ready_ar-en') === '1' };
const trInApk = () => !!(window.AndroidAssets && window.AndroidAssets.modelStatus);

function trLoadLib() {
  if (!trLibPromise) {
    const url = trInApk() ? 'https://mk-models.local/vendor/transformers.min.js' : 'vendor/transformers.min.js';
    trLibPromise = import(url).then(m => {
      m.env.backends.onnx.wasm.numThreads = 1;
      m.env.backends.onnx.wasm.wasmPaths = trInApk()
        ? 'https://mk-models.local/vendor/'
        : new URL('vendor/', location.href).href;
      if (trInApk()) {
        m.env.remoteHost = 'https://mk-models.local/models/';
        m.env.remotePathTemplate = '{host}{model}/{file}';
      }
      return m;
    });
  }
  return trLibPromise;
}

function trCheckReady() {
  if (!trInApk()) return;
  try {
    for (const d of ['en-ar', 'ar-en']) {
      if (AndroidAssets.modelStatus(d) === 'ready') {
        trReady[d] = true;
        localStorage.setItem('mkt_tr_ready_' + d, '1');
      }
    }
  } catch (e) {}
}

function showTranslate() {
  $('dirEnAr').classList.toggle('active', trDir === 'en-ar');
  $('dirArEn').classList.toggle('active', trDir === 'ar-en');
  trRenderModelCard();
  trRenderHist();
}

function trRenderModelCard() {
  const card = $('trModelCard');
  if (trReady[trDir]) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('trModelMsg').textContent = `موديل الترجمة (${TR_MODELS[trDir].label}) مش متنزّل على الجهاز لسه. حجمه حوالي ${TR_SIZE_MB.toLocaleString('ar-EG')} ميجا — بيتنزّل مرة واحدة وبعدها بيشتغل أوفلاين تمامًا.`;
  $('trDlBtn').textContent = `⬇️ نزّل الموديل (${TR_SIZE_MB.toLocaleString('ar-EG')} ميجا)`;
  $('trDlBtn').classList.remove('hidden');
  $('trDlWrap').classList.add('hidden');
}

async function trDownload() {
  $('trDlBtn').classList.add('hidden');
  $('trDlWrap').classList.remove('hidden');
  const bar = $('trDlBar'), pct = $('trDlPct');
  if (trInApk()) {
    AndroidAssets.downloadModel(trDir);
    await new Promise(res => {
      const iv = setInterval(() => {
        let p;
        try { p = JSON.parse(AndroidAssets.dlProgress()); } catch (e) { return; }
        if (p.total > 0) {
          const pc = Math.min(100, 100 * p.done / p.total);
          bar.style.width = pc.toFixed(1) + '%';
          pct.textContent = `${(p.done / 1048576).toLocaleString('ar-EG', {maximumFractionDigits: 1})} / ${(p.total / 1048576).toLocaleString('ar-EG', {maximumFractionDigits: 0})} ميجا`;
        }
        if (p.state === 'done' || p.state === 'error') {
          clearInterval(iv);
          if (p.state === 'done') { trCheckReady(); res(); }
          else {
            pct.textContent = 'حصلت مشكلة في التنزيل. اتأكد من النت وجرّب تاني.';
            $('trDlBtn').classList.remove('hidden');
          }
        }
      }, 500);
    });
  } else {
    // Web: the library downloads from Hugging Face and caches in the browser.
    try {
      await trGetPipe(trDir, (loaded, total) => {
        if (total > 0) {
          bar.style.width = Math.min(100, 100 * loaded / total).toFixed(1) + '%';
          pct.textContent = `${(loaded / 1048576).toLocaleString('ar-EG', {maximumFractionDigits: 1})} / ${(total / 1048576).toLocaleString('ar-EG', {maximumFractionDigits: 0})} ميجا`;
        }
      });
      trReady[trDir] = true;
      localStorage.setItem('mkt_tr_ready_' + trDir, '1');
    } catch (e) {
      pct.textContent = 'حصلت مشكلة في التنزيل: ' + String(e && e.message || e).slice(0, 160);
      $('trDlBtn').classList.remove('hidden');
      return;
    }
  }
  trRenderModelCard();
}

async function trGetPipe(dir, onProgress) {
  if (trPipes[dir]) return trPipes[dir];
  const lib = await trLoadLib();
  const prog = {};
  trPipes[dir] = await lib.pipeline('translation', TR_MODELS[dir].id, {
    quantized: true,
    progress_callback: p => {
      if (p.status === 'progress' && onProgress) {
        prog[p.file] = p.loaded || 0;
        const loaded = Object.values(prog).reduce((a, b) => a + b, 0);
        onProgress(loaded, TR_SIZE_MB * 1048576);
      }
    }
  });
  return trPipes[dir];
}

function trSplitSentences(text) {
  return text.split(/\n+/).map(p => p.trim()).filter(Boolean)
    .map(p => p.split(/(?<=[.!?؟…])\s+/).filter(Boolean));
}

async function trTranslate() {
  const text = $('trInput').value.trim();
  if (!text) return;
  if (!trReady[trDir]) { trRenderModelCard(); return; }
  const btn = $('trGo');
  btn.disabled = true;
  btn.textContent = 'بيترجم…';
  try {
    const pipe = await trGetPipe(trDir);
    const paras = trSplitSentences(text);
    const outParas = [];
    for (const sents of paras) {
      const outSents = [];
      for (const s of sents) {
        const r = await pipe(s);
        outSents.push(r[0].translation_text.trim());
      }
      outParas.push(outSents.join(' '));
    }
    const out = outParas.join('\n');
    $('trOut').textContent = out;
    $('trOutWrap').classList.remove('hidden');
    trSaveHist(text, out);
    trRenderHist();
  } catch (e) {
    toast('حصلت مشكلة في الترجمة: ' + String(e && e.message || e).slice(0, 120));
  }
  btn.disabled = false;
  btn.textContent = 'ترجم';
}

function trSaveHist(src, dst) {
  let h = [];
  try { h = JSON.parse(localStorage.getItem('mkt_tr_hist') || '[]'); } catch (e) {}
  h.unshift({ s: src, d: dst, dir: trDir, t: Date.now() });
  if (h.length > 20) h.length = 20;
  localStorage.setItem('mkt_tr_hist', JSON.stringify(h));
}

function trRenderHist() {
  let h = [];
  try { h = JSON.parse(localStorage.getItem('mkt_tr_hist') || '[]'); } catch (e) {}
  const wrap = $('trHistWrap');
  if (!h.length) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  $('trHist').innerHTML = h.slice(0, 10).map((x, i) => `
    <div class="tr-hist-item" data-i="${i}">
      <div class="src">${esc(x.s.length > 80 ? x.s.slice(0, 80) + '…' : x.s)}</div>
      <div class="dst">${esc(x.d.length > 80 ? x.d.slice(0, 80) + '…' : x.d)}</div>
    </div>`).join('');
  $('trHist').querySelectorAll('.tr-hist-item').forEach(el => el.addEventListener('click', () => {
    $('trInput').value = h[+el.dataset.i].s;
    $('trOut').textContent = h[+el.dataset.i].d;
    $('trOutWrap').classList.remove('hidden');
  }));
}

$('dirEnAr').addEventListener('click', () => { trDir = 'en-ar'; localStorage.setItem('mkt_tr_dir', trDir); showTranslate(); });
$('dirArEn').addEventListener('click', () => { trDir = 'ar-en'; localStorage.setItem('mkt_tr_dir', trDir); showTranslate(); });
$('trGo').addEventListener('click', trTranslate);
$('trDlBtn').addEventListener('click', trDownload);
$('trCopy').addEventListener('click', async () => {
  const t = $('trOut').textContent;
  try { await navigator.clipboard.writeText(t); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast('اتنسخت ✅');
});
$('trSay').addEventListener('click', () => speak($('trOut').textContent, TR_MODELS[trDir].outLang));
trCheckReady();

