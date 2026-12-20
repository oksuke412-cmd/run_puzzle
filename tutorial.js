'use strict';
// ---------- チュートリアル（体験） ----------
// 開発者の記録を1本はめてみる。体験中は view を「体験用の地図」に切り替えるだけで、記録も実績もどこにも保存しない。
// 体験用の記録（tutorial.json）は、形はそのままで場所を太平洋の上の架空の位置に移してある。
const Tut = (() => {
  const DONE = 'prefpuzzle.tut.done', BY = '北の画伯';
  let sample = null, step = 'invite', ranked = null, fitted = null;
  const panel = () => $('tut');
  const seen = () => SEEN + '.team.tutorial';
  const b = (label, fn, sub) => { const x = h('button', { type: 'button', className: sub ? 'sub' : '' }, label); x.addEventListener('click', fn); return x; };

  async function loadSample() {
    if (!sample) sample = await fetch('tutorial.json').then(r => { if (!r.ok) throw 0; return r.json(); });
    return sample;
  }
  function draw() {
    const p = panel(); if (!p) return;
    p.textContent = '';
    if (step === 'invite') {
      p.append(h('h2', {}, 'まずは体験してみる'),
        h('p', {}, `開発者の${BY}が、北海道の形を走った記録があります。これを日本地図にはめて、どんな感じか試してみましょう。`),
        h('p', { className: 'note' }, '体験は保存されません。あなたの記録や実績にも入りません。'));
      const r = h('div', { className: 'row' });
      r.append(b('体験してみる', start), b('あとで', () => { p.hidden = true; }, true));
      p.append(r); return;
    }
    p.append(h('p', { className: 'tutstep' }, '体験中（保存されません）'));
    if (step === 'intro') {
      p.append(h('h2', {}, '1. 記録をはめてみよう'),
        h('p', {}, `${BY}が9月に走った17.84 kmの記録です。GPSで記録した軌跡が、北海道の形になっています。ふだんは「＋ 記録を追加」から、時計やランニングアプリのファイルを選びます。`));
      const r = h('div', { className: 'row' }); r.append(b('この記録をはめてみる', judge), b('体験をやめる', end, true)); p.append(r); return;
    }
    if (step === 'judging') {
      p.append(h('h2', {}, '2. 何県に見えるか調べています'), h('p', {}, '47都道府県の形と1つずつ重ねて、いちばん似ている県を探します。'));
      const row = h('div', { className: 'row' }); const bar = h('div', { className: 'bar' }), i = h('i', { id: 'tutProg' }); bar.append(i); row.append(bar, h('span', { className: 'note', id: 'tutProgTxt' }, '')); p.append(row); return;
    }
    if (step === 'pick') {
      const top = ranked[0];
      p.append(h('h2', {}, `3. 「${top.name}」に見えました`),
        h('p', {}, `2位の${ranked[1].name}とは${(ranked[1].score / top.score).toFixed(1)}倍の差。走った軌跡を、拡大・回転・移動だけで本物の${top.name}の形に重ねています（形は変えていません）。`));
      const ol = ranksList(ranked); p.append(ol);
      if (fitted) { const pr = prefOf(top.id), pv = h('div', { className: 'prev' }); pv.append(fig(miniSvg(pr.polys.flat(), fitted.fitted, 10, 0), `${pr.name}に重ねた形`), fig(miniSvg([], fitted.track, 14, 1), '実際に走った道')); p.append(pv); }
      const r = h('div', { className: 'row' }); r.append(b('ピースをはめる', place), b('体験をやめる', end, true)); p.append(r); return;
    }
    if (step === 'done') {
      p.append(h('h2', {}, '4. 1ピース目、完成！'),
        h('p', {}, 'こうやって47ピースを埋めていきます。全部埋めると何かが起きる、かもしれません。'));
      const ol = h('ol', { className: 'howto' });
      ['地図アプリやGPSアートのアプリで、県の形のコースを引く（「メニュー」→「下書きチェック」で、何県に見えるか先に試せます）', '時計やスマホで記録しながら、そのコースを走る（歩きや自転車でもOK）', 'ランニングアプリから記録のファイル（FIT・GPX・TCX）を書き出して、「＋ 記録を追加」から入れる'].forEach(t => ol.append(h('li', {}, t)));
      p.append(h('p', { className: 'msg', style: 'margin-bottom:0' }, '自分で遊ぶときの流れ'), ol);
      const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
      const r = h('div', { className: 'row' });
      if (!standalone) r.append(b('ホーム画面に追加する方法', () => { end(); showInstall(true); $('install').scrollIntoView({ behavior: 'smooth' }); }, true));
      r.append(b('体験を終わる', end));
      p.append(r);
    }
  }
  function drawBar() {
    const bar = $('viewBar'); bar.textContent = ''; bar.hidden = false;
    const top = h('div', { className: 'vb-top' });
    top.append(h('h2', { className: 'vb-name', style: 'font-size:28px' }, '体験中'));
    const acts = h('div', { className: 'vb-acts' }); const x = b('体験をやめる', end, true); x.className = 'mini'; acts.append(x); top.append(acts);
    bar.append(top, h('p', { className: 'note', style: 'color:var(--sea);margin:4px 0 0' }, 'ここでの記録と実績は保存されません'));
  }

  async function start() {
    try { await loadSample(); } catch (e) { toast('体験用の記録を読み込めませんでした'); return; }
    if (view && view.team && view.team.id !== 'tutorial') Team.close();
    try { localStorage.removeItem(seen()); } catch (e) {}
    view = { tutorial: true, team: { id: 'tutorial', name: '体験', owner: null }, members: [], log: [], ctx: { runs: [], rep: {}, earned: {} } };
    index(); saveSeen(new Set()); sel = null; refresh();
    $('openAdd').disabled = true;
    const d = $('detail'); d.textContent = ''; d.append(h('p', { className: 'empty' }, '上の案内にしたがって、記録をはめてみてください。'));
    step = 'intro'; ranked = fitted = null; panel().hidden = false; draw();
    openPanel(null); panel().scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function judge() {
    step = 'judging'; draw();
    try {
      ranked = await work({ cmd: 'rank', points: sample.points, prefs }, (i, n) => { const a = $('tutProg'), t = $('tutProgTxt'); if (a) a.style.width = (100 * i / n) + '%'; if (t) t.textContent = `${i} / ${n} 県`; });
      fitted = await work({ cmd: 'fit', points: sample.points, pref: prefOf(ranked[0].id) });
    } catch (e) { toast('判定に失敗しました'); step = 'intro'; draw(); return; }
    if (!view || !view.tutorial) return;
    step = 'pick'; draw();
  }
  async function place() {
    const pr = prefOf(ranked[0].id), s = sample, t = s.moving || s.elapsed;
    const tr = fitted.track, xs = tr.map(p => p[0]), ys = tr.map(p => p[1]), lat = ys.reduce((a, c) => a + c, 0) / ys.length;
    const rec = {
      id: 'tutorial', pref_id: pr.id, pref: pr.name, date: s.date, start: s.start, has_time: true, title: s.name, author_name: BY,
      distance_km: +(s.distance / 1000).toFixed(2), moving: s.moving ? Core.fmtDur(s.moving) : '', elapsed: s.elapsed ? Core.fmtDur(s.elapsed) : '',
      pace: Core.fmtPace(t, s.distance), avg_hr: s.avgHr || null,
      fit: { scale: +fitted.scale.toFixed(1), rotation_deg: +fitted.rotation_deg.toFixed(1), error_km: +fitted.error_km.toFixed(1) }, score: +fitted.score.toFixed(4),
      rank: ranked.slice(0, 3).map(x => ({ id: x.id, name: x.name, score: +x.score.toFixed(4) })), rank_top: ranked[0].id, rank_ratio: +(ranked[1].score / ranked[0].score).toFixed(2),
      real_pref: null, extent_km: +Math.max((Math.max(...xs) - Math.min(...xs)) * 111.32 * Math.cos(lat * Math.PI / 180), (Math.max(...ys) - Math.min(...ys)) * 110.574).toFixed(2),
      fitted: fitted.fitted, track: tr, added: new Date().toISOString(), with_names: [],
    };
    view.ctx.runs = [rec]; view.ctx.rep = { [pr.id]: rec.id };
    index(); refresh(); select(pr.id);
    $('map').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    await wait(500);
    const fresh = newlyUnlocked().filter(id => id === 'n1');   // 体験では最初の1枚のお祝いだけ見せる
    await celebrate(fresh, 'run', rec);
    if (!view || !view.tutorial) return;
    step = 'done'; draw(); panel().scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function end() {
    try { localStorage.setItem(DONE, '1'); localStorage.removeItem(seen()); } catch (e) {}
    const was = view && view.tutorial;
    panel().hidden = true; step = 'invite';
    $('openAdd').disabled = false;
    if (was) { view = null; index(); sel = null; refresh(); const last = sorted(reps)[0]; if (last) select(last.pref_id); else { const d = $('detail'); d.textContent = ''; d.append(h('p', { className: 'empty' }, 'オレンジのピースをタップすると、軌跡と記録が出ます。')); } }
  }
  // 起動時：記録がまだなく、体験も終えていなければ、地図の上に誘いのカードを出す
  function boot() {
    $('mTut').addEventListener('click', () => { openPanel(null); start(); });
    let done = false; try { done = !!localStorage.getItem(DONE); } catch (e) {}
    if (!data.runs.length && !done) { step = 'invite'; panel().hidden = false; draw(); }
  }
  return { boot, start, end, drawBar };
})();
