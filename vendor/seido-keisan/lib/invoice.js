// ===========================
// インボイス 2割特例の後の消費税の比較（画面から切り離した純粋関数）
// 手順は国税庁「２割特例用 確定申告の手引き」の付表6・申告書の欄の順:
//   売上（税込）× 100/110（1円未満切り捨て）→ 課税標準額（1,000円未満切り捨て）× 7.8% ＝ 売上税額
//   控除する税額: 3割特例は（売上税額 − 返還等の税額）× 70%、2割特例は × 80%、簡易課税は × みなし仕入率、
//                 本則課税は 仕入れ（税込）× 7.8/110（割戻し計算）＋ インボイスのない仕入れ × 7.8/110 × 経過措置の割合
//   差引税額 ＝ 売上税額 − 控除する税額 − 返還等の税額（100円未満切り捨て）、地方消費税 ＝ 差引税額 × 22/78（100円未満切り捨て）
// 飲食料品（8%。2027年4月〜2029年3月は 1%）は、税率ごとに同じ手順で税額を出して足す（国税庁の付表の税率の列と同じ）。
//   1% の売上の税額は、3割特例・2割特例・簡易課税では同額を控除する（令和8年法律第102号 4条・7条）。みなし仕入率などを掛けるのは残りの売上税額だけ
//   年の途中で税率が変わる年は、1年分の額を shokuQ1（1〜3月の割合。空欄は 3/12）で分ける
// 新聞の定期購読（8%）は扱わない。DOM や localStorage には触らない。
// ブラウザでは window.Invoice、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var NODE = typeof module !== 'undefined' && module.exports;
  var V = NODE ? require('./invoice-values.js') : root.InvoiceValues;

  var TOOL_ID = 'seido-keisan-invoice';
  var FILE_VERSION = 1;

  function yen(n) { return Number(n).toLocaleString('ja-JP') + '円'; }
  function floor100(x) { return Math.floor(x / 100) * 100; }
  // 税込の支払対価・売上 → 7.8% 分の税額（× 7.8/110、1円未満切り捨て）
  function tax78of110(amount) { return Math.floor(amount * 78 / 1100); }
  // 飲食料品: 税込 → 国の税額（8% は × 6.24/108、1% は × 0.78/101。1円未満切り捨て）。share は経過措置の割合（%）
  function shokuTax(amount, rate, share) {
    return Math.floor(amount * rate.koku[0] * (share === undefined ? 100 : share) / (rate.koku[1] * (100 + rate.pct)));
  }

  // --- 入力の正規化（保存・ファイル読み込み・計算の前に必ず通す） ---
  // 金額は 0 以上の整数。空欄は null（「入れていない」と 0 を分ける）
  function amount(v) {
    if (v === undefined || v === null) return null;
    var s = String(v).replace(/[,，\s円]/g, '');
    if (s === '') return null;
    var n = Math.floor(Number(s));
    if (!isFinite(n)) return null;
    return Math.min(Math.max(0, n), 1e11);
  }
  // 割合（%）。0〜100、小数第1位まで。空欄は null
  function percent(v) {
    if (v === undefined || v === null) return null;
    var s = String(v).replace(/[%％\s]/g, '');
    if (s === '' || !isFinite(Number(s))) return null;
    return Math.min(Math.max(0, Math.round(Number(s) * 10) / 10), 100);
  }
  function pick(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }

  function normalizeInput(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var year = Number(r.year);
    var kubun = Number(r.kubun);
    var d = {
      year: V.years[year] ? year : V.defaultYear,           // 計算する年分
      uriage: amount(r.uriage),                              // 課税売上（税込・10%）
      kubun: kubun >= 1 && kubun <= 6 ? kubun : V.defaultKubun,  // 簡易課税の事業区分
      shiire: amount(r.shiire),                              // インボイスのある課税仕入れ（税込）
      noinv: amount(r.noinv),                                // インボイスのない課税仕入れ（税込）
      noinvLate: amount(r.noinvLate),                        // そのうち 10〜12 月分（令和10年分だけ使う）
      kijun: pick(r.kijun, ['le10m', 'le50m', 'gt50m'], 'le10m'),   // 2年前の課税売上高
      henkan: amount(r.henkan),                              // 売上の返品・値引き（税込。売上から引いていない分）
    };
    // 飲食料品: 入れたものだけを持つ（入れない人の入力と答えの形は変えない）
    ['shokuUri', 'shokuShi', 'shokuNoinv'].forEach(function (k) {   // 売上・インボイスのある仕入れ・インボイスのない仕入れ（税込の1年分）
      var n = amount(r[k]);
      if (n !== null) d[k] = n;
    });
    var q1 = percent(r.shokuQ1);                             // そのうち1〜3月の割合（%）
    if (q1 !== null) d.shokuQ1 = q1;
    return d;
  }

  // その年（1〜12月）の中で、インボイスのない仕入れの控除割合が変わる区切り
  // 戻り値 [{ from, to, pct }]（年の中に収まるように切った期間）
  function keikaSegments(year) {
    var ys = year + '-01-01', ye = year + '-12-31', out = [];
    V.keika.forEach(function (k) {
      if (k.to < ys || k.from > ye) return;
      out.push({ from: k.from < ys ? ys : k.from, to: k.to > ye ? ye : k.to, pct: k.pct });
    });
    return out;   // どの期間にも当たらない年（2031年10月以降）は空 → 控除なし
  }

  // その年（1〜12月）の中で、飲食料品の税率が変わる区切り。戻り値 [{ from, to, pct, koku }]（年の中に収まるように切った期間）
  function shokuSegments(year) {
    var ys = year + '-01-01', ye = year + '-12-31';
    return V.shokuRates.filter(function (k) { return k.to >= ys && k.from <= ye; })
      .map(function (k) { return { from: k.from < ys ? ys : k.from, to: k.to > ye ? ye : k.to, pct: k.pct, koku: k.koku }; });
  }
  var Q1_DEFAULT = 25;   // 1〜3月の割合の既定（12か月のうち3か月）
  // 飲食料品の1年分を、税率の期間に分ける
  function splitShoku(total, segs, q1) {
    if (segs.length === 1) return [{ amount: total, seg: segs[0], rule: '入力した金額' }];
    var a = Math.floor(total * Math.round(q1 * 10) / 1000);
    return [
      { amount: a, seg: segs[0], rule: yen(total) + ' の ' + q1 + '%' },
      { amount: total - a, seg: segs[1], rule: yen(total) + ' の残り' },
    ];
  }
  function segLabel(seg) {
    var from = +seg.from.slice(5, 7), to = +seg.to.slice(5, 7);
    return from === 1 && to === 12 ? seg.pct + '%' : from + '〜' + to + '月・' + seg.pct + '%';
  }
  // 飲食料品の売上 → 税率ごとの { amount, zeinuki, hyojun, tax, seg }
  function shokuSales(parts) {
    return parts.map(function (p) {
      var z = Math.floor(p.amount * 100 / (100 + p.seg.pct));
      var h = Math.floor(z / 1000) * 1000;
      return { amount: p.amount, rule: p.rule, seg: p.seg, zeinuki: z, hyojun: h, tax: Math.floor(h * p.seg.koku[0] / p.seg.koku[1]) };
    });
  }

  // 差引税額（国）→ 納付額（国＋地方）。マイナスは還付の目安（端数処理は 1 円未満切り捨てだけ）
  function finish(uriageTax, kojo, henkanTax) {
    var diff = uriageTax - kojo - henkanTax;
    if (diff >= 0) {
      var koku = floor100(diff);
      var chiho = floor100(koku * V.chihoRate[0] / V.chihoRate[1]);
      return { diff: diff, koku: koku, chiho: chiho, total: koku + chiho, refund: false };
    }
    var kk = diff;   // 控除不足還付税額（マイナス）
    var ch = -Math.floor(-kk * V.chihoRate[0] / V.chihoRate[1]);
    return { diff: diff, koku: kk, chiho: ch, total: kk + ch, refund: true };
  }

  /**
   * 3割特例・簡易課税・本則課税（と参考の2割特例）の納付税額を計算する
   * @returns {object} { ready, missing[], input, base, methods: { sanwari, kani, honsoku, niwari }, best, steps{} }
   */
  function calc(input) {
    var d = normalizeInput(input);
    var Y = V.years[d.year];
    var missing = [];
    if (d.uriage === null && !d.shokuUri) missing.push('uriage');
    var res = { ready: false, missing: missing, input: d, yearLabel: Y.label, kigen: Y.kigen };
    if (missing.length) return res;

    // 1. 売上税額（申告書の ①・②）。10% の分と、飲食料品の税率ごとの分
    var zeinuki = Math.floor((d.uriage || 0) * 100 / 110);
    var hyojun = Math.floor(zeinuki / 1000) * 1000;
    var tax10 = Math.floor(hyojun * V.kokuRate[0] / V.kokuRate[1]);
    var henkanTax = tax78of110(d.henkan || 0);
    var base10 = Math.max(0, tax10 - henkanTax);   // 控除対象仕入税額の計算の基礎となる消費税額（10% の分）
    var rates = shokuSegments(d.year);
    var q1 = d.shokuQ1 === undefined ? Q1_DEFAULT : d.shokuQ1;
    var hasSales = !!d.shokuUri;
    var kihon = uriageOf(hasSales ? shokuSales(splitShoku(d.shokuUri, rates, q1)) : []);
    res.base = { zeinuki: kihon.zeinuki, hyojun: kihon.hyojun, uriageTax: kihon.tax, henkanTax: henkanTax, base: kihon.base };

    // 10% の分に、飲食料品の分（税率ごと）を足した売上。steps は途中の計算の行
    function uriageOf(foods) {
      var u = { zeinuki: zeinuki, hyojun: hyojun, tax: tax10, base: base10, tax8: 0, tax1: 0, steps: [] };
      if (!foods.length || d.uriage) {
        u.steps.push(
          { label: '課税売上（税込）', amount: d.uriage, rule: '入力した金額' },
          { label: '税抜の売上', amount: zeinuki, rule: '× 100/110（1円未満切り捨て）' },
          { label: '課税標準額', amount: hyojun, rule: '1,000円未満切り捨て' },
          { label: '売上税額（国・7.8%）', amount: tax10, rule: '課税標準額 × 7.8%' });
      }
      foods.forEach(function (f) {
        if (!f.amount) return;
        var name = segLabel(f.seg), koku = f.seg.koku[0] * 100 / f.seg.koku[1];
        u.zeinuki += f.zeinuki; u.hyojun += f.hyojun; u.tax += f.tax; u.base += f.tax;
        u[f.seg.pct === 1 ? 'tax1' : 'tax8'] += f.tax;
        u.steps.push(
          { label: '飲食料品の売上（' + name + '、税込）', amount: f.amount, rule: f.rule },
          { label: '飲食料品の課税標準額（' + name + '）', amount: f.hyojun, rule: '× 100/' + (100 + f.seg.pct) + '（1,000円未満切り捨て）' },
          { label: '飲食料品の売上税額（国・' + koku + '%）', amount: f.tax, rule: '課税標準額 × ' + koku + '%' });
      });
      if (henkanTax) u.steps.push({ label: '返品・値引きの税額', amount: henkanTax, rule: yen(d.henkan) + ' × 7.8/110' });
      return u;
    }
    // 控除する税額 ＝ 10%・8% の売上税額 × 割合（税率ごとに1円未満切り捨て）＋ 1% の売上税額と同額
    function kojoOf(u, pct) { return Math.floor(base10 * pct / 100) + Math.floor(u.tax8 * pct / 100) + u.tax1; }
    function kojoRule(u, pct) {
      var name = u.tax1 ? '1%以外の売上税額' : '売上税額';
      return (henkanTax ? '（' + name + ' − 返品・値引きの税額）' : name) + ' × ' + pct + '%' + (u.tax1 ? ' ＋ 1%の売上税額 ' + yen(u.tax1) : '');
    }

    var ok10 = d.kijun === 'le10m', ok50 = d.kijun !== 'gt50m';
    var m = {};
    function tokurei(key, name, pct, available, why, u) {
      var kojo = kojoOf(u, pct);
      m[key] = { key: key, name: name, available: available, why: why, kojo: kojo, r: finish(u.tax, kojo, henkanTax),
        steps: u.steps.concat([{ label: '控除する税額', amount: kojo, rule: kojoRule(u, pct) }]) };
    }

    // 2. 3割特例（令和9年分・令和10年分、基準期間 1,000万円以下）
    tokurei('sanwari', '3割特例', V.sanwariKojo, Y.sanwari && ok10,
      !Y.sanwari ? '令和10年分で終わり' : !ok10 ? '2年前の課税売上高が1,000万円超' : '', kihon);

    // 3. 簡易課税
    var kb = V.kubun[d.kubun - 1];
    var kaniKojo = kojoOf(kihon, kb.rate);
    m.kani = { key: 'kani', name: '簡易課税（' + kb.name.replace(/（.*/, '') + ' ' + kb.rate + '%）', available: ok50,
      why: ok50 ? '' : '2年前の課税売上高が5,000万円超', kojo: kaniKojo, r: finish(kihon.tax, kaniKojo, henkanTax),
      steps: kihon.steps.concat([
        { label: '控除する税額（みなし仕入率 ' + kb.rate + '%）', amount: kaniKojo, rule: kojoRule(kihon, kb.rate) },
      ]) };

    // 4. 本則課税（割戻し計算）
    var segs = keikaSegments(d.year);
    var inv = d.shiire || 0, noinv = d.noinv || 0;
    var invTax = tax78of110(inv);
    var parts = [];
    if (segs.length === 2) {
      var late = Math.min(noinv, d.noinvLate || 0);
      parts.push({ amount: noinv - late, pct: segs[0].pct, seg: segs[0] });
      parts.push({ amount: late, pct: segs[1].pct, seg: segs[1] });
    } else if (segs.length === 1) {
      parts.push({ amount: noinv, pct: segs[0].pct, seg: segs[0] });
    }
    var hSteps = kihon.steps.concat([
      { label: 'インボイスのある仕入れの税額', amount: invTax, rule: yen(inv) + ' × 7.8/110' },
    ]);
    var noinvTax = 0;
    parts.forEach(function (p) {
      var t = Math.floor(p.amount * 78 * p.pct / 110000);
      noinvTax += t;
      if (p.amount || parts.length === 1) {
        hSteps.push({ label: 'インボイスのない仕入れの税額（' + p.seg.from.slice(5).replace('-', '/') + '〜' + p.seg.to.slice(5).replace('-', '/') + ' ' + p.pct + '%）', amount: t, rule: yen(p.amount) + ' × 7.8/110 × ' + p.pct + '%' });
      }
    });
    // 飲食料品の仕入れ（税率ごと。インボイスのない分は、さらに経過措置の割合を掛ける）
    var foodTax = 0;
    function addFood(label, p, share) {
      if (!p.amount) return;
      var t = shokuTax(p.amount, p.seg, share);
      foodTax += t;
      hSteps.push({ label: label + '飲食料品の仕入れの税額（' + segLabel(p.seg) + '）', amount: t,
        rule: yen(p.amount) + ' × ' + p.seg.koku[0] * 100 / p.seg.koku[1] + '/' + (100 + p.seg.pct) + (share === undefined ? '' : ' × ' + share + '%') });
    }
    splitShoku(d.shokuShi || 0, rates, q1).forEach(function (p) { addFood('インボイスのある', p); });
    splitShoku(d.shokuNoinv || 0, rates, q1).forEach(function (p) {
      // 経過措置の割合が年の途中（10月）で変わる年は、10〜12月の分を 3/12 とみる
      var lateFood = segs.length === 2 ? Math.floor(p.amount * 3 / 12) : 0;
      segs.forEach(function (s, i) { addFood('インボイスのない', { amount: i ? lateFood : p.amount - lateFood, seg: p.seg }, s.pct); });
    });
    var hKojo = invTax + noinvTax + foodTax;
    hSteps.push({ label: '控除する税額', amount: hKojo, rule: '上の合計' });
    m.honsoku = { key: 'honsoku', name: '本則課税（一般課税）', available: true, why: '', kojo: hKojo, r: finish(kihon.tax, hKojo, henkanTax), steps: hSteps,
      noinvPct: parts.map(function (p) { return p.pct; }),
      shiireEntered: d.shiire !== null || d.noinv !== null || d.shokuShi !== undefined || d.shokuNoinv !== undefined };

    // 5. 参考: 2割特例（令和8年分まで）
    tokurei('niwari', '2割特例（令和8年分まで）', V.niwariKojo, false, '令和8年分で終わり',
      hasSales ? uriageOf(shokuSales(splitShoku(d.shokuUri, shokuSegments(V.niwariLast), q1))) : kihon);   // 令和8年分の税率（飲食料品は1年を通して 8%）
    m.niwari.reference = true;
    m.niwari.eligible10 = ok10;

    // 6. 差引税額・地方消費税の行を足す
    ['sanwari', 'kani', 'honsoku', 'niwari'].forEach(function (k) {
      var x = m[k], f = x.r;
      if (f.refund) {
        x.steps.push({ label: '控除しきれない税額（還付・国）', amount: -f.koku, rule: '控除する税額 − 売上税額' + (henkanTax ? ' ＋ 返品・値引きの税額' : '') });
        x.steps.push({ label: '還付される地方消費税（目安）', amount: -f.chiho, rule: '× 22/78（1円未満切り捨て）' });
        x.steps.push({ label: '還付の目安（国＋地方）', amount: -f.total, rule: '', cls: 'total' });
      } else {
        x.steps.push({ label: '差引税額（国）', amount: f.koku, rule: '売上税額 − 控除する税額' + (henkanTax ? ' − 返品・値引きの税額' : '') + '（100円未満切り捨て）' });
        x.steps.push({ label: '地方消費税', amount: f.chiho, rule: '差引税額 × 22/78（100円未満切り捨て）' });
        x.steps.push({ label: '納付税額（国＋地方）', amount: f.total, rule: '', cls: 'total' });
      }
    });

    // 7. いちばん少ない方式（使えるものだけ。本則課税は仕入れを入れたときだけ比べる）
    var cand = ['sanwari', 'kani', 'honsoku'].filter(function (k) {
      return m[k].available && (k !== 'honsoku' || m.honsoku.shiireEntered);
    });
    var best = cand.reduce(function (a, k) { return a === null || m[k].r.total < m[a].r.total ? k : a; }, null);
    res.ready = true;
    res.methods = m;
    res.best = best;
    res.ties = best ? cand.filter(function (k) { return k !== best && m[k].r.total === m[best].r.total; }) : [];
    res.segments = segs;
    return res;
  }

  // 簡易課税の届出の期限（その年分から簡易課税にするとき）
  //   前の年分を 2割特例・3割特例で申告した → その年分の確定申告期限まで（28年改正法附則51条の2第6項・51条の3）
  //   それ以外 → 前の年の 12月31日まで（消法37条1項）
  function kaniDeadline(year) {
    var y = V.years[year];
    return { tokurei: y.kigen, normal: (year - 1) + '-12-31' };
  }

  // 飲食料品を売る人が、その年分から簡易課税をやめる届出の期限（令和9年分だけ。ほかの年は null）
  function shokuYameDeadline(year) { return V.shokuYame[year] || null; }

  // --- ファイルへの書き出し・読み込み（D31） ---
  function toExportFile(data, now) {
    return { tool: TOOL_ID, version: FILE_VERSION, exportedAt: (now || new Date()).toISOString(), data: normalizeInput(data) };
  }
  function fromExportFile(obj) {
    if (!obj || typeof obj !== 'object') return { ok: false, message: 'ファイルの形式が違います（JSON ではありません）。' };
    if (obj.tool !== TOOL_ID) return { ok: false, message: 'このツール（2割特例の後の消費税の比較）で書き出したファイルではありません。' };
    if (typeof obj.version !== 'number' || obj.version > FILE_VERSION) return { ok: false, message: '新しいバージョンのファイルのため読み込めません。ページを再読み込みしてからお試しください。' };
    if (!obj.data || typeof obj.data !== 'object') return { ok: false, message: 'ファイルに入力内容がありません。' };
    return { ok: true, data: normalizeInput(obj.data), exportedAt: obj.exportedAt };
  }

  var api = {
    TOOL_ID: TOOL_ID, FILE_VERSION: FILE_VERSION,
    calc: calc, normalizeInput: normalizeInput, keikaSegments: keikaSegments, kaniDeadline: kaniDeadline,
    shokuSegments: shokuSegments, shokuYameDeadline: shokuYameDeadline, SHOKU_Q1_DEFAULT: Q1_DEFAULT,
    finish: finish, tax78of110: tax78of110,
    toExportFile: toExportFile, fromExportFile: fromExportFile,
  };
  if (NODE) module.exports = api;
  else root.Invoice = api;
})(this);
