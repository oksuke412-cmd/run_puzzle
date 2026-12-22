// 重い計算（県の判定・形合わせ）を画面とは別のスレッドで行う
importScripts('core.js');
self.onmessage = async (e) => {
  const { cmd, points, prefs, pref } = e.data;
  try {
    if (cmd === 'rank') {
      const result = await Core.rankPrefs(points, prefs, (i, n) => self.postMessage({ type: 'progress', i, n }));
      self.postMessage({ type: 'done', result });
    } else if (cmd === 'fit') {
      self.postMessage({ type: 'done', result: Core.fitToPref(points, pref, false) });
    } else if (cmd === 'match') {
      self.postMessage({ type: 'done', result: Core.matchRate(points, pref) });
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
