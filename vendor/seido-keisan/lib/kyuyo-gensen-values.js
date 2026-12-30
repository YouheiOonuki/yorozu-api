// ===========================
// 給与から毎月引かれる所得税（令和8年分と令和9年分の源泉徴収税額表） — 出典・確認日と、電算機計算の特例の別表
// 月額表の甲欄の額は、Excel から取り出した lib/getsugaku-2026.js・lib/getsugaku-2027.js にある
// 毎年 8 月末ごろ国税庁が翌年分の税額表を出したら、tools/extract-getsugaku.py で年を足し、下の BEFORE・AFTER と別表を替える
// ブラウザでは window.KyuyoGensenValues、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var CHECKED = '2026-12-27';   // 下の出典を最後に原文で確かめた日
  var BASE = 'https://www.nta.go.jp/publication/pamph/gensen/';
  var INF = Infinity;

  // 別表は [この額以下, …]。別表第一: [A, 率（%）, 足す額]。別表第三: [A, 基礎控除の額]。別表第四: [B, 率（1/100,000）, 引く額]
  var ZEIGAKU = [[162500, 5105, 0], [275000, 10210, 8296], [579166, 20420, 36374], [750000, 23483, 54113], [1500000, 33693, 130688], [3333333, 40840, 237893], [INF, 45945, 408061]];

  var YEARS = {
    2026: {
      label: '令和8年分', index: BASE + 'zeigakuhyo2026/01.htm', tokureiPdf: BASE + 'zeigakuhyo2026/data/18.pdf',
      tokurei: {
        kyuyo: [[158333, 0, 54167], [299999, 30, 6667], [549999, 20, 36667], [708330, 10, 91667], [INF, 0, 162500]],
        fuyo: 31667,
        kiso: [[2120833, 48334], [2162499, 40000], [2204166, 26667], [2245833, 13334], [INF, 0]],
        zeigaku: ZEIGAKU,
      },
    },
    2027: {
      label: '令和9年分', index: BASE + 'zeigakuhyo2027/01.htm', tokureiPdf: BASE + 'zeigakuhyo2027/data/18.pdf',
      tokurei: {
        kyuyo: [[169444, 0, 57500], [299999, 30, 6667], [549999, 20, 36667], [708330, 10, 91667], [INF, 0, 162500]],
        fuyo: 31667,
        kiso: [[2120833, 51667], [2162499, 40000], [2204166, 26667], [2245833, 13334], [INF, 0]],
        zeigaku: ZEIGAKU,
      },
    },
  };

  var V = {
    CHECKED: CHECKED,
    BEFORE: 2026,                 // 12 月までに支払う給与の表
    AFTER: 2027,                  // 1 月 1 日以後に支払う給与の表
    YEARS: YEARS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    YEARS[2026].getsugaku = require('./getsugaku-2026.js');
    YEARS[2027].getsugaku = require('./getsugaku-2027.js');
    module.exports = V;
  } else {
    YEARS[2026].getsugaku = root.Getsugaku[2026];
    YEARS[2027].getsugaku = root.Getsugaku[2027];
    root.KyuyoGensenValues = V;
  }
})(this);
