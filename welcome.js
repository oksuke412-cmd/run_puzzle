// はじめて開いた人向けの紙芝居（数枚の説明）。メニューの「遊び方」からも見られる
const Welcome = (() => {
  const KEY = 'prefpuzzle.welcome.v1';
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const proj = (lon, lat) => [lon * Math.cos(36 * Math.PI / 180), -lat];
  const pathOf = (rings, P) => rings.map(r => 'M' + r.map(q => P(q).map(v => v.toFixed(2)).join(',')).join('L') + 'Z').join('');
  function box(rings) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const r of rings) for (const q of r) { const [x, y] = proj(q[0], q[1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { x0, x1, y0, y1 };
  }
  // 1つの県の形（と、その上の「走った線」）
  function prefArt(id, withTrack, fill) {
    const pr = prefOf(id), rings = pr.polys.map(p => p[0]), b = box(rings), s = Math.min(240 / (b.x1 - b.x0), 200 / (b.y1 - b.y0));
    const P = q => { const [x, y] = proj(q[0], q[1]); return [20 + (x - b.x0) * s + (240 - (b.x1 - b.x0) * s) / 2, 20 + (y - b.y0) * s + (200 - (b.y1 - b.y0) * s) / 2]; };
    const svg = sv('svg', { viewBox: '0 0 280 240' });
    svg.append(sv('path', { d: pathOf(rings, P), fill: fill || 'var(--piece)', stroke: 'var(--edge)', 'stroke-width': 1.5 }));
    if (withTrack) {
      // 本島の形を少しゆがめた「走った線」（道に沿ってなぞった雰囲気を出す）
      const main = rings.reduce((a, r) => r.length > a.length ? r : a, rings[0]);
      const step = Math.max(1, Math.floor(main.length / 70));
      const pts = main.filter((_, i) => i % step === 0).map((q, i) => { const [x, y] = P(q); return [Math.round((x + (i % 3 - 1) * 2) / 6) * 6, Math.round((y + (i % 2) * 2) / 6) * 6]; });
      const d = 'M' + pts.map(p => p.join(',')).join('L') + 'Z';
      svg.append(sv('path', { d, fill: 'none', stroke: '#ff5a36', 'stroke-width': 3.5, 'stroke-linejoin': 'round', class: 'wdraw', pathLength: 1 }));
    }
    return svg;
  }
  // 日本地図（いくつかのピースだけ埋まっている）
  function japanArt(filled) {
    const all = prefs.filter(p => p.id !== 47), rings = all.flatMap(p => p.polys.map(q => q[0])), b = box(rings), s = Math.min(260 / (b.x1 - b.x0), 220 / (b.y1 - b.y0));
    const P = q => { const [x, y] = proj(q[0], q[1]); return [10 + (x - b.x0) * s + (260 - (b.x1 - b.x0) * s) / 2, 10 + (y - b.y0) * s]; };
    const svg = sv('svg', { viewBox: '0 0 280 240' });
    for (const p of all) svg.append(sv('path', { d: pathOf(p.polys.map(q => q[0]), P), fill: filled.includes(p.id) ? '#ff5a36' : 'var(--piece)', stroke: filled.includes(p.id) ? '#ffffff' : 'var(--edge)', 'stroke-width': 0.6, class: filled.includes(p.id) ? 'wpop' : '' }));
    return svg;
  }
  // 走った線で星を描く（GPSアートの説明）
  function starArt() {
    const svg = sv('svg', { viewBox: '0 0 280 240' });
    for (let i = 0; i < 9; i++) { svg.append(sv('line', { x1: 20 + i * 30, y1: 10, x2: 20 + i * 30, y2: 230, stroke: 'var(--hover)', 'stroke-width': 6 })); }
    for (let i = 0; i < 8; i++) { svg.append(sv('line', { x1: 10, y1: 20 + i * 30, x2: 270, y2: 20 + i * 30, stroke: 'var(--hover)', 'stroke-width': 6 })); }
    const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 42 : 100; pts.push([140 + r * Math.cos(a), 125 + r * Math.sin(a)]); }
    svg.append(sv('path', { d: 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(',')).join('L') + 'Z', fill: 'none', stroke: '#ff5a36', 'stroke-width': 5, 'stroke-linejoin': 'round', class: 'wdraw', pathLength: 1 }));
    const t = sv('text', { x: 140, y: 232, 'text-anchor': 'middle', 'font-size': 26 }); t.textContent = '🏃'; svg.append(t);
    return svg;
  }
  function iconArt(text) { const d = h('div', { className: 'wicon' }, text); return d; }
  function slides() {
    const done = [...byPref.keys()];
    return [
      { t: '走った道で、絵を描く', p: 'スマホや時計のGPSで走った道を記録すると、地図の上に線が残ります。その線で形を描く遊びを「GPSアート」といいます。', art: starArt },
      { t: '描くのは、都道府県の形', p: 'このアプリでは、47都道府県の形を走って描きます。街の道を選んで、県の輪郭をなぞるように走ります。', art: () => prefArt(2, true) },
      { t: '記録を入れると、自動で判定', p: '走った記録のファイルを入れると、47都道府県の形と重ねて、何県に見えるかを判定します。どれだけ重なったか（一致率）も出ます。', art: () => { const w = h('div', { className: 'wjudge' }); w.append(prefArt(1, true)); const c = h('div', { className: 'wchips' }); c.append(h('span', { className: 'on' }, '1位 北海道'), h('span', {}, '2位 佐賀県'), h('b', {}, '83%')); w.append(c); return w; } },
      { t: '日本地図のピースが埋まる', p: '判定された県は、日本地図のピースとしてはまります。実績を集めながら、47ピースの完成を目指します。', art: () => japanArt(done.length ? done : [1, 2, 13, 27, 40]) },
      { t: 'ルートは作れる', p: '形のルートを自分で考えなくても大丈夫。「ルートを作る」で近くの道から作れます。「下書きチェック」で、走る前に試すこともできます。', art: () => iconArt('✏️🗺️') },
      { t: '友達と1枚の地図を', p: '「チームパズル」では、友達と1枚の日本地図を一緒に埋められます。チャットやランキングもあります。', art: () => iconArt('👥🗾') },
      { t: '用意するのはこれだけ', p: 'GPSで記録できるスマホのランニングアプリか、GPSウォッチ。走ったあとに、記録のファイル（FIT・GPX・TCX）を書き出せればOKです。記録はこの端末の中に保存されます。', sub: '歩きや自転車でもOK。', art: () => iconArt('📱⌚'), last: true },
    ];
  }
  let el = null;
  function open(first) {
    if (el) el.remove();
    const S = slides();
    el = h('div', { id: 'welcome' }); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    const card = h('div', { className: 'wcard' }), track = h('div', { className: 'wtrack' }), dots = h('div', { className: 'wdots' });
    const skip = h('button', { type: 'button', className: 'wskip' }, 'スキップ');
    skip.addEventListener('click', () => close(false));
    S.forEach((s, i) => {
      const sl = h('section', { className: 'wslide' }), art = h('div', { className: 'wart' }); art.append(s.art());
      sl.append(h('p', { className: 'wkick' }, `${i + 1} / ${S.length}`), art, h('h2', {}, s.t), h('p', {}, s.p));
      if (s.sub) sl.append(h('p', { className: 'note' }, s.sub));
      if (s.last) {
        const row = h('div', { className: 'wbtns' });
        if (first && !data.runs.length) {
          sl.append(h('p', { className: 'wask' }, 'まずはチュートリアルで、1ピースはめてみませんか？（1分くらい）'));
          const tb = h('button', { type: 'button' }, 'チュートリアルで試す'); tb.addEventListener('click', () => { close(true); Tut.start(); });
          const sb = h('button', { type: 'button', className: 'sub' }, 'はじめる'); sb.addEventListener('click', () => close(false));
          row.append(tb, sb);
        } else { const sb = h('button', { type: 'button' }, 'はじめる'); sb.addEventListener('click', () => close(false)); row.append(sb); }
        sl.append(row);
      }
      track.append(sl);
      const d = h('button', { type: 'button', className: 'wdot', ariaLabel: `${i + 1}枚目` }); d.addEventListener('click', () => go(i)); dots.append(d);
    });
    const next = h('button', { type: 'button', className: 'wnext' }, 'つぎへ');
    const go = i => { track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }); };
    const cur = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const paint = () => { const i = cur(); [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); next.hidden = i >= S.length - 1; [...track.children].forEach((s, k) => s.classList.toggle('vis', k === i)); };
    next.addEventListener('click', () => go(cur() + 1));
    track.addEventListener('scroll', () => requestAnimationFrame(paint), { passive: true });
    card.append(skip, track, dots, next); el.append(card);
    document.body.append(el); document.body.style.overflow = 'hidden';
    requestAnimationFrame(paint);
    el.addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(cur() + 1); if (e.key === 'ArrowLeft') go(cur() - 1); if (e.key === 'Escape') close(false); });
    next.focus();
  }
  function close() {
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
    if (el) { el.remove(); el = null; } document.body.style.overflow = '';
  }
  function boot() {
    $('mHow').addEventListener('click', () => { openPanel(null); open(false); });
    let seen = false; try { seen = !!localStorage.getItem(KEY); } catch (e) {}
    if (!seen && !data.runs.length && !/[?&]join=/.test(location.search)) open(true);
  }
  return { boot, open };
})();
