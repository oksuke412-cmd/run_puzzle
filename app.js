// app.js — 画面、保存、実績と演出（team.js からも使うので、ブロックで囲まずに置く）
const NS = 'http://www.w3.org/2000/svg';
const DATA_KEY = 'prefpuzzle.data', OLD_KEY = 'prefpuzzle.runs.v1', SEEN = 'prefpuzzle.seen.v1', INST = 'prefpuzzle.install.closed';
const DATA_VERSION = 3;
const APP_VERSION = '2026-12-23c';   // 報告メールに入れる版
const $ = id => document.getElementById(id);
const REG = Ach.REG;
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic",sans-serif';
const WEAK = 0.026;            // これより判定のずれが大きいと「どの県にもあまり似ていない」
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI;
const MP = ([lon, lat]) => [(lon - 128.4) * 10, -(merc(lat) - merc(45.8)) * 10];   // 日本地図の座標
const el = (tag, attrs = {}, txt) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (txt != null) e.textContent = txt; return e; };
const h = (tag, attrs = {}, txt) => { const e = document.createElement(tag); for (const k in attrs) e[k] = attrs[k]; if (txt != null) e.textContent = txt; return e; };
const pathD = (rings, P) => rings.map(r => 'M' + r.map(p => P(p).map(v => v.toFixed(2)).join(',')).join('L') + 'Z').join('');
// 点の3つ目が 1 なら、そこで線を切る（島へ移動したところ）
const lineD = (pts, P) => pts.map((p, i) => (i === 0 || p[2] === 1 ? 'M' : 'L') + P(p).map(v => v.toFixed(2)).join(',')).join('');
const llOf = pts => Core.pieces(pts).map(pc => pc.map(([lo, la]) => [la, lo]));   // Leaflet 用（輪ごとの線）
const round5 = pts => pts.map(p => p[2] === 1 ? [+(+p[0]).toFixed(5), +(+p[1]).toFixed(5), 1] : [+(+p[0]).toFixed(5), +(+p[1]).toFixed(5)]);
// 本島と、一緒に描ける島の輪郭（図を大きく見せる範囲に使う）
const focusRings = pr => [Core.mainRing(pr), ...Core.isleRings(pr).map(o => o.ring)];
// 島の描けぐあい：{ all:[名前], got:[名前], full }
function isleInfo(r, pr) { const all = Core.isleRings(pr); if (!all.length) return null; const got = all.filter(o => (r.isl || []).includes(o.key)); return { all: all.map(o => o.name), got: got.map(o => o.name), full: got.length === all.length }; }
const ymd = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const hav = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] + b[1]) * Math.PI / 360), (a[1] - b[1]) * 110574);
const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);

// data = { version, runs:[...], rep:{県id: 記録id}, earned:{実績id: 取った日}, lastBackup, sinceBackup, lastNudge }
// view が null なら個人の地図、チームを開いているときは team.js が作る { team, ctx:{runs, rep, earned}, ... }
let prefs = [], data = null, byPref = new Map(), reps = [], sel = null, unlocked = new Map(), view = null;
const cur = () => view ? view.ctx : data;
const runs = () => cur().runs;
const prefOf = id => prefs.find(p => p.id === id);

// ---------- 保存とデータ形式の移行 ----------
// 形式が変わったら migrate に1段足す。古いバックアップも同じ道を通って新しい形になる
function migrate(raw) {
  let d = raw;
  if (Array.isArray(d)) d = { version: 1, runs: d };                // 初期の形式（記録の配列だけ）
  if (!d || !Array.isArray(d.runs)) throw new Error('形式が違います');
  if (!d.version || d.version < 2) {
    d = { version: 2, runs: d.runs.map(r => ({ ...r, has_time: r.has_time !== false && !!r.start })), rep: {}, lastBackup: 0, sinceBackup: d.runs.length, lastNudge: 0 };
  }
  if (d.version < 3) d = { ...d, version: 3, earned: {} };            // v3：一度取った実績を残す
  d.rep = d.rep || {}; d.earned = d.earned || {};
  // 実際に走った道（track）は、アカウントの写しから戻した記録には入っていない
  d.runs = d.runs.filter(r => r && r.pref_id && Array.isArray(r.fitted) && (r.track == null || Array.isArray(r.track)));
  d.runs.forEach(r => { if (!r.id) r.id = 'r' + Math.random().toString(36).slice(2, 10); });
  return d;
}
function save() { let ok = true; try { localStorage.setItem(DATA_KEY, JSON.stringify(data)); } catch (e) { ok = false; } if (typeof Team !== 'undefined') Team.personalChanged(); return ok; }
function load() {
  try {
    const s = localStorage.getItem(DATA_KEY); if (s) return migrate(JSON.parse(s));
    const old = localStorage.getItem(OLD_KEY); if (old) { const d = migrate(JSON.parse(old)); localStorage.setItem(DATA_KEY, JSON.stringify(d)); localStorage.removeItem(OLD_KEY); return d; }
  } catch (e) {}
  return migrate({ version: DATA_VERSION, runs: [] });
}
const seenKey = () => view ? SEEN + '.team.' + view.team.id : SEEN;
function loadSeen() { try { const s = localStorage.getItem(seenKey()); return s ? new Set(JSON.parse(s)) : null; } catch (e) { return null; } }
function saveSeen(set) { try { localStorage.setItem(seenKey(), JSON.stringify([...set])); } catch (e) {} }

// 実際に走った場所の県（軌跡のスタート地点）
function inRing(x, y, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
function realPref(pt) { for (const p of prefs) { if (p.inset) continue; for (const pl of p.polys) if (inRing(pt[0], pt[1], pl[0])) return p.id; } return null; }

const sorted = list => [...list].sort((a, b) => Ach.startOf(b) - Ach.startOf(a));   // 新しい順
function index() {
  const c = cur(); byPref = new Map();
  for (const r of c.runs) if (r.real_pref === undefined) r.real_pref = r.track && r.track[0] ? realPref(r.track[0]) : null;
  for (const r of sorted(c.runs)) if (!byPref.has(r.pref_id)) byPref.set(r.pref_id, r);   // 代表：指定がなければいちばん新しい記録
  for (const [pid, rid] of Object.entries(c.rep)) { const r = c.runs.find(x => x.id === rid && x.pref_id === +pid); if (r) byPref.set(+pid, r); }
  reps = [...byPref.values()];
  // 実績は一度取ったら消さない。今の記録で新しく条件を満たしたものを足していく
  c.earned = c.earned || {}; const added = [];
  for (const [id, d] of Ach.evaluate(c.runs, prefs)) if (!c.earned[id]) { c.earned[id] = d; added.push(id); }
  unlocked = new Map(Object.entries(c.earned));
  if (added.length) { if (view) { if (!view.tutorial) Team.earned(view, added); } else save(); }
}

// ---------- 地図 ----------
function drawMap() {
  const svg = $('map'); svg.textContent = '';
  const [w] = MP([146.2, 0]); const [, hh] = MP([0, 30.6]);
  svg.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${hh.toFixed(1)}`);
  const a = MP([129.2, 43.2]), b = MP([135.2, 38.7]);
  svg.append(el('rect', { class: 'box', x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1], rx: 4 }));
  svg.append(el('text', { class: 'lbl', x: a[0] + 2, y: a[1] + 5 }, '沖縄県'));
  const goldReg = new Set(); REG.forEach((rg, i) => { if (unlocked.has('reg' + i)) rg[1].forEach(id => goldReg.add(id)); });
  const lastOne = byPref.size === 46 ? prefs.find(p => !byPref.has(p.id)) : null;
  for (const pr of prefs) {
    const r = byPref.get(pr.id), g = el('g');
    const cls = 'p' + (r ? ' d' : '') + (pr.id === sel ? ' sel' : '') + (goldReg.has(pr.id) ? ' rg' : '') + (lastOne && lastOne.id === pr.id ? ' last' : '');
    const p = el('path', { class: cls, id: 'p-' + pr.id, d: pr.polys.map(pl => pathD(pl, MP)).join(''), tabindex: 0, role: 'button', 'aria-label': pr.name + (r ? '（完走）' : '') });
    p.dataset.id = pr.id;
    p.append(el('title', {}, pr.name + (r ? '　' + r.date + '　' + r.distance_km + ' km' : '')));
    g.append(p);
    if (r) g.append(el('path', { class: 't', id: 't-' + pr.id, d: lineD(r.fitted, MP) }));
    svg.append(g);
  }
}
$('map').addEventListener('click', e => { if (pressed) { pressed = false; return; } const t = e.target.closest('.p'); if (t) select(+t.dataset.id); });
$('map').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('p')) { e.preventDefault(); select(+e.target.dataset.id); } });
// 長押しで線画モード（隠し機能）
let pressT = null, pressed = false;
$('map').addEventListener('pointerdown', () => { clearTimeout(pressT); pressT = setTimeout(() => { pressed = true; const on = $('map').classList.toggle('line'); toast(on ? '線画モード' : '線画モードを終了'); }, 650); });
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('map').addEventListener(ev, () => clearTimeout(pressT));
$('map').addEventListener('contextmenu', e => e.preventDefault());

// 下に出る短いお知らせ。action=[ラベル, 関数] で1つだけボタンを付けられる
function toast(t, action, ms) {
  const x = $('toast'); $('toastTxt').textContent = t;
  x.querySelectorAll('button').forEach(b => b.remove());
  if (action) { const b = h('button', { type: 'button' }, action[0]); b.addEventListener('click', () => { x.hidden = true; action[1](); }); x.append(b); }
  x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => x.hidden = true, ms || 1800);
}

function miniSvg(rings, line, pad, bar, focus) {
  const all = (focus || rings).flat().concat(line || []);
  const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length, k = Math.cos(lat0 * Math.PI / 180);
  const xs = all.map(p => p[0] * k), ys = all.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const S = 300 / Math.max(x1 - x0, y1 - y0), W = (x1 - x0) * S + pad * 2, H = (y1 - y0) * S + pad * 2;
  const P = ([lon, lat]) => [(lon * k - x0) * S + pad, (y1 - lat) * S + pad];
  const svg = el('svg', { viewBox: `0 0 ${W.toFixed(1)} ${H.toFixed(1)}` });
  if (rings.length) svg.append(el('path', { d: pathD(rings, P), fill: 'var(--piece)', stroke: 'var(--edge)', 'stroke-width': 1 }));
  if (line) svg.append(el('path', { d: lineD(line, P), fill: 'none', stroke: 'var(--done)', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
  if (bar) { const px = bar / 111.32 * S, yb = H - 10; svg.append(el('path', { d: `M${pad} ${yb}h${px.toFixed(1)}`, stroke: 'var(--ink)', 'stroke-width': 2 })); svg.append(el('text', { x: pad, y: yb - 5, 'font-size': 12, fill: 'var(--ink)' }, bar + ' km')); }
  return svg;
}
function isleLine(ii, hint) {
  const p = h('p', { className: 'isles' + (ii.full ? ' full' : '') });
  p.append(h('b', {}, ii.full ? '島まで完全版' : `島 ${ii.got.length} / ${ii.all.length}`));
  for (const n of ii.all) p.append(h('span', { className: ii.got.includes(n) ? 'on' : '' }, (ii.got.includes(n) ? '✓ ' : '') + n));
  if (hint && !ii.full) p.append(h('small', {}, '本島を描いたあとウォッチを一時停止して、地図の上で島の位置まで移動してから島の形を描くと、島も入ります。島がなくてもピースははまります。'));
  return p;
}
const fig = (svg, cap) => { const f = h('figure'); f.append(svg, h('figcaption', {}, cap)); return f; };
const stats = r => [['距離', r.distance_km + ' km'], [r.moving ? 'タイム' : '経過時間', r.moving || r.elapsed || '–'], ['平均ペース', r.pace ? r.pace + ' /km' : '–'], ['平均心拍', r.avg_hr ? r.avg_hr + ' bpm' : '–']];
function ranksList(rank) { const ol = h('ol', { className: 'ranks' }); (rank || []).slice(0, 3).forEach((x, i) => ol.append(h('li', {}, `${i + 1}位 ${x.name}`))); return ol; }

// ---------- 県の詳細（同じ県の記録を横スクロールで見られる） ----------
function emptyDetail(text) { const d = $('detail'); d.textContent = ''; const box = h('div', { className: 'dbox' }); box.append(h('p', { className: 'empty' }, text)); d.append(box); }
function closeDetail() {
  sel = null; document.querySelectorAll('#map .p.sel').forEach(p => p.classList.remove('sel'));
  emptyDetail('オレンジのピースをタップすると、軌跡と記録が出ます。');
}
function select(id, runId) {
  sel = id;
  document.querySelectorAll('#map .p').forEach(p => p.classList.toggle('sel', +p.dataset.id === id));
  clearMiniMaps();
  const pr = prefOf(id), rep = byPref.get(id), d = $('detail'); d.textContent = '';
  if (!rep) {
    const box = h('div', { className: 'dbox' }), head = h('div', { className: 'head' });
    head.append(h('h2', {}, pr.name), h('span', { className: 'stars', title: '形の難しさ' }, stars(pr.diff || 3)));
    const x = h('button', { type: 'button', className: 'cx', ariaLabel: '閉じる' }, '×'); x.addEventListener('click', closeDetail);
    box.style.position = 'relative';
    box.append(x, head, h('p', { className: 'sub' }, `まだのピースです。形の難しさは★${pr.diff || 3}。「＋ 記録を追加」から埋められます。`));
    d.append(box); return;
  }
  const list = [rep, ...sorted(runs().filter(r => r.pref_id === id && r !== rep))];
  const hist = h('div', { className: 'hist' });
  for (const r of list) hist.append(runCard(r, pr, r === rep));
  d.append(hist);
  if (list.length > 1) {
    const nav = h('div', { className: 'hnav' });
    const prev = h('button', { type: 'button', className: 'sub', id: 'hPrev', ariaLabel: '前の記録' }, '‹'), next = h('button', { type: 'button', className: 'sub', id: 'hNext', ariaLabel: '次の記録' }, '›');
    const pos = h('span', { className: 'note' }, `1 / ${list.length}　（横にスワイプでも切り替え）`);
    const go = k => { const w = hist.clientWidth + 16; hist.scrollTo({ left: Math.max(0, Math.min(list.length - 1, Math.round(hist.scrollLeft / w) + k)) * w, behavior: 'smooth' }); };
    prev.addEventListener('click', () => go(-1)); next.addEventListener('click', () => go(1));
    hist.addEventListener('scroll', () => { pos.textContent = `${Math.round(hist.scrollLeft / (hist.clientWidth + 16)) + 1} / ${list.length}　（横にスワイプでも切り替え）`; }, { passive: true });
    hist.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); });
    hist.tabIndex = 0;
    nav.append(prev, next, pos); d.append(nav);
    if (runId) { const i = list.findIndex(r => r.id === runId); if (i > 0) requestAnimationFrame(() => { hist.scrollLeft = i * (hist.clientWidth + 16); }); }
  }
  if (innerWidth < 860) d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- 地図（Leaflet と国土地理院の地図。必要になったときだけ読み込む） ----------
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (!leafletP) leafletP = new Promise((res, rej) => {
    const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'lib/leaflet.css'; document.head.append(c);
    const sc = document.createElement('script'); sc.src = 'lib/leaflet.js'; sc.onload = res; sc.onerror = () => { leafletP = null; rej(new Error('地図を読み込めませんでした')); }; document.head.append(sc);
  });
  return leafletP;
}
const GSI = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png';
let miniMaps = [];
function clearMiniMaps() { miniMaps.forEach(m => { try { m.remove(); } catch (e) {} }); miniMaps = []; }
// カードの「実際に走った道」に地図を重ねる（見えてから読み込む。つながらなければ線だけのまま）
function miniMap(holder, track) {
  if (navigator.onLine === false || typeof IntersectionObserver === 'undefined') return;
  const io = new IntersectionObserver(async es => {
    if (!es.some(e => e.isIntersecting)) return; io.disconnect();
    try { await loadLeaflet(); } catch (e) { return; }
    if (!holder.isConnected) return;
    const div = h('div', { className: 'tmap' }); holder.append(div);
    const m = L.map(div, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, attributionControl: true });
    m.attributionControl.setPrefix(false);
    L.tileLayer(GSI, { maxZoom: 18, attribution: '国土地理院' }).addTo(m);
    const ll = llOf(track);
    L.polyline(ll, { color: '#ffffff', weight: 6, opacity: .9 }).addTo(m);
    const pl = L.polyline(ll, { color: '#ff5a36', weight: 3 }).addTo(m);
    m.fitBounds(pl.getBounds(), { padding: [8, 8] }); miniMaps.push(m);
    holder.classList.add('withmap');
  });
  io.observe(holder);
}

// ---------- 一致率（はめた軌跡の面と県の面の重なり） ----------
// 計算は別スレッドで1件ずつ。結果は端末に覚えておく（記録・県・形が同じなら同じ値）
const MATCH = 'prefpuzzle.match';
let matchMem = {}; try { matchMem = JSON.parse(localStorage.getItem(MATCH) || '{}'); } catch (e) {}
const mkey = r => `${r.id}|${r.pref_id}|${(r.fitted || []).length}|${(r.fitted && r.fitted[0] || []).join(',')}`;
const matchQ = [], matchWait = new Set();
let matchBusy = false;
function matchOf(r) {
  const k = mkey(r);
  if (k in matchMem) return matchMem[k];
  if (!matchWait.has(k)) { matchWait.add(k); matchQ.push(r); pumpMatch(); }
  return null;
}
async function pumpMatch() {
  if (matchBusy) return; matchBusy = true;
  while (matchQ.length) {
    const r = matchQ.shift(), k = mkey(r), pr = prefOf(r.pref_id);
    let v = 0;
    try { v = pr ? await work({ cmd: 'match', points: r.fitted, pref: pr }) : 0; } catch (e) { v = 0; }
    matchMem[k] = v; matchWait.delete(k);
    const keys = Object.keys(matchMem); if (keys.length > 3000) keys.slice(0, keys.length - 3000).forEach(x => delete matchMem[x]);
    try { localStorage.setItem(MATCH, JSON.stringify(matchMem)); } catch (e) {}
    document.querySelectorAll('article.rcard').forEach(a => { if (a.dataset.mk === k) paintMatch(a, v); });
    if (typeof Team !== 'undefined') Team.matchChanged();
  }
  matchBusy = false;
}
// 80%以上で虹色の数字、88%以上でホログラム、94%以上で GOLD のリボン（仮の基準）
const TIER = [80, 88, 94];
function paintMatch(a, v) {
  const pct = a.querySelector('.pct'), bar = a.querySelector('.mbar i');
  if (!pct) return;
  if (v == null) { pct.className = 'pct wait'; pct.textContent = '計算中…'; bar.style.width = '0'; return; }
  pct.className = 'pct' + (v >= TIER[0] ? ' rb' : ''); pct.textContent = v + '%';
  bar.className = v >= TIER[0] ? 'rb' : ''; requestAnimationFrame(() => { bar.style.width = v + '%'; });
  a.classList.toggle('holo', v >= TIER[1]); a.classList.toggle('gold', v >= TIER[2]);
  let rib = a.querySelector('.rib');
  if (v >= TIER[2] && !rib) { rib = h('span', { className: 'rib' }, 'GOLD'); rib.setAttribute('aria-hidden', 'true'); a.prepend(rib); }
  if (v < TIER[2] && rib) rib.remove();
}

function runCard(r, pr, isRep) {
  const a = h('article', { className: 'rcard' }); a.dataset.mk = mkey(r);
  const x = h('button', { type: 'button', className: 'cx', ariaLabel: 'カードを閉じる' }, '×'); x.addEventListener('click', closeDetail);
  const head = h('div', { className: 'head' }); head.append(h('h2', {}, pr.name), h('span', { className: 'stars', title: '形の難しさ' }, stars(pr.diff || 3)));
  const sub = h('p', { className: 'sub' }, `${r.date}　${r.title}`); if (isRep) sub.append(h('span', { className: 'rep' }, '代表'));
  a.append(x, head, sub);
  const m = h('div', { className: 'minis' });
  m.append(fig(miniSvg(pr.polys.flat(), r.fitted, 10, 0, focusRings(pr)), '県の形にはめた軌跡'));
  if (r.track) {
    const f = fig(miniSvg([], r.track, 14, 1), '実際に走った道（押すと大きな地図）'), holder = h('div', { className: 'tm' });
    holder.append(f.querySelector('svg')); f.prepend(holder); f.classList.add('tfig');
    f.tabIndex = 0; f.setAttribute('role', 'button');
    const big = () => { if (view && view.tutorial) return; if (navigator.onLine === false) { toast('地図は電波がつながっているときに見られます'); return; } Team.routeMap({ points: r.track, name: `${pr.name}　${r.title}`, author_name: r.date, distance_km: r.distance_km }); };
    f.addEventListener('click', big); f.addEventListener('keydown', e => { if (e.key === 'Enter') big(); });
    m.append(f); if (!(view && view.tutorial)) miniMap(holder, r.track); else { f.classList.remove('tfig'); f.removeAttribute('role'); f.tabIndex = -1; f.querySelector('figcaption').textContent = '実際に走った道'; }
  }
  else if (!view) m.append(h('p', { className: 'note' }, '実際に走った道は、この端末にはありません（アカウントの写しには入れていないため）。バックアップファイルから戻すと表示されます。'));
  a.append(m);
  { const ii = isleInfo(r, pr); if (ii) a.append(isleLine(ii)); }
  if (view && view.tutorial) { const p = h('p', { className: 'byline' }); p.append(h('b', {}, '描いた人　'), r.author_name); a.append(p); }
  else if (view) a.append(Team.byline(view, r));
  else if ((r.with_names || []).length) { const p = h('p', { className: 'byline' }); p.append(h('b', {}, '一緒に走った人　'), r.with_names.join('、')); a.append(p); }
  const dupOf = runs().find(x => x !== r && Ach.sameRun(x, r) && (x.added || x._at || '') < (r.added || r._at || ''));
  if (dupOf) a.append(h('p', { className: 'note' }, `${dupOf.pref}の${dupOf.date}の記録と同じ走りなので、合計距離には1回分だけ数えています。`));
  const dl = h('dl', { className: 'stats' });
  for (const [k, v] of stats(r)) { const w = h('div'); w.append(h('dt', {}, k), h('dd', {}, v)); dl.append(w); }
  a.append(dl);
  const mr = h('div', { className: 'mrow' }); mr.append(h('span', {}, '一致率（重なった面積の割合）'), h('span', { className: 'pct' }));
  const mb = h('div', { className: 'mbar' }); mb.append(h('i'));
  a.append(mr, mb);
  if (r.rank && r.rank.length) a.append(ranksList(r.rank));
  a.append(h('p', { className: 'fitnote' }, `実際の約${Math.round(r.fit.scale)}倍に拡大し、${Math.abs(r.fit.rotation_deg).toFixed(1)}°${r.fit.rotation_deg >= 0 ? '左' : '右'}に回して重ねています。海岸線とのずれは平均${(+r.fit.error_km).toFixed(1)} km。`));
  paintMatch(a, matchOf(r));
  if (view && view.tutorial) return a;   // 体験中は操作ボタンを出さない
  const can = view ? Team.can(view, r) : { edit: true };
  const img = h('button', { type: 'button', className: 'cbtn' }, '記念画像を保存');
  img.addEventListener('click', () => saveCardImage(r, pr));
  a.append(img);
  if (!isRep) { const b = h('button', { type: 'button', className: 'cbtn sub' }, 'この記録を代表にする'); b.addEventListener('click', () => view ? Team.setRep(view, pr.id, r.id) : (data.rep[pr.id] = r.id, save(), index(), refresh(), select(pr.id), toast('代表を切り替えました'))); a.append(b); }
  if (can.copy) { const b = h('button', { type: 'button', className: 'cbtn sub' }, '自分の地図にも入れる'); b.addEventListener('click', () => Team.copyToPersonal(r)); a.append(b); }
  if (can.edit) {
    const ib = (ico, label, fn, cls) => { const b = h('button', { type: 'button', className: cls || '' }); const ic = h('i', {}, ico); ic.setAttribute('aria-hidden', 'true'); b.append(ic, label); b.addEventListener('click', fn); return b; };
    const row = h('div', { className: 'cacts' });
    row.append(ib('👥', '一緒に走った人', () => editWith(r)), ib('⇄', '別の県に付け替え', () => moveRun(r)), ib('🗑', 'この記録を消す', () => view ? Team.removeRun(view, r) : removeRun(r), 'del'));
    a.append(row);
  }
  if (view) { const tb = Team.trackBtn(view, r); if (tb) { tb.classList.add('cbtn'); a.append(tb); } }
  if (view && isRep) a.append(Team.repLog(view, pr.id));
  return a;
}

// 一緒に走った人を直す。チームではメンバーをチェックで選び、チーム外の人は名前を文字で入れる
const parseNames = t => (t || '').split(/[、,，\s]+/).map(x => x.trim().slice(0, 20)).filter(Boolean).slice(0, 5);
async function editWith(r) {
  const box = h('div', { className: 'withbox' });
  let checks = [];
  if (view) {
    const others = view.members.filter(m => !m.left_at && m.user_id !== r.author);
    if (others.length) {
      box.append(h('p', { className: 'note' }, 'チームのメンバー'));
      for (const m of others) { const l = h('label', { className: 'chk' }), c = h('input', { type: 'checkbox', value: m.user_id, checked: (r.with_users || []).includes(m.user_id) }); l.append(c, m.name); box.append(l); checks.push(c); }
    }
  }
  const inp = h('input', { type: 'text', id: 'withEdit', maxLength: 60, value: (r.with_names || []).join('、'), placeholder: '例：ゆうき、さき' });
  box.append(h('p', { className: 'note' }, view ? 'チーム外の人（読点で区切る。5人まで）' : '名前（読点で区切る。5人まで）'), inp);
  const ok = await dialog('一緒に走った人', '一緒に走った人を直す', `${r.date}「${r.title}」`, null, [], box, '保存');
  if (!ok) return;
  const ids = checks.filter(c => c.checked).map(c => c.value), names = parseNames(inp.value);
  if (view) { await Team.editWith(view, r, ids, names); return; }
  r.with_names = names; save(); select(r.pref_id, r.id); toast('保存しました');
}

// 消す（数秒だけ元に戻せる）
function removeRun(r) {
  const before = JSON.stringify(data), pid = r.pref_id;
  data.runs = data.runs.filter(x => x.id !== r.id);
  if (data.rep[pid] === r.id) delete data.rep[pid];
  save(); index(); refresh(); select(pid);
  toast(`${r.pref}の記録（${r.date}）を消しました`, ['元に戻す', () => { data = JSON.parse(before); save(); index(); refresh(); select(pid, r.id); toast('元に戻しました'); }], 7000);
}

// 別の県に付け替える
async function moveRun(r) {
  const s = h('select', { id: 'moveTo' });
  prefs.forEach(p => s.append(h('option', { value: p.id }, p.name + (p.id === r.pref_id ? '（いまの県）' : ''))));
  s.value = String(r.rank && r.rank[0] && r.rank[0].id !== r.pref_id ? r.rank[0].id : r.pref_id);
  const box = h('div', { className: 'row' }); box.append(s);
  const ok = await dialog('記録の付け替え', '別の県に付け替える', `${r.date}「${r.title}」を、どの県のピースにしますか？`, null, [], box, '付け替える');
  if (!ok) return;
  const to = prefOf(+s.value); if (!to || to.id === r.pref_id) return;
  toast(to.name + 'の形に合わせています…', null, 60000);
  let f;
  // 実際に走った道がない記録（チームの記録や、写しから戻した記録）は、はめた形からはめ直す。形は拡大・回転・移動しかしていないので同じ形になる
  try { f = await work({ cmd: 'fit', points: r.track || r.fitted, pref: to }); } catch (e) { toast('付け替えに失敗しました'); return; }
  const from = r.pref_id;
  const upd = { pref_id: to.id, pref: to.name, fitted: r.track ? f.fitted : thin(f.fitted, 800), isl: f.isl || [], score: +f.score.toFixed(4), fit: { scale: +(r.track ? f.scale : f.scale * r.fit.scale).toFixed(1), rotation_deg: +(r.track ? f.rotation_deg : f.rotation_deg + r.fit.rotation_deg).toFixed(1), error_km: +f.error_km.toFixed(1) } };
  if (r.title === prefOf(from).name + '一周') upd.title = to.name + '一周';
  if (view) { await Team.moveRun(view, r, upd); return; }
  Object.assign(r, upd);
  if (data.rep[from] === r.id) delete data.rep[from];
  data.rep[to.id] = r.id;
  save(); index(); refresh(); select(to.id); toast(to.name + 'に付け替えました');
  await celebrate(newlyUnlocked(), 'run', r);
}

// ---------- 折りたたみ（開いているかどうかは端末に覚えておく） ----------
const FOLD = 'prefpuzzle.fold';
let folds = {}; try { folds = JSON.parse(localStorage.getItem(FOLD) || '{}'); } catch (e) {}
const foldHooks = {};
function setFold(id, on, keep) {
  const head = $(id + 'Head'), body = $(id + 'Body'); if (!head || !body) return;
  body.hidden = !on; head.setAttribute('aria-expanded', String(on));
  head.querySelector('.t').textContent = on ? 'とじる ▴' : 'ひらく ▾';
  if (!keep) { folds[id] = on; try { localStorage.setItem(FOLD, JSON.stringify(folds)); } catch (e) {} }
  if (on && foldHooks[id]) foldHooks[id]();
}
const isOpen = id => !!$(id + 'Body') && !$(id + 'Body').hidden;
for (const id of ['chat', 'rank', 'routes', 'pieces', 'ach', 'hall']) {
  const head = $(id + 'Head'); if (!head) continue;
  head.addEventListener('click', () => setFold(id, !isOpen(id)));
  setFold(id, !!folds[id], true);
}

function drawChips() {
  $('piecesN').textContent = `${byPref.size} / 47`;
  const root = $('regions'); root.textContent = '';
  REG.forEach(([name, ids], i) => {
    const s = h('div', { className: 'reg' + (unlocked.has('reg' + i) ? ' gold' : '') }); s.append(h('h3', {}, name));
    const c = h('div', { className: 'chips' });
    for (const id of ids) {
      const pr = prefOf(id), b = h('button', { type: 'button', id: 'chip-' + id, className: byPref.has(id) ? 'd' : '' }, pr.name);
      b.append(h('small', { ariaLabel: '難しさ' + pr.diff }, '★' + pr.diff));
      b.addEventListener('click', () => { select(id); $('map').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      c.append(b);
    }
    s.append(c); root.append(s);
  });
}

let achTab = 'goal';
function drawAch() {
  const n = unlocked.size, N = Ach.DEFS.length;
  $('achTitle').textContent = view ? (view.tutorial ? '体験の実績' : 'チームの実績') : '実績';
  $('achN').textContent = `${n} / ${N}`;
  $('achBar').style.width = (100 * n / N) + '%';
  const recent = [...unlocked.entries()].sort((a, b) => (b[1] || '').localeCompare(a[1] || '')).slice(0, 3).map(([id]) => Ach.DEFS.find(d => d.id === id)).filter(Boolean);
  const rc = $('achRecent'); rc.textContent = '';
  if (recent.length) { rc.append('最近：'); recent.forEach((d, i) => { if (i) rc.append('・'); rc.append(h('b', {}, d.name)); }); }
  else rc.textContent = 'まだ実績はありません。最初のピースをはめると、1つ目が取れます。';
  const tabs = $('achTabs'); tabs.textContent = '';
  for (const [cat, title] of [['goal', '目標'], ['secret', '隠し'], ['dist', '距離']]) {
    const ds = Ach.DEFS.filter(x => x.cat === cat), on = ds.filter(d => unlocked.has(d.id)).length;
    const b = h('button', { type: 'button' }, `${title} ${on}/${ds.length}`); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(cat === achTab));
    b.addEventListener('click', () => { achTab = cat; drawAch(); });
    tabs.append(b);
  }
  $('achLead').textContent = achTab === 'secret' ? '隠し実績の条件は、達成するまでひみつです。' : '押すと、取り方と達成した日が出ます。';
  const root = $('achList'); root.textContent = '';
  for (const d of Ach.DEFS.filter(x => x.cat === achTab)) {
    const on = unlocked.has(d.id), hide = !on && d.cat === 'secret';
    const c = h('button', { type: 'button', className: on ? 'got' : hide ? 'q' : '' }, hide ? '？？？' : d.name);
    c.addEventListener('click', () => toast(hide ? '条件はひみつです' : `${d.name}：${d.hint}${on ? `（${unlocked.get(d.id)} 達成）` : ''}`, null, 3500));
    root.append(c);
  }
  $('certRow').hidden = !unlocked.has('n47');
}

function drawHall() {
  const root = $('hallList'); root.textContent = '';
  let sum = '';
  for (const [k, r, f] of Ach.hall(runs())) {
    const li = h('li'); li.append(h('span', {}, k));
    if (r) { li.append(h('b', {}, f(r)), h('i', {}, `${r.pref}　${r.date}`)); if (!sum) sum = `${k} ${f(r)} ほか`; } else li.append(h('b', {}, '–'));
    root.append(li);
  }
  $('hallSum').textContent = sum || 'まだ記録がありません';
}

function refresh() {
  document.body.classList.toggle('gold', unlocked.has('n47'));
  document.body.classList.toggle('teamview', !!view && !view.tutorial);
  document.body.classList.toggle('tutview', !!view && !!view.tutorial);
  if (typeof Team !== 'undefined') Team.drawBar();
  $('nDone').firstChild.textContent = byPref.size;
  $('nKm').firstChild.textContent = Ach.total(runs()).toFixed(1);
  $('replay').disabled = byPref.size < 10; $('replayNote').hidden = byPref.size >= 10;
  drawMap(); drawChips(); drawAch(); drawHall();
}

// ---------- 演出 ----------
let fxRun = 0;
async function sakura(count, seconds) {             // 桜吹雪（金色モードでは金の紙吹雪）
  if (calm || !count) return;
  const cv = $('fx'), my = ++fxRun; cv.hidden = false;
  const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const cols = document.body.classList.contains('gold') ? ['#ffd76a', '#ffe9a8', '#f5b800', '#ffffff'] : ['#ffc0cb', '#ffd6de', '#ff9fb3', '#ffffff'];
  const ps = Array.from({ length: count }, () => ({ x: Math.random() * W, y: -20 - Math.random() * H * 0.6, s: 6 + Math.random() * 8, vy: 1.2 + Math.random() * 2.2, vx: -0.8 + Math.random() * 1.6, a: Math.random() * 6, va: -0.08 + Math.random() * 0.16, w: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  await new Promise(done => {
    const step = now => {
      if (my !== fxRun) return done();
      const t = (now - t0) / 1000; g.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.y += p.vy; p.x += p.vx + Math.sin(t * 2 + p.w) * 0.6; p.a += p.va;
        if (t < seconds && p.y > H + 20) { p.y = -20; p.x = Math.random() * W; }
        g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c; g.globalAlpha = 0.9;
        g.beginPath(); g.ellipse(0, 0, p.s, p.s * 0.55, 0, 0, Math.PI * 2); g.fill(); g.restore();
      }
      if (t < seconds + 4 && ps.some(p => p.y < H + 20)) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  if (my === fxRun) { g.clearRect(0, 0, W, H); cv.hidden = true; }
}

// お祝い・確認の窓。okLabel を渡すと「やめる」付きの確認になり、true/false を返す
const KIND = { goal: '目標達成', secret: '隠し実績を解除', dist: '描いた距離' };
function dialog(kind, name, msg, list, extraBtns, extraEl, okLabel) {
  return new Promise(res => {
    $('celKind').textContent = kind; $('celName').textContent = name; $('celMsg').textContent = msg;
    const ul = $('celList'); ul.textContent = ''; ul.hidden = !list || !list.length;
    (list || []).forEach(t => ul.append(h('li', {}, t)));
    const ex = $('celExtra'); ex.textContent = ''; if (extraEl) ex.append(extraEl);
    const btns = $('celBtns'); btns.textContent = '';
    const close = v => { $('cel').hidden = true; res(v); };
    for (const [label, fn, sub] of (extraBtns || [])) { const b = h('button', { type: 'button', className: sub ? 'sub' : '' }, label); b.addEventListener('click', () => { if (fn() === true) close(true); }); btns.append(b); }
    if (okLabel) { const c = h('button', { type: 'button', className: 'sub', id: 'celCancel' }, 'やめる'); c.addEventListener('click', () => close(false)); btns.append(c); }
    const ok = h('button', { type: 'button', id: 'celOk' }, okLabel || '閉じる'); ok.addEventListener('click', () => close(true)); btns.append(ok);
    $('cel').hidden = false; ok.focus({ preventScroll: true }); $('cel').querySelector('.box').scrollTop = 0;
  });
}

async function celebrate(ids, mode, rec) {
  const defs = ids.map(id => Ach.DEFS.find(d => d.id === id)).filter(Boolean).sort((a, b) => a.tier - b.tier);
  if (defs.length) {
    if (mode === 'import' || mode === 'update' || mode === 'team') {
      sakura(60, 2);
      await dialog(mode === 'team' ? 'チームの実績' : '実績', `${defs.length}個の実績を取得`, { update: 'アップデートで実績の条件が変わり、次の実績を達成しました。', team: 'チームのメンバーの記録で、次の実績を達成しました。', import: '読み込んだ記録で、次の実績を達成しています。' }[mode], defs.map(d => d.name));
    } else {
      const finale = defs.find(d => d.id === 'n47');
      for (const d of defs.filter(x => x.id !== 'n47')) {
        sakura([0, 0, 50, 110, 180][d.tier] || 0, d.tier * 1.2);
        await dialog(KIND[d.cat], d.name, d.msg);
      }
      if (finale) await grandFinale(rec);
    }
  }
  if (mode === 'run') await nudgeBackup();
}

// 日付の順に代表の軌跡を描き直す（ふりかえり再生・フィナーレ共通）
let skipping = false;
async function replay(perPiece) {
  const svg = $('map'), order = [...reps].sort((a, b) => Ach.startOf(a) - Ach.startOf(b));
  skipping = false; $('skip').hidden = false;
  svg.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  await wait(400);
  svg.classList.add('replaying');
  const pieces = order.map(r => [$('p-' + r.pref_id), $('t-' + r.pref_id)]);
  pieces.forEach(([p]) => p && p.classList.remove('d'));
  for (const [p, t] of pieces) {
    if (!p || !t) continue;
    p.classList.add('d');
    if (!skipping && !calm) {
      const L = t.getTotalLength();
      t.style.strokeDasharray = L; t.style.strokeDashoffset = L; t.classList.add('on');
      t.getBoundingClientRect();
      t.style.transition = `stroke-dashoffset ${perPiece * 0.9}ms linear`; t.style.strokeDashoffset = 0;
      await wait(perPiece);
    } else t.classList.add('on');
  }
  pieces.forEach(([, t]) => { if (t) { t.style.cssText = ''; t.classList.remove('on'); } });
  svg.classList.remove('replaying'); $('skip').hidden = true;
}
$('skip').addEventListener('click', () => { skipping = true; });
$('replay').addEventListener('click', async () => { $('replay').disabled = true; await replay(Math.max(120, Math.min(600, 12000 / reps.length))); $('replay').disabled = byPref.size < 10; });

function journey() {
  const order = [...reps].sort((a, b) => Ach.startOf(a) - Ach.startOf(b));
  const first = Ach.firsts(runs())[0], last = order[order.length - 1];
  const days = first && last ? Math.round((Ach.startOf(last) - Ach.startOf(first)) / 86400000) + 1 : 0;
  return { order, first, last, days, km: Ach.total(runs()).toFixed(1) };
}
async function grandFinale(rec) {
  document.body.classList.remove('gold');
  await replay(260);
  document.body.classList.add('gold');
  const j = journey(), piece = rec || j.last;
  sakura(260, 9);
  await dialog('グランドフィナーレ', '全47都道府県 走破', `最後にはめたのは${piece.pref}のピース。最初の記録（${j.first.date}）から${j.days}日、合計${j.km} kmで日本地図が完成しました。`, null, [['走破証明書を保存', () => { saveCert(); }, true]]);
}

// バックアップの声かけ：前回から3本以上増えた、または30日たった
async function nudgeBackup() {
  const now = Date.now(), DAY = 86400000;
  if (view || !data.runs.length) return;
  const due = data.sinceBackup >= 3 || (now - (data.lastBackup || 0) > 30 * DAY && now - (data.lastNudge || 0) > 30 * DAY);
  if (!due || now - (data.lastNudge || 0) < DAY) return;
  data.lastNudge = now; save();
  const ok = await dialog('バックアップ', 'バックアップしておきませんか？', `前回のバックアップから${data.sinceBackup}本の記録が増えています。機種変更やブラウザのデータ削除で消えないように、ファイルに書き出しておくと安心です。`, null, [], null, '書き出す');
  if (ok) exportBackup();
}

// ---------- 画像 ----------
const C = { bg: '#cfe7ee', ink: '#0a2730', soft: '#4d6b74', edge: '#8fb2bb', done: '#ff5a36', gold: '#e8a800' };
function fitInto(points, x, y, w, hgt) {
  const lat0 = points.reduce((s, p) => s + p[1], 0) / points.length, k = Math.cos(lat0 * Math.PI / 180);
  const xs = points.map(p => p[0] * k), ys = points.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const S = Math.min(w / (x1 - x0), hgt / (y1 - y0)), ox = x + (w - (x1 - x0) * S) / 2, oy = y + (hgt - (y1 - y0) * S) / 2;
  return { S, P: ([lon, lat]) => [ox + (lon * k - x0) * S, oy + (y1 - lat) * S] };
}
function poly(g, rings, P, fill, stroke, lw) { g.beginPath(); for (const r of rings) r.forEach((p, i) => { const [a, b] = P(p); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.closePath(); if (fill) { g.fillStyle = fill; g.fill('evenodd'); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } }
function line(g, pts, P, color, lw) { g.beginPath(); pts.forEach((p, i) => { const [a, b] = P(p); i && p[2] !== 1 ? g.lineTo(a, b) : g.moveTo(a, b); }); g.strokeStyle = color; g.lineWidth = lw; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(); }
function canvas(w, hgt) { const c = document.createElement('canvas'); c.width = w; c.height = hgt; return [c, c.getContext('2d')]; }
function text(g, t, x, y, size, weight, color, align) { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align || 'left'; g.fillText(tr(t), x, y); }
function japanFrame(x, y, w, hgt) {
  const all = prefs.flatMap(p => p.polys.flat()).flat().map(q => MP(q));
  const x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1]));
  const S = Math.min(w / (x1 - x0), hgt / (y1 - y0)), ox = x + (w - (x1 - x0) * S) / 2, oy = y + (hgt - (y1 - y0) * S) / 2;
  return q => { const [a, b] = MP(q); return [ox + (a - x0) * S, oy + (b - y0) * S]; };
}

function pieceCard(r, pr) {
  const [c, g] = canvas(1080, 1350), acc = document.body.classList.contains('gold') ? C.gold : C.done;
  g.fillStyle = C.bg; g.fillRect(0, 0, 1080, 1350);
  text(g, pr.name, 72, 150, 104, 900, C.ink);
  text(g, `${r.date}　${r.title}`, 76, 215, 34, 500, C.soft);
  const mv = matchMem[mkey(r)];
  if (mv != null) { text(g, '一致率', 1008, 95, 28, 500, C.soft, 'right'); text(g, mv + '%', 1008, 170, 72, 900, mv >= TIER[0] ? acc : C.ink, 'right'); }
  g.fillStyle = '#ffffff'; g.beginPath(); if (g.roundRect) g.roundRect(60, 260, 960, 640, 28); else g.rect(60, 260, 960, 640); g.fill();
  const rings = pr.polys.flat(), fr = focusRings(pr).flat();
  if (r.track) {
    const A = fitInto(fr.concat(r.fitted), 90, 290, 450, 560);
    g.save(); g.beginPath(); g.rect(60, 260, 500, 640); g.clip(); poly(g, rings, A.P, '#eef6f8', C.edge, 2); line(g, r.fitted, A.P, acc, 5); g.restore();
    const B = fitInto(r.track, 580, 290, 410, 520);
    line(g, r.track, B.P, acc, 5);
    g.fillStyle = C.ink; g.fillRect(600, 850, B.S / 111.32, 5); text(g, '1 km', 600, 838, 24, 700, C.ink);
    text(g, '県の形にはめた軌跡', 90, 885, 24, 500, C.soft); text(g, '実際に走った道', 1000, 885, 24, 500, C.soft, 'right');
  } else {
    const A = fitInto(fr.concat(r.fitted), 120, 290, 840, 560);
    g.save(); g.beginPath(); g.rect(60, 260, 960, 640); g.clip(); poly(g, rings, A.P, '#eef6f8', C.edge, 2); line(g, r.fitted, A.P, acc, 5); g.restore();
    text(g, view ? `描いた人：${Team.names(view, r)}` : '県の形にはめた軌跡', 540, 885, 26, 500, C.soft, 'center');
  }
  { const ii = isleInfo(r, pr); if (ii && ii.got.length) text(g, ii.full ? '島まで完全版' : `島 ${ii.got.length} / ${ii.all.length}`, 76, 255, 28, 700, acc); }
  stats(r).forEach(([k, v], i) => { const x = 72 + (i % 2) * 480, y = 990 + Math.floor(i / 2) * 140; text(g, k, x, y, 28, 500, C.soft); text(g, v, x, y + 62, 56, 700, C.ink); });
  text(g, `都道府県ランパズル${view ? '　' + view.team.name : ''}　${byPref.size} / 47`, 1008, 1300, 28, 700, acc, 'right');
  return c;
}

function progressImage() {
  const [c, g] = canvas(1080, 1350), acc = document.body.classList.contains('gold') ? C.gold : C.done;
  g.fillStyle = C.bg; g.fillRect(0, 0, 1080, 1350);
  text(g, '都道府県ランパズル', 72, 120, 64, 900, C.ink);
  text(g, `${view ? view.team.name + '　' : ''}${ymd(Date.now())} 時点`, 76, 172, 30, 500, C.soft);
  const P = japanFrame(40, 200, 1000, 860);
  for (const p of prefs) poly(g, p.polys.flat(), P, byPref.has(p.id) ? acc : '#ffffff', byPref.has(p.id) ? '#b8341a' : C.edge, 1.2);
  for (const r of reps) line(g, r.fitted, P, '#ffffff', 1.6);
  const done = REG.map(([n, ids], i) => [n, ids.filter(id => byPref.has(id)).length, ids.length]);
  text(g, `${byPref.size}`, 72, 1180, 120, 900, acc); text(g, '/ 47 ピース', 72 + (byPref.size >= 10 ? 150 : 80), 1180, 40, 700, C.soft);
  text(g, `${Ach.total(runs()).toFixed(1)} km`, 1008, 1180, 64, 700, C.ink, 'right');
  text(g, '描いた距離の合計', 1008, 1110, 26, 500, C.soft, 'right');
  done.forEach(([n, k, all], i) => { const x = 72 + (i % 4) * 240, y = 1245 + Math.floor(i / 4) * 44; text(g, `${n} ${k}/${all}`, x, y, 24, k === all ? 700 : 500, k === all ? '#c48a00' : C.ink); });
  return c;
}

function certificate() {
  const [c, g] = canvas(1080, 1350);
  const grd = g.createLinearGradient(0, 0, 1080, 1350); grd.addColorStop(0, '#fff6d6'); grd.addColorStop(1, '#ffe08a');
  g.fillStyle = grd; g.fillRect(0, 0, 1080, 1350);
  g.strokeStyle = '#c48a00'; g.lineWidth = 6; g.strokeRect(30, 30, 1020, 1290);
  text(g, '全47都道府県 走破', 540, 140, 84, 900, '#3a2a00', 'center');
  text(g, view ? `都道府県ランパズル 走破証明書　${view.team.name}` : '都道府県ランパズル 走破証明書', 540, 196, 30, 700, '#8a6500', 'center');
  const P = japanFrame(50, 230, 980, 560);
  for (const p of prefs) poly(g, p.polys.flat(), P, C.gold, '#a87800', 1.2);
  for (const r of reps) line(g, r.fitted, P, '#ffffff', 1.6);
  const j = journey();
  [['合計距離', j.km + ' km', 90], ['期間', `${j.first.date} 〜 ${j.last.date}`, 360], ['日数', j.days + ' 日', 820]].forEach(([k, v, x], i) => { text(g, k, x, 840, 24, 500, '#8a6500'); text(g, v, x, 882, i === 1 ? 26 : 40, 700, '#3a2a00'); });
  j.order.forEach((r, i) => { const col = Math.floor(i / 16), row = i % 16, x = 90 + col * 320, y = 940 + row * 22; text(g, `${r.pref}　${r.date}`, x, y, 18, 500, '#3a2a00'); });
  return c;
}

async function saveImage(cv, name) {
  try { await document.fonts.ready; } catch (e) {}
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], name, { type: 'image/png' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// 記念画像。実際に走った道があるときは、背景に地図を入れるかを選べる（初めは入れない）
async function saveCardImage(r, pr) {
  const name = `ランパズル_${pr.name}_${r.date}.png`;
  if (!r.track) { saveImage(pieceCard(r, pr), name); return; }
  const box = h('div', { style: 'text-align:left' }), l = h('label', { className: 'chk' }), c = h('input', { type: 'checkbox', id: 'imgMap' });
  l.append(c, '「実際に走った道」の背景に地図を入れる'); box.append(l, h('p', { className: 'note', style: 'margin:6px 0 0' }, '地図を入れると、走った場所がわかるようになります。SNSなどに載せるときは気をつけてください。'));
  const ok = await dialog('記念画像', '記念画像を保存', '', null, [], box, '保存する');
  if (!ok) return;
  const cv = pieceCard(r, pr);
  if (c.checked) {
    toast('地図を入れています…', null, 20000);
    try { await mapInto(cv, r.track, 580, 290, 410, 520); toast('地図を入れました'); }
    catch (e) { toast('地図を入れられなかったので、地図なしで保存します', null, 4000); }
  }
  saveImage(cv, name);
}
// 国土地理院の地図を canvas に描き、その上に軌跡を重ねる（地図のある範囲を描き直す）
async function mapInto(cv, track, x, y, w, hgt) {
  if (navigator.onLine === false) throw new Error('offline');
  const g = cv.getContext('2d'), acc = document.body.classList.contains('gold') ? C.gold : C.done;
  const wx = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
  const wy = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };
  const lo = track.map(p => p[0]), la = track.map(p => p[1]);
  const lo0 = Math.min(...lo), lo1 = Math.max(...lo), la0 = Math.min(...la), la1 = Math.max(...la);
  let z = 17; while (z > 5 && ((wx(lo1, z) - wx(lo0, z)) > w * 0.86 || (wy(la0, z) - wy(la1, z)) > hgt * 0.86)) z--;
  const cx = (wx(lo0, z) + wx(lo1, z)) / 2, cy = (wy(la0, z) + wy(la1, z)) / 2, left = cx - w / 2, top = cy - hgt / 2;
  const tiles = [];
  for (let tx = Math.floor(left / 256); tx <= Math.floor((left + w) / 256); tx++) for (let ty = Math.floor(top / 256); ty <= Math.floor((top + hgt) / 256); ty++) tiles.push([tx, ty]);
  const imgs = await Promise.all(tiles.map(([tx, ty]) => new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; const t = setTimeout(() => rej(new Error('timeout')), 10000);
    im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); rej(new Error('tile')); };
    im.src = GSI.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
  })));
  // いったん白く塗って、角を丸めた枠の中に地図を描く
  g.fillStyle = '#ffffff'; g.fillRect(x - 12, y - 12, w + 24, hgt + 60);
  g.save(); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, hgt, 18); else g.rect(x, y, w, hgt); g.clip();
  tiles.forEach(([tx, ty], i) => g.drawImage(imgs[i], Math.round(x + tx * 256 - left), Math.round(y + ty * 256 - top)));
  const P = ([lon, lat]) => [x + wx(lon, z) - left, y + wy(lat, z) - top];
  line(g, track, P, '#ffffff', 11); line(g, track, P, acc, 6);
  g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(x + w - 150, y + hgt - 30, 150, 30);
  text(g, '地図：国土地理院', x + w - 10, y + hgt - 9, 18, 500, C.soft, 'right');
  g.restore();
  // 縮尺（1 km、入りきらなければ 500 m）
  const mpp = 156543.03 * Math.cos(((la0 + la1) / 2) * Math.PI / 180) / 2 ** z, km = 1000 / mpp <= w * 0.6 ? 1000 : 500;
  g.fillStyle = C.ink; g.fillRect(x + 20, y + hgt + 30, km / mpp, 5); text(g, km === 1000 ? '1 km' : '500 m', x + 20, y + hgt + 20, 24, 700, C.ink);
  g.getImageData(0, 0, 1, 1);   // 地図の画像が使えない（保存できない）ときは、ここで止まる
}
function saveCert() { saveImage(certificate(), 'ランパズル_走破証明書.png'); }
$('cert').addEventListener('click', saveCert);

// ---------- 新しい実績の検出 ----------
function newlyUnlocked() {
  const seen = loadSeen() || new Set();
  const fresh = [...unlocked.keys()].filter(id => !seen.has(id));
  saveSeen(new Set([...seen, ...unlocked.keys()]));
  return fresh;
}

// ---------- 重い計算は別スレッドで ----------
// 判定は間引いた点で十分（どのみち260点に直して比べる）。保存する線は元の点から作る
const thin1 = (pts, max) => { if (pts.length <= max) return pts; const k = pts.length / max, out = []; for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * k)]); out.push(pts[pts.length - 1]); return out; };
// 輪が複数あるときは、輪ごとに点の数で分けて間引く（輪の切れ目の印を残す）
const thin = (pts, max) => { if (pts.length <= max || !pts.some(p => p[2] === 1)) return thin1(pts, max); const ps = Core.pieces(pts); return Core.joinPieces(ps.map(pc => thin1(pc, Math.max(8, Math.floor(max * pc.length / pts.length) - 1)))); };
function work(msg, onProgress) {
  if (msg.cmd === 'rank') msg = { ...msg, points: thin(msg.points, 4000) };
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker('worker.js'); } catch (e) { w = null; }
    if (!w) {
      if (msg.cmd === 'rank') Core.rankPrefs(msg.points, msg.prefs, onProgress).then(resolve, reject);
      else setTimeout(() => { try { resolve(msg.cmd === 'match' ? Core.matchRate(msg.points, msg.pref) : Core.fitToPref(msg.points, msg.pref, false)); } catch (e) { reject(e); } }, 30);
      return;
    }
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') onProgress && onProgress(m.i, m.n);
      else if (m.type === 'done') { w.terminate(); resolve(m.result); }
      else if (m.type === 'error') { w.terminate(); reject(new Error(m.message)); }
    };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || '計算に失敗しました')); };
    w.postMessage(msg);
  });
}

async function readTrack(f) {
  const data = /\.(gpx|tcx)$/i.test(f.name) ? await f.text() : await f.arrayBuffer();
  return Core.parseFile(f.name, data);
}

// ---------- 記録の追加 ----------
let parsed = null, fitRes = null, fitFor = null, fileName = '', job = 0, autoTitle = '', lastRank = null;
const msg = (t, err) => { $('addMsg').textContent = t; $('addMsg').className = 'msg' + (err ? ' err' : ''); };
const prog = (i, n, label) => { $('progRow').hidden = false; $('prog').style.width = (100 * i / n) + '%'; $('progTxt').textContent = label; };
function resetAdd() { parsed = fitRes = fitFor = lastRank = null; $('title').value = autoTitle = ''; $('withNames').value = ''; $('file').value = ''; $('pick').hidden = true; $('progRow').hidden = true; $('prev').textContent = ''; $('ranks').textContent = ''; $('notime').hidden = true; $('weak').hidden = true; $('save').disabled = true; $('save').textContent = 'ピースをはめる'; msg(''); }
const panels = ['add', 'draft', 'menu', 'team', 'build', 'mine'];
function openPanel(id) { panels.forEach(p => $(p).hidden = p !== id); $('openMenu').setAttribute('aria-expanded', String(id === 'menu')); if (id) $(id).scrollIntoView({ behavior: 'smooth', block: 'start' }); }

$('openAdd').addEventListener('click', () => { resetAdd(); if (typeof Team !== 'undefined') Team.addOptions(); openPanel('add'); });
$('cancel').addEventListener('click', () => { job++; resetAdd(); openPanel(null); });

$('file').addEventListener('change', async () => {
  const f = $('file').files[0]; if (!f) return;
  const my = ++job; fileName = f.name;
  $('pick').hidden = true; $('save').disabled = true; $('prev').textContent = '';
  try { parsed = await readTrack(f); } catch (e) { msg(e.message || 'ファイルを読めませんでした', true); return; }
  const t = parsed.moving || parsed.elapsed;
  msg(`${parsed.hasTime ? ymd(parsed.start) + '　' : ''}${(parsed.distance / 1000).toFixed(2)} km${t ? '　' + Core.fmtDur(t) : ''}　を読み込みました。どの県に似ているか調べています…`);
  let rank;
  try { rank = await work({ cmd: 'rank', points: parsed.points, prefs }, (i, n) => my === job && prog(i, n, `${i} / ${n} 県`)); }
  catch (e) { if (my === job) msg('判定に失敗しました：' + e.message, true); return; }
  if (my !== job) return;
  lastRank = rank; $('progRow').hidden = true;
  const s = $('pref'); s.textContent = '';
  const g1 = h('optgroup'); g1.label = '似ている順の候補';
  rank.slice(0, 3).forEach((r, i) => g1.append(h('option', { value: r.id }, `${i + 1}位　${r.name}${byPref.has(r.id) ? '（やり直し）' : ''}`)));
  const g2 = h('optgroup'); g2.label = 'すべての県';
  prefs.forEach(p => g2.append(h('option', { value: p.id }, p.name + (byPref.has(p.id) ? '（やり直し）' : ''))));
  s.append(g1, g2); s.value = String(rank[0].id);
  $('ranks').textContent = ''; $('ranks').append(...ranksList(rank).children);
  const weak = rank[0].score > WEAK;
  $('weak').hidden = !weak;
  $('weakMsg').textContent = weak ? `どの県にもあまり似ていないようです（いちばん近いのは${rank[0].name}）。それでもはめることはできます。` : '';
  $('save').textContent = weak ? 'それでもはめる' : 'ピースをはめる';
  $('notime').hidden = parsed.hasTime;
  if (!parsed.hasTime) $('runDate').value = ymd(Date.now());
  msg(weak ? '判定が終わりました。' : `いちばん似ているのは${rank[0].name}でした。ちがう県なら選び直してください。`);
  $('pick').hidden = false;
  doFit();
});
$('pref').addEventListener('change', doFit);

async function doFit() {
  const id = +$('pref').value, pr = prefOf(id), my = ++job;
  $('save').disabled = true; $('prev').textContent = '';
  if (!$('title').value || $('title').value === autoTitle) $('title').value = autoTitle = tr(pr.name + '一周');
  prog(1, 2, pr.name + 'の形に合わせています…');
  try { fitRes = await work({ cmd: 'fit', points: parsed.points, pref: pr }); }
  catch (e) { if (my === job) msg('形合わせに失敗しました：' + e.message, true); return; }
  if (my !== job) return;
  fitFor = pr; $('progRow').hidden = true;
  $('prev').append(fig(miniSvg(pr.polys.flat(), fitRes.fitted, 10, 0, focusRings(pr)), `${pr.name}に重ねた形（ずれ平均${fitRes.error_km.toFixed(1)} km）`), fig(miniSvg([], fitRes.track, 14, 1), '実際に走った道'));
  { const ii = isleInfo({ isl: fitRes.isl }, pr); if (ii) $('prev').append(isleLine(ii, true)); }
  $('save').disabled = false;
}

$('save').addEventListener('click', async () => {
  if (!parsed || !fitRes || !fitFor) return;
  let start = parsed.start, date;
  if (!parsed.hasTime) { const v = $('runDate').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { msg('走った日を入れてください', true); return; } date = v; start = null; }
  else date = ymd(parsed.start);
  const t = parsed.moving || parsed.elapsed, tr = fitRes.track;
  // 同じ走りがもう入っていないか（入れ間違いの確認）
  const probe = { distance_km: +(parsed.distance / 1000).toFixed(2), start: start ? new Date(start).toISOString() : null, date };
  const dup = runs().find(x => Ach.sameRun(x, probe));
  if (dup) {
    const go = await dialog('確認', 'この記録はもう入っています', `${dup.date}「${dup.title}」（${dup.pref}）と同じ走りのようです。それでも入れますか？ 入れた場合、合計距離には1回分だけ数えます。`, null, [], null, 'それでも入れる');
    if (!go) return;
  }
  const xs = tr.map(p => p[0]), ys = tr.map(p => p[1]), lat = ys.reduce((a, b) => a + b, 0) / ys.length;
  const rec = {
    id: 'r' + Date.now().toString(36), pref_id: fitFor.id, pref: fitFor.name, date, start: start ? new Date(start).toISOString() : null, has_time: parsed.hasTime,
    title: ($('title').value || tr(fitFor.name + '一周')).slice(0, 40), source: parsed.source, file: fileName,
    distance_km: +(parsed.distance / 1000).toFixed(2),
    moving: parsed.moving ? Core.fmtDur(parsed.moving) : '', elapsed: parsed.elapsed ? Core.fmtDur(parsed.elapsed) : '',
    pace: parsed.hasTime ? Core.fmtPace(t, parsed.distance) : '', avg_hr: parsed.avgHr || null,
    fit: { scale: +fitRes.scale.toFixed(1), rotation_deg: +fitRes.rotation_deg.toFixed(1), error_km: +fitRes.error_km.toFixed(1) },
    score: +fitRes.score.toFixed(4),
    rank: lastRank ? lastRank.slice(0, 3).map(x => ({ id: x.id, name: x.name, score: +x.score.toFixed(4) })) : [],
    rank_top: lastRank ? lastRank[0].id : null, rank_ratio: lastRank && lastRank[1] ? +(lastRank[1].score / lastRank[0].score).toFixed(2) : null,
    real_pref: realPref(parsed.points[0]),
    extent_km: +Math.max((Math.max(...xs) - Math.min(...xs)) * 111.32 * Math.cos(lat * Math.PI / 180), (Math.max(...ys) - Math.min(...ys)) * 110.574).toFixed(2),
    fitted: fitRes.fitted, isl: fitRes.isl || [], track: tr, added: new Date().toISOString(), with_names: parseNames($('withNames').value),
  };
  if (view) { await Team.addRun(view, rec); resetAdd(); openPanel(null); return; }
  data.runs.push(rec); data.rep[rec.pref_id] = rec.id; data.sinceBackup = (data.sinceBackup || 0) + 1;
  const ok = save(); index(); refresh();
  resetAdd(); openPanel(null); select(rec.pref_id);
  if (!ok) await dialog('保存', '保存できませんでした', 'この端末のブラウザに保存できませんでした（プライベートブラウズなど）。バックアップを書き出しておいてください。');
  await celebrate(newlyUnlocked(), 'run', rec);
});

// ---------- メニュー ----------
$('openMenu').addEventListener('click', () => openPanel($('menu').hidden ? 'menu' : null));
$('mBackup').addEventListener('click', () => { openPanel(null); $('backup').scrollIntoView({ behavior: 'smooth' }); });
$('mProgress').addEventListener('click', () => saveImage(progressImage(), `ランパズル_途中経過_${ymd(Date.now())}.png`));
$('mInstall').addEventListener('click', () => { openPanel(null); showInstall(true); $('install').scrollIntoView({ behavior: 'smooth' }); });
$('mInstallTop').addEventListener('click', () => $('mInstall').click());
$('mInstallTop').hidden = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
$('mDraft').addEventListener('click', () => { resetDraft(); openPanel('draft'); });
$('dClose').addEventListener('click', () => { djob++; openPanel(null); });

// 下書きチェック（保存しない）
let dParsed = null, djob = 0;
function resetDraft() { dParsed = null; $('dSave').hidden = true; $('dFile').value = ''; $('dMsg').textContent = ''; $('dProgRow').hidden = true; $('dRanks').hidden = true; $('dPickRow').hidden = true; $('dPrev').textContent = ''; }
$('dFile').addEventListener('change', async () => {
  const f = $('dFile').files[0]; if (!f) return;
  const my = ++djob; $('dPrev').textContent = ''; $('dRanks').hidden = true; $('dPickRow').hidden = true;
  try { dParsed = await readTrack(f); dParsed.name = f.name.replace(/\.(gpx|fit|tcx)$/i, '').slice(0, 40); } catch (e) { $('dMsg').textContent = e.message || 'ファイルを読めませんでした'; return; }
  $('dSave').hidden = false;
  await runDraft(my, `${(dParsed.distance / 1000).toFixed(2)} km のコースを読み込みました。調べています…`);
});
// 共有ルートなど、読み込み済みの点からも試せるようにする
async function draftPoints(points, km, name) {
  resetDraft(); openPanel('draft'); requestAnimationFrame(() => $('draft').scrollIntoView({ block: 'start' })); dParsed = { points, distance: km * 1000, name }; $('dSave').hidden = false;
  await runDraft(++djob, `「${name}」（${km} km）を調べています…`);
}
async function runDraft(my, note) {
  $('dMsg').textContent = note;
  let rank;
  try { rank = await work({ cmd: 'rank', points: dParsed.points, prefs }, (i, n) => { if (my === djob) { $('dProgRow').hidden = false; $('dProg').style.width = (100 * i / n) + '%'; $('dProgTxt').textContent = `${i} / ${n} 県`; } }); }
  catch (e) { $('dMsg').textContent = '判定に失敗しました'; return; }
  if (my !== djob) return;
  $('dProgRow').hidden = true;
  const top = rank[0], ratio = rank[1] ? rank[1].score / top.score : 0;
  $('dMsg').textContent = top.score > WEAK
    ? `どの県にもあまり似ていないようです。いちばん近いのは${top.name}です。`
    : `${top.name}に見えます。2位の${rank[1].name}とは${ratio.toFixed(1)}倍の差をつけています。`;
  const ol = $('dRanks'); ol.textContent = ''; ol.append(...ranksList(rank).children); ol.hidden = false;
  const s = $('dPref'); s.textContent = ''; prefs.forEach(p => s.append(h('option', { value: p.id }, p.name))); s.value = String(top.id);
  $('dPickRow').hidden = false;
  draftFit(top.id);
}
$('dPref').addEventListener('change', () => draftFit(+$('dPref').value));
async function draftFit(id) {
  const pr = prefOf(id), my = ++djob; $('dPrev').textContent = '';
  $('dProgRow').hidden = false; $('dProg').style.width = '50%'; $('dProgTxt').textContent = pr.name + 'の形に合わせています…';
  let f; try { f = await work({ cmd: 'fit', points: dParsed.points, pref: pr }); } catch (e) { return; }
  if (my !== djob) return;
  $('dProgRow').hidden = true;
  const cf = fig(miniSvg([], f.track, 14, 1), 'コース（押すと大きな地図）'), holder = h('div', { className: 'tm' });
  holder.append(cf.querySelector('svg')); cf.prepend(holder); cf.classList.add('tfig');
  cf.addEventListener('click', () => { if (navigator.onLine === false) { toast('地図は電波がつながっているときに見られます'); return; } Team.routeMap({ points: dParsed.points, name: dParsed.name || 'コース', author_name: '下書き', distance_km: dParsed.distance / 1000 }); });
  $('dPrev').append(fig(miniSvg(pr.polys.flat(), f.fitted, 10, 0, focusRings(pr)), `${pr.name}に重ねた形（ずれ ${(f.score * 100).toFixed(1)}%。小さいほど似ている）`), cf);
  { const ii = isleInfo({ isl: f.isl }, pr); if (ii) $('dPrev').append(isleLine(ii, true)); }
  clearMiniMaps(); miniMap(holder, dParsed.points);
}

// ---------- お知らせ（news.json に新しい順で書く。読んでいないものがあれば、メニューに印を付ける） ----------
const NEWS = 'prefpuzzle.news.seen', NEWS_READ = 'prefpuzzle.news.read';
let news = [];
async function loadNews() {
  try { news = await fetch('news.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : []); } catch (e) { news = []; }
  // 新しい順に並べる（同じ日なら news.json に書いた順）
  news = news.map((n, i) => ({ n, i })).sort((a, b) => (b.n.date || '').localeCompare(a.n.date || '') || a.i - b.i).map(x => x.n);
  markNews();
}
// 読んだお知らせの id。前の版（最後に見た1件だけ覚えていた）からも引き継ぐ
function readSet() {
  let r = null; try { r = JSON.parse(localStorage.getItem(NEWS_READ) || 'null'); } catch (e) {}
  if (Array.isArray(r)) return new Set(r);
  let old = ''; try { old = localStorage.getItem(NEWS) || ''; } catch (e) {}
  const i = news.findIndex(n => n.id === old);
  return new Set(i >= 0 ? news.slice(i).map(n => n.id) : []);
}
const unreadNews = () => { const r = readSet(); return news.filter(n => !r.has(n.id)); };
function markNews() {
  try { if (news.length && !localStorage.getItem(NEWS_READ)) localStorage.setItem(NEWS_READ, JSON.stringify([...readSet()])); } catch (e) {}   // 前の版の既読を引き継いで保存
  const n = unreadNews().length;
  $('openMenu').classList.toggle('dot', !!n); $('mNews').classList.toggle('dot', !!n);
  $('newsSub').textContent = n ? `未読のお知らせが${n}件あります` : 'アップデートの内容';
}
// メールのように題名だけ並べ、押すと中身が開く。開いたものから既読にする
const vtitle = n => (n.ver ? `Ver. ${n.ver} アップデート` : 'お知らせ');
function markRead(ids) {
  const r = readSet(); ids.forEach(id => r.add(id));
  try { localStorage.setItem(NEWS_READ, JSON.stringify([...r])); } catch (e) {}
  markNews();
}
$('mNews').addEventListener('click', async () => {
  const unread = new Set(unreadNews().map(n => n.id));
  const box = h('div');
  const ul = h('ul', { className: 'mail' });
  if (!news.length) ul.append(h('li', { className: 'empty' }, 'お知らせはまだありません。'));
  const count = h('p', { className: 'note', style: 'margin:0 0 8px' });
  const setCount = () => { const n = unreadNews().length; count.textContent = n ? `未読 ${n}件` : 'すべて既読です'; allBtn.hidden = !n; };
  const allBtn = h('button', { type: 'button', className: 'sub mini' }, 'すべて既読にする');
  allBtn.addEventListener('click', () => { markRead(news.map(n => n.id)); ul.querySelectorAll('li.unread').forEach(li => li.classList.remove('unread')); setCount(); });
  for (const n of news.slice(0, 30)) {
    const li = h('li', { className: unread.has(n.id) ? 'unread' : '' });
    const head = h('button', { type: 'button', className: 'mh2' }); head.setAttribute('aria-expanded', 'false');
    const en = I18N.lang === 'en' && n.title_en;
    const tx = h('span', { className: 'mt' }); tx.append(h('b', {}, vtitle(n)), h('span', { className: 'ms' }, en ? n.title_en : n.title));
    head.append(h('span', { className: 'md', ariaLabel: '未読' }), tx, h('small', {}, (n.date || '').slice(5).replace('-', '/')));
    const body = h('ul', { className: 'mb' }); body.hidden = true; ((en && n.points_en) || n.points || []).forEach(p => body.append(h('li', {}, p)));
    head.addEventListener('click', () => {
      body.hidden = !body.hidden; head.setAttribute('aria-expanded', String(!body.hidden));
      if (!body.hidden && li.classList.contains('unread')) { li.classList.remove('unread'); markRead([n.id]); setCount(); }
    });
    li.append(head, body); ul.append(li);
  }
  const top = h('div', { className: 'mtop' }); top.append(count, allBtn);
  box.append(top, ul); setCount();
  const p = dialog('お知らせ', 'アップデートの内容', '', null, [], box);
  requestAnimationFrame(() => { const b = document.querySelector('#cel .box'); if (b) b.scrollTop = 0; });
  await p;
});

// ---------- お問い合わせ（サーバーの contact という仕組みが、管理者のメールに届ける） ----------
const CONTACT_KINDS = ['不具合', '要望', '質問', 'その他'];
let contactDraft = { kind: '要望', body: '', reply: '', name: '' };
function deviceInfo(extra) {
  return [`アプリ：${APP_VERSION}`, `画面：${view ? (view.tutorial ? 'チュートリアル' : 'チーム「' + view.team.name + '」') : '個人の地図'}`,
    `ホーム画面のアプリ：${matchMedia('(display-mode: standalone)').matches || navigator.standalone === true ? 'はい' : 'いいえ'}`,
    `記録：${data ? data.runs.length : 0}件`, `電波：${navigator.onLine === false ? 'なし' : 'あり'}`, `端末：${navigator.userAgent}`, ...(extra ? ['', extra] : [])].join('\n');
}
function mailtoContact(d, info) {
  const to = (window.RP_CONFIG || {}).report || 'runpuzz@gmail.com';
  location.href = 'mailto:' + to + '?subject=' + encodeURIComponent(`ランパズル お問い合わせ（${d.kind}）`) + '&body=' + encodeURIComponent(d.body + (info ? '\n\n---- 端末の情報 ----\n' + info : ''));
}
async function contact(pre) {
  if (pre) contactDraft = { ...contactDraft, ...pre };
  const extra = pre && pre.extra || contactDraft.extra || '';
  contactDraft.extra = extra;
  for (;;) {
    const d = contactDraft, f = h('div', { className: 'cform' });
    const kind = h('select', { id: 'cKind' }); CONTACT_KINDS.forEach(k => kind.append(h('option', { value: k }, k))); kind.value = d.kind;
    const body = h('textarea', { id: 'cBody', maxLength: 2000, value: d.body, placeholder: '不具合なら、何をしていたときに、どうなったかを書いてもらえると助かります' });
    const reply = h('input', { type: 'email', id: 'cReply', maxLength: 200, value: d.reply, placeholder: '返事がほしいときだけ', autocomplete: 'email' });
    const name = h('input', { type: 'text', id: 'cName', maxLength: 40, value: d.name, placeholder: 'なくてもOK' });
    const hp = h('input', { type: 'text', id: 'cWeb', tabIndex: -1, autocomplete: 'off' }); const hpw = h('div', { className: 'hp' }); hpw.setAttribute('aria-hidden', 'true'); hpw.append(hp);
    const ck = h('input', { type: 'checkbox', id: 'cInfo', checked: d.info !== false }), cl = h('label', { className: 'chk' }); cl.append(ck, '端末の情報を付ける（アプリの版・ブラウザの種類など。不具合のときに役立ちます）');
    const info = deviceInfo(extra), pre2 = h('pre', {}, info);
    const lab = (t, id) => h('label', { htmlFor: id }, t);
    f.append(lab('種類', 'cKind'), kind, lab('内容（2000文字まで）', 'cBody'), body, lab('返信先のメールアドレス（任意）', 'cReply'), reply, lab('お名前・表示名（任意）', 'cName'), name, hpw, cl, pre2);
    ck.addEventListener('change', () => { pre2.hidden = !ck.checked; });
    const ok = await dialog('お問い合わせ', '管理者に送る', '不具合の報告、要望、質問など、なんでもどうぞ。', null, [], f, '管理者に送信');
    contactDraft = { kind: kind.value, body: body.value, reply: reply.value.trim(), name: name.value.trim(), info: ck.checked, extra };
    if (!ok) return;
    if (!contactDraft.body.trim()) { toast('内容を書いてください'); continue; }
    if (contactDraft.reply && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactDraft.reply)) { toast('返信先のメールアドレスを確かめてください'); continue; }
    const res = await sendContact(contactDraft, ck.checked ? info : '', hp.value);
    if (res === 'ok') { contactDraft = { kind: '要望', body: '', reply: contactDraft.reply, name: contactDraft.name }; await dialog('お問い合わせ', '送りました', 'ありがとうございます。' + (contactDraft.reply ? '返事が必要な内容なら、書いてもらったメールアドレスに返します。' : '')); return; }
    if (res === 'busy') { toast('短い時間に何度も送られています。しばらく待ってから送ってください', null, 5000); return; }
    const again = await dialog('お問い合わせ', '送れませんでした', navigator.onLine === false ? '電波がつながっていないようです。書いた内容は残してあるので、つながってからもう一度送ってください。' : `サーバーにつながりませんでした。書いた内容は残してあります。メールのアプリから送ることもできます。\n（くわしく：${contactWhy || '不明'}）`, null,
      [['メールのアプリで送る', () => { setTimeout(() => mailtoContact(contactDraft, ck.checked ? info : ''), 0); return true; }, true]], null, 'もう一度書き直す');
    if (!again) return;
  }
}
let contactWhy = '';
async function sendContact(d, info, trap) {
  const C = window.RP_CONFIG || {}; contactWhy = '';
  if (!C.url) return 'fail';
  const headers = { 'Content-Type': 'application/json', apikey: C.key };
  if ((C.key || '').startsWith('eyJ')) headers.Authorization = 'Bearer ' + C.key;
  try {
    const r = await fetch(C.url.replace(/\/$/, '') + '/functions/v1/contact', { method: 'POST', headers, body: JSON.stringify({ kind: d.kind, body: d.body.trim(), reply: d.reply, name: d.name, info, website: trap }) });
    if (r.status === 429) return 'busy';
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) return 'ok';
    contactWhy = `サーバーの答え：${r.status} ${j.error || j.msg || j.message || ''}`.trim(); return 'fail';
  } catch (e) { contactWhy = 'サーバーまで届きませんでした（お問い合わせの仕組みがまだ置かれていないか、電波が弱いときに出ます）'; return 'fail'; }
}
$('mContact').addEventListener('click', () => { openPanel(null); contact(); });
$('mLang').addEventListener('click', () => { openPanel(null); dialog('Language', 'Language / 言語', '', null, [], I18N.picker(), null); });

// ---------- バックアップ ----------
// 別のデータ（バックアップやアカウントの写し）を個人の記録に混ぜる。同じ記録は上書き。ただし実際に走った道は消さない
function mergeInto(inc) {
  const m = new Map(data.runs.map(r => [r.id, r]));
  for (const r of inc.runs) { const old = m.get(r.id); m.set(r.id, old && old.track && !r.track ? { ...r, track: old.track } : r); }
  data.runs = [...m.values()]; data.rep = { ...data.rep, ...(inc.rep || {}) };
  for (const [id, d] of Object.entries(inc.earned || {})) if (!data.earned[id] || d < data.earned[id]) data.earned[id] = d;
}
function exportBackup() {
  const blob = new Blob([JSON.stringify({ app: 'prefpuzzle', version: DATA_VERSION, exported: new Date().toISOString(), runs: data.runs, rep: data.rep, earned: data.earned })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `ランパズル_バックアップ_${ymd(Date.now())}.json`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  data.lastBackup = Date.now(); data.sinceBackup = 0; save();
  $('bkMsg').textContent = `${data.runs.length}件の記録を書き出しました。`;
}
$('exp').addEventListener('click', exportBackup);
$('imp').addEventListener('change', async () => {
  const f = $('imp').files[0]; if (!f) return;
  try {
    const inc = migrate(JSON.parse(await f.text()));
    mergeInto(inc);
    data.lastBackup = Date.now(); data.sinceBackup = 0;
    save(); index(); refresh();
    $('bkMsg').textContent = `${inc.runs.length}件の記録を読み込みました。`;
    if (view) Team.close();
    const last = sorted(runs())[0]; if (last) select(last.pref_id);
    await celebrate(newlyUnlocked(), 'import');
  } catch (e) { $('bkMsg').textContent = 'このファイルはバックアップとして読めませんでした。'; }
  $('imp').value = '';
});

// ---------- ホーム画面に追加する案内 ----------
// ホーム画面から開いているときは出さない。ブラウザで開いているときは毎回出す（閉じてもその回だけ）
let deferredPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; if (data) showInstall(); });
function showInstall(force) {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const b = $('instBody'); b.textContent = '';
  if (standalone) {
    if (!force) { $('install').hidden = true; return; }
    b.append(h('b', {}, 'いまはホーム画面のアプリとして開いています'), h('p', {}, 'このまま使えば大丈夫です。記録はこのアプリの中に保存されます。'));
    $('install').hidden = false; return;
  }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const inApp = /Line\/|Instagram|FBAN|FBAV|Twitter|MicroMessenger/i.test(ua);
  const android = /Android/.test(ua);
  b.append(h('b', {}, 'ホーム画面に追加すると、アプリとして使えます'));
  if (inApp) b.append(h('p', {}, 'いまはLINEなどのアプリの中で開いています。ここからはホーム画面に追加できないので、右上か右下のメニューから「ブラウザで開く」を選んで、Safari（AndroidはChrome）で開き直してください。'));
  else if (ios) { const ol = h('ol'); ['画面下（iPadは右上）の共有ボタン（四角から上向きの矢印）を押す', 'メニューを下にスクロールして「ホーム画面に追加」を押す', '右上の「追加」を押す'].forEach(t => ol.append(h('li', {}, t))); b.append(ol); }
  else if (deferredPrompt) { const go = h('button', { type: 'button', className: 'go' }, 'ホーム画面に追加する'); go.addEventListener('click', async () => { deferredPrompt.prompt(); try { await deferredPrompt.userChoice; } catch (e) {} deferredPrompt = null; $('install').hidden = true; }); b.append(go); }
  else if (android) b.append(h('p', {}, 'Chromeの右上の「︙」メニューから「ホーム画面に追加」（または「アプリをインストール」）を選んでください。'));
  else b.append(h('p', {}, 'スマホで使うのがおすすめです。このページをスマホで開いて、ブラウザのメニューから「ホーム画面に追加」を選んでください。'));
  b.append(h('p', { className: 'warn' }, data.runs.length
    ? 'ブラウザで記録した分は、ホーム画面のアプリには引き継がれません。下の「バックアップを書き出す」で保存してから、アプリ側の「バックアップから戻す」で読み込んでください。'
    : 'ホーム画面から開くと、記録が消えにくくなります。記録はブラウザとホーム画面のアプリで別々に保存されるので、使うのはどちらか一方にしてください。'));
  $('install').hidden = false;
}
$('instClose').addEventListener('click', () => { $('install').hidden = true; });   // 閉じるのはその回だけ。次に開いたときはまた出す

// ---------- 起動 ----------
(async () => {
  try { prefs = await fetch('prefs.json').then(r => { if (!r.ok) throw 0; return r.json(); }); }
  catch (e) { $('status').textContent = '地図データを読み込めませんでした。'; return; }
  data = load(); index(); save();
  const first = !loadSeen();
  if (first) saveSeen(new Set(unlocked.keys()));   // 初めて開いたときは、今ある実績を「見た」ことにする
  refresh(); $('status').textContent = '';
  closeDetail(); window.scrollTo(0, 0);   // 開いたときはカードを開かず、いちばん上のまま
  showInstall();
  if (!first) { const fresh = newlyUnlocked(); if (fresh.length) await celebrate(fresh, 'update'); }
  loadNews();
  if (typeof Team !== 'undefined') Team.start();
  if (typeof Tut !== 'undefined') Tut.boot();
  if (typeof Welcome !== 'undefined') Welcome.boot();
})();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
