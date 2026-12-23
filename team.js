'use strict';
// ---------- チームパズル（チーム）とアカウント ----------
// サーバーは Supabase。設定は config.js。設定が空ならチームパズルは「準備中」と出るだけで、個人モードはそのまま使える。
// チームに送るのは、県の形にはめた軌跡と記録の数字だけ。実際に走った道（track）は送らない。
const Team = (() => {
  const CFG = window.RP_CONFIG || {};
  const sb = CFG.url && CFG.key && window.supabase
    ? supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'prefpuzzle.auth' } })
    : null;
  const ST = 'prefpuzzle.team', CACHE = 'prefpuzzle.teamcache.';
  const REPORT_TO = CFG.report || '';
  const DOWN = 'サーバーにつながりません。しばらくたっても直らないときは、サーバーがお休み中かもしれません。「管理者に報告」から知らせてください。';
  const MSG = {
    too_many_teams: '参加できるチームは1人5つまでです。', team_full: 'このチームは10人で満員です。',
    bad_code: '招待コードが見つかりません。作り直された可能性があるので、新しいリンクをもらってください。',
    transfer_first: 'チームを作った人は、先に管理役をほかのメンバーに渡してください。', not_owner: 'チームを作った人だけができる操作です。',
    not_member: 'このチームのメンバーではなくなっています。', bad_name: '名前の長さを確かめてください（表示名は20文字、チーム名は30文字まで）。', too_many_routes: '共有ルートは1チーム100本までです。古いものを消してから共有してください。',
  };
  let st = { queue: [], copy: true };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(ST) || '{}') }; } catch (e) {}
  const persist = () => { try { localStorage.setItem(ST, JSON.stringify(st)); } catch (e) {} };
  let me = null, teams = [], down = false, pendingJoin = null, codeFor = null, lastCopy = '', scr = 'home', lastErr = null;
  const offline = () => navigator.onLine === false;

  // ---------- 小さな道具 ----------
  async function q(p) {
    const { data, error } = await p;
    if (error) { const e = new Error(error.message || 'error'); e.code = error.code || ''; e.net = !error.code || /^5/.test(error.code) || /fetch|network|load failed/i.test(error.message || ''); throw e; }
    return data;
  }
  function explain(e) {
    if (offline()) return '電波がつながっていないようです。つながってからもう一度試してください。';
    lastErr = { msg: (e && e.message) || String(e), code: (e && e.code) || '', at: new Date() };
    if (e && e.net) { markDown(true); return DOWN; }
    return MSG[e && e.message] || ('うまくいきませんでした（' + (e && e.message) + '）');
  }
  // 想定していたエラー（招待コード違いなど）以外は、報告ボタンを付けて出す
  function errToast(e) {
    const t = explain(e), known = !offline() && e && MSG[e.message];
    toast(t, !known && !offline() && REPORT_TO ? ['管理者に報告', report] : null, 8000);
  }
  // メールアプリを開いて、エラーの内容を入れた下書きを作る。送るかどうかは本人が決める
  function report() {
    if (!REPORT_TO) return;
    const e = lastErr || {};
    const body = ['何をしていたときに起きたか、分かる範囲で書いてください：', '', '', '---- ここから下は自動で入れた情報です ----',
      `日時：${(e.at || new Date()).toLocaleString('ja-JP')}`, `内容：${e.msg || '（なし）'}`, `コード：${e.code || '（なし）'}`,
      `画面：${view ? 'チーム「' + view.team.name + '」' : '個人の地図'}／${scr}`, `ログイン：${me ? 'あり' : 'なし'}`, `電波：${navigator.onLine === false ? 'なし' : 'あり'}`,
      `アプリ：${typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?'}`, `端末：${navigator.userAgent}`].join('\n');
    contact({ kind: '不具合', extra: body.split('---- ここから下は自動で入れた情報です ----\n')[1] || '' });
  }
  function downNote() {
    const p = h('div', { className: 'warnline' }); p.append(h('span', {}, DOWN));
    if (REPORT_TO) { const b = btn('管理者に報告', report, true); b.className = 'mini'; p.append(b); }
    return p;
  }
  function markDown(v) { if (down !== v) { down = v; drawBar(); } }
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
  const cacheGet = id => { try { return JSON.parse(localStorage.getItem(CACHE + id)); } catch (e) { return null; } };
  const cachePut = (id, s) => { try { localStorage.setItem(CACHE + id, JSON.stringify(s)); } catch (e) {} };
  const clearCaches = () => { try { Object.keys(localStorage).filter(k => k.startsWith(CACHE) || k.startsWith(SEEN + '.team.')).forEach(k => localStorage.removeItem(k)); } catch (e) {} };
  const memberName = (v, uid) => { const m = v.members.find(x => x.user_id === uid); return m ? m.name + (m.left_at ? '（元メンバー）' : '') : null; };
  const isOwner = v => !!me && v.team.owner === me.id;
  // 名前の色（8色から本人が選ぶ。選んでいない人は、人ごとに決まった色）
  const COLORS = ['#ff5a36', '#3b7d8c', '#e8a800', '#3fb98b', '#4b8bff', '#a35bd6', '#e0569b', '#7a8a3a'];
  const colorIdx = (v, uid) => { const c = v && v.colors && v.colors[uid]; if (c != null) return c; let x = 0; for (const ch of String(uid || '')) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x % COLORS.length; };
  const colorOf = (v, uid) => COLORS[colorIdx(v, uid)];
  const avatar = (v, uid, name) => { const a = h('span', { className: 'av' }, (name || '？').slice(0, 1)); a.style.background = colorOf(v, uid); return a; };
  const inviteLink = code => location.origin + location.pathname.replace(/[^/]*$/, '') + 'join.html?join=' + code;   // 招待用のサムネイルを出すページを通る
  const field = (id, label, attrs) => { const w = h('div', { className: 'row' }); w.append(h('label', { htmlFor: id }, label), h('input', { id, ...attrs })); return w; };
  const btn = (label, fn, sub) => { const b = h('button', { type: 'button', className: sub ? 'sub' : '' }, label); b.addEventListener('click', fn); return b; };
  const choose = (id, opts) => { const s = h('select', { id }); opts.forEach(([v, t]) => s.append(h('option', { value: v }, t))); return s; };

  // ---------- チャット（チームの地図の下） ----------
  // 発言はサーバーの team_messages。ピースをはめた出来事は、チームの記録から作って一緒に並べる（サーバーには書かない）
  const Chat = (() => {
    let msgs = [], ch = null, poll = null, tid = null, obs = null;
    const t2 = s => { const d = new Date(s); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    function show(on) { const s = $('chat'); if (s) s.hidden = !on; }
    function unread() { if (!tid || !me) return 0; const seen = (st.chatSeen || {})[tid] || 0; return msgs.filter(m => m.id > seen && m.author !== me.id).length; }
    function markSeen() {
      if (!tid || !msgs.length || !isOpen('chat')) return;
      st.chatSeen = st.chatSeen || {}; const mx = Math.max(...msgs.map(m => m.id));
      if ((st.chatSeen[tid] || 0) < mx) { st.chatSeen[tid] = mx; persist(); drawBar(); summary(); }
    }
    async function load() {
      if (!sb || !me || !tid) return;
      const my = tid;
      try {
        const rows = await q(sb.from('team_messages').select('id,author,author_name,body,created_at').eq('team_id', my).order('id', { ascending: false }).limit(100));
        if (my !== tid) return;
        msgs = rows.slice().sort((a, b) => a.id - b.id); draw(); drawBar();
        if (visible) markSeen();
      } catch (e) { if (e.net) markDown(true); }
    }
    let visible = false;
    function open(v) {
      leave(); tid = v.team.id; msgs = []; draw(); load();
      if (sb && sb.channel) {
        try {
          ch = sb.channel('chat-' + tid).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages', filter: 'team_id=eq.' + tid }, p => {
            if (p.new && !msgs.some(m => m.id === p.new.id)) { msgs.push(p.new); draw(); drawBar(); if (visible) markSeen(); }
          }).subscribe();
        } catch (e) { ch = null; }
      }
      poll = setInterval(() => { if (!document.hidden) load(); }, 30000);   // すぐ届く仕組みが切れていても、30秒ごとに読み直す
      const sec = $('chat');
      if (sec && 'IntersectionObserver' in window) { obs = new IntersectionObserver(es => { visible = es.some(x => x.isIntersecting); if (visible) markSeen(); }); obs.observe(sec); }
    }
    function leave() {
      if (ch) { try { sb.removeChannel(ch); } catch (e) {} ch = null; }
      clearInterval(poll); poll = null; tid = null; msgs = []; visible = false;
      if (obs) { obs.disconnect(); obs = null; }
    }
    function summary() {
      const n = unread(), b = $('chatBadge'), sm = $('chatSum'); if (!b) return;
      b.hidden = !n; b.textContent = `新着 ${n > 99 ? '99+' : n}`;
      const last = msgs[msgs.length - 1];
      sm.textContent = last ? `${last.author_name || '元メンバー'}「${last.body.replace(/\s+/g, ' ').slice(0, 40)}」` : 'まだ発言はありません';
    }
    function draw() {
      summary();
      const ul = $('chatList'); if (!ul) return;
      const atEnd = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 40;
      ul.textContent = '';
      if (!view || view.team.id !== tid) return;
      const since = msgs.length >= 100 ? Date.parse(msgs[0].created_at) : 0;
      const evs = view.ctx.runs.filter(r => r._at && Date.parse(r._at) >= since).map(r => ({ ev: true, at: r._at, r }));
      const all = [...msgs.map(m => ({ at: m.created_at, m })), ...evs].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-150);
      if (!all.length) ul.append(h('li', { className: 'ev' }, 'まだ何もありません。今日のコースのことなど、気軽にどうぞ。'));
      for (const x of all) {
        if (x.ev) { ul.append(h('li', { className: 'ev' }, `${t2(x.at)}　${x.r.author_name || '元メンバー'}さんが${x.r.pref}のピースをはめました（${x.r.distance_km} km）`)); continue; }
        const m = x.m, mine = me && m.author === me.id;
        const li = h('li', { className: 'msg' + (mine ? ' mine' : '') });
        const nm = h('b', {}, m.author_name || '元メンバー'); if (m.author) nm.style.color = colorOf(view, m.author);
        const head = h('div', { className: 'mh' }); head.append(nm, h('span', {}, t2(m.created_at)));
        if (mine || isOwner(view)) { const d = h('button', { type: 'button', className: 'mdel', ariaLabel: 'この発言を消す' }, '消す'); d.addEventListener('click', () => remove(m)); head.append(d); }
        const bd = h('p', {}, m.body); bd.setAttribute('data-notr', ''); li.append(head, bd);
        ul.append(li);
      }
      if (atEnd || !ul.dataset.drawn) ul.scrollTop = ul.scrollHeight;
      ul.dataset.drawn = '1';
    }
    async function send() {
      const inp = $('chatIn'), body = inp.value.trim();
      if (!body) return;
      if (body.length > 500) { toast('500文字までです'); return; }
      if (!needOnline()) return;
      $('chatSend').disabled = true;
      try {
        const row = await q(sb.from('team_messages').insert({ team_id: tid, author: me.id, body }).select('id,author,author_name,body,created_at').single());
        if (row && !msgs.some(m => m.id === row.id)) msgs.push(row);
        inp.value = ''; draw(); markSeen();
        $('chatList').scrollTop = $('chatList').scrollHeight;
      } catch (e) { errToast(e); }
      $('chatSend').disabled = false;
    }
    async function remove(m) {
      const ok = await dialog('チャット', 'この発言を消しますか？', `「${m.body.slice(0, 40)}${m.body.length > 40 ? '…' : ''}」`, null, [], null, '消す');
      if (!ok || !needOnline()) return;
      try { await q(sb.from('team_messages').delete().eq('id', m.id)); msgs = msgs.filter(x => x.id !== m.id); draw(); } catch (e) { errToast(e); }
    }
    function bind() {
      foldHooks.chat = () => { markSeen(); summary(); const ul = $('chatList'); requestAnimationFrame(() => { ul.scrollTop = ul.scrollHeight; }); };
      $('chatSend').addEventListener('click', send);
      $('chatIn').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } });
    }
    const markSeenWrap = () => { markSeen(); summary(); };
    return { show, unread, open, leave, runsChanged: () => draw(), bind, reload: load, markSeen: markSeenWrap };
  })();

  // ---------- サーバーの記録 → アプリの記録 ----------
  function toRec(row) {
    const p = prefOf(row.pref_id);
    return { ...row.rec, id: row.id, pref_id: row.pref_id, pref: p ? p.name : '', author: row.author, author_name: row.author_name, with_users: row.with_users || [], track: Array.isArray(row.track) ? row.track : null, _at: row.created_at };
  }
  function build(team, s) {
    const pend = st.queue.filter(o => o.type === 'add' && o.team === team.id).map(o => o.row);
    const rows = [...s.runs, ...pend.filter(p => !s.runs.some(r => r.id === p.id))];
    const rep = {}; for (const x of s.reps) rep[x.pref_id] = x.run_id; for (const p of pend) rep[p.pref_id] = p.id;
    const earned = {}; for (const a of s.ach) earned[a.ach_id] = a.earned_at;
    for (const o of st.queue) if (o.type === 'ach' && o.team === team.id) for (const r of o.rows) if (!earned[r.ach_id]) earned[r.ach_id] = r.earned_at;
    return { team, members: s.members, log: s.log || [], colors: s.colors || {}, at: s.at, ctx: { runs: rows.map(toRec), rep, earned } };
  }
  // 実際に走った道（track）の列がまだサーバーにないとき（追加のSQLを流す前）は、列なしで読む
  let noTrackCol = false;
  const trackColMissing = e => /track/.test((e && e.message) || '') && /column|schema cache|PGRST204|42703/.test(((e && e.message) || '') + ((e && e.code) || ''));
  async function runsWithTrack(id) {
    const cols = 'id,author,author_name,with_users,pref_id,rec,created_at';
    if (!noTrackCol) { try { return await q(sb.from('team_runs').select(cols + ',track').eq('team_id', id).limit(5000)); } catch (e) { if (!trackColMissing(e)) throw e; noTrackCol = true; } }
    return q(sb.from('team_runs').select(cols).eq('team_id', id).limit(5000));
  }
  const thinTrack = t => round5(thin(t, 2000));
  async function fetchTeam(id) {
    const [team, members, rws, rps, ach, log, cols] = await Promise.all([
      q(sb.from('teams').select('id,name,owner,invite_code').eq('id', id).maybeSingle()),
      q(sb.from('team_members').select('user_id,name,joined_at,left_at').eq('team_id', id).order('joined_at')),
      runsWithTrack(id),
      q(sb.from('team_reps').select('pref_id,run_id').eq('team_id', id)),
      q(sb.from('team_achievements').select('ach_id,earned_at').eq('team_id', id)),
      q(sb.from('team_rep_log').select('pref_id,run_id,by_name,at').eq('team_id', id).order('at', { ascending: false }).limit(300)),
      q(sb.from('profiles').select('id,color').limit(1000)).catch(() => []),
    ]);
    if (!team) { const e = new Error('not_member'); throw e; }
    const colors = {}; for (const p of cols || []) if (p.color != null) colors[p.id] = p.color;
    return { team, members, runs: rws, reps: rps, ach, log, colors, at: Date.now() };
  }

  // ---------- チームを開く・閉じる ----------
  async function open(id) {
    if (view && view.tutorial) Tut.end();
    const t = teams.find(x => x.id === id), c = cacheGet(id);
    if (!t && !c) return;
    view = build(t || c.team, c || { members: [], runs: [], reps: [], ach: [], log: [] });
    st.last = id; persist();
    // この端末で初めて開くチームは、サーバーから読んだあとに「見た」ことにする（参加した直後にお祝いが山ほど出ないように）
    index(); if (c && !loadSeen()) saveSeen(new Set(unlocked.keys()));
    routes = null; routesOf = null; routesErr = '';
    sel = null; refresh(); showLatest(); openPanel(null); Chat.open(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await reload(id, false);
    askTrackBackfill();
  }
  // 1回だけ：前にチームに入れた自分の記録の、実際に走った道をまとめて見せるか聞く（本人が押したときだけ送る）
  async function askTrackBackfill() {
    const v = view; if (!v || v.tutorial || !me || noTrackCol || offline()) return;
    const key = 'prefpuzzle.trackask.' + v.team.id;
    try { if (localStorage.getItem(key)) return; } catch (e) { return; }
    const todo = v.ctx.runs.filter(r => r.author === me.id && !r.track).map(r => ({ r, local: data.runs.find(x => x.id === r.id && Array.isArray(x.track) && x.track.length > 1) })).filter(x => x.local);
    if (!todo.length) return;
    const ok = await dialog('実際に走った道', '前の記録の道も、チームに見せますか？', `「${v.team.name}」に前に入れた記録のうち${todo.length}件は、実際に走った道がまだチームに見えていません。見せると、メンバーのカードに道と地図が出ます（地図の上の本当の場所がわかります）。あとから1件ずつ隠せます。`, null, [], null, 'まとめて見せる');
    try { localStorage.setItem(key, '1'); } catch (e) {}
    if (!ok || view !== v) return;
    let n = 0;
    for (const { r, local } of todo) {
      try { await q(sb.from('team_runs').update({ track: thinTrack(local.track) }).eq('id', r.id)); n++; }
      catch (e) { if (trackColMissing(e)) { noTrackCol = true; break; } }
    }
    toast(`${n}件の記録の道をチームに見せました`, null, 3000);
    if (view === v) reload(v.team.id, true);
  }
  function showLatest() {   // 開いたときはカードを開かない（いちばん上のまま）
    if (reps.length) closeDetail();
    else { emptyDetail(view ? `チーム「${view.team.name}」には、まだピースがありません。「＋ 記録を追加」から最初の1枚をはめてください。` : 'オレンジのピースをタップすると、軌跡と記録が出ます。'); }
  }
  async function reload(id, quiet) {
    if (!sb || !me) return;
    try {
      const s = await fetchTeam(id); cachePut(id, { ...s, runs: s.runs.map(({ track, ...x }) => x) }); markDown(false);   // 実際に走った道は端末に残さない
      const t = teams.findIndex(x => x.id === id); if (t >= 0) teams[t] = s.team;
      if (!view || view.team.id !== id) return;
      const keep = sel; view = build(s.team, s); Chat.runsChanged(view); loadRoutes(id);
      const first = !loadSeen(); index(); refresh();
      if (keep && byPref.has(keep)) select(keep); else showLatest();
      if (first) saveSeen(new Set(unlocked.keys()));
      else { const fresh = newlyUnlocked(); if (fresh.length && !quiet) await celebrate(fresh, 'team'); }
    } catch (e) {
      if (e.message === 'not_member') { toast('このチームのメンバーではなくなりました'); teams = teams.filter(x => x.id !== id); try { localStorage.removeItem(CACHE + id); } catch (er) {} if (view && view.team.id === id) close(); return; }
      if (!quiet) { if (e.net || offline()) toast('サーバーにつながらないので、最後に見た内容を出しています', null, 4000); else errToast(e); }
      if (!routes) { routesErr = 'net'; drawRoutes(); }
      if (e.net) markDown(true);
    }
  }
  function close() {
    closeMap(); Chat.leave(); view = null; index(); sel = null; refresh(); showLatest();
    const fresh = newlyUnlocked(); if (fresh.length) celebrate(fresh, 'import');
  }

  // ---------- ランキング ----------
  // 走行距離・最長の1本・星・仲良しは、描いた人と「一緒に走った人」（メンバーとして選んだ人）の両方に数える。はめたピースと一致率は描いた人だけ
  const RANKS = [['km', '走行距離'], ['long', '最長の1本'], ['stars', '星の数'], ['pieces', 'はめたピース'], ['match', '一致率']];
  let rankTab = 'km', rankT = null;
  function people(v) {
    const ps = new Map();
    for (const m of v.members) ps.set(m.user_id, { uid: m.user_id, name: m.name, former: !!m.left_at, runs: [], ran: [], pieces: 0 });
    const keyOf = r => r.author || 'n:' + (r.author_name || '');
    for (const r of v.ctx.runs) {
      const k = keyOf(r); if (!ps.has(k)) ps.set(k, { uid: r.author, name: r.author_name || '不明', former: true, runs: [], ran: [], pieces: 0 });
      ps.get(k).runs.push(r); ps.get(k).ran.push(r);
      for (const u of r.with_users || []) { const p = ps.get(u); if (p && u !== r.author) p.ran.push(r); }
    }
    for (const r of reps) { const p = ps.get(keyOf(r)); if (p) p.pieces++; }
    return [...ps.values()].filter(p => !p.former || p.ran.length);
  }
  function drawRank() {
    const v = view; if (!v || v.tutorial || !$('rankList')) return;
    let wait = 0;
    const val = p => {
      if (rankTab === 'km') { const km = Ach.total(p.ran); return { n: km, t: km.toFixed(1), u: 'km' }; }   // 同じ走りの重複は1回分
      if (rankTab === 'long') { let b = null; for (const r of p.ran) if (!b || +r.distance_km > +b.distance_km) b = r; return b ? { n: +b.distance_km, t: (+b.distance_km).toFixed(1) + ' km', u: b.pref } : { n: 0, t: '–', u: '' }; }
      if (rankTab === 'stars') { let n = 0; for (const id of new Set(p.ran.map(r => r.pref_id))) { const pr = prefOf(id) || {}; n += pr.diff || 0; if (pr.polys && p.ran.some(r => r.pref_id === id && (isleInfo(r, pr) || {}).full)) n += 1; } return { n, t: '★' + n, u: '' }; }
      if (rankTab === 'pieces') return { n: p.pieces, t: String(p.pieces), u: 'ピース' };
      let best = null;
      for (const r of p.runs) { const m = matchOf(r); if (m == null) { wait++; continue; } if (!best || m > best.m) best = { m, r }; }
      return best ? { n: best.m, t: best.m + '%', u: best.r.pref } : { n: -1, t: '–', u: '' };
    };
    const rows = people(v).map(p => ({ p, x: val(p) })).sort((a, b) => b.x.n - a.x.n || a.p.name.localeCompare(b.p.name));
    const tabs = $('rankTabs'); tabs.textContent = '';
    for (const [k, t] of RANKS) { const b = h('button', { type: 'button' }, t); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(k === rankTab)); b.addEventListener('click', () => { rankTab = k; drawRank(); }); tabs.append(b); }
    const ol = $('rankList'); ol.textContent = '';
    rows.forEach(({ p, x }, i) => {
      const li = h('li'); li.append(h('span', { className: 'no' }, String(i + 1)), avatar(v, p.uid, p.name), h('span', { className: 'nm' }, p.name + (p.former ? '（元メンバー）' : '') + (me && p.uid === me.id ? '（あなた）' : '')));
      const vv = h('span', { className: 'v' }, x.t); if (x.u) vv.append(h('small', {}, x.u)); li.append(vv); ol.append(li);
    });
    const both = '描いた人と、一緒に走った人（メンバーとして選んだ人）の両方に数えます。';
    $('rankNote').textContent = rankTab === 'km' ? both + '同じ走りは1回分です。'
      : rankTab === 'long' ? both + 'いちばん長い1本の距離です。'
      : rankTab === 'stars' ? both + '描いた県の★（形の難しさ）の合計です。同じ県は1回分です。'
      : rankTab === 'pieces' ? '地図の代表になっている記録を描いた人で数えます。'
      : 'その人が描いた記録の中で、いちばん高い一致率です。' + (wait ? '　計算中の記録があります。' : '');
    const top = rows.find(r => r.x.n > 0);
    $('rankSum').textContent = top ? `${RANKS.find(r => r[0] === rankTab)[1]}　1位 ${top.p.name} ${top.x.t}${['match', 'long'].includes(rankTab) || !top.x.u ? '' : ' ' + top.x.u}` : 'まだ記録がありません';
  }
  function matchChanged() { clearTimeout(rankT); rankT = setTimeout(() => { if (view && !view.tutorial && rankTab === 'match') drawRank(); }, 300); }

  // ---------- 共有ルート（本当の場所が入る。チームのメンバーだけが見られる。端末には保存しない） ----------
  let routes = null, routesOf = null, routesErr = '';
  async function loadRoutes(id) {
    if (!sb || !me) return;
    try {
      const rows = await q(sb.from('team_routes').select('id,author,author_name,name,note,points,distance_km,created_at').eq('team_id', id).order('created_at', { ascending: false }).limit(100));
      if (!view || view.team.id !== id) return;
      routes = rows.slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); routesOf = id; routesErr = '';
    } catch (e) {
      if (!view || view.team.id !== id) return;
      routesErr = e.net || offline() ? 'net' : /team_routes|PGRST205|42P01/.test((e.code || '') + (e.message || '')) ? 'setup' : 'err';
    }
    drawRoutes();
  }
  function drawRoutes() {
    const root = $('routeList'); if (!root || !view || view.tutorial) return;
    const list = routesOf === view.team.id ? routes : null;
    $('routesN').textContent = list ? `${list.length}本` : '';
    $('routeAdd').disabled = routesErr === 'setup';
    root.textContent = '';
    if (!list) { root.append(h('p', { className: 'note' }, routesErr === 'setup' ? 'サーバーの準備がまだです。管理者がサーバーに追加の設定をすると使えるようになります。' : routesErr ? '電波がつながっているときに読み込みます。' : '読み込み中…')); return; }
    if (!list.length) { root.append(h('p', { className: 'note' }, 'まだ共有されたルートはありません。')); return; }
    for (const rt of list) {
      const it = h('div', { className: 'route' });
      it.append(miniSvg([], rt.points, 10, 0));
      const tx = h('div'); tx.append(h('b', {}, rt.name), h('div', { className: 'meta' }, `${rt.author_name || '不明'}　${ymd(Date.parse(rt.created_at))}　${(+rt.distance_km).toFixed(2)} km`));
      if (rt.note) tx.append(h('div', { className: 'meta' }, rt.note));
      const acts = h('div', { className: 'acts' });
      const mp = btn('地図で見る', () => routeMap(rt)); mp.classList.add('map');
      acts.append(mp, btn('GPXで保存', () => saveGpx(rt), true), btn('何県に見える？', () => draftPoints(rt.points, (+rt.distance_km).toFixed(2), rt.name), true));
      if (me && (rt.author === me.id || isOwner(view))) { const d = btn('消す', () => removeRoute(rt), true); d.classList.add('del'); acts.append(d); }
      tx.append(acts); it.append(tx); root.append(it);
    }
  }
  // ---------- 共有ルートを地図で見る（地図は国土地理院の地図。走りながら現在地も重ねられる） ----------
  let rm = null, watch = null, meDot = null;
  const hav = (a, b) => { const R = 6371000, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r, x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  function stopWatch() { if (watch != null) { try { navigator.geolocation.clearWatch(watch); } catch (e) {} watch = null; } meDot = null; $('rmapMe').textContent = '現在地を表示'; }
  function closeMap() { stopWatch(); $('rmap').hidden = true; if (rm) { rm.remove(); rm = null; } document.body.style.overflow = ''; }
  async function routeMap(rt) {
    if (offline()) { toast('地図は電波がつながっているときに見られます'); return; }
    try { await loadLeaflet(); } catch (e) { toast(e.message); return; }
    $('rmapTitle').textContent = rt.name; $('rmapSub').textContent = `${rt.author_name || '不明'}　${(+rt.distance_km).toFixed(2)} km`;
    $('rmapNote').textContent = '地図：国土地理院（地理院タイル）。緑の S がスタート、数字は何km地点か。現在地はこの端末の中だけで使い、どこにも送りません。';
    $('rmap').hidden = false; document.body.style.overflow = 'hidden';
    if (rm) rm.remove();
    const ll = rt.points.map(([lo, la]) => [la, lo]), lls = llOf(rt.points);
    rm = L.map('rmapMap', { zoomControl: true, attributionControl: true });
    L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>' }).addTo(rm);
    L.polyline(lls, { color: '#ffffff', weight: 9, opacity: .9 }).addTo(rm);
    const line = L.polyline(lls, { color: '#ff5a36', weight: 5 }).addTo(rm);
    // 島へ移動するところ（ウォッチを止めて移動）は点線で示す
    rt.points.forEach((p, i) => { if (i && p[2] === 1) L.polyline([ll[i - 1], ll[i]], { color: '#0a2730', weight: 2, dashArray: '4 6', opacity: .7 }).addTo(rm); });
    const lab = (p, t, cls, w) => L.marker(p, { icon: L.divIcon({ className: '', html: `<div class="kmlab ${cls || ''}">${t}</div>`, iconSize: [w || 26, 20], iconAnchor: [(w || 26) / 2, 10] }), keyboard: false }).addTo(rm);
    // 1kmごとの印（長いコースは間を空ける）
    const step = rt.distance_km > 30 ? 5 : rt.distance_km > 15 ? 2 : 1;
    let d = 0, next = step;
    for (let i = 1; i < rt.points.length; i++) { if (rt.points[i][2] === 1) { lab(ll[i], 'S', 's', 22); continue; } d += hav(rt.points[i - 1], rt.points[i]); if (d / 1000 >= next) { lab(ll[i], next); next += step; } }
    const s0 = rt.points[0], g = rt.points[rt.points.length - 1];
    if (hav(s0, g) > 150) lab(ll[ll.length - 1], 'G', 'g', 22);
    lab(ll[0], 'S', 's', 22);
    rm.fitBounds(line.getBounds(), { padding: [24, 24] });
    setTimeout(() => rm && rm.invalidateSize(), 100);
    $('rmapGo').onclick = () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${s0[1]},${s0[0]}&travelmode=walking`, '_blank', 'noopener');
    $('rmapMe').onclick = () => {
      if (watch != null) { if (meDot) { meDot.remove(); } stopWatch(); return; }
      if (!navigator.geolocation) { toast('この端末では現在地が使えません'); return; }
      let first = true;
      $('rmapMe').textContent = '現在地を消す';
      watch = navigator.geolocation.watchPosition(p => {
        if (!rm) return; const at = [p.coords.latitude, p.coords.longitude];
        if (!meDot) meDot = L.circleMarker(at, { radius: 8, color: '#ffffff', weight: 3, fillColor: '#2b7bff', fillOpacity: 1 }).addTo(rm); else meDot.setLatLng(at);
        if (first) { first = false; rm.panTo(at); }
      }, e => { toast(e.code === 1 ? '現在地の使用が許可されていません（端末の設定で許可してください）' : '現在地がわかりませんでした', null, 4000); stopWatch(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    };
  }

  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  function saveGpx(rt) {
    // 島のある県のルートは、輪ごとに trkseg を分ける（時計では1つずつ順に走る）
    const body = Core.pieces(rt.points).map(pc => '<trkseg>\n' + pc.map(([lo, la]) => `<trkpt lat="${la}" lon="${lo}"></trkpt>`).join('\n') + '\n</trkseg>').join('\n');
    const x = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="都道府県ランパズル" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${esc(rt.name)}</name>\n${body}\n</trk>\n</gpx>\n`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([x], { type: 'application/gpx+xml' }));
    a.download = `${rt.name.replace(/[\\/:*?"<>|&#'%]/g, '').trim() || 'route'}.gpx`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function addRoute() {
    if (!view || !needOnline()) return;
    const box = h('div');
    const file = h('input', { type: 'file', id: 'rtFile', accept: '.fit,.gpx,.tcx,application/octet-stream,application/gpx+xml' });
    const name = h('input', { type: 'text', id: 'rtName', maxLength: 40, placeholder: '例：秋田県コース 15k' });
    const note = h('input', { type: 'text', id: 'rtNote', maxLength: 200, placeholder: '集合場所・注意など（なくてもOK）' });
    const lab = t => h('p', { className: 'note', style: 'margin:10px 0 4px' }, t);
    box.append(lab('コースのファイル（GPX・FIT・TCX）'), file, lab('ルートの名前（40文字まで）'), name, lab('ひとこと'), note);
    file.addEventListener('change', () => { if (!name.value && file.files[0]) name.value = file.files[0].name.replace(/\.(gpx|fit|tcx)$/i, '').slice(0, 40); });
    const ok = await dialog('共有ルート', 'ルートを共有する', `「${view.team.name}」のメンバーに、地図の上の本当の場所が入ったコースが見えます。自宅の近くなど、知られたくない場所が入っていないか確かめてください。`, null, [], box, '共有する');
    if (!ok) return;
    const f = file.files[0], nm = name.value.trim();
    if (!f) { toast('ファイルを選んでください'); return; }
    if (!nm) { toast('ルートの名前を入れてください'); return; }
    let t; try { t = await readTrack(f); } catch (e) { toast(e.message || 'ファイルを読めませんでした', null, 4000); return; }
    const points = round5(thin(t.points, 2000));
    const v = view;
    try {
      const row = await q(sb.from('team_routes').insert({ team_id: v.team.id, author: me.id, name: nm, note: note.value.trim(), points, distance_km: +(t.distance / 1000).toFixed(2) }).select('id,author,author_name,name,note,points,distance_km,created_at').single());
      if (view === v && row) { routes = [row, ...(routes || [])]; routesOf = v.team.id; drawRoutes(); }
      toast('ルートを共有しました');
    } catch (e) { errToast(e); }
  }
  // 自分のルートをチームに共有する（どのチームにするか選ぶ）
  async function shareRoute(rt) {
    if (!sb) { toast('この端末ではチームパズルが使えません'); return; }
    if (!me) { toast('チームパズルにログインすると共有できます', null, 4000); openPanel('team'); go('home'); return; }
    if (!needOnline()) return;
    try { await loadTeams(); } catch (e) {}
    if (!teams.length) { toast('まだチームに入っていません', null, 3000); return; }
    const sel = h('select', { id: 'rtTeam', style: 'width:100%' }); teams.forEach(t => sel.append(h('option', { value: t.id }, t.name)));
    if (view && !view.tutorial) sel.value = view.team.id;
    const box = h('div'); box.append(sel);
    const ok = await dialog('共有ルート', `「${rt.name}」をチームに共有`, '選んだチームのメンバーに、地図の上の本当の場所が入ったコースが見えます。自宅の近くなど、知られたくない場所が入っていないか確かめてください。', null, [], box, '共有する');
    if (!ok) return;
    const tid = sel.value;
    try {
      const row = await q(sb.from('team_routes').insert({ team_id: tid, author: me.id, name: rt.name.slice(0, 40), note: '', points: round5(thin(rt.points, 2000)), distance_km: +(+rt.km).toFixed(2) }).select('id,author,author_name,name,note,points,distance_km,created_at').single());
      if (view && view.team.id === tid && row) { routes = [row, ...(routes || [])]; routesOf = tid; drawRoutes(); }
      toast(`「${(teams.find(t => t.id === tid) || {}).name || 'チーム'}」に共有しました`);
    } catch (e) { errToast(e); }
  }
  async function removeRoute(rt) {
    const ok = await dialog('共有ルート', 'このルートを消しますか？', `「${rt.name}」をチームの共有から消します。`, null, [], null, '消す');
    if (!ok || !needOnline()) return;
    try { await q(sb.from('team_routes').delete().eq('id', rt.id)); routes = (routes || []).filter(x => x.id !== rt.id); drawRoutes(); toast('消しました'); } catch (e) { errToast(e); }
  }

  // ---------- 見た目 ----------
  function drawBar() {
    const bar = $('viewBar'); if (!bar) return;
    bar.textContent = ''; bar.hidden = !view;
    const teamOn = !!view && !view.tutorial;
    // メニューの大きなタイル：チームを見ているときは「個人の地図に戻る」にする
    $('mTeamIco').textContent = teamOn ? '🗾' : '👥'; $('mTeamT').textContent = teamOn ? '個人の地図に戻る' : 'チームパズル';
    $('mTeamS').textContent = teamOn ? `「${view.team.name}」を閉じて、自分の地図へ` : '友達と1枚の地図を埋める';
    $('rank').hidden = !teamOn; $('routes').hidden = !teamOn;
    if (teamOn) { drawRank(); drawRoutes(); }
    if (view && view.tutorial) { Chat.show(false); $('openAdd').textContent = '＋ 記録を追加'; Tut.drawBar(); return; }
    $('openAdd').textContent = view ? '＋ チームに記録を追加' : '＋ 記録を追加';
    Chat.show(!!view);
    if (!view) return;
    const active = view.members.filter(m => !m.left_at).length;
    const top = h('div', { className: 'vb-top' });
    const name = h('h2', { className: 'vb-name' }, view.team.name);
    const acts = h('div', { className: 'vb-acts' });
    const n = Chat.unread();
    acts.append(btn('チャット' + (n ? ` ${n > 99 ? '99+' : n}` : ''), () => { setFold('chat', true); $('chat').scrollIntoView({ behavior: 'smooth' }); }, true), btn('設定', () => go('settings'), true), btn('個人の地図へ', () => close(), true));
    acts.querySelectorAll('button').forEach(b => b.className = 'mini' + (b.textContent.startsWith('チャット ') ? ' badge' : ''));
    top.append(name, acts);
    const mem = h('button', { type: 'button', className: 'vb-mem' }, `${active}人が参加中 ›`);
    mem.addEventListener('click', () => go('settings'));
    bar.append(top, mem);
    const waiting = st.queue.filter(o => o.type === 'add' && o.team === view.team.id).length;
    if (offline()) bar.append(h('p', { className: 'warnline' }, '電波がつながっていません。最後に見た内容を出しています。'));
    else if (down) bar.append(downNote());
    if (waiting) bar.append(h('p', { className: 'warnline' }, `送信待ちの記録 ${waiting}件（つながったら自動で送ります）`));
    // 長いチーム名は、2行に収まるまで文字を小さくする
    requestAnimationFrame(() => { let size = 40; name.style.fontSize = size + 'px'; while (size > 18 && name.scrollHeight > size * 1.25 * 2 + 2) { size -= 2; name.style.fontSize = size + 'px'; } });
  }
  function byline(v, r) {
    const p = h('p', { className: 'byline' });
    const who = r.author ? memberName(v, r.author) : null;
    p.append(h('b', {}, '描いた人　'), who || (r.author_name ? r.author_name + '（元メンバー）' : '不明'));
    const w = [...(r.with_users || []).map(u => memberName(v, u)).filter(Boolean), ...(r.with_names || [])];
    if (w.length) p.append(h('br'), h('b', {}, '一緒に走った人　'), w.join('、'));
    return p;
  }
  function names(v, r) { return [r.author ? memberName(v, r.author) || r.author_name : r.author_name, ...(r.with_users || []).map(u => memberName(v, u)).filter(Boolean), ...(r.with_names || [])].filter(Boolean).join('・'); }
  // 表示名を変える（チームの設定から）。全部のチームの名前が変わる
  async function renameMe(v) {
    const inp = h('input', { type: 'text', id: 'tMyName', maxLength: 20, value: me.name || '', style: 'width:100%' });
    const ok = await dialog('表示名', '自分の名前を変える', '20文字まで。参加しているすべてのチームで、この名前になります。', null, [], inp, '変える');
    const n = inp.value.trim(); if (!ok || !n || n === me.name) return;
    await act(() => q(sb.rpc('set_display_name', { p_name: n })), async () => { me.name = n; me.named = true; st.named = true; st.myName = n; persist(); if (view) await reload(view.team.id, true); toast('表示名を「' + n + '」にしました'); });
  }
  // 実際に走った道を見せる・隠す（入れられるのは描いた本人だけ。管理役は隠すことだけできる）
  function trackBtn(v, r) {
    if (!me || noTrackCol) return null;
    const mine = r.author === me.id;
    if (r.track && (mine || isOwner(v))) return btn('実際に走った道を隠す', () => setTrack(v, r, null), true);
    if (!r.track && mine) {
      const local = data.runs.find(x => x.id === r.id && Array.isArray(x.track) && x.track.length > 1);
      if (local) return btn('実際に走った道をチームに見せる', () => setTrack(v, r, thinTrack(local.track)), true);
    }
    return null;
  }
  async function setTrack(v, r, track) {
    const ok = await dialog('実際に走った道', track ? 'チームのメンバーに見せますか？' : 'チームから隠しますか？', track ? `「${v.team.name}」のメンバーに、地図の上の本当の場所が見えるようになります。` : 'チームのメンバーからは見えなくなります。あなたの個人の地図からは消えません。', null, [], null, track ? '見せる' : '隠す');
    if (!ok || !needOnline()) return;
    try { await q(sb.from('team_runs').update({ track }).eq('id', r.id)); r.track = track; toast(track ? '実際に走った道をチームに見せました' : '隠しました'); select(r.pref_id, r.id); reload(v.team.id, true); }
    catch (e) { if (trackColMissing(e)) { noTrackCol = true; toast('サーバーの準備がまだです（管理者が追加の設定をすると使えます）', null, 5000); } else errToast(e); }
  }
  function can(v, r) {
    const mine = !!me && r.author === me.id;
    return { edit: !!me && (mine || isOwner(v)), copy: !!me && (mine || (r.with_users || []).includes(me.id)) && !data.runs.some(x => x.id === r.id) };
  }
  function repLog(v, pid) {
    const items = v.log.filter(x => x.pref_id === pid).slice(0, 5);
    if (!items.length) return h('span');
    const d = h('details', { className: 'replog' }); d.append(h('summary', {}, '代表の変更履歴'));
    const ul = h('ul');
    for (const x of items) { const r = v.ctx.runs.find(y => y.id === x.run_id); ul.append(h('li', {}, `${ymd(Date.parse(x.at))}　${x.by_name}さんが${r ? `「${r.date} ${r.title}」` : '（消えた記録）'}を代表にしました`)); }
    d.append(ul); return d;
  }

  // ---------- チームの記録の操作 ----------
  function needOnline() { if (!sb || !me) { toast('ログインしてください'); return false; } if (offline()) { toast('電波がつながっているときにやってください'); return false; } return true; }
  async function setRep(v, pid, runId) {
    if (!needOnline()) return;
    try { await q(sb.from('team_reps').upsert({ team_id: v.team.id, pref_id: pid, run_id: runId }, { onConflict: 'team_id,pref_id' })); }
    catch (e) { errToast(e); return; }
    v.ctx.rep[pid] = runId; index(); refresh(); select(pid); toast('チームの代表を切り替えました');
    reload(v.team.id, true);
  }
  async function removeRun(v, r) {
    if (!needOnline()) return;
    const ok = await dialog('記録を消す', 'この記録を消しますか？', `${r.date}「${r.title}」（${names(v, r)}）を、チーム全員の地図から消します。チームの記録は元に戻せません。`, null, [], null, '消す');
    if (!ok) return;
    try { await q(sb.from('team_runs').delete().eq('id', r.id)); } catch (e) { errToast(e); return; }
    v.ctx.runs = v.ctx.runs.filter(x => x.id !== r.id); if (v.ctx.rep[r.pref_id] === r.id) delete v.ctx.rep[r.pref_id];
    index(); refresh(); select(r.pref_id); toast('消しました');
    reload(v.team.id, true);
  }
  async function editWith(v, r, ids, names) {
    if (!needOnline()) return;
    const rec = strip({ ...r, with_names: names });
    try { await q(sb.from('team_runs').update({ with_users: ids, rec }).eq('id', r.id)); } catch (e) { errToast(e); return; }
    r.with_users = ids; r.with_names = names; select(r.pref_id, r.id); toast('保存しました');
    reload(v.team.id, true);
  }
  async function moveRun(v, r, upd) {
    if (!needOnline()) return;
    const rec = strip({ ...r, ...upd });
    try {
      await q(sb.from('team_runs').update({ pref_id: upd.pref_id, rec }).eq('id', r.id));
      await q(sb.from('team_reps').upsert({ team_id: v.team.id, pref_id: upd.pref_id, run_id: r.id }, { onConflict: 'team_id,pref_id' }));
    } catch (e) { errToast(e); return; }
    const from = r.pref_id; Object.assign(r, upd);
    if (v.ctx.rep[from] === r.id) delete v.ctx.rep[from]; v.ctx.rep[upd.pref_id] = r.id;
    index(); refresh(); select(upd.pref_id); toast(upd.pref + 'に付け替えました');
    await celebrate(newlyUnlocked(), 'run', r);
    reload(v.team.id, true);
  }
  // チームに送る形：実際に走った道・ファイル名・チーム用の項目を外し、はめた形の点を間引く
  function strip(r) {
    const { track, file, id, pref_id, author, author_name, with_users, _at, ...rest } = r;
    return { ...rest, fitted: thin(r.fitted, 800) };
  }
  function addOptions() {
    const box = $('teamOpts'); if (!box) return;
    box.textContent = ''; box.hidden = !view;
    $('withLabel').textContent = view ? 'チーム外で一緒に走った人（いれば。読点で区切る）' : '一緒に走った人（いれば。読点で区切る）';
    if (!view) return;
    box.append(h('p', { className: 'msg', style: 'margin:0 0 6px' }, `チーム「${view.team.name}」の地図に入れます。`));
    const others = view.members.filter(m => !m.left_at && (!me || m.user_id !== me.id));
    if (others.length) {
      const fs = h('fieldset'); fs.append(h('legend', {}, '一緒に走った人'));
      for (const m of others) { const l = h('label', { className: 'chk' }); l.append(h('input', { type: 'checkbox', name: 'with', value: m.user_id }), m.name); fs.append(l); }
      box.append(fs);
    }
    const t = h('label', { className: 'chk' }); t.append(h('input', { type: 'checkbox', id: 'shareTrack', checked: true }), '実際に走った道もチームのメンバーに見せる（地図の上の本当の場所がわかります。あとから隠せます）'); box.append(t);
    const l = h('label', { className: 'chk' }); l.append(h('input', { type: 'checkbox', id: 'alsoMine', checked: true }), '自分の地図にも入れる'); box.append(l);
  }
  async function addRun(v, rec) {
    if (!me) { toast('ログインが切れています。メニューの「チームパズル」からログインしてください', null, 5000); return; }
    const withIds = [...document.querySelectorAll('#teamOpts input[name=with]:checked')].map(x => x.value);
    const also = !$('alsoMine') || $('alsoMine').checked;
    const id = uuid();
    const share = !!$('shareTrack') && $('shareTrack').checked && Array.isArray(rec.track) && rec.track.length > 1;
    const row = { id, team_id: v.team.id, author: me.id, author_name: me.name, with_users: withIds, pref_id: rec.pref_id, rec: strip(rec), track: share ? thinTrack(rec.track) : null, created_at: new Date().toISOString() };
    if (also) { data.runs.push({ ...rec, id }); data.rep[rec.pref_id] = id; data.sinceBackup = (data.sinceBackup || 0) + 1; save(); }
    st.queue.push({ type: 'add', team: v.team.id, row, rep: true }); persist();
    v.ctx.runs.push(toRec(row)); v.ctx.rep[row.pref_id] = id;
    index(); refresh(); select(row.pref_id);
    await flush();
    toast(st.queue.some(o => o.row && o.row.id === id) ? '送信待ちにしました。つながったら自動で送ります' : 'チームの地図にはめました', null, 3000);
    await celebrate(newlyUnlocked(), 'run', v.ctx.runs.find(x => x.id === id));
    reload(v.team.id, true);
  }
  function earned(v, ids) {
    const rows = ids.map(a => ({ team_id: v.team.id, ach_id: a, earned_at: v.ctx.earned[a] }));
    st.queue.push({ type: 'ach', team: v.team.id, rows }); persist(); flush();
  }
  async function copyToPersonal(r) {
    const { author, author_name, with_users, _at, ...rec } = r;
    data.runs.push({ ...rec, track: Array.isArray(r.track) ? r.track : null }); data.rep[rec.pref_id] = rec.id; save();
    toast('自分の地図にも入れました（個人の地図に戻ると見られます）', null, 3500);
    select(r.pref_id);
  }

  // ---------- 送信待ちを送る ----------
  let flushing = false;
  async function flush() {
    if (!sb || !me || flushing || offline()) return;
    flushing = true;
    try {
      while (st.queue.length) {
        const o = st.queue[0];
        try {
          if (o.type === 'add') {
            const { id, team_id, with_users, pref_id, rec, track } = o.row;
            const base = { id, team_id, author: me.id, with_users, pref_id, rec };
            try { await q(sb.from('team_runs').upsert(track && !noTrackCol ? { ...base, track } : base, { onConflict: 'id', ignoreDuplicates: true })); }
            catch (e) { if (!track || !trackColMissing(e)) throw e; noTrackCol = true; await q(sb.from('team_runs').upsert(base, { onConflict: 'id', ignoreDuplicates: true })); }
            if (o.rep) await q(sb.from('team_reps').upsert({ team_id: o.team, pref_id, run_id: id }, { onConflict: 'team_id,pref_id' }));
          } else if (o.type === 'ach') {
            await q(sb.from('team_achievements').upsert(o.rows, { onConflict: 'team_id,ach_id', ignoreDuplicates: true }));
          }
          markDown(false);
        } catch (e) {
          if (e.net) { markDown(true); break; }
          if (o.type === 'add') toast('チームに送れなかった記録がありました：' + explain(e), null, 6000);
        }
        st.queue.shift(); persist();
      }
    } finally { flushing = false; drawBar(); }
    syncCopy();
  }

  // ---------- 個人の記録の写し（機種変更用。実際に走った道は入れない） ----------
  let copyT = null;
  function personalChanged() { if (!sb || !me || !st.copy) return; clearTimeout(copyT); copyT = setTimeout(syncCopy, 3000); }
  async function syncCopy() {
    if (!sb || !me || !st.copy || offline() || !data) return;
    const body = { version: DATA_VERSION, runs: data.runs.map(({ track, file, ...r }) => ({ ...r, fitted: thin(r.fitted, 1200) })), rep: data.rep, earned: data.earned };
    const txt = JSON.stringify(body); if (txt === lastCopy) return;
    try { await q(sb.from('personal_copies').upsert({ user_id: me.id, data: body, updated_at: new Date().toISOString() })); lastCopy = txt; st.copyAt = Date.now(); persist(); markDown(false); }
    catch (e) { if (e.net) markDown(true); }
  }
  async function restoreCopy(ask) {
    let row;
    try { row = await q(sb.from('personal_copies').select('data,updated_at').eq('user_id', me.id).maybeSingle()); } catch (e) { errToast(e); return; }
    if (!row) { if (!ask) toast('アカウントにはまだ写しがありません'); return; }
    let inc; try { inc = migrate(row.data); } catch (e) { toast('写しを読めませんでした'); return; }
    const n = inc.runs.filter(r => !data.runs.some(x => x.id === r.id)).length;
    if (ask && !n) return;
    const ok = await dialog('アカウントの写し', '写しから記録を戻しますか？', `アカウントに預けてある写し（${ymd(Date.parse(row.updated_at))}更新）には、この端末にない記録が${n}件あります。戻した記録には、実際に走った道は入っていません（バックアップファイルから戻すと入ります）。`, null, [], null, '戻す');
    if (!ok) return;
    if (view) close();
    mergeInto(inc); save(); index(); refresh(); showLatest();
    toast(`${n}件の記録を戻しました`, null, 3000);
    await celebrate(newlyUnlocked(), 'import');
  }

  // ---------- ログイン ----------
  async function afterLogin(user) {
    me = { id: user.id, email: user.email, name: '' };
    try {
      const p = await q(sb.rpc('ensure_profile'));
      me.name = p.display_name; me.named = !!st.named || p.display_name !== 'ランナー';
      await loadTeams(); markDown(false);
    } catch (e) {
      if (e.net) markDown(true);
      me.name = st.myName || ''; me.named = !!st.named;
      teams = st.teamsCache || [];
    }
    st.myName = me.name; persist();
    flush();
  }
  async function loadTeams() {
    const rows = await q(sb.from('team_members').select('team_id, teams(id,name,owner,invite_code)').eq('user_id', me.id).is('left_at', null));
    teams = rows.map(r => r.teams).filter(Boolean);
    st.teamsCache = teams.map(t => ({ id: t.id, name: t.name, owner: t.owner })); persist();
  }
  async function sendCode(email) {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) {
      const m = error.message || '';
      if (/rate|seconds|too many/i.test(m)) throw new Error('メールを送れる回数の上限に達しました。少し時間をおいてから、もう一度送ってください。');
      if (/not authorized/i.test(m)) throw new Error('このアドレスにはまだメールを送れない設定になっています。「管理者に報告」から知らせてください。');
      if (/invalid/i.test(m)) throw new Error('メールアドレスを確かめてください。');
      if (/sending|smtp|mail/i.test(m)) throw new Error('サーバーからメールを送れませんでした。「管理者に報告」から知らせてください。（' + m + '）');
      if (!error.status) throw new Error(DOWN + '（' + m + '）');
      if (error.status >= 500) throw new Error('サーバーでエラーが起きました（' + error.status + '：' + m + '）');
      throw new Error('コードを送れませんでした（' + m + '）');
    }
  }
  async function verifyCode(email, token) {
    const { data: d, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw new Error(/expired|invalid/i.test(error.message || '') ? 'コードが違うか、期限が切れています。新しいコードを送ってください。' : 'ログインできませんでした（' + error.message + '）');
    return d.user;
  }
  async function logout() {
    const waiting = st.queue.filter(o => o.type === 'add').length;
    const ok = await dialog('ログアウト', 'ログアウトしますか？', (waiting ? `まだ送れていない記録が${waiting}件あり、ログアウトすると送られません。` : '') + 'この端末に保存したチームの内容も消します。個人の地図はそのまま残ります。', null, [], null, 'ログアウト');
    if (!ok) return;
    try { await sb.auth.signOut(); } catch (e) {}
    if (view) close();
    me = null; teams = []; clearCaches(); st = { queue: [], copy: st.copy }; persist(); scr = 'home'; render();
  }

  // ---------- チームの作成・参加・管理 ----------
  async function act(fn, done) {
    if (!needOnline()) return;
    try { const r = await fn(); if (done) await done(r); } catch (e) { errToast(e); }
    render();
  }
  async function askJoin(code) {
    if (!needOnline()) return;
    let p;
    try { p = (await q(sb.rpc('team_preview', { p_code: code })))[0]; } catch (e) { errToast(e); return; }
    if (!p) { toast(MSG.bad_code, null, 6000); return; }
    if (p.joined) { await loadTeams(); await open(p.id); return; }
    const ok = await dialog('チームに参加', `「${p.name}」に参加しますか？`, `いま${p.members}人のチームです。参加すると、あなたの表示名「${me.name}」がメンバーに見えます。メールアドレスは見えません。`, null, [], null, '参加する');
    if (!ok) return;
    await act(() => q(sb.rpc('join_team', { p_code: code })), async id => { await loadTeams(); toast(`「${p.name}」に参加しました`); await open(id); });
  }
  async function share(t) {
    const link = inviteLink(t.invite_code);
    const text = tr(`都道府県ランパズルのチーム「${t.name}」に招待します。\n${link}\nホーム画面のアプリで使っている人は、メニュー →「チームパズル」→「チームに参加する」で招待コード ${t.invite_code} を入れてください。`);
    try { if (navigator.share) { await navigator.share({ title: 'ランパズルのチームに招待', text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('招待の文をコピーしました。LINEなどに貼って送ってください', null, 4000); }
    catch (e) { await dialog('招待', '招待の文', 'うまくコピーできなかったので、下の文を長押ししてコピーしてください。', null, [], h('textarea', { value: text, rows: 5, style: 'width:100%' })); }
  }
  function exportTeam(v) {
    const blob = new Blob([JSON.stringify({ app: 'prefpuzzle-team', version: 1, exported: new Date().toISOString(), team: { name: v.team.name },
      members: v.members.map(m => ({ name: m.name, left: !!m.left_at })),
      runs: v.ctx.runs.map(r => ({ id: r.id, author_name: r.author_name, pref_id: r.pref_id, rec: strip(r) })), rep: v.ctx.rep, earned: v.ctx.earned })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ランパズル_チーム_${v.team.name.replace(/[\\/:*?"<>|]/g, '')}_${ymd(Date.now())}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('チームの記録を書き出しました');
  }
  async function importTeam(v, file) {
    let inc; try { inc = JSON.parse(await file.text()); if (inc.app !== 'prefpuzzle-team' || !Array.isArray(inc.runs)) throw 0; } catch (e) { toast('チームのバックアップとして読めませんでした'); return; }
    await act(() => q(sb.rpc('import_team_runs', { p_team: v.team.id, p_runs: inc.runs })), async n => {
      const ach = Object.entries(inc.earned || {}).map(([a, d]) => ({ team_id: v.team.id, ach_id: a, earned_at: d }));
      if (ach.length) { st.queue.push({ type: 'ach', team: v.team.id, rows: ach }); persist(); await flush(); }
      toast(`${n}件の記録を戻しました`, null, 3000); await reload(v.team.id, false);
    });
  }
  async function leave(v) {
    const last = v.members.filter(m => !m.left_at).length <= 1;
    if (!last && isOwner(v)) { await dialog('チームを抜ける', 'まず管理役を渡してください', 'チームを作った人は、抜ける前に、下のメンバー一覧の「管理役を渡す」で、ほかのメンバーに管理役を渡してください。'); return; }
    const s = choose('leaveRuns', [['keep', '自分のピースは残す（「元メンバー」として表示）'], ['del', '自分のピースも消す']]);
    const ok = await dialog('チームを抜ける', `「${v.team.name}」を抜けますか？`, last ? 'あなたが最後のメンバーなので、抜けるとチームの記録はすべて消えます。必要なら先に「チームの記録を書き出す」で保存してください。' : '抜けたあとは、このチームの地図は見られなくなります。', null, [], last ? null : s, '抜ける');
    if (!ok) return;
    await act(() => q(sb.rpc('leave_team', { p_team: v.team.id, p_delete_runs: !last && s.value === 'del' })), async () => {
      teams = teams.filter(t => t.id !== v.team.id); try { localStorage.removeItem(CACHE + v.team.id); } catch (e) {}
      close(); scr = 'home'; openPanel('team'); render(); toast('チームを抜けました');
    });
  }
  async function kick(v, m) {
    const s = choose('kickRuns', [['keep', `${m.name}さんのピースは残す`], ['del', `${m.name}さんのピースも消す`]]);
    const ok = await dialog('メンバーを外す', `${m.name}さんをチームから外しますか？`, '外した人がまた招待リンクを使えば戻れるので、心配なときは「招待リンクを作り直す」もしてください。', null, [], s, '外す');
    if (!ok) return;
    await act(() => q(sb.rpc('kick_member', { p_team: v.team.id, p_user: m.user_id, p_delete_runs: s.value === 'del' })), () => reload(v.team.id, true));
  }
  async function transfer(v, m) {
    const ok = await dialog('管理役を渡す', `${m.name}さんに管理役を渡しますか？`, '管理役は、メンバーを外す・招待リンクを作り直す・チーム名を変える・ほかの人の記録を消したり付け替えたりする、ができます。渡すと、あなたはふつうのメンバーになります。', null, [], null, '渡す');
    if (!ok) return;
    await act(() => q(sb.rpc('transfer_owner', { p_team: v.team.id, p_user: m.user_id })), async () => { await loadTeams(); await reload(v.team.id, true); });
  }
  async function deleteAccount() {
    const s = choose('delRuns', [['keep', 'チームのピースは残す（「元メンバー」として表示）'], ['del', 'チームのピースも全部消す']]);
    const ok = await dialog('アカウントを消す', 'アカウントを消しますか？', 'メールアドレス、表示名、アカウントに預けた写しを消して、全部のチームから抜けます。作ったチームは、ほかのメンバーがいればいちばん古い人に渡し、いなければチームごと消えます。この端末の個人の地図は残ります。元に戻せません。', null, [], s, '消す');
    if (!ok) return;
    const ok2 = await dialog('アカウントを消す', '本当に消しますか？', '最後の確認です。', null, [], null, 'アカウントを消す');
    if (!ok2) return;
    await act(() => q(sb.rpc('delete_account', { p_delete_runs: s.value === 'del' })), async () => {
      try { await sb.auth.signOut(); } catch (e) {}
      if (view) close(); me = null; teams = []; clearCaches(); st = { queue: [], copy: true }; persist();
      await dialog('アカウントを消す', 'アカウントを消しました', '個人の地図は、この端末にそのまま残っています。');
    });
  }
  async function setCopy(on) {
    st.copy = on; persist();
    if (on) { lastCopy = ''; syncCopy(); toast('写しを預けるようにしました'); return; }
    if (!needOnline()) return;
    try { await q(sb.from('personal_copies').delete().eq('user_id', me.id)); lastCopy = ''; toast('アカウントの写しを消しました'); } catch (e) { errToast(e); }
  }

  // ---------- チームパズルの画面 ----------
  async function render() {
    const root = $('teamBody'); if (!root) return;
    root.textContent = '';
    if (!sb) {
      root.append(h('p', {}, 'チームパズルは準備中です。もうしばらくお待ちください。個人の地図はこれまで通り使えます。'));
      return;
    }
    if (!me) {
      root.append(h('p', { className: 'hint' }, '友達とチームを組んで、1枚の日本地図をみんなで埋めるモードです。メールに届く6桁のコードでログインします（パスワードはありません）。他のメンバーに見えるのは表示名だけで、メールアドレスは見えません。'));
      if (pendingJoin) root.append(h('p', { className: 'msg' }, '招待リンクから開きました。ログインすると、チームに参加できます。'));
      const f1 = field('tEmail', 'メールアドレス', { type: 'email', autocomplete: 'email', inputMode: 'email', placeholder: 'name@example.com', value: codeFor || '' });
      const m = h('p', { className: 'msg', id: 'tMsg' });
      const sendB = btn(codeFor ? 'コードを送り直す' : 'コードを送る', async () => {
        const email = $('tEmail').value.trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { m.textContent = 'メールアドレスを確かめてください。'; return; }
        if (offline()) { m.textContent = '電波がつながっていないようです。'; return; }
        sendB.disabled = true; m.textContent = '送っています…';
        try { await sendCode(email); codeFor = email; await render(); $('tMsg').textContent = `${email} に6桁のコードを送りました。届かないときは迷惑メールのフォルダも見てください。`; }
        catch (e) { lastErr = { msg: e.message, at: new Date() }; m.textContent = e.message; if (REPORT_TO) { const b = btn('管理者に報告', report, true); b.className = 'mini'; m.append(' ', b); } sendB.disabled = false; }
      }, !!codeFor);
      f1.append(sendB); root.append(f1);
      if (codeFor) {
        const f2 = field('tCode', '届いたコード', { type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 10, placeholder: '123456' });
        const goB = btn('ログイン', async () => {
          const code = $('tCode').value.replace(/\D/g, '');
          if (code.length < 6) { m.textContent = 'コードを確かめてください。'; return; }
          goB.disabled = true; m.textContent = 'ログインしています…';
          try {
            const u = await verifyCode(codeFor, code); codeFor = null; await afterLogin(u); await render();
            if (me.named) await afterNamed(); else toast('はじめに表示名を決めてください');
          } catch (e) { m.textContent = e.message; goB.disabled = false; }
        });
        f2.append(goB); root.append(f2);
      }
      root.append(m);
      return;
    }
    // 表示名（まだ決めていなければ、ほかの画面より先に決めてもらう）
    const nameRow = field('tName', '表示名（メンバーに見える名前）', { type: 'text', maxLength: 20, value: me.named ? me.name : '' });
    nameRow.append(btn(me.named ? '名前を変える' : '決める', async () => {
      const n = $('tName').value.trim(); if (!n) { toast('名前を入れてください'); return; }
      const first = !me.named;
      await act(() => q(sb.rpc('set_display_name', { p_name: n })), async () => { me.name = n; me.named = true; st.named = true; st.myName = n; persist(); if (view) await reload(view.team.id, true); toast('表示名を「' + n + '」にしました'); });
      if (first && me.named) await afterNamed();
    }, me.named));
    if (!me.named) { root.append(h('p', { className: 'msg' }, 'はじめに、チームで表示される名前を決めてください。本名でなくても大丈夫です。'), nameRow); return; }
    if (down) root.append(downNote());
    const back = (to, label) => { const b = btn('‹ ' + (label || '戻る'), () => go(to), true); b.className = 'back'; return b; };
    const v = view, owner = v && isOwner(v);

    if (scr === 'home') {
      root.append(h('h3', {}, 'チームを選ぶ'));
      if (!teams.length) root.append(h('p', { className: 'note' }, 'まだ参加しているチームはありません。チームを作るか、チームメイトからもらった招待で参加してください。'));
      const list = h('div', { className: 'tlist' });
      for (const t of teams) {
        const b = h('button', { type: 'button', className: 'tcard' + (v && v.team.id === t.id ? ' cur' : '') });
        b.append(h('b', {}, t.name), h('span', {}, (t.owner === me.id ? '管理役　' : '') + (v && v.team.id === t.id ? 'いま表示中' : '開く ›')));
        b.addEventListener('click', () => open(t.id)); list.append(b);
      }
      root.append(list);
      const r = h('div', { className: 'row' });
      r.append(btn('＋ チームを作る', () => go('create'), !!teams.length), btn('チームに参加する', () => go('join'), true));
      root.append(r);
      const foot = h('div', { className: 'row foot' });
      foot.append(btn(`アカウント（${me.name}）`, () => go('account'), true));
      root.append(foot);
      return;
    }
    if (scr === 'create') {
      root.append(back('home'), h('h3', {}, 'チームを作る'), h('p', { className: 'note' }, 'チームを作ると、招待リンクと招待コードが自動でできます。1人5チームまで、1チーム10人まで。'));
      const mk = field('tNew', 'チームの名前', { type: 'text', maxLength: 30, placeholder: '例：北大チーム' });
      root.append(mk);
      root.append(h('div', { className: 'row' }, ''));
      root.lastChild.append(btn('チームを作る', () => {
        const n = $('tNew').value.trim(); if (!n) { toast('チーム名を入れてください'); return; }
        act(() => q(sb.rpc('create_team', { p_name: n })), async id => { await loadTeams(); scr = 'home'; toast(`「${n}」を作りました。上の「設定」の「友達を招待する」で友達を呼べます`, null, 5000); await open(id); });
      }));
      return;
    }
    if (scr === 'join') {
      root.append(back('home'), h('h3', {}, 'チームに参加する'),
        h('p', { className: 'note' }, 'チームメイトから、招待リンクか12文字の招待コードをもらってください。招待リンクを押せば、そのまま参加できます。ホーム画面のアプリで使っているときは、もらったコード（またはリンク）をここに貼ってください。'));
      const jn = field('tJoin', '招待コード', { type: 'text', maxLength: 120, autocapitalize: 'off', placeholder: '12文字のコード、または招待リンク' });
      root.append(jn, h('div', { className: 'row' }, ''));
      root.lastChild.append(btn('参加する', () => { const x = $('tJoin').value.trim(), m = x.match(/join=([0-9a-f]{12})/i), c = m ? m[1] : x.replace(/[^0-9a-f]/gi, ''); if (c.length !== 12) { toast('招待コードを確かめてください'); return; } askJoin(c.toLowerCase()); }));
      return;
    }
    if (scr === 'account') {
      root.append(back('home'), h('h3', {}, 'アカウント'), h('p', { className: 'note' }, `ログイン中：${me.email || ''}（ほかのメンバーには見えません）`), nameRow);
      const cp = h('label', { className: 'chk' }); const cb = h('input', { type: 'checkbox', checked: st.copy !== false }); cb.addEventListener('change', () => setCopy(cb.checked));
      cp.append(cb, '個人の地図の写しをアカウントに預ける（機種変更用。実際に走った道は送りません）'); root.append(cp);
      if (st.copyAt) root.append(h('p', { className: 'note' }, '最後に預けた日：' + ymd(st.copyAt)));
      const ar = h('div', { className: 'row' });
      ar.append(btn('写しから記録を戻す', () => restoreCopy(false), true), btn('ログアウト', logout, true), btn('アカウントを消す', deleteAccount, true));
      root.append(ar);
      return;
    }
    if (!v) { scr = 'home'; return render(); }
    // 設定（メンバーもここ）
    const active = v.members.filter(x => !x.left_at);
    const lab = t => h('p', { className: 'tlab' }, t);
    const rowB = (ico, label, fn, right) => { const b = h('button', { type: 'button', className: 'trow' }); b.append(h('span', { className: 'i' }, ico), h('span', { className: 'tx' }, label)); if (right) b.append(h('span', { className: 'r' }, right)); b.addEventListener('click', fn); return b; };
    root.append(back(null, '地図に戻る'));
    const hero = h('div', { className: 'thero' });
    hero.append(h('small', {}, 'チームパズル'), h('b', {}, v.team.name), h('small', {}, `${active.length}人で埋めている地図　${byPref.size} / 47`));
    const avs = h('div', { className: 'avs' }); active.forEach(m => avs.append(avatar(v, m.user_id, m.name))); hero.append(avs);
    root.append(hero);
    if (v.team.invite_code) {
      const big = h('button', { type: 'button', className: 'tbig' }), t = h('span');
      t.append(h('b', {}, '友達を招待する'), h('small', {}, 'LINEなどで招待リンクを送る'));
      big.append(t, h('span', { className: 'code' }, v.team.invite_code)); big.addEventListener('click', () => share(v.team));
      root.append(big);
    }
    root.append(lab('メンバー'));
    const ml = h('div', { className: 'tlist2', id: 'tMembers' });
    for (const m of active) {
      const r = h('div', { className: 'trow' }); r.append(avatar(v, m.user_id, m.name));
      const nm = h('span', { className: 'tx' }, m.name); if (m.user_id === v.team.owner) nm.append(h('span', { className: 'owner' }, '管理役'));
      r.append(nm);
      if (m.user_id === me.id) { const e = h('button', { type: 'button', className: 'more', style: 'width:auto;padding:0 12px;font-size:13px' }, '名前を変える'); e.addEventListener('click', () => renameMe(v)); r.append(e); }
      else if (owner) {
        const more = h('button', { type: 'button', className: 'more', ariaLabel: m.name + 'さんの操作' }, '…');
        more.addEventListener('click', () => dialog('メンバー', `${m.name}さん`, '管理役だけができる操作です。', null, [['管理役を渡す', () => { setTimeout(() => transfer(v, m), 0); return true; }, true], ['チームから外す', () => { setTimeout(() => kick(v, m), 0); return true; }, true]], null, null));
        r.append(more);
      }
      ml.append(r);
    }
    root.append(ml);
    const former = v.members.filter(x => x.left_at);
    if (former.length) root.append(h('p', { className: 'note', style: 'margin:6px 2px 0' }, '元メンバー：' + former.map(m => m.name).join('、')));
    // 自分の名前の色
    const cw = h('div', { className: 'swatch' }); cw.append(h('span', { className: 'note' }, 'あなたの名前の色'));
    const mine = colorIdx(v, me.id);
    COLORS.forEach((c, i) => {
      const b = h('button', { type: 'button', className: 'sw' + (i === mine ? ' on' : ''), ariaLabel: `色${i + 1}` }); b.style.background = c;
      b.addEventListener('click', () => act(() => q(sb.rpc('set_my_color', { p_color: i })), async () => { v.colors = { ...v.colors, [me.id]: i }; drawBar(); Chat.runsChanged(v); toast('名前の色を変えました'); }));
      cw.append(b);
    });
    root.append(cw);
    root.append(lab('チームの記録'));
    const rec = h('div', { className: 'tlist2' });
    rec.append(rowB('⟳', '最新にする', () => reload(v.team.id, false)), rowB('⇩', 'チームの記録を書き出す', () => exportTeam(v)));
    root.append(rec);
    if (owner) {
      root.append(lab('管理役だけ'));
      const ow = h('div', { className: 'tlist2' });
      ow.append(rowB('✎', 'チーム名を変える', async () => {
        const inp = h('input', { type: 'text', id: 'tRename', maxLength: 30, value: v.team.name, style: 'width:100%' });
        const ok = await dialog('チーム', 'チーム名を変える', '30文字まで。メンバー全員に見えます。', null, [], inp, '変える');
        if (ok && inp.value.trim()) await act(() => q(sb.rpc('rename_team', { p_team: v.team.id, p_name: inp.value.trim() })), async () => { await loadTeams(); await reload(v.team.id, true); });
      }, v.team.name + ' ›'));
      ow.append(rowB('↻', '招待リンクを作り直す', async () => {
        const ok = await dialog('招待リンク', '招待リンクを作り直しますか？', '今までのリンクとコードは使えなくなります。すでにチームにいる人はそのままです。', null, [], null, '作り直す');
        if (ok) await act(() => q(sb.rpc('regenerate_invite', { p_team: v.team.id })), () => reload(v.team.id, true));
      }));
      const id = 'tImp', inp = h('input', { id, type: 'file', accept: '.json,application/json', hidden: true });
      inp.addEventListener('change', () => { if (inp.files[0]) importTeam(v, inp.files[0]); });
      const lb = h('label', { className: 'trow', htmlFor: id }); lb.append(h('span', { className: 'i' }, '⇧'), h('span', { className: 'tx' }, 'チームのバックアップから戻す'));
      ow.append(lb, inp);
      root.append(ow);
    }
    root.append(lab('そのほか'));
    const dz = h('button', { type: 'button', className: 'tdanger' }); dz.append(h('span', {}, 'チームを抜ける'), h('span', {}, '›')); dz.addEventListener('click', () => leave(v));
    root.append(dz);
    const foot = h('div', { className: 'tlinks' });
    foot.append(btn('ほかのチームを選ぶ', () => go('home'), true), btn('個人の地図に戻る', () => { close(); openPanel(null); }, true));
    root.append(foot);
    if (scr === 'members') requestAnimationFrame(() => $('tMembers') && $('tMembers').scrollIntoView({ block: 'center' }));
  }
  // 画面の切り替え。to が null なら、パネルを閉じて地図に戻る
  function go(to) { if (to === null) { openPanel(null); return; } scr = to; openPanel('team'); render(); }

  // ログインして名前も決まったら：招待リンクから来ていれば参加、端末が空ならアカウントの写しを勧める
  async function afterNamed() {
    if (pendingJoin) { const c = pendingJoin; pendingJoin = null; await askJoin(c); return; }
    if (!data.runs.length) await restoreCopy(true);
  }

  function privacy() {
    const ul = h('ul', { className: 'plain' });
    [
      ['個人の地図', '記録はこの端末の中に保存されます。ログインして「写しを預ける」をオンにしているときだけ、実際に走った道を除いた記録（日付・距離・タイム・心拍・県の形にはめた軌跡・実績）をサーバーに預けます。読めるのは本人だけです。'],
      ['チーム', 'チームに入れた記録、表示名、参加しているチームを保存します。実際に走った道は、記録を入れるときに「見せる」を選んだときだけ入ります（あとから隠せます）。共有ルートも含めて、見られるのはそのチームのメンバーだけです。チームを抜けると、その人の実際に走った道と共有ルートは消えます。'],
      ['自分のルート', '「ルートを作る」で作ったルートや保存したコースは、この端末の中だけに保存します。ルートを作るときは、道のデータを読み込むために、その地図の範囲が OpenStreetMap のサーバーに伝わります。'],
      ['メールアドレス', 'ログインのためだけに保存します。ほかの人には見えません。'],
      ['消し方', '記録は「この記録を消す」、チームの記録は「チームを抜ける」で自分のピースごと消せます。預けた写しは、写しのチェックを外すと消えます。全部まとめて消すときは「アカウントを消す」です。'],
      ['保存先', 'Supabaseというサービスのサーバーです。'],
    ].forEach(([k, t]) => { const li = h('li'); li.append(h('b', {}, k), h('span', {}, t)); ul.append(li); });
    dialog('説明', '保存するデータと消し方', '', null, [], ul);
  }

  async function start() {
    const p = new URLSearchParams(location.search), j = p.get('join');
    if (j) { pendingJoin = j.replace(/[^0-9a-f]/gi, '').slice(0, 12).toLowerCase(); history.replaceState(null, '', location.pathname); }
    $('mTeam').addEventListener('click', () => {
      if (view && !view.tutorial) { close(); openPanel(null); window.scrollTo({ top: 0, behavior: 'smooth' }); toast('個人の地図に戻りました'); return; }   // チームを見ているときは「個人の地図に戻る」
      scr = 'home'; openPanel('team'); render(); if (me) loadTeams().then(render).catch(() => {});
    });
    $('mPrivacy').addEventListener('click', privacy);
    $('tClose').addEventListener('click', () => openPanel(null));
    Chat.bind();
    $('routeAdd').addEventListener('click', addRoute);
    $('rmapClose').addEventListener('click', closeMap);
    addEventListener('keydown', e => { if (e.key === 'Escape' && !$('rmap').hidden) closeMap(); });
    addEventListener('online', () => { drawBar(); flush(); });
    addEventListener('offline', drawBar);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && view) { reload(view.team.id, true); Chat.reload(); } });
    if (sb) { try { const { data: d } = await sb.auth.getSession(); if (d.session) await afterLogin(d.session.user); } catch (e) {} }
    if (pendingJoin) {
      scr = 'join'; openPanel('team'); await render();
      if (me && me.named) { const c = pendingJoin; pendingJoin = null; await askJoin(c); }
    }
  }

  return { shareRoute, saveGpx, trackBtn, routeMap, matchChanged, editWith, start, drawBar, addOptions, addRun, earned, byline, names, can, repLog, setRep, removeRun, moveRun, copyToPersonal, personalChanged, close, render };
})();
