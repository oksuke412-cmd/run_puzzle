// achievements.js — 実績（目標・隠し実績・距離）の定義と判定
// 記録（runs）から毎回計算するので、バックアップから戻しても実績は消えない。
(function (root) {
  'use strict';
  const REG = [['北海道・東北', [1, 2, 3, 4, 5, 6, 7]], ['関東', [8, 9, 10, 11, 12, 13, 14]], ['中部', [15, 16, 17, 18, 19, 20, 21, 22, 23]], ['近畿', [24, 25, 26, 27, 28, 29, 30]], ['中国', [31, 32, 33, 34, 35]], ['四国', [36, 37, 38, 39]], ['九州・沖縄', [40, 41, 42, 43, 44, 45, 46, 47]]];
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const ISLANDS = [['本州', range(2, 35)], ['四国', range(36, 39)], ['九州', range(40, 46)]];
  // 海に面した県（日本海・太平洋の外海に面するものを数える。瀬戸内海・東京湾のみの県は含めない）
  const JAPAN_SEA = [1, 2, 5, 6, 15, 16, 17, 18, 26, 28, 31, 32, 35, 40, 41, 42];
  const PACIFIC = [1, 2, 3, 4, 7, 8, 12, 13, 14, 22, 23, 24, 30, 36, 39, 45, 46, 47];

  const startOf = r => new Date(r.start || (r.date + 'T12:00:00'));
  const paceSec = r => { const m = /^(\d+):(\d+)$/.exec(r.pace || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const has = (rs, id) => rs.some(r => r.pref_id === id);
  const nPref = rs => new Set(rs.map(r => r.pref_id)).size;
  const timed = r => r.start && r.has_time !== false;
  // 県ごとに初めて描いた記録だけ（やり直しを数えない実績用）
  const firsts = rs => { const m = new Map(); for (const r of [...rs].sort((a, b) => startOf(a) - startOf(b))) if (!m.has(r.pref_id)) m.set(r.pref_id, r); return [...m.values()]; };
  const SNOWY = [1, 2, 3, 5, 6, 7, 15, 16, 17, 18, 20];
  const all = (rs, ids) => ids.every(id => has(rs, id));
  // 島を描ける県と島の数（core.js の ISLES と同じ）
  const ISLE_N = { 15: 1, 28: 1, 35: 1, 37: 1, 42: 6, 43: 1, 46: 2 };
  const fullIsle = r => ISLE_N[r.pref_id] && (r.isl || []).length >= ISLE_N[r.pref_id];
  // 同じ走りを2回入れても1回と数える：スタートが1分以内で距離の差が1%以内（時刻がない記録は、同じ日で距離の差が1%以内）
  const sameRun = (a, b) => {
    const da = +a.distance_km, db = +b.distance_km;
    if (!da || !db || Math.abs(da - db) > 0.01 * Math.max(da, db)) return false;
    if (a.start && b.start) return Math.abs(Date.parse(a.start) - Date.parse(b.start)) < 60000;
    return !a.start && !b.start && a.date === b.date;
  };
  const uniq = rs => { const out = []; for (const r of rs) if (!out.some(o => sameRun(o, r))) out.push(r); return out; };
  const total = rs => uniq(rs).reduce((s, r) => s + (+r.distance_km || 0), 0);

  function connected(rs, prefs, from, to) {        // 埋めた県だけを通って from → to に行けるか
    const done = new Set(rs.map(r => r.pref_id));
    if (!done.has(from) || !done.has(to)) return false;
    const adj = new Map(prefs.map(p => [p.id, p.adj || []]));
    const seen = new Set([from]), q = [from];
    while (q.length) { const u = q.shift(); if (u === to) return true; for (const v of adj.get(u) || []) if (done.has(v) && !seen.has(v)) { seen.add(v); q.push(v); } }
    return false;
  }
  function threeMonthsInRow(rs) {
    const ms = new Set(rs.map(r => { const d = startOf(r); return d.getFullYear() * 12 + d.getMonth(); }));
    for (const m of ms) if (ms.has(m + 1) && ms.has(m + 2)) return true;
    return false;
  }
  function perYear(rs) { const c = {}; for (const r of firsts(rs)) { const y = startOf(r).getFullYear(); c[y] = (c[y] || 0) + 1; } return Math.max(0, ...Object.values(c)); }
  function sameDayTwo(rs) { const c = {}; for (const r of firsts(rs)) c[r.date] = (c[r.date] || 0) + 1; return Object.values(c).some(n => n >= 2); }

  // cat: goal＝最初から見える目標 / secret＝達成まで「？？？」 / dist＝合計距離
  // tier: 演出の大きさ（1〜5。5はグランドフィナーレ）
  const DEFS = [
    { id: 'n1', cat: 'goal', tier: 2, name: 'はじまりの一枚', hint: '最初のピースをはめる', msg: '最初のピースがはまりました。ここから日本地図が埋まっていきます。', test: rs => nPref(rs) >= 1 },
    { id: 'n5', cat: 'goal', tier: 2, name: '五県の画家', hint: '5県を埋める', msg: '5県到達。地図に「自分の色」が見えはじめました。', test: rs => nPref(rs) >= 5 },
    { id: 'n10', cat: 'goal', tier: 3, name: '十県の画家', hint: '10県を埋める', msg: '10県到達。「ふりかえり再生」が使えるようになりました。', test: rs => nPref(rs) >= 10 },
    { id: 'n20', cat: 'goal', tier: 3, name: '二十県の画家', hint: '20県を埋める', msg: '20県到達。もう立派なシリーズ作品です。', test: rs => nPref(rs) >= 20 },
    { id: 'n24', cat: 'goal', tier: 3, name: '折り返し', hint: '24県を埋める（半分）', msg: '47県の半分を越えました。ここからは後半戦です。', test: rs => nPref(rs) >= 24 },
    { id: 'n30', cat: 'goal', tier: 3, name: '三十県の画家', hint: '30県を埋める', msg: '30県到達。空いているピースの方が少なくなってきました。', test: rs => nPref(rs) >= 30 },
    { id: 'n40', cat: 'goal', tier: 4, name: '四十県の画家', hint: '40県を埋める', msg: '40県到達。残りはあと7県です。', test: rs => nPref(rs) >= 40 },
    { id: 'n46', cat: 'goal', tier: 4, name: 'リーチ', hint: '46県を埋める', msg: '残りあと1県。最後のピースが地図の上で待っています。', test: rs => nPref(rs) >= 46 },
    { id: 'n47', cat: 'goal', tier: 5, name: '全47都道府県 走破', hint: '47県すべてを埋める', msg: '日本地図が完成しました。', test: rs => nPref(rs) >= 47 },
    ...REG.map(([name, ids], i) => ({ id: 'reg' + i, cat: 'goal', tier: 3, region: i, name: name.replace('・', '') + '制覇', hint: name + 'の全' + ids.length + '県を埋める', msg: name + 'のピースがすべてそろいました。', test: rs => all(rs, ids) })),
    ...ISLANDS.map(([name, ids], i) => ({ id: 'isl' + i, cat: 'goal', tier: 3, name: name + '制覇', hint: name + 'の全' + ids.length + '県を埋める', msg: name + 'がまるごと完成しました。', test: rs => all(rs, ids) })),
    { id: 'thru', cat: 'goal', tier: 4, name: '日本縦断', hint: '北海道から鹿児島まで、埋めた県だけでつなぐ', msg: '北海道から鹿児島まで、ピースが一本の道でつながりました。', test: (rs, P) => connected(rs, P, 1, 46) },
    { id: 'jsea', cat: 'goal', tier: 3, name: '日本海側制覇', hint: '日本海に面した16道府県を埋める', msg: '日本海側の海岸線がすべて描かれました。', test: rs => all(rs, JAPAN_SEA) },
    { id: 'pac', cat: 'goal', tier: 3, name: '太平洋側制覇', hint: '太平洋に面した18都道県を埋める', msg: '太平洋側の海岸線がすべて描かれました。', test: rs => all(rs, PACIFIC) },
    { id: 'sea1', cat: 'goal', tier: 2, name: '海を渡った画家', hint: '本島と一緒に、島も1つ描く', msg: '本島だけでなく、島の形まで描きました。', test: rs => rs.some(r => (r.isl || []).length > 0) },
    { id: 'seafull', cat: 'goal', tier: 3, name: '島まで完全版', hint: '島のある県を、島まで全部そろえて1本で描く', msg: '本島も島もそろった、完全版の一枚です。', test: rs => rs.some(fullIsle) },
    { id: 'seaall', cat: 'goal', tier: 4, name: '島めぐり画伯', hint: '島を描ける7県すべてを、完全版で描く', msg: '佐渡から屋久島まで、島のある7県をすべて完全版で描きました。', test: rs => Object.keys(ISLE_N).every(id => rs.some(r => r.pref_id === +id && fullIsle(r))) },
    { id: 'oki', cat: 'goal', tier: 3, name: '南の島', hint: '沖縄県を埋める', msg: '左上の枠に、沖縄のピースがはまりました。', test: rs => has(rs, 47) },

    { id: 'prec', cat: 'secret', tier: 1, name: '精密画家', hint: '海岸線とのずれが県の大きさの1.2%未満', msg: '海岸線との一致度がとても高い一枚です。', test: rs => rs.some(r => r.score != null && r.score < 0.012) },
    { id: 'clear5', cat: 'secret', tier: 2, name: '一目瞭然', hint: '県の判定で、1位が2位の5倍以上の差をつけた', msg: '誰が見てもこの県、という一枚です。', test: rs => rs.some(r => r.rank_ratio >= 5) },
    { id: 'picky', cat: 'secret', tier: 1, name: '見る人を選ぶ絵', hint: '判定の1位とは違う県を選んではめた', msg: '判定とは違う県を選びました。作者が言うならそれが正解です。', test: rs => rs.some(r => r.rank_top != null && r.rank_top !== r.pref_id) },
    { id: 'big', cat: 'secret', tier: 1, name: '巨大画', hint: '走った絵の大きさが8km以上', msg: '地図アプリを引いて見ないと分からない大作です。', test: rs => rs.some(r => r.extent_km >= 8) },
    { id: 'tiny', cat: 'secret', tier: 1, name: '豆粒画', hint: '走った絵の大きさが1.5km以下', msg: '小さな県の形を、細い路地で描き切りました。', test: rs => rs.some(r => r.extent_km != null && r.extent_km <= 1.5) },
    { id: 'fast', cat: 'secret', tier: 1, name: '韋駄天', hint: '平均ペース5:00/km以内で1枚描く', msg: '絵を描きながらこのペース。角だらけの道でよく出しました。', test: rs => rs.some(r => timed(r) && paceSec(r) && paceSec(r) <= 300) },
    { id: 'slow', cat: 'secret', tier: 1, name: 'のんびり画伯', hint: '平均ペース8:00/km以上で1枚描く', msg: 'ゆっくり描いた分、線がていねいです。', test: rs => rs.some(r => timed(r) && paceSec(r) >= 480) },
    { id: 'half', cat: 'secret', tier: 2, name: 'ハーフ画家', hint: '1本で21.1km以上走って描く', msg: 'ハーフマラソン以上の距離で1枚描きました。', test: rs => rs.some(r => r.distance_km >= 21.0975) },
    { id: 'full', cat: 'secret', tier: 3, name: 'フル画家', hint: '1本で42.2km以上走って描く', msg: 'フルマラソンの距離で1枚。もはや作品というより遠征です。', test: rs => rs.some(r => r.distance_km >= 42.195) },
    { id: 'ultra', cat: 'secret', tier: 4, name: 'ウルトラ画家', hint: '1本で100km以上走って描く', msg: '1本で100km。もはや冒険の記録です。', test: rs => rs.some(r => r.distance_km >= 100) },
    { id: 'early', cat: 'secret', tier: 1, name: '朝活', hint: '6時前にスタートして描く', msg: '街が起きる前に描いた一枚です。', test: rs => rs.some(r => timed(r) && startOf(r).getHours() < 6) },
    { id: 'night', cat: 'secret', tier: 1, name: '夜の画家', hint: '19時以降にスタートして描く', msg: '街灯の下で描いた一枚です。', test: rs => rs.some(r => timed(r) && startOf(r).getHours() >= 19) },
    { id: 'winter', cat: 'secret', tier: 1, name: '冬の画家', hint: '12〜2月に描く', msg: '冬の寒さの中で描いた一枚です。', test: rs => rs.some(r => [11, 0, 1].includes(startOf(r).getMonth())) },
    { id: 'snowland', cat: 'secret', tier: 2, name: '雪国の画家', hint: '北海道・東北・北陸・長野などで、12〜3月に実際に走って描く', msg: '雪国の冬道で描いた一枚です。', test: rs => rs.some(r => SNOWY.includes(r.real_pref) && [11, 0, 1, 2].includes(startOf(r).getMonth())) },
    { id: 'summer', cat: 'secret', tier: 1, name: '真夏の画家', hint: '7〜8月に描く', msg: '真夏の暑さの中で描いた一枚です。', test: rs => rs.some(r => [6, 7].includes(startOf(r).getMonth())) },
    { id: 'two', cat: 'secret', tier: 2, name: '二刀流', hint: '同じ日に2県描く', msg: '1日で2県。脚も地図もフル稼働です。', test: rs => sameDayTwo(rs) },
    { id: 'months', cat: 'secret', tier: 1, name: '皆勤', hint: '3か月続けて毎月1県以上描く', msg: '3か月連続。習慣になってきました。', test: rs => threeMonthsInRow(rs) },
    { id: 'year10', cat: 'secret', tier: 2, name: '年間10県', hint: '1年のうちに10県描く', msg: '1年で10県。このペースなら完成が見えてきます。', test: rs => perYear(rs) >= 10 },

    { id: 'd42', cat: 'dist', tier: 1, name: 'フルマラソン1本分', hint: '合計42.195km', msg: '描いた距離の合計がフルマラソン1本分になりました。', test: rs => total(rs) >= 42.195 },
    { id: 'd100', cat: 'dist', tier: 2, name: '100km', hint: '合計100km', msg: '描いた距離の合計が100kmを越えました。', test: rs => total(rs) >= 100 },
    { id: 'd300', cat: 'dist', tier: 2, name: '300km', hint: '合計300km', msg: '描いた距離の合計が300kmを越えました。', test: rs => total(rs) >= 300 },
    { id: 'd500', cat: 'dist', tier: 3, name: '500km', hint: '合計500km', msg: '描いた距離の合計が500kmを越えました。', test: rs => total(rs) >= 500 },
    { id: 'd1000', cat: 'dist', tier: 4, name: '1000km', hint: '合計1000km', msg: '描いた距離の合計が1000kmに届きました。', test: rs => total(rs) >= 1000 },
  ];

  // 記録を古い順に1本ずつ足していき、条件を初めて満たした日を達成日にする
  function evaluate(runs, prefs) {
    const sorted = [...runs].sort((a, b) => startOf(a) - startOf(b));
    const out = new Map();
    for (let k = 1; k <= sorted.length; k++) {
      const rs = sorted.slice(0, k);
      for (const d of DEFS) if (!out.has(d.id) && d.test(rs, prefs)) out.set(d.id, sorted[k - 1].date);
    }
    return out; // id → 達成日
  }

  function hall(runs) {
    const pick = (f, better) => runs.filter(r => f(r) != null).reduce((b, r) => (!b || better(f(r), f(b)) ? r : b), null);
    return [
      ['いちばん長い', pick(r => r.distance_km, (a, b) => a > b), r => r.distance_km + ' km'],
      ['いちばん速い', pick(r => timed(r) ? paceSec(r) : null, (a, b) => a < b), r => r.pace + ' /km'],
      ['いちばん正確', pick(r => r.score, (a, b) => a < b), r => 'ずれ ' + (r.score * 100).toFixed(1) + '%'],
      ['いちばん大きい絵', pick(r => r.extent_km, (a, b) => a > b), r => r.extent_km + ' km 四方'],
    ];
  }

  const api = { REG, DEFS, evaluate, hall, startOf, firsts, sameRun, uniq, total };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ach = api;
})(typeof self !== 'undefined' ? self : this);
