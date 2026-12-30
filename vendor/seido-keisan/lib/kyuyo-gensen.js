// ===========================
// 給与から毎月引かれる所得税 — 計算（純粋関数。値は lib/kyuyo-gensen-values.js）
//   getsugaku: 源泉徴収税額表の月額表（甲欄）を引いた額
//   tokurei:   月額表の甲欄を適用する給与等に対する源泉徴収税額の電算機計算の特例で計算した額（月額表と 10 円単位で違うことがある）
// ブラウザでは window.KyuyoGensen、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var V = typeof module !== 'undefined' && module.exports ? require('./kyuyo-gensen-values.js') : root.KyuyoGensenValues;
  var MAX_KYUYO = 99999999, MAX_FUYO = 10;
  var EXAMPLE = { kyuyo: 280000, fuyo: 0 };

  function int(v, max) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    var n = Math.floor(Number(v));
    return n >= 0 && n <= max ? n : null;
  }
  // 給与が空・範囲の外なら null。扶養親族等の数は 0〜10 人（範囲の外は 0）
  function normalizeInput(d) {
    d = d || {};
    return { kyuyo: int(d.kyuyo, MAX_KYUYO), fuyo: int(d.fuyo, MAX_FUYO) || 0 };
  }

  function band(list, x) { for (var i = 0; ; i++) if (x <= list[i][0]) return list[i]; }

  function getsugaku(year, kyuyo, fuyo) {
    var T = V.YEARS[year].getsugaku, n = Math.min(fuyo, 7), tax = 0, i;
    if (kyuyo >= T.over[0].from) {
      for (i = T.over.length - 1; kyuyo < T.over[i].from; i--);
      // 加算する額の 1 円未満は切り捨て（国税通則法 119 条 2 項・同法施行令 40 条 2 項）
      tax = T.over[i].tax[n] + Math.floor((kyuyo - T.over[i].from) * T.over[i].rate / 100000);
    } else if (kyuyo >= T.rows[0][0]) {
      for (i = 0; kyuyo >= T.rows[i][1]; i++);
      tax = T.rows[i][2 + n];
    }
    return Math.max(0, tax - T.extra * (fuyo - n));
  }

  function tokurei(year, kyuyo, fuyo) {
    var T = V.YEARS[year].tokurei, k = band(T.kyuyo, kyuyo);
    var kojo = Math.ceil(kyuyo * k[1] / 100) + k[2];               // 1 円未満切り上げ
    var b = kyuyo - kojo - T.fuyo * fuyo - band(T.kiso, kyuyo)[1];
    if (b <= 0) return 0;
    var z = band(T.zeigaku, b);
    return Math.round((b * z[1] - z[2] * 100000) / 1000000) * 10;  // 10 円未満四捨五入
  }

  function pair(f, d) {
    var before = f(V.BEFORE, d.kyuyo, d.fuyo), after = f(V.AFTER, d.kyuyo, d.fuyo);
    return { before: before, after: after, diff: before - after, year: (before - after) * 12 };   // diff は、減るとき正
  }
  function calc(input) {
    var d = normalizeInput(input);
    if (d.kyuyo === null) return { input: d, empty: true };
    return { input: d, empty: false, getsugaku: pair(getsugaku, d), tokurei: pair(tokurei, d) };
  }

  // --- 図: 横が給与、縦が月の差（月額表） ---
  function xMax(kyuyo) { var x = 1000000; while (x < kyuyo) x *= 2; return x; }
  // 差が変わる所の点。行の中では額が同じなので、行の始まりと終わりの 2 点（階段の線）。74 万円より上は直線なので、区切りだけ
  function points(fuyo, max) {
    var xs = [0, max];
    [V.BEFORE, V.AFTER].forEach(function (y) {
      var T = V.YEARS[y].getsugaku;
      T.rows.forEach(function (r) { xs.push(r[0] - 1, r[0]); });
      T.over.forEach(function (o) { xs.push(o.from - 1, o.from); });
    });
    return xs.filter(function (x, i) { return x <= max && xs.indexOf(x) === i; }).sort(function (a, b) { return a - b; }).map(function (x) {
      return { x: x, y: getsugaku(V.BEFORE, x, fuyo) - getsugaku(V.AFTER, x, fuyo) };
    });
  }

  // --- URL（# の後ろ。サーバーには送られない） ---
  function toHash(d) { d = normalizeInput(d); return '#kyuyo=' + (d.kyuyo === null ? '' : d.kyuyo) + '&fuyo=' + d.fuyo; }
  // 給与が読めない URL は null（例の値で開く）
  function fromHash(h) {
    var o = {};
    String(h || '').replace(/^#/, '').split('&').forEach(function (p) { var i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = p.slice(i + 1); });
    var d = normalizeInput(o);
    return d.kyuyo === null ? null : d;
  }

  var api = { MAX_KYUYO: MAX_KYUYO, MAX_FUYO: MAX_FUYO, EXAMPLE: EXAMPLE, normalizeInput: normalizeInput, getsugaku: getsugaku, tokurei: tokurei, calc: calc, xMax: xMax, points: points, toHash: toHash, fromHash: fromHash };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KyuyoGensen = api;
})(this);
