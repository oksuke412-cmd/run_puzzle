// core.js — 都道府県ランパズルの計算部分（画面なし）
// ・FIT / GPX ファイルから軌跡を読む
// ・軌跡を県の輪郭に合わせる（拡大・回転・移動だけ。形は変えない）
// ・どの県にいちばん似ているかを判定する
// ブラウザでは window.Core、Node では module.exports として使える。
(function (root) {
  'use strict';
  const R_EARTH_KY = 110574;               // 緯度1度あたりの m
  const kxAt = lat => 111320 * Math.cos(lat * Math.PI / 180);

  // ---------------- FIT ----------------
  const FIT_EPOCH = 631065600;             // 1989-12-31 UTC → Unix 秒
  function parseFIT(buf) {
    const dv = new DataView(buf);
    const hsz = dv.getUint8(0);
    const dataSize = dv.getUint32(4, true);
    const end = Math.min(hsz + dataSize, buf.byteLength);
    let p = hsz, lastTs = 0;
    const defs = {}, pts = [], hrs = [];
    let session = null;
    const readNum = (off, size, le, signed) => {
      if (size === 1) return signed ? dv.getInt8(off) : dv.getUint8(off);
      if (size === 2) return signed ? dv.getInt16(off, le) : dv.getUint16(off, le);
      if (size === 4) return signed ? dv.getInt32(off, le) : dv.getUint32(off, le);
      return null;
    };
    while (p < end) {
      const h = dv.getUint8(p); p += 1;
      let local, tsOverride = null;
      if (h & 0x80) {                       // 圧縮タイムスタンプ付きデータ
        local = (h >> 5) & 3;
        const off = h & 0x1f;
        let ts = (lastTs & ~0x1f) + off;
        if (off < (lastTs & 0x1f)) ts += 0x20;
        tsOverride = ts; lastTs = ts;
      } else if (h & 0x40) {                // 定義メッセージ
        local = h & 0x0f;
        const hasDev = (h & 0x20) !== 0;
        const le = dv.getUint8(p + 1) === 0;
        const gnum = le ? dv.getUint16(p + 2, true) : dv.getUint16(p + 2, false);
        const n = dv.getUint8(p + 4); p += 5;
        const fields = [];
        for (let i = 0; i < n; i++) { fields.push({ num: dv.getUint8(p), size: dv.getUint8(p + 1), base: dv.getUint8(p + 2) }); p += 3; }
        let devSize = 0;
        if (hasDev) { const nd = dv.getUint8(p); p += 1; for (let i = 0; i < nd; i++) { devSize += dv.getUint8(p + 1); p += 3; } }
        defs[local] = { gnum, le, fields, devSize };
        continue;
      } else {
        local = h & 0x0f;
      }
      const d = defs[local];
      if (!d) throw new Error('FITの形式を読めませんでした');
      const v = {};
      for (const f of d.fields) {
        const signed = (f.base & 0x1f) === 0x01 || (f.base & 0x1f) === 0x03 || (f.base & 0x1f) === 0x05;
        v[f.num] = readNum(p, f.size, d.le, signed);
        p += f.size;
      }
      p += d.devSize;
      if (v[253] != null && v[253] !== 0xffffffff) lastTs = v[253];
      const ts = tsOverride != null ? tsOverride : (v[253] != null ? v[253] : lastTs);
      if (d.gnum === 20) {                  // record
        const la = v[0], lo = v[1];
        if (la != null && lo != null && la !== 0x7fffffff && lo !== 0x7fffffff && !(la === 0 && lo === 0)) {
          pts.push([lo * 180 / 2147483648, la * 180 / 2147483648, (ts + FIT_EPOCH) * 1000]);
        }
        if (v[3] != null && v[3] !== 0xff && v[3] > 0) hrs.push(v[3]);
      } else if (d.gnum === 18 && !session) { // session
        session = {
          start: v[2] != null ? (v[2] + FIT_EPOCH) * 1000 : null,
          elapsed: v[7] != null && v[7] !== 0xffffffff ? v[7] / 1000 : null,
          moving: v[8] != null && v[8] !== 0xffffffff ? v[8] / 1000 : null,
          distance: v[9] != null && v[9] !== 0xffffffff ? v[9] / 100 : null,
          avgHr: v[16] != null && v[16] !== 0xff ? v[16] : null,
        };
      }
    }
    if (pts.length < 10) throw new Error('このファイルには位置情報がほとんどありません');
    return summarize(pts, hrs, session, 'fit');
  }

  // ---------------- GPX ----------------
  function parseGPX(text) {
    const pts = [], hrs = [], segs = [], segAt = [];
    for (const sm of text.matchAll(/<trkseg\b/g)) segAt.push(sm.index);
    const re = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>|<trkpt\b([^>]*)\/>/g;
    let m, si = 0;
    while ((m = re.exec(text))) {
      let ns = si; while (ns < segAt.length && segAt[ns] < m.index) ns++;
      if (ns > si) { if (si > 0 && pts.length) segs.push(pts.length); si = ns; }
      const attrs = m[1] || m[3] || '', body = m[2] || '';
      const la = /lat\s*=\s*["']([-\d.eE+]+)["']/.exec(attrs), lo = /lon\s*=\s*["']([-\d.eE+]+)["']/.exec(attrs);
      if (!la || !lo) continue;
      const t = /<time>([^<]+)<\/time>/.exec(body);
      const hr = /<(?:\w+:)?hr>(\d+)<\/(?:\w+:)?hr>/.exec(body);
      pts.push([+lo[1], +la[1], t ? Date.parse(t[1]) : null]);
      if (hr) hrs.push(+hr[1]);
    }
    if (pts.length < 10) throw new Error('このGPXには軌跡（trkpt）がほとんどありません');
    return summarize(pts, hrs, null, 'gpx', segs);
  }

  // ---------------- TCX ----------------
  function parseTCX(text) {
    const pts = [], hrs = [];
    const re = /<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/g;
    let m;
    while ((m = re.exec(text))) {
      const b = m[1];
      const la = /<LatitudeDegrees>([-\d.eE+]+)<\/LatitudeDegrees>/.exec(b), lo = /<LongitudeDegrees>([-\d.eE+]+)<\/LongitudeDegrees>/.exec(b);
      if (!la || !lo) continue;
      const t = /<Time>([^<]+)<\/Time>/.exec(b), hr = /<HeartRateBpm[^>]*>\s*<Value>(\d+)<\/Value>/.exec(b);
      pts.push([+lo[1], +la[1], t ? Date.parse(t[1]) : null]);
      if (hr) hrs.push(+hr[1]);
    }
    if (pts.length < 10) throw new Error('このTCXには位置情報がほとんどありません');
    let moving = 0, dist = 0;
    for (const lap of text.match(/<Lap\b[\s\S]*?<\/Lap>/g) || []) {
      const tt = /<TotalTimeSeconds>([\d.]+)<\/TotalTimeSeconds>/.exec(lap), dm = /<DistanceMeters>([\d.]+)<\/DistanceMeters>/.exec(lap);
      if (tt) moving += +tt[1]; if (dm) dist += +dm[1];
    }
    return summarize(pts, hrs, moving || dist ? { moving: moving || null, distance: dist || null } : null, 'tcx');
  }

  function parseFile(name, data) {
    const txt = () => typeof data === 'string' ? data : new TextDecoder().decode(data);
    if (/\.fit$/i.test(name)) return parseFIT(data);
    if (/\.gpx$/i.test(name)) return parseGPX(txt());
    if (/\.tcx$/i.test(name)) return parseTCX(txt());
    throw new Error('FIT・GPX・TCXのどれかのファイルを選んでください');
  }

  function hav(a, b) {
    const kx = kxAt((a[1] + b[1]) / 2);
    return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * R_EARTH_KY);
  }

  // ---------------- 島：ウォッチを止めて移動した記録を、輪ごとに分ける ----------------
  // 点の3つ目に 1 が入っていたら「ここから新しい輪（線をつながない）」の印
  const pieces = pts => { const out = []; let cur = []; for (const p of pts || []) { if (p[2] === 1 && cur.length) { out.push(cur); cur = []; } cur.push(p); } if (cur.length) out.push(cur); return out; };
  const joinPieces = ps => ps.flatMap((pc, i) => pc.map((p, j) => j === 0 && i > 0 ? [p[0], p[1], 1] : [p[0], p[1]]));
  const plen = pc => { let L = 0; for (let i = 1; i < pc.length; i++) L += hav(pc[i - 1], pc[i]); return L; };
  function diag(pc) { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const p of pc) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } return hav([x0, y0], [x1, y1]); }
  // 大きく飛んだところ（300 m 以上、または 15 秒以上止まって 50 m 以上動いた）で切り、
  // それぞれが輪になっているときだけ別の輪として残す。輪にならなければ今までどおり1本につなぐ
  function splitLoops(pts, segs) {
    const br = new Set(segs || []);
    for (let i = 1; i < pts.length; i++) {
      const d = hav(pts[i - 1], pts[i]), a = pts[i - 1][2], b = pts[i][2];
      if (d > 300 || (a && b && b - a > 15000 && d > 50)) br.add(i);
    }
    if (!br.size) return [pts.map(p => [p[0], p[1]])];
    const raw = []; let cur = [];
    pts.forEach((p, i) => { if (br.has(i) && cur.length) { raw.push(cur); cur = []; } cur.push([p[0], p[1]]); });
    if (cur.length) raw.push(cur);
    const keep = raw.filter(pc => pc.length >= 5);
    const closed = c => c.length >= 8 && hav(c[0], c[c.length - 1]) < Math.max(200, 0.15 * diag(c));
    const chains = []; cur = [];
    for (const pc of keep) { cur = cur.concat(pc); if (closed(cur)) { chains.push(cur); cur = []; } }
    if (cur.length) { if (chains.length) chains[chains.length - 1] = chains[chains.length - 1].concat(cur); else chains.push(cur); }
    return chains.length ? chains : [pts.map(p => [p[0], p[1]])];
  }

  function summarize(pts, hrs, s, source, segs) {
    const loops = splitLoops(pts, segs);
    let dist = 0;
    for (const pc of loops) dist += plen(pc);
    const t0 = pts[0][2], t1 = pts[pts.length - 1][2];
    const elapsed = s && s.elapsed ? s.elapsed : (t0 && t1 ? (t1 - t0) / 1000 : null);
    const moving = s && s.moving ? s.moving : null;
    const distance = s && s.distance ? s.distance : dist;
    const avgHr = s && s.avgHr ? s.avgHr : (hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null);
    const start = (s && s.start) || t0;
    const hasTime = !!start && !isNaN(start);
    return { source, start: hasTime ? start : null, hasTime, distance, moving, elapsed: hasTime ? elapsed : null, avgHr, points: joinPieces(loops), loops: loops.length };
  }

  // ---------------- 幾何の道具 ----------------
  function simplify(ptsXY, tol) {          // Douglas–Peucker（反復）
    const n = ptsXY.length; if (n < 3) return ptsXY.slice();
    const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = ptsXY[a], [bx, by] = ptsXY[b];
      const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
      let md = -1, mi = -1;
      for (let i = a + 1; i < b; i++) {
        // 始点と終点が同じ場所（スタートに戻ってくる周回コース）のときは、始点からの距離で比べる
        const d = L < 1e-6 ? Math.hypot(ptsXY[i][0] - ax, ptsXY[i][1] - ay) : Math.abs(dy * (ptsXY[i][0] - ax) - dx * (ptsXY[i][1] - ay)) / L;
        if (d > md) { md = d; mi = i; }
      }
      if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return ptsXY.filter((_, i) => keep[i]);
  }

  function resample(xy, n) {               // 道のりに沿って等間隔に n 点
    const cum = [0];
    for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    const L = cum[cum.length - 1], out = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const t = L * k / (n - 1);
      while (j < cum.length - 2 && cum[j + 1] < t) j++;
      const seg = cum[j + 1] - cum[j] || 1e-9, u = (t - cum[j]) / seg;
      out.push([xy[j][0] + (xy[j + 1][0] - xy[j][0]) * u, xy[j][1] + (xy[j + 1][1] - xy[j][1]) * u]);
    }
    return out;
  }

  function ringArea(r) { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a / 2); }

  // 格子で近傍探索（KD木の代わり）
  function makeGrid(P) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const nc = Math.max(4, Math.round(Math.sqrt(P.length)));
    const cs = Math.max(x1 - x0, y1 - y0, 1e-9) / nc;
    const nx = Math.floor((x1 - x0) / cs) + 1, ny = Math.floor((y1 - y0) / cs) + 1;
    const cells = new Map();
    P.forEach(([x, y], i) => { const k = Math.floor((x - x0) / cs) + Math.floor((y - y0) / cs) * nx; (cells.get(k) || cells.set(k, []).get(k)).push(i); });
    return { P, x0, y0, cs, nx, ny, cells };
  }
  function nearestDist(g, x, y) {
    const cx = Math.floor((x - g.x0) / g.cs), cy = Math.floor((y - g.y0) / g.cs);
    let best = Infinity;
    for (let r = 0; r <= Math.max(g.nx, g.ny) + 2; r++) {
      if (r > 0 && (r - 1) * g.cs > best) break;
      for (let ix = cx - r; ix <= cx + r; ix++) for (let iy = cy - r; iy <= cy + r; iy++) {
        if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) !== r) continue;
        if (ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) continue;
        const c = g.cells.get(ix + iy * g.nx); if (!c) continue;
        for (const i of c) { const d = Math.hypot(g.P[i][0] - x, g.P[i][1] - y); if (d < best) best = d; }
      }
    }
    return best;
  }

  function nelderMead(f, x0, steps, maxIter) {
    const n = x0.length;
    let S = [x0.slice()];
    for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += steps[i]; S.push(x); }
    let F = S.map(f);
    for (let it = 0; it < maxIter; it++) {
      const idx = F.map((v, i) => i).sort((a, b) => F[a] - F[b]);
      S = idx.map(i => S[i]); F = idx.map(i => F[i]);
      if (Math.abs(F[n] - F[0]) < 1e-4 * (Math.abs(F[0]) + 1e-9)) break;
      const c = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i][j] / n;
      const xr = c.map((v, j) => v + (v - S[n][j])), fr = f(xr);
      if (fr < F[0]) {
        const xe = c.map((v, j) => v + 2 * (v - S[n][j])), fe = f(xe);
        if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; }
      } else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
      else {
        const xc = c.map((v, j) => v + 0.5 * (S[n][j] - v)), fc = f(xc);
        if (fc < F[n]) { S[n] = xc; F[n] = fc; }
        else { for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, j) => S[0][j] + 0.5 * (v - S[0][j])); F[i] = f(S[i]); } }
      }
    }
    let b = 0; for (let i = 1; i <= n; i++) if (F[i] < F[b]) b = i;
    return { x: S[b], fx: F[b] };
  }

  // 本島と一緒に描ける島（橋でつながっている、近い、県を代表する島）。[key, 名前, 経度, 緯度（輪郭の真ん中あたり）]
  const ISLES = {
    15: [['sado', '佐渡島', 138.350, 38.039]],
    28: [['awaji', '淡路島', 134.824, 34.356]],
    35: [['suooshima', '周防大島', 132.306, 33.911]],
    37: [['shodo', '小豆島', 134.265, 34.483]],
    42: [['hirado', '平戸島', 129.465, 33.290], ['iki', '壱岐', 129.707, 33.779], ['nakadori', '中通島', 129.074, 32.961], ['fukue', '福江島', 128.731, 32.687], ['tsushima_s', '対馬（下島）', 129.275, 34.249], ['tsushima_n', '対馬（上島）', 129.363, 34.469]],
    43: [['amakusa', '天草', 130.160, 32.367]],
    46: [['tane', '種子島', 130.983, 30.586], ['yaku', '屋久島', 130.511, 30.360]],
  };
  const cen = r => { let x = 0, y = 0; for (const p of r) { x += p[0]; y += p[1]; } return [x / r.length, y / r.length]; };
  const isleCache = new Map();
  function isleRings(pref) {             // [{ key, name, ring }]（経度・緯度の輪郭）
    if (!pref || !ISLES[pref.id]) return [];
    if (isleCache.has(pref.id + ':' + pref.polys.length)) return isleCache.get(pref.id + ':' + pref.polys.length);
    const main = mainRing(pref), rings = pref.polys.map(p => p[0]).filter(r => r !== main);
    const out = [];
    for (const [key, name, lo, la] of ISLES[pref.id]) {
      let best = null, bd = Infinity;
      for (const r of rings) { const c = cen(r), d = Math.hypot(c[0] - lo, c[1] - la); if (d < bd) { bd = d; best = r; } }
      if (best && bd < 0.3) out.push({ key, name, ring: best });
    }
    isleCache.set(pref.id + ':' + pref.polys.length, out);
    return out;
  }
  function mainRing(pref) { let best = null, bestA = -1; for (const poly of pref.polys) { const a = ringArea(poly[0]); if (a > bestA) { bestA = a; best = poly[0]; } } return best; }

  // 県の本島（いちばん大きい島）の輪郭と、その局所座標
  function prefFrame(pref) {
    const best = mainRing(pref);
    let lon0 = 0, lat0 = 0; for (const [lo, la] of best) { lon0 += lo; lat0 += la; } lon0 /= best.length; lat0 /= best.length;
    const kx = kxAt(lat0);
    const T = best.map(([lo, la]) => [(lo - lon0) * kx, (la - lat0) * R_EARTH_KY]);
    return { lon0, lat0, kx, T };
  }

  // 軌跡を局所座標（m）にし、外接枠の中心を原点にする
  function trackFrame(points) {
    let lo = 0, la = 0; for (const p of points) { lo += p[0]; la += p[1]; } lo /= points.length; la /= points.length;
    const kx = kxAt(la);
    const xy = points.map(([x, y]) => [(x - lo) * kx, (y - la) * R_EARTH_KY]);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of xy) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return { lo, la, kx, cx, cy, xy: xy.map(([x, y]) => [x - cx, y - cy]), w: x1 - x0, h: y1 - y0 };
  }

  const xf = (p, X) => { const [s, th, tx, ty] = p, c = Math.cos(th), sn = Math.sin(th); return X.map(([x, y]) => [s * (c * x - sn * y) + tx, s * (sn * x + c * y) + ty]); };

  // 線どうしの近さ（両方向の平均）
  function chamfer(A, gT, T, gA) {
    let d1 = 0, d2 = 0;
    for (const [x, y] of A) d1 += nearestDist(gT, x, y);
    for (const [x, y] of T) d2 += nearestDist(gA, x, y);
    return (d1 / A.length + d2 / T.length) / 2;
  }
  const bboxOf = P => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of P) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, c: [(x0 + x1) / 2, (y0 + y1) / 2] }; };
  const ISLE_OK = 0.12;                    // 島の形の近さがこれより小さければ「島も描けた」

  // 1つの県に合わせる。quick=true は県の自動判定用の軽い計算。
  // 輪が複数あるとき（ウォッチを止めて島へ移動した記録）は、いちばん長い輪を本島として合わせ、
  // 残りの輪を近くの島に割り当てて、全体を1つの拡大・回転・移動で合わせ直す
  function fitToPref(points, pref, quick) {
    const N = quick ? 260 : 900;
    const P = pieces(points);
    let mi = 0, ml = -1; P.forEach((pc, i) => { const L = plen(pc); if (L > ml) { ml = L; mi = i; } });
    const main = P[mi];
    const pf = prefFrame(pref), tf = trackFrame(main);
    const toT = pc => pc.map(([x, y]) => [(x - tf.lo) * tf.kx - tf.cx, (y - tf.la) * R_EARTH_KY - tf.cy]);
    const toP = ([lo, la]) => [(lo - pf.lon0) * pf.kx, (la - pf.lat0) * R_EARTH_KY];
    const T = resample(pf.T, N), R = resample(tf.xy, N);
    const gT = makeGrid(T);
    const TB = bboxOf(T), Tw = TB.w, Th = TB.h, tc = TB.c;
    const cost = p => { if (p[0] <= 0) return 1e18; const A = xf(p, R); return chamfer(A, gT, T, makeGrid(A)); };
    const s0 = Math.sqrt((Tw * Th) / Math.max(tf.w * tf.h, 1));
    const rots = quick ? [-15, 0, 15] : [-20, -10, 0, 10, 20], sfs = quick ? [1] : [0.9, 1, 1.1];
    let best = null;
    for (const r of rots) for (const sf of sfs) {
      const x0 = [s0 * sf, r * Math.PI / 180, tc[0], tc[1]];
      const res = nelderMead(cost, x0, [s0 * 0.1, 0.12, Tw * 0.05, Th * 0.05], quick ? 220 : 700);
      if (!best || res.fx < best.fx) best = res;
    }
    const size = Math.sqrt(Tw * Th);
    let X = best.x, mainCost = best.fx, isl = [];
    // ---- 島 ----
    const IR = quick ? [] : isleRings(pref);
    if (IR.length && P.length > 1) {
      const tg = IR.map(o => { const r = o.ring.map(toP), b = bboxOf(r), n = Math.max(80, Math.round(N * perim(r) / perim(pf.T))); const Tr = resample(r, n); return { key: o.key, T: Tr, g: makeGrid(Tr), b, size: Math.sqrt(b.w * b.h) || 1, per: perim(r), n }; });
      const src = P.map((pc, i) => i === mi ? null : toT(pc));
      // 本島で合わせた位置で、輪の真ん中にいちばん近い島へ割り当てる
      const pairs = [];
      src.forEach((xy, i) => { if (!xy || xy.length < 8) return; const c = bboxOf(xf(X, xy)).c; tg.forEach((t, k) => { const d = Math.hypot(c[0] - t.b.c[0], c[1] - t.b.c[1]); if (d < 0.8 * Math.hypot(t.b.w, t.b.h) + 0.1 * size) pairs.push([d / t.size, i, k]); }); });
      pairs.sort((u, v) => u[0] - v[0]);
      let use = []; const ui = new Set(), uk = new Set();
      for (const [, i, k] of pairs) { if (ui.has(i) || uk.has(k)) continue; ui.add(i); uk.add(k); use.push({ i, k, R: resample(src[i], tg[k].n) }); }
      const isleCost = (p, u) => { const A = xf(p, u.R); return chamfer(A, tg[u.k].g, tg[u.k].T, makeGrid(A)); };
      const joint = p => { if (p[0] <= 0) return 1e18; let c = cost(p) * perim(pf.T), w = perim(pf.T); for (const u of use) { c += isleCost(p, u) * tg[u.k].per; w += tg[u.k].per; } return c / w; };
      for (let pass = 0; pass < 2 && use.length; pass++) {
        const res = nelderMead(joint, X, [X[0] * 0.03, 0.03, Tw * 0.01, Th * 0.01], 400);
        const ok = use.filter(u => isleCost(res.x, u) / tg[u.k].size < ISLE_OK);
        if (ok.length === use.length) { X = res.x; mainCost = cost(X); break; }
        use = ok;
      }
      isl = use.filter(u => isleCost(X, u) / tg[u.k].size < ISLE_OK);
      isl.sort((u, v) => u.k - v.k);
    }
    // 保存用：3 m で間引いた軌跡を変換
    const back = ([x, y]) => [+(pf.lon0 + x / pf.kx).toFixed(5), +(pf.lat0 + y / R_EARTH_KY).toFixed(5)];
    const fitPieces = [xf(X, simplify(tf.xy, 3)).map(back)];
    for (const u of isl) fitPieces.push(xf(X, simplify(src0(u.i), 3)).map(back));
    function src0(i) { return toT(P[i]); }
    const track = joinPieces(P.map(pc => { const xy = toT(pc); return simplify(xy, 3).map(([x, y]) => [+(tf.lo + (x + tf.cx) / tf.kx).toFixed(6), +(tf.la + (y + tf.cy) / R_EARTH_KY).toFixed(6)]); }));
    const IRall = isleRings(pref);
    return {
      scale: X[0], rotation_deg: X[1] * 180 / Math.PI,
      error_km: mainCost / 1000, score: mainCost / size, fitted: joinPieces(fitPieces), track,
      isl: isl.map(u => IRall[u.k].key), loops: P.length,
    };
  }
  const perim = r => { let L = 0; for (let i = 1; i < r.length; i++) L += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); return L || 1; };

  // 47県すべてと比べて似ている順に並べる。onProgress(i, n) で進み具合
  async function rankPrefs(points, prefs, onProgress) {
    const out = [];
    for (let i = 0; i < prefs.length; i++) {
      const r = fitToPref(points, prefs[i], true);
      out.push({ id: prefs[i].id, name: prefs[i].name, score: r.score });
      if (onProgress) onProgress(i + 1, prefs.length);
      await new Promise(res => setTimeout(res, 0));
    }
    return out.sort((a, b) => a.score - b.score);
  }


  // 一致率：はめた軌跡で囲んだ面と、県の本島の面がどれだけ重なるか（重なり ÷ 合わせた面積）。
  // 形合わせは線どうしの近さで決めているので、ここでは面の重なりが最大になるように
  // 拡大・回転・移動だけをもう一度合わせ直してから割合を出す。形は変えない。
  function spans(poly, y) {               // 横線 y が多角形の内側にある区間（偶奇ルール）
    const xs = [];
    for (let i = 0, n = poly.length; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    return xs;
  }
  function overlap(A, B) {               // 区間の列どうしの重なりの長さ
    let i = 0, j = 0, s = 0;
    while (i + 1 < A.length && j + 1 < B.length) {
      const lo = Math.max(A[i], B[j]), hi = Math.min(A[i + 1], B[j + 1]);
      if (hi > lo) s += hi - lo;
      if (A[i + 1] < B[j + 1]) i += 2; else j += 2;
    }
    return s;
  }
  const spanLen = X => { let s = 0; for (let i = 0; i + 1 < X.length; i += 2) s += X[i + 1] - X[i]; return s; };
  // 複数の輪（本島と島）をまとめて横線で切ったときの内側の区間（輪どうしは重ならない前提）
  function spansM(rings, y) { const xs = []; for (const r of rings) for (const x of spans(r, y)) xs.push(x); xs.sort((p, q) => p - q); return xs; }
  // 島も描いてあれば、描いた島の輪郭も合わせた面で比べる（描いていない島は数えない）
  function matchRate(fitted, pref) {
    if (!fitted || fitted.length < 3) return 0;
    const pf = prefFrame(pref), loc = pc => pc.map(([lo, la]) => [(lo - pf.lon0) * pf.kx, (la - pf.lat0) * R_EARTH_KY]);
    const ps = pieces(fitted).filter(pc => pc.length >= 3);
    let TR = [pf.T.length > 1200 ? resample(pf.T, 1200) : pf.T];
    let PR = [loc(ps[0])];
    if (ps.length > 1) {
      const IR = isleRings(pref).map(o => ({ r: loc(o.ring), c: bboxOf(loc(o.ring)).c })), used = new Set();
      for (const pc of ps.slice(1)) {
        const q = loc(pc), c = bboxOf(q).c; let bk = -1, bd = Infinity;
        IR.forEach((o, k) => { if (used.has(k)) return; const d = Math.hypot(c[0] - o.c[0], c[1] - o.c[1]); if (d < bd) { bd = d; bk = k; } });
        if (bk < 0) continue; used.add(bk); TR.push(IR[bk].r); PR.push(q);
      }
    }
    PR = PR.map(q => q.length > 500 ? resample(q, 500) : q);
    let ty0 = Infinity, ty1 = -Infinity, cx = 0, cy = 0, np = 0;
    for (const T of TR) for (const [, y] of T) { if (y < ty0) ty0 = y; if (y > ty1) ty1 = y; }
    for (const [x, y] of PR[0]) { cx += x; cy += y; np++; } cx /= np; cy /= np;
    PR = PR.map(q => q.map(([x, y]) => [x - cx, y - cy]));
    const ROWS = 260 + 60 * (TR.length - 1);
    const dy = (ty1 - ty0) / ROWS, cache = new Map();
    const tRow = k => { let v = cache.get(k); if (!v) { const xs = spansM(TR, ty0 + (k + 0.5) * dy); v = { xs, len: spanLen(xs) }; cache.set(k, v); } return v; };
    let areaT = 0; for (let k = 0; k < ROWS; k++) areaT += tRow(k).len;
    const iou = p => {
      const [s, th, tx, ty] = p; if (s <= 0) return 0;
      const c = Math.cos(th), sn = Math.sin(th);
      const Q = PR.map(q => q.map(([x, y]) => [s * (c * x - sn * y) + cx + tx, s * (sn * x + c * y) + cy + ty]));
      let y0 = Infinity, y1 = -Infinity; for (const q of Q) for (const [, y] of q) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
      let inter = 0, areaQ = 0;
      for (let k = Math.floor((y0 - ty0) / dy); k <= Math.ceil((y1 - ty0) / dy); k++) {
        const xs = spansM(Q, ty0 + (k + 0.5) * dy); if (!xs.length) continue;
        areaQ += spanLen(xs);
        if (k >= 0 && k < ROWS) inter += overlap(xs, tRow(k).xs);
      }
      return inter / (areaT + areaQ - inter);
    };
    const W = Math.sqrt(areaT * dy) || 1;
    let best = { x: [1, 0, 0, 0], fx: -iou([1, 0, 0, 0]) };
    for (const [sf, rd] of [[1, 0], [0.95, 0], [1.05, 0], [1, 4], [1, -4]]) {
      const r = nelderMead(p => -iou(p), [sf, rd * Math.PI / 180, 0, 0], [0.04, 0.04, W * 0.03, W * 0.03], 260);
      if (r.fx < best.fx) best = r;
    }
    return Math.max(0, Math.min(100, Math.round(-best.fx * 100)));
  }

  function fmtDur(sec) {
    if (sec == null) return '';
    sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
  }
  function fmtPace(sec, meters) {
    if (!sec || !meters) return '';
    const p = Math.round(sec / (meters / 1000)); return Math.floor(p / 60) + ':' + String(p % 60).padStart(2, '0');
  }

  const api = { parseFIT, parseGPX, parseTCX, parseFile, fitToPref, rankPrefs, matchRate, simplify, fmtDur, fmtPace, pieces, joinPieces, isleRings, mainRing, ISLES, splitLoops };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
