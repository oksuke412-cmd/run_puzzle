// 「ルートを作る」の計算を、画面を止めずに別スレッドで行う。
// 1. その周りの道のデータを OpenStreetMap（Overpass）から読み込む
// 2. 県の形を、道に沿ってなぞる（形の点を道の交差点に寄せ、そのあいだを最短の道でつなぐ）
// 3. 位置と大きさを少しずつ変えて、県の形にいちばん近く、距離が指定に近く、地上の踏切が少ないものを選ぶ
importScripts('core.js');

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const say = (pct, text) => self.postMessage({ type: 'progress', pct, text });

// 県の本島の形を km にして、なめらかにし、周りの長さを target km にそろえる
function shapeOf(pref, targetKm) {
  let best = null, ba = -1;
  for (const poly of pref.polys) {
    const R = poly[0]; let a = 0;
    for (let i = 0; i < R.length; i++) { const p = R[i], q = R[(i + 1) % R.length]; a += p[0] * q[1] - q[0] * p[1]; }
    if (Math.abs(a) > ba) { ba = Math.abs(a); best = R; }
  }
  const lat0 = best.reduce((s, p) => s + p[1], 0) / best.length, kx = 111.32 * Math.cos(lat0 * Math.PI / 180);
  let P = best.map(p => [p[0] * kx, p[1] * 110.57]);
  if (P.length > 3 && Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < 1e-9) P.pop();   // 閉じた形は最後の点（最初と同じ）を外す
  let area = 0, per = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; area += p[0] * q[1] - q[0] * p[1]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  area = Math.abs(area) / 2;
  const tol = 0.016 * Math.sqrt(area);
  P = Core.simplify(P, tol); P.push(P[0]);   // 端と端がとなり合う開いた形で減らしてから閉じる
  let cx = 0, cy = 0; for (const [x, y] of P) { cx += x; cy += y; } cx /= P.length; cy /= P.length;
  per = 0; for (let i = 1; i < P.length; i++) per += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  const k = targetKm / per;
  P = P.map(([x, y]) => [(x - cx) * k, (y - cy) * k]);
  // 形の点を、だいたい周りの長さの 1/75 ごとに置き直す（道に寄せる目印）
  const step = targetKm / 75, out = [];
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / step));
    for (let j = 0; j < n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
  }
  let w = 0, hgt = 0; for (const [x, y] of out) { w = Math.max(w, Math.abs(x)); hgt = Math.max(hgt, Math.abs(y)); }
  return { pts: out, w, h: hgt };
}

async function fetchRoads(s, w, n, e) {
  const bb = `${s},${w},${n},${e}`;
  const q = `[out:json][timeout:90];way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|footway|cycleway|path|service|primary_link|secondary_link|tertiary_link|steps|track)$"]["access"!~"private|no"]["foot"!="no"](${bb})->.r;(.r;>;);out skel qt;way["railway"="rail"]["tunnel"!="yes"]["bridge"!="yes"]["layer"!~"^[1-9]"](${bb});out skel geom qt;`;
  let last = null;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q) });
      if (r.status === 429 || r.status === 504) { last = new Error('busy'); continue; }
      if (!r.ok) { last = new Error('http ' + r.status); continue; }
      return await r.json();
    } catch (er) { last = er; }
  }
  throw last || new Error('net');
}

function buildGraph(j, lat0) {
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110570;
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * ky);
  const nodes = new Map(); for (const el of j.elements) if (el.type === 'node') nodes.set(el.id, [el.lon, el.lat]);
  const idx = new Map(), N = [], adj = [], RAIL = [];
  const id = k => { let i = idx.get(k); if (i === undefined) { i = N.length; idx.set(k, i); N.push(nodes.get(k)); adj.push([]); } return i; };
  for (const el of j.elements) {
    if (el.type !== 'way') continue;
    if (el.geometry) { const g = el.geometry; for (let i = 1; i < g.length; i++) RAIL.push([[g[i - 1].lon, g[i - 1].lat], [g[i].lon, g[i].lat]]); continue; }
    const ns = (el.nodes || []).filter(x => nodes.has(x));
    for (let i = 1; i < ns.length; i++) { const a = id(ns[i - 1]), b = id(ns[i]); const d = dist(N[a], N[b]); adj[a].push([b, d]); adj[b].push([a, d]); }
  }
  // いちばん大きくつながった道のまとまりだけを使う
  const comp = new Int32Array(N.length).fill(-1); let main = -1, mainN = 0, c = 0;
  for (let s = 0; s < N.length; s++) {
    if (comp[s] >= 0) continue; const st = [s]; let n = 0; comp[s] = c;
    while (st.length) { const u = st.pop(); n++; for (const [v] of adj[u]) if (comp[v] < 0) { comp[v] = c; st.push(v); } }
    if (n > mainN) { mainN = n; main = c; } c++;
  }
  const cell = 0.002, grid = new Map();
  N.forEach((p, i) => { if (comp[i] !== main) return; const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell); let L = grid.get(k); if (!L) grid.set(k, L = []); L.push(i); });
  return { N, adj, grid, cell, kx, ky, dist, RAIL, size: mainN };
}

function snap(G, lon, lat) {
  const cx = Math.floor(lon / G.cell), cy = Math.floor(lat / G.cell); let bi = -1, bd = 1e9;
  for (let r = 0; r <= 3 && bi < 0; r++) for (let i = cx - r; i <= cx + r; i++) for (let j = cy - r; j <= cy + r; j++) {
    const L = G.grid.get(i + ',' + j); if (!L) continue;
    for (const k of L) { const d = G.dist(G.N[k], [lon, lat]); if (d < bd) { bd = d; bi = k; } }
  }
  return bi;
}

function astar(G, s, t) {
  if (s === t) return [s];
  const { N, adj, dist } = G, g = new Map([[s, 0]]), prev = new Map(), H = [[dist(N[s], N[t]), s]], done = new Set();
  const push = x => { H.push(x); let i = H.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
  const pop = () => { const top = H[0], last = H.pop(); if (H.length) { H[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < H.length && H[l][0] < H[m][0]) m = l; if (r < H.length && H[r][0] < H[m][0]) m = r; if (m === i) break; [H[m], H[i]] = [H[i], H[m]]; i = m; } } return top; };
  let it = 0;
  while (H.length && it++ < 150000) {
    const [, u] = pop(); if (u === t) break; if (done.has(u)) continue; done.add(u);
    const gu = g.get(u);
    for (const [v, w] of adj[u]) { const nv = gu + w; if (nv < (g.has(v) ? g.get(v) : Infinity)) { g.set(v, nv); prev.set(v, u); push([nv + dist(N[v], N[t]), v]); } }
  }
  if (!prev.has(t)) return null;
  const p = [t]; let x = t; while (x !== s) { x = prev.get(x); p.push(x); } return p.reverse();
}

function dp(G, P, tol) {
  if (P.length < 3) return P;
  const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
  const xy = P.map(p => [p[0] * G.kx, p[1] * G.ky]), st = [[0, P.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1; const [x1, y1] = xy[a], [x2, y2] = xy[b], L = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((x2 - x1) * (y1 - xy[i][1]) - (x1 - xy[i][0]) * (y2 - y1)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return P.filter((_, i) => keep[i]);
}
const dpLoop = (G, P, tol) => { const m = Math.floor(P.length / 2); const a = dp(G, P.slice(0, m + 1), tol), b = dp(G, P.slice(m), tol); return a.concat(b.slice(1)); };

function railCross(G, pts) {
  const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let n = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    for (const [r, s] of G.RAIL) {
      if (Math.max(r[0], s[0]) < x0 || Math.min(r[0], s[0]) > x1 || Math.max(r[1], s[1]) < y0 || Math.min(r[1], s[1]) > y1) continue;
      if (side(a, b, r) * side(a, b, s) < 0 && side(r, s, a) * side(r, s, b) < 0) n++;
    }
  }
  return n;
}

// 形を (lon0, lat0) を中心に f 倍で置いて、道に沿ったルートにする
function trace(G, S, lon0, lat0, f) {
  const wp = [];
  for (const [x, y] of S) { const n = snap(G, lon0 + x * 1000 * f / G.kx, lat0 + y * 1000 * f / G.ky); if (n >= 0 && wp[wp.length - 1] !== n) wp.push(n); }
  if (wp.length < 4) return null;
  wp.push(wp[0]);
  let seq = [wp[0]];
  for (let i = 1; i < wp.length; i++) { const p = astar(G, wp[i - 1], wp[i]); if (!p) return null; seq.push(...p.slice(1)); }
  for (let ch = true; ch;) {   // 行って戻るだけのひげを消す
    ch = false; const o = [seq[0]];
    for (let i = 1; i < seq.length; i++) { if (o.length >= 2 && o[o.length - 2] === seq[i]) { o.pop(); ch = true; continue; } if (o[o.length - 1] !== seq[i]) o.push(seq[i]); }
    seq = o;
  }
  if (seq.length < 8) return null;
  const pts = dpLoop(G, seq.map(k => G.N[k]), 3);
  let L = 0; for (let i = 1; i < pts.length; i++) L += G.dist(pts[i - 1], pts[i]);
  return { pts, L };
}

self.onmessage = async ev => {
  const { center, pref, km } = ev.data;
  try {
    const target = km * 1000, sh = shapeOf(pref, km);
    // 置く場所を少しずつずらす幅と、読み込む範囲
    const span = km / 12, half = Math.max(sh.w, sh.h) * 0.9 + span + 0.6;   // km
    const lat0 = center[1], kx = 111.32 * Math.cos(lat0 * Math.PI / 180), ky = 110.57;
    say(3, 'まわりの道のデータを読み込んでいます…');
    const j = await fetchRoads(lat0 - half / ky, center[0] - half / kx, lat0 + half / ky, center[0] + half / kx);
    say(25, '道をつないでいます…');
    const G = buildGraph(j, lat0);
    if (G.size < 300) throw new Error('few_roads');
    const offs = []; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) offs.push([a * span / 2, b * span / 2]);
    const cands = [];
    let done = 0;
    for (const [dx, dy] of offs) {
      const lon = center[0] + dx / kx, lat = center[1] + dy / ky;
      let f = 0.7, r = null;
      for (let k = 0; k < 4; k++) { r = trace(G, sh.pts, lon, lat, f); if (!r) break; if (Math.abs(r.L - target) < target * 0.02) break; f *= target / r.L; }
      done++;
      say(25 + 70 * done / offs.length, `形を合わせています…（${done} / ${offs.length}）`);
      if (!r) continue;
      const score = Core.fitToPref(r.pts, pref, true).score, rail = railCross(G, r.pts);
      cands.push({ pts: r.pts, L: r.L, score, rail, cost: score + rail * 0.004 + Math.abs(r.L - target) / target * 0.05 });
    }
    if (!cands.length) throw new Error('no_route');
    cands.sort((a, b) => a.cost - b.cost);
    // 似たものを除いて、よい順に3つまで
    const pick = [];
    for (const c of cands) { if (pick.every(p => Math.abs(p.L - c.L) > 50 || Math.abs(p.score - c.score) > 0.0005)) pick.push(c); if (pick.length === 3) break; }
    // スタートは、押した場所にいちばん近い点にする
    for (const c of pick) {
      let p = c.pts.slice(0, -1), bi = 0, bd = 1e18;
      p.forEach((q, i) => { const d = G.dist(q, center); if (d < bd) { bd = d; bi = i; } });
      p = p.slice(bi).concat(p.slice(0, bi)); p.push(p[0]);
      c.pts = p.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]); c.startM = Math.round(bd);
    }
    say(100, 'できました');
    self.postMessage({ type: 'done', result: pick.map(c => ({ pts: c.pts, km: +(c.L / 1000).toFixed(2), score: c.score, rail: c.rail, startM: c.startM })) });
  } catch (e) {
    self.postMessage({ type: 'error', error: String(e && e.message || e) });
  }
};
