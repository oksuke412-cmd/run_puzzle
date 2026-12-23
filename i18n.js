// 言語の切り替え（日本語・英語）。
// 画面の文字は日本語で書いてあり、英語のときは、画面に出た文字を辞書（lang_en.js）で置き換える。
// 辞書にない文字はそのまま日本語で出る。人が入力した名前やチャットは訳さない（data-notr の中）。
(() => {
  const KEY = 'prefpuzzle.lang';
  const LANGS = [['ja', '🇯🇵', '日本語'], ['en', '🇺🇸', 'English']];
  let lang = 'ja';
  try { lang = localStorage.getItem(KEY) || ((navigator.language || 'ja').toLowerCase().startsWith('ja') ? 'ja' : 'en'); } catch (e) {}
  if (!LANGS.some(l => l[0] === lang)) lang = 'ja';
  const JP = /[\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e\u3000-\u303f★]/;
  let exact = new Map(), pats = [];
  function load(dict) {
    exact = new Map(Object.entries(dict.exact || {}));
    pats = (dict.pat || []).map(([k, v]) => {
      const src = '^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\d)\\?\}|\{(\d)\}/g, '(.+?)') + '$';
      return [new RegExp(src, 's'), v, (k.match(/\{\d\}/g) || []).map(x => +x[1]), k.replace(/\{\d\}/g, '').length];
    }).sort((a, b) => b[3] - a[3]);   // 決まった文字の多い（くわしい）型から試す
  }
  function core(t) {
    if (exact.has(t)) return exact.get(t);
    for (const [re, out, order] of pats) {
      const m = re.exec(t); if (!m) continue;
      const vals = {}; order.forEach((n, i) => { vals[n] = m[i + 1]; });
      return out.replace(/\{(\d)\}/g, (_, n) => tr(vals[n] == null ? '' : vals[n]));
    }
    // 全角スペースで区切った文は、区切りごとに訳す
    if (t.includes('\u3000')) { const parts = t.split('\u3000'); if (parts.length > 1) return parts.map(p => tr(p)).join('  '); }
    return null;
  }
  function tr(s) {
    if (lang === 'ja' || s == null) return s;
    s = String(s); if (!JP.test(s)) return s;
    const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0], t = s.trim();
    const r = core(t);
    return r == null ? s : lead + r + tail;
  }
  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const skip = n => { for (let e = n.nodeType === 1 ? n : n.parentElement; e; e = e.parentElement) { if (e.tagName === 'SCRIPT' || e.tagName === 'STYLE' || e.hasAttribute('data-notr')) return true; } return false; };
  function walk(root) {
    if (root.nodeType === 3) { if (!skip(root)) { const v = tr(root.nodeValue); if (v !== root.nodeValue) root.nodeValue = v; } return; }
    if (root.nodeType !== 1 || skip(root)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: n => (n.nodeType === 1 && (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.hasAttribute('data-notr'))) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const els = [root]; let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) { const v = tr(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; } else els.push(n); }
    for (const e of els) for (const a of ATTRS) { const v = e.getAttribute && e.getAttribute(a); if (v && JP.test(v)) { const t = tr(v); if (t !== v) e.setAttribute(a, t); } }
  }
  function start() {
    if (lang === 'ja') return;
    document.documentElement.lang = lang;
    document.title = tr(document.title);
    walk(document.body);
    new MutationObserver(ms => {
      for (const m of ms) {
        if (m.type === 'characterData') { if (!skip(m.target)) { const v = tr(m.target.nodeValue); if (v !== m.target.nodeValue) m.target.nodeValue = v; } }
        else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName); if (v && JP.test(v) && !skip(m.target)) { const t = tr(v); if (t !== v) m.target.setAttribute(m.attributeName, t); } }
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  // 言語を選ぶ画面
  function picker() {
    const box = document.createElement('div'); box.className = 'langs';
    for (const [code, flag, name] of LANGS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = code === lang ? 'on' : 'sub';
      b.setAttribute('data-notr', ''); b.textContent = `${flag}  ${name}`;
      b.addEventListener('click', () => { try { localStorage.setItem(KEY, code); } catch (e) {} location.reload(); });
      box.append(b);
    }
    return box;
  }
  window.I18N = { get lang() { return lang; }, tr, load, start, picker, LANGS };
  window.tr = tr;
})();
