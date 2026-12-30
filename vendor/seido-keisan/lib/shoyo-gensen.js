// ===========================
// 給与と賞与から引かれる所得税（源泉徴収。扶養控除等申告書を出している人の甲欄）
//   kyuyo: 毎月の給与。月額表を引いた額（lib/kyuyo-gensen.js の getsugaku。電算機計算の特例は使わない）
//   shoyo: 賞与。「賞与に対する源泉徴収税額の算出率の表」の率を掛けた額
// 毎年 8 月末ごろ国税庁が翌年分の税額表を出したら、RITSU に年を足す
// ブラウザでは window.ShoyoGensen、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var G = typeof module !== 'undefined' && module.exports ? require('./kyuyo-gensen.js') : root.KyuyoGensen;
  var CHECKED = '2026-12-30';   // 下の出典と、同じ年の月額表を最後に原文で確かめた日

  // ritsu: 賞与の金額に乗ずべき率（1/100,000）。from: 扶養親族等 0 人〜7 人以上の、率ごとの「前月の社会保険料等控除後の給与等の金額」の「以上」（千円）
  var RITSU = {
    2027: {
      url: 'https://www.nta.go.jp/publication/pamph/gensen/zeigakuhyo2027/data/15-16.pdf',   // 令和9年分。令和8年4月30日財務省告示第127号別表第三
      ritsu: [0, 2042, 4084, 6126, 8168, 10210, 12252, 14294, 16336, 18378, 20420, 22462, 24504, 26546, 28588, 30630, 32672, 35735, 38798, 41861, 45945],
      from: [
        [0, 87, 100, 263, 313, 346, 375, 405, 436, 520, 607, 686, 717, 755, 797, 857, 925, 1321, 1521, 2621, 3495],
        [0, 112, 253, 292, 349, 376, 404, 432, 466, 520, 622, 707, 742, 781, 824, 885, 956, 1345, 1526, 2645, 3527],
        [0, 147, 279, 325, 380, 402, 429, 460, 495, 528, 637, 730, 766, 807, 851, 913, 986, 1369, 1526, 2669, 3559],
        [0, 185, 300, 357, 408, 427, 454, 487, 519, 553, 653, 753, 791, 832, 878, 941, 1016, 1394, 1538, 2693, 3590],
        [0, 222, 300, 390, 434, 455, 480, 511, 542, 580, 668, 777, 816, 858, 906, 969, 1047, 1418, 1555, 2716, 3622],
        [0, 255, 308, 415, 460, 482, 505, 533, 567, 607, 683, 800, 840, 884, 933, 997, 1077, 1443, 1555, 2740, 3654],
        [0, 287, 347, 440, 486, 508, 530, 555, 592, 633, 698, 824, 865, 910, 960, 1025, 1108, 1467, 1555, 2764, 3685],
        [0, 320, 387, 466, 510, 532, 555, 580, 617, 660, 710, 847, 889, 936, 988, 1054, 1138, 1491, 1583, 2788, 3717],
      ],
    },
  };

  /**
   * 賞与から引かれる所得税
   * @param {number} net 賞与 − その社会保険料等
   * @param {number} prev 前月の給与 − その社会保険料等（前月の給与が無ければ 0）
   * @param {number} fuyo 扶養親族等の数
   */
  function shoyo(year, net, prev, fuyo) {
    if (net <= 0) return 0;
    prev = Math.max(0, prev);
    // 前月の給与が無いか、賞与がその 10 倍を超えるときは、賞与の 6 分の 1 を月額表で引いて 6 倍する（表の備考 4、所得税法 186 条。計算の期間は 6 か月まで）
    if (net > prev * 10) return (kyuyo(year, Math.floor(net / 6) + prev, fuyo) - kyuyo(year, prev, fuyo)) * 6;
    var T = RITSU[year], from = T.from[Math.min(fuyo, 7)], i = from.length - 1;
    while (prev < from[i] * 1000) i--;
    return Math.floor(net * T.ritsu[i] / 100000);   // 1 円未満切り捨て
  }

  function kyuyo(year, net, fuyo) { return G.getsugaku(year, Math.max(0, net), fuyo); }

  var api = { CHECKED: CHECKED, RITSU: RITSU, kyuyo: kyuyo, shoyo: shoyo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShoyoGensen = api;
})(this);
