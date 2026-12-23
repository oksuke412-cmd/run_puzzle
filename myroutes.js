// 「ルートを作る」と「自分のルート」。
// 自分のルートは本当の場所が入るので、この端末の中（localStorage）だけに保存する。
(() => {
  const KEY = 'prefpuzzle.myroutes', MAX = 30;
  const list = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const put = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch (e) { toast('端末の保存の空きが足りません。古いルートを消してください', null, 5000); return false; } };
  const kmOf = pts => { let d = 0; for (let i = 1; i < pts.length; i++) { if (pts[i][2] === 1) continue; const a = pts[i - 1], b = pts[i], r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r, x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; d += 2 * 6371 * Math.asin(Math.sqrt(x)); } return +d.toFixed(2); };

  // 保存（名前を聞く）
  async function add(points, name, prefId) {
    const v = list();
    if (v.length >= MAX) { toast(`自分のルートは${MAX}本までです。古いものを消してから保存してください`, null, 5000); return false; }
    const inp = h('input', { type: 'text', id: 'myName', maxLength: 40, value: (name || '').slice(0, 40), style: 'width:100%' });
    const ok = await dialog('自分のルート', 'ルートに名前を付ける', 'あとから変えられます。', null, [], inp, '保存する');
    if (!ok) return false;
    const pts = round5(thin(points, 2000));
    v.unshift({ id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), name: inp.value.trim() || 'ルート', pref_id: prefId || null, points: pts, km: kmOf(pts), at: new Date().toISOString() });
    if (!put(v)) return false;
    toast('自分のルートに保存しました'); sub(); return true;
  }
  function sub() { const n = list().length; $('mMineSub').textContent = n ? `${n}本のルート` : '作ったコースを保存しておく'; }

  // ---------- 自分のルートの一覧 ----------
  function draw() {
    const root = $('mineList'); root.textContent = '';
    const v = list();
    if (!v.length) { root.append(h('p', { className: 'note' }, 'まだ保存したルートはありません。「ルートを作る」で作るか、下書きチェックで読み込んだコースを保存できます。')); return; }
    for (const rt of v) {
      const it = h('div', { className: 'route' });
      it.append(miniSvg([], rt.points, 10, 0));
      const tx = h('div'), pr = rt.pref_id ? prefOf(rt.pref_id) : null;
      tx.append(h('b', {}, rt.name), h('div', { className: 'meta' }, `${pr ? pr.name + '　' : ''}${(+rt.km).toFixed(2)} km　${ymd(Date.parse(rt.at))}`));
      const acts = h('div', { className: 'acts' }), b = (t, fn, sub2) => { const x = h('button', { type: 'button', className: sub2 ? 'sub' : '' }, t); x.addEventListener('click', fn); return x; };
      const asRt = () => ({ points: rt.points, name: rt.name, author_name: '自分のルート', distance_km: rt.km });
      acts.append(b('地図で見る', () => { if (navigator.onLine === false) { toast('地図は電波がつながっているときに見られます'); return; } Team.routeMap(asRt()); }),
        b('何県に見える？', () => draftPoints(rt.points, (+rt.km).toFixed(2), rt.name), true),
        b('チームに共有', () => Team.shareRoute({ name: rt.name, points: rt.points, km: rt.km }), true),
        b('GPXで保存', () => Team.saveGpx({ name: rt.name, points: rt.points }), true),
        b('名前を変える', async () => {
          const inp = h('input', { type: 'text', id: 'myRename', maxLength: 40, value: rt.name, style: 'width:100%' });
          if (!(await dialog('自分のルート', '名前を変える', '', null, [], inp, '変える')) || !inp.value.trim()) return;
          const w = list(), x = w.find(y => y.id === rt.id); if (x) { x.name = inp.value.trim(); put(w); draw(); }
        }, true));
      const del = b('消す', async () => {
        if (!(await dialog('自分のルート', 'このルートを消しますか？', `「${rt.name}」をこの端末から消します。チームに共有した分は消えません。`, null, [], null, '消す'))) return;
        put(list().filter(y => y.id !== rt.id)); draw(); sub();
      }, true); del.classList.add('del');
      acts.append(del);
      tx.append(acts); it.append(tx); root.append(it);
    }
  }

  // ---------- ルートを作る ----------
  let map = null, mark = null, center = null, cands = [], layer = null, busy = null, useIsle = false;
  const HOME = [141.3465, 43.0745];   // 地図を開いたときの最初の場所（北大のあたり）
  function setCenter(ll, pan) {
    center = [+ll[0].toFixed(5), +ll[1].toFixed(5)];
    if (!mark) mark = L.circleMarker([center[1], center[0]], { radius: 9, color: '#ffffff', weight: 3, fillColor: '#1f9d55', fillOpacity: 1 }).addTo(map);
    else mark.setLatLng([center[1], center[0]]);
    if (pan) map.setView([center[1], center[0]], 14);
    $('bWhere').textContent = 'この近くで作ります';
  }
  async function openBuild() {
    openPanel('build');
    if (!$('bPref').options.length) {
      const done = new Set([...byPref.keys()]);
      for (const p of prefs) $('bPref').append(h('option', { value: p.id }, `${p.name}（★${p.diff || 3}）${done.has(p.id) ? '　済' : ''}`));
      const first = prefs.find(p => !done.has(p.id)); if (first) $('bPref').value = first.id;
      $('bPref').addEventListener('change', isleRow);
    }
    isleRow();
    if (navigator.onLine === false) { $('bMsg').textContent = 'ルートを作るには、電波がつながっている必要があります。'; return; }
    try { await loadLeaflet(); } catch (e) { $('bMsg').textContent = '地図を読み込めませんでした。'; return; }
    if (!map) {
      map = L.map('bMap', { zoomControl: true });
      L.tileLayer(GSI, { maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>' }).addTo(map);
      map.on('click', e => setCenter([e.latlng.lng, e.latlng.lat]));
      const last = (() => { try { return JSON.parse(localStorage.getItem('prefpuzzle.buildcenter') || 'null'); } catch (e) { return null; } })();
      map.setView([(last || HOME)[1], (last || HOME)[0]], 14);
      if (last) setCenter(last); else $('bWhere').textContent = '地図を押して場所を決めてください';
    }
    setTimeout(() => map.invalidateSize(), 150);
  }
  function showCand(i) {
    if (layer) { layer.remove(); layer = null; }
    const c = cands[i]; if (!c) return;
    const ll = llOf(c.pts);
    layer = L.layerGroup([L.polyline(ll, { color: '#ffffff', weight: 8, opacity: .9 }), L.polyline(ll, { color: '#ff5a36', weight: 4 })]).addTo(map);
    map.fitBounds(L.latLngBounds(ll.flat()), { padding: [20, 20] });
    document.querySelectorAll('#bRes .route').forEach((e, k) => e.classList.toggle('on', k === i));
  }
  function isleRow() {
    const pr = prefOf(+$('bPref').value), IR = pr ? Core.isleRings(pr) : [];
    $('bIsleRow').hidden = !IR.length;
    if (IR.length) $('bIsleTxt').textContent = `島も入れる（${IR.map(o => o.name).join('・')}）。島の形まではウォッチを止めて移動します`;
  }
  function drawCands(pr) {
    const root = $('bRes'); root.textContent = '';
    cands.forEach((c, i) => {
      const it = h('div', { className: 'route' }); it.append(miniSvg([], c.pts, 10, 0));
      const tx = h('div');
      tx.append(h('b', {}, `候補${i + 1}　${c.km.toFixed(2)} km`), h('div', { className: 'meta' }, `${pr.name}とのずれ ${(c.score * 100).toFixed(1)}%（小さいほど似ている）　地上の踏切 ${c.rail}回　スタートまで約${c.startM} m`));
      { const ii = isleInfo({ isl: c.isl }, pr); if (ii && useIsle) { tx.append(isleLine(ii)); if (c.moveM) tx.append(h('div', { className: 'meta' }, `島へはウォッチを止めて移動（合わせて約${(c.moveM / 1000).toFixed(1)} km。距離には入りません）`)); } }
      const acts = h('div', { className: 'acts' }), b = (t, fn, s2) => { const x = h('button', { type: 'button', className: s2 ? 'sub' : '' }, t); x.addEventListener('click', ev => { ev.stopPropagation(); fn(); }); return x; };
      acts.append(b('何県に見える？', () => draftPoints(c.pts, c.km.toFixed(2), `${pr.name}ルート ${c.km.toFixed(1)}km`)),
        b('自分のルートに保存', () => add(c.pts, `${pr.name}ルート ${c.km.toFixed(1)}km`, pr.id), true));
      tx.append(acts); it.append(tx);
      it.addEventListener('click', () => showCand(i));
      root.append(it);
    });
    showCand(0);
  }
  function build() {
    if (busy) return;
    if (!center) { toast('地図を押して、場所を決めてください'); return; }
    if (navigator.onLine === false) { toast('電波がつながっているときに作れます'); return; }
    const pr = prefOf(+$('bPref').value), km = +$('bKm').value;
    useIsle = !$('bIsleRow').hidden && $('bIsle').checked;
    try { localStorage.setItem('prefpuzzle.buildcenter', JSON.stringify(center)); } catch (e) {}
    cands = []; $('bRes').textContent = ''; $('bMsg').textContent = ''; if (layer) { layer.remove(); layer = null; }
    $('bProgRow').hidden = false; $('bProg').style.width = '2%'; $('bProgTxt').textContent = '準備しています…';
    $('bGo').disabled = true; $('bGo').textContent = '作っています…';
    const w = new Worker('builder.js'); busy = w;
    const end = () => { busy = null; w.terminate(); $('bGo').disabled = false; $('bGo').textContent = '作る'; $('bProgRow').hidden = true; };
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') { $('bProg').style.width = d.pct + '%'; $('bProgTxt').textContent = d.text; return; }
      end();
      if (d.type === 'done') { cands = d.result; $('bMsg').textContent = `${cands.length}つの候補ができました。押すと地図に出ます。気に入ったものは「何県に見える？」で確かめてから保存してください。`; drawCands(pr); return; }
      $('bMsg').textContent = ({ busy: '地図データのサーバーが混み合っています。少し待ってから、もう一度押してください。', few_roads: 'このあたりは道が少なく、ルートを作れませんでした。道の多い場所を選んでください。', no_route: 'うまく形をなぞれませんでした。場所を少しずらすか、距離を変えてみてください。' })[d.error] || '作れませんでした。電波を確かめて、もう一度押してください。';
    };
    w.onerror = () => { end(); $('bMsg').textContent = '計算中に問題が起きました。もう一度押してください。'; };
    w.postMessage({ center, pref: pr, km, isles: useIsle });
  }

  $('mBuild').addEventListener('click', openBuild);
  $('mMine').addEventListener('click', () => { draw(); openPanel('mine'); });
  $('mineClose').addEventListener('click', () => openPanel(null));
  $('bClose').addEventListener('click', () => { if (busy) { busy.terminate(); busy = null; $('bGo').disabled = false; $('bGo').textContent = '作る'; $('bProgRow').hidden = true; } openPanel(null); });
  $('bGo').addEventListener('click', build);
  $('bKm').addEventListener('input', () => { $('bKmT').textContent = $('bKm').value + ' km'; });
  $('bHere').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('この端末では現在地が使えません'); return; }
    $('bWhere').textContent = '現在地を調べています…';
    navigator.geolocation.getCurrentPosition(p => { if (map) setCenter([p.coords.longitude, p.coords.latitude], true); },
      e => { $('bWhere').textContent = ''; toast(e.code === 1 ? '現在地の使用が許可されていません' : '現在地がわかりませんでした', null, 4000); }, { enableHighAccuracy: true, timeout: 15000 });
  });
  $('dSave').addEventListener('click', () => { if (dParsed) add(dParsed.points, dParsed.name || 'コース', null); });
  sub();
  window.MyRoutes = { add, list };
})();
