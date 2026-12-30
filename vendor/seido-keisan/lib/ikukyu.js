// ===========================
// 育休・産休の給付の計算（画面から切り離した純粋関数）
// 会社員（健康保険・厚生年金・雇用保険に入っている人）本人の、次の目安を出す:
//   出産手当金（健康保険法 102条・99条2項）、出産育児一時金（同 101条・施行令 36条）、
//   出生時育児休業給付金（雇用保険法 61条の8）、育児休業給付金（61条の7）、
//   出生後休業支援給付金（61条の10）、育児時短就業給付金（61条の12）、
//   産休・育休中の社会保険料の免除（健康保険法 159条・159条の3、厚生年金保険法 81条の2・81条の2の2）
// 値は lib/ikukyu-values.js にだけ置く。日付は 'YYYY-MM-DD' の文字列で受け取り、中では「1970-01-01 からの日数」で数える
// ブラウザでは window.Ikukyu、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var isNode = typeof module !== 'undefined' && module.exports;
  var IV = isNode ? require('./ikukyu-values.js') : root.IkukyuValues;

  var TOOL_ID = 'seido-keisan-ikukyu';
  var FILE_VERSION = 1;
  var DAY = 86400000;

  function yen(n) { return Math.round(Number(n)).toLocaleString('ja-JP') + '円'; }

  // --- 日付（UTC の日数で数える。タイムゾーンで 1 日ずれないように） ---
  function parseDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d);
    var back = new Date(t);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
    if (y < 2000 || y > 2100) return null;
    return Math.round(t / DAY);
  }
  function parts(n) { var d = new Date(n * DAY); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(n) { var p = parts(n); return p.y + '-' + pad(p.m) + '-' + pad(p.d); }
  function jp(n) { var p = parts(n); return p.y + '年' + p.m + '月' + p.d + '日'; }
  function monthIndex(n) { var p = parts(n); return p.y * 12 + (p.m - 1); }
  function monthLabel(mi) { return Math.floor(mi / 12) + '年' + (mi % 12 + 1) + '月'; }
  function monthKey(mi) { return Math.floor(mi / 12) + '-' + pad(mi % 12 + 1); }
  function dayOf(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / DAY); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  // 開始日から k か月後の応当日（その日がない月は月末。雇用保険法 61条の7 第5項）
  function ouDate(start, k) {
    var p = parts(start);
    var mm = p.m - 1 + k;
    var y = p.y + Math.floor(mm / 12), m = (mm % 12 + 12) % 12 + 1;
    return dayOf(y, m, Math.min(p.d, daysInMonth(y, m)));
  }
  // 1 歳の誕生日（2月29日生まれは翌年の3月1日。「1歳に達する日」はその前日＝2月28日）
  function firstBirthday(birth) { var p = parts(birth); return dayOf(p.y + 1, p.m, p.d); }
  // k か月に達する日（応当日の前日。応当する日がない月は、その月の末日。民法143条2項）
  function reachDay(birth, k) {
    var p = parts(birth), mm = p.m - 1 + k, y = p.y + Math.floor(mm / 12), m = mm % 12 + 1, last = daysInMonth(y, m);
    return p.d > last ? dayOf(y, m, last) : dayOf(y, m, p.d) - 1;
  }
  function overlap(a1, a2, b1, b2) { var s = Math.max(a1, b1), e = Math.min(a2, b2); return e >= s ? e - s + 1 : 0; }

  // --- 端数 ---
  // 99条2項: 30分の1の額は 5円未満切り捨て・5円以上切り上げ（10円単位）、2/3 は 50銭未満切り捨て・50銭以上切り上げ
  function roundTo10(x) { return Math.floor(x / 10 + 0.5 + 1e-9) * 10; }
  function roundYen(x) { return Math.floor(x + 0.5 + 1e-9); }
  // 給与から引く保険料の被保険者負担分: 50銭以下切り捨て、50銭を超えたら切り上げ（保険料額表の注）
  function premiumRound(x) { var f = Math.floor(x + 1e-9); return x - f > 0.5 + 1e-9 ? f + 1 : f; }
  // 割合（百分率）を整数で掛けて切り捨て（小数の誤差で 1 円ずれないように）
  function pctFloor(amount, pct) { return Math.floor(amount * pct / 100 + 1e-9); }

  // --- 標準報酬月額（健康保険）: 報酬月額から等級の額を引く ---
  function hyojunFromSalary(salary) {
    var s = Math.max(0, Math.floor(Number(salary) || 0));
    var t = IV.hoken.hyojunKenpo;
    for (var i = 0; i < t.length; i++) if (s < t[i][0]) return t[i][1];
    return t[t.length - 1][1];
  }
  // 厚生年金の標準報酬月額。上限は月分（mi）で決まる
  function hyojunKounen(hyojun, mi) {
    var key = monthKey(mi), max;
    IV.hoken.kounenMax.forEach(function (x) { if (key >= x[0]) max = x[1]; });
    return Math.min(max, Math.max(IV.hoken.kounenMin, hyojun));
  }

  // --- 12 か月に満たないときに比べる全被保険者の平均（支給開始日 'YYYY-MM-DD' で選ぶ。省略は今の額） ---
  function under12Amount(start) {
    var k = IV.kenpo;
    return start && start <= k.under12Before.to ? k.under12Before.amount : k.under12.amount;
  }

  // --- 出産手当金・傷病手当金の 1 日あたりの額（99条2項。102条2項で準用） ---
  function teateDaily(avg, under12, start) {
    var k = IV.kenpo, cap = under12Amount(start);
    var base = under12 ? Math.min(avg, cap) : avg;
    var per30 = roundTo10(base / 30);
    var daily = roundYen(per30 * k.rate[0] / k.rate[1]);
    return {
      base: base, per30: per30, daily: daily,
      rule: (under12 && avg > cap ? '加入12か月未満のため ' + yen(cap) + '（協会けんぽの全被保険者の平均）を使う。' : '') +
        yen(base) + ' ÷ 30 ＝ ' + yen(per30) + '（10円未満四捨五入）× 2/3 ＝ ' + yen(daily) + '（1円未満四捨五入）',
    };
  }

  // --- 出産手当金の期間（102条1項） ---
  // 出産の日（予定日より遅れたときは予定日）以前 42 日（多胎 98 日）から、出産の日の翌日以後 56 日目まで。出産日は産前に入る
  function teatePeriod(due, birth, multi) {
    var k = IV.kenpo;
    var base = birth <= due ? birth : due;
    var start = base - (multi ? k.sanzenTatai : k.sanzen) + 1;
    var end = birth + k.sango;
    var late = Math.max(0, birth - due);
    return { start: start, end: end, days: end - start + 1, sanzen: birth - start + 1, sango: k.sango, late: late };
  }

  // --- 休業開始時賃金日額（雇用保険法 17条。6か月の賃金 ÷ 180、1円未満切り捨て。上限・下限あり） ---
  // その日の限度額。until は次の改定の前の日。表より前の日は、いちばん古い額（old: true）
  function capsOn(day) {
    var c = IV.koyo.caps, i = c.length - 1;
    while (i > 0 && day < parseDate(c[i].from)) i--;
    return {
      max: c[i].max, min: c[i].min, jitanLimit: c[i].jitanLimit, jitanMin: c[i].jitanMin,
      until: i < c.length - 1 ? parseDate(c[i + 1].from) - 1 : parseDate(IV.koyo.validTo), old: day < parseDate(c[i].from),
    };
  }
  // day: 上限・下限を見る日。省くと、いちばん新しい額
  function wageDaily(wage6, day) {
    var c = capsOn(day === undefined ? parseDate(IV.koyo.validTo) : day);
    var raw = Math.floor(Math.max(0, Number(wage6) || 0) / IV.koyo.wageDivisor);
    return { raw: raw, daily: Math.min(c.max, Math.max(c.min, raw)), capped: raw > c.max ? 'max' : raw < c.min ? 'min' : '', max: c.max, min: c.min, until: c.until, old: c.old };
  }

  // --- 育児休業給付金の支給単位期間（61条の7 第5・6項） ---
  // start〜end（どちらも含む）を 1 か月ごとに区切る。終了日を含む期間は実際の日数、それ以外は 30 日。
  // 180日目が途中に来る期間は、残りの日（50%）を翌月の応当日の前日までの実際の日数で数える（業務取扱要領 59574 イ）
  // daily: 賃金日額。期間の初日を受けて日額を返す関数でもよい（8月1日の改定は、その日以後に始まる期間から。業務取扱要領 59501－59800）
  // usedDays: それまでに 67% で支給された日数（出生時育児休業給付金の日数を通算する）
  function ikukyuPeriods(start, end, daily, usedDays) {
    var k = IV.koyo;
    var out = [], cum = usedDays || 0;
    for (var i = 0; i < 40; i++) {
      var ps = ouDate(start, i);
      if (ps > end) break;
      var next = ouDate(start, i + 1);
      var last = next - 1 >= end;
      var pe = last ? end : next - 1;
      var left = Math.max(0, k.highDays - cum);   // 67% の残りの日数
      var days = last ? pe - ps + 1 : left > 0 && left < k.unitDays ? Math.max(left, pe - ps + 1) : k.unitDays;
      var d67 = Math.min(days, left);
      var d50 = days - d67;
      var dy = typeof daily === 'function' ? daily(ps) : daily;
      var amount = Math.floor((dy * d67 * k.rateHigh + dy * d50 * k.rateLow) / 100 + 1e-9);
      out.push({ no: i + 1, start: ps, end: pe, days: days, d67: d67, d50: d50, daily: dy, amount: amount, cumBefore: cum });
      cum += days;
    }
    return out;
  }

  // --- 育児時短就業給付金（61条の12 第6項・第8項。厚労省リーフレットの支給率の式） ---
  // baseMonthly: 育児時短就業開始時賃金月額（賃金日額 × 30。上限・下限あり）、wage: その月に支払われた賃金
  // day: 限度額を見る日（支給対象月の初日）。省くと、いちばん新しい額
  function jitanAmount(baseMonthly, wage, day) {
    var j = IV.koyo.jitan, c = capsOn(day === undefined ? parseDate(IV.koyo.validTo) : day), limit = c.jitanLimit, minPay = c.jitanMin;
    var w = Math.max(0, Math.floor(Number(wage) || 0));
    if (!w || !baseMonthly) return { amount: 0, pct: 0, reason: '時短後の月給を入れると計算します。' };
    if (w >= baseMonthly) return { amount: 0, pct: 0, reason: '時短後の賃金が時短前の賃金月額（' + yen(baseMonthly) + '）以上のため、支給されません。' };
    if (w >= limit) return { amount: 0, pct: 0, reason: '時短後の賃金が支給限度額（' + yen(limit) + '）以上のため、支給されません。' };
    var pct100, rule;   // 支給率 × 100（整数。例 6.43% → 643）
    if (w * 100 <= baseMonthly * j.band) {
      pct100 = j.rate * 100;
      rule = '時短前の賃金月額の90%以下なので、賃金 × 10%';
    } else {
      var x = Math.round(w / baseMonthly * 10000) / 100;           // 賃金率（小数第3位を四捨五入）
      pct100 = Math.round((9000 / x - 90) * 100);                   // 支給率（同）
      rule = '賃金率 ' + x.toFixed(2) + '%（90%超〜100%未満）なので、支給率 ＝ 9,000 ÷ ' + x.toFixed(2) + ' − 90 ＝ ' + (pct100 / 100).toFixed(2) + '%';
    }
    var amount = Math.floor(w * pct100 / 10000 + 1e-9);
    if (w + amount > limit) { amount = limit - w; rule += '。賃金との合計が支給限度額 ' + yen(limit) + ' を超えるので、限度額 − 賃金'; }
    if (amount <= minPay) return { amount: 0, pct: pct100 / 100, reason: '計算した額が最低限度額（' + yen(minPay) + '）以下のため、支給されません。', rule: rule };
    return { amount: amount, pct: pct100 / 100, rule: rule, reason: '' };
  }

  // --- 社会保険料が免除になる月（健康保険法 159条・159条の3、厚生年金保険法 81条の2・81条の2の2） ---
  // segments: [{ s, e, iku: 育児休業等か }]。1 つとみなすのは、連続する育児休業等どうしだけ（健保法159条2項・厚年法81条の2第3項）。産前産後休業は別の免除（159条の3）なので、つなげない
  // 間が土日・祝日だけの 2 つの育児休業等も、間に働いた日が無ければ 1 つとみなす（健保則135条5項）。worked: 間に働いた時（1 つとみなさない）
  function mergeLeaves(segments, worked) {
    var segs = segments.filter(function (x) { return x && x.e >= x.s; }).slice().sort(function (a, b) { return a.s - b.s; });
    var merged = [];
    segs.forEach(function (x) {
      var last = merged[merged.length - 1];
      if (last && last.iku && x.iku && (x.s <= last.e + 1 || (!worked && allOff(last.e + 1, x.s - 1)))) last.e = Math.max(last.e, x.e);
      else merged.push({ s: x.s, e: x.e, iku: x.iku });
    });
    return merged;
  }
  function exemptMonths(segments, worked) {
    var months = {}, within = {};
    mergeLeaves(segments, worked).forEach(function (x) {
      var m1 = monthIndex(x.s), m2 = monthIndex(x.e + 1);
      if (m1 !== m2) { for (var m = m1; m < m2; m++) months[m] = 'end'; }
      else if (x.iku) within[m1] = (within[m1] || 0) + x.e - x.s + 1;   // 同じ月の中で始まって終わる育休の日数は、2 回以上なら合わせる（健保則135条4項ただし書）
    });
    // 同じ月の中で 14 日以上（令和4年10月から。159条1項2号）
    Object.keys(within).forEach(function (m) { if (within[m] >= 14 && !months[m]) months[m] = '14'; });
    return months;
  }
  // s〜e の日が全部、土日か祝日か。祝日の表（lib/holidays-values.js）の年の外は、土日だけを見る
  function allOff(s, e) {
    var H = (isNode ? require('./holidays-values.js') : root.HolidaysValues).HOLIDAYS;
    for (var n = s; n <= e; n++) {
      var w = (n + 4) % 7;   // 1970-01-01 は木曜。0 が日曜
      if (w !== 0 && w !== 6 && !H[fmt(n)]) return false;
    }
    return true;
  }
  // 続いている月をまとめる: [{ mi }] → [[始め, 終わり], …]
  function monthRanges(list) {
    return list.reduce(function (a, x) {
      var last = a[a.length - 1];
      if (last && x.mi === last[1] + 1) last[1] = x.mi; else a.push([x.mi, x.mi]);
      return a;
    }, []);
  }

  function monthlyPremium(hyojun, mi, input) {
    var h = IV.hoken;
    var rate = input.pref === 'custom' ? input.customRate : (h.kyokai[input.pref] || h.kyokai.tokyo)[1];
    var shien = monthKey(mi) >= h.shienFrom ? h.shienRate : 0;
    var kaigo = input.over40 ? h.kaigoRate : 0;
    var kenpo = premiumRound(hyojun * (rate + kaigo) / 100 / 2);
    var sh = premiumRound(hyojun * shien / 100 / 2);
    var nen = premiumRound(hyojunKounen(hyojun, mi) * h.kounenRate / 100 / 2);
    return { kenpo: kenpo, shien: sh, kounen: nen, total: kenpo + sh + nen, rate: rate, kaigo: kaigo, shienRate: shien };
  }

  // --- 入力の正規化（保存・ファイル読み込み・計算の前に必ず通す） ---
  function num(v, max) {
    var n = Math.floor(Number(String(v === undefined || v === null ? '' : v).replace(/[,，\s円]/g, '')));
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(n, max || 1e9);
  }
  function dateStr(v) { var n = parseDate(v); return n === null ? '' : fmt(n); }
  function pick(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
  function rate(v, def) {
    var t = String(v === undefined || v === null ? '' : v).replace(/[%％\s]/g, '');
    var n = Number(t);
    if (t === '' || !isFinite(n) || n < 0) return def;
    return Math.min(Math.round(n * 1000) / 1000, 20);
  }
  var PREFS = Object.keys(IV.hoken.kyokai);
  var SPOUSE = ['leave14', 'notEmployee', 'none', 'noLeave'];

  function normalizeInput(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var pa = r.papa || {}, ji = r.jitan || {};
    return {
      role: pick(r.role, ['mother', 'father'], 'mother'),
      salary: num(r.salary, 10000000),
      hyojun: num(r.hyojun, 10000000),
      wage6: num(r.wage6, 60000000),
      under12: !!r.under12,
      dueDate: dateStr(r.dueDate),
      birthDate: dateStr(r.birthDate),
      babies: pick(Number(r.babies), [1, 2, 3], 1),
      sanka: r.sanka === undefined ? true : !!r.sanka,
      leaveStart: dateStr(r.leaveStart),
      leaveEnd: dateStr(r.leaveEnd),
      papa: { use: !!pa.use, only: !!pa.only, start: dateStr(pa.start), end: dateStr(pa.end) },   // only: 続けて育休を取らない
      spouse: pick(r.spouse, SPOUSE, 'leave14'),
      pref: pick(r.pref, PREFS.concat(['custom']), 'tokyo'),
      customRate: rate(r.customRate, 10),
      over40: !!r.over40,
      juminzei: num(r.juminzei, 1000000),
      tedori: num(r.tedori, 10000000),
      nenshu: num(r.nenshu, 100000000),   // 前の年の年収（住民税の見立て。lib/ikukyu-jumin.js が使う）
      jitan: { use: !!ji.use, salary: num(ji.salary, 10000000) },
    };
  }

  /**
   * 本体
   * @param {object} raw 入力（normalizeInput を通す）
   * @param {object} [opt] { extend: true } は、1歳を過ぎた育休を、保育所に入れないときなどの延長（雇用保険法61条の7第1項）として計算する。
   *   1歳6か月・2歳に達する日の前日まで給付を出し、2歳を過ぎた育休は、給付も保険料の免除も2歳に達する日で止める。無ければ、給付は1歳まで
   */
  function calc(raw, opt) {
    var extend = !!opt && opt.extend === true;
    var d = normalizeInput(raw);
    var k = IV.koyo, kp = IV.kenpo;
    var res = { ok: false, input: d, messages: [], notes: [], steps: [] };
    var due = parseDate(d.dueDate);
    if (due === null) { res.need = 'due'; return res; }
    if (!d.salary && !d.hyojun && !d.wage6) { res.need = 'salary'; return res; }
    var birth = parseDate(d.birthDate);
    var born = birth !== null;
    if (!born) birth = due;
    var early = Math.min(birth, due), late = Math.max(birth, due);
    var mother = d.role === 'mother';
    var multi = d.babies > 1;
    res.ok = true;
    res.due = due; res.birth = birth; res.born = born; res.mother = mother;

    // 標準報酬月額と休業開始時賃金日額
    var hyojun = d.hyojun ? hyojunFromSalary(d.hyojun) : hyojunFromSalary(d.salary);
    var hyojunRule = d.hyojun ? '入力した標準報酬月額' : '月給 ' + yen(d.salary) + ' を健康保険の等級表に当てはめた額';
    var wage6 = d.wage6 || (d.salary || d.hyojun) * 6;
    res.hyojun = hyojun;
    res.wage6 = wage6;
    res.steps.push({ label: '標準報酬月額（健康保険）', amount: hyojun, rule: hyojunRule + '（協会けんぽの保険料額表）' });
    res.steps.push({ label: '休業開始前6か月の賃金', amount: wage6, rule: d.wage6 ? '入力した額（賞与を除く）' : (d.salary ? '月給' : '標準報酬月額') + ' × 6（賞与を除く）' });
    var wageStep = { label: '休業開始時賃金日額' };
    res.steps.push(wageStep);

    var bday1 = firstBirthday(birth);
    var tatsu = bday1 - 1;          // 1歳に達する日（誕生日の前日）
    var payLimit = bday1 - 2;       // 給付は「1歳に達する日の前日」＝誕生日の前々日まで
    res.bday1 = bday1; res.payLimit = payLimit;

    if (extend) { res.extend = true; res.reach18 = reachDay(birth, 18); res.reach24 = reachDay(birth, 24); }

    // 出産手当金・産前産後休業（本人が出産する場合だけ）
    var segments = [];
    var leaveStart, leaveEnd;
    if (mother) {
      var tp = teatePeriod(due, birth, multi);
      var td = teateDaily(hyojun, d.under12);
      res.teate = { period: tp, daily: td, total: td.daily * tp.days };
      res.steps.push({ label: '出産手当金の1日あたり', amount: td.daily, rule: td.rule + '（健康保険法99条2項・102条）' });
      res.steps.push({
        label: '出産手当金の日数', amount: null, days: tp.days,
        rule: jp(tp.start) + '〜' + jp(tp.end) + '：産前 ' + (multi ? kp.sanzenTatai : kp.sanzen) + '日' + (tp.late ? '＋予定日より遅れた ' + tp.late + '日' : '') + '＋産後 ' + tp.sango + '日＝' + tp.days + '日',
      });
      res.steps.push({ label: '出産手当金', amount: res.teate.total, rule: yen(td.daily) + ' × ' + tp.days + '日' });
      segments.push({ s: tp.start, e: tp.end, iku: false, label: '産休' });
      leaveStart = birth + k.maternityLeaveDays + 1;
      leaveEnd = parseDate(d.leaveEnd);
      if (leaveEnd === null) leaveEnd = tatsu;
    } else {
      res.teate = null;
      // 産後パパ育休（出生時育児休業）
      if (d.papa.use) {
        var ps = parseDate(d.papa.start), pe = parseDate(d.papa.end);
        var winS = early, winE = late + k.papaWindowDays;
        if (ps === null || pe === null || pe < ps) {
          res.messages.push('産後パパ育休の開始日と終了日を入れてください。');
        } else if (ps < winS || pe > winE) {
          res.messages.push('産後パパ育休は、' + jp(winS) + '〜' + jp(winE) + '（出生日・予定日から8週間）の中で取る休みです。日付を確かめてください。');
        } else {
          var total = pe - ps + 1;
          var wp = wageDaily(wage6, ps);
          var paid = Math.min(total, k.papaMaxDays);
          res.papa = { start: ps, end: pe, days: total, paidDays: paid, paidEnd: ps + paid - 1, amount: pctFloor(wp.daily * paid, k.rateHigh) };
          if (total > k.papaMaxDays) res.messages.push('産後パパ育休は28日までです。29日目からは給付の対象になりません（会社と合意すれば育児休業に振り替えられます）。');
          res.steps.push({ label: '出生時育児休業給付金', amount: res.papa.amount, rule: yen(wp.daily) + ' × ' + paid + '日 × 67%（1円未満切り捨て。雇用保険法61条の8）' });
          segments.push({ s: ps, e: pe, iku: true, label: '産後パパ育休' });
        }
      }
      leaveStart = parseDate(d.leaveStart);
      if (leaveStart === null) leaveStart = res.papa ? res.papa.end + 1 : birth;
      leaveEnd = parseDate(d.leaveEnd);
      if (leaveEnd === null) leaveEnd = tatsu;
      if (res.papa && leaveStart <= res.papa.end) {
        res.messages.push('育児休業の開始日が産後パパ育休と重なっています。育児休業は産後パパ育休の翌日以降にしてください。');
        leaveStart = res.papa.end + 1;
      }
    }

    // 休業開始時賃金日額: 初めの休業の初日の上限・下限。産後パパ育休と出生後休業支援給付金は、この額（61条の8・61条の10第6項）
    var wd = wageDaily(wage6, res.papa ? res.papa.start : leaveStart);
    res.wage = wd;
    wageStep.amount = wd.daily;
    wageStep.rule = yen(wage6) + ' ÷ 180 ＝ ' + yen(wd.raw) + '（1円未満切り捨て）' +
      (wd.capped === 'max' ? '。上限 ' + yen(wd.max) + ' を使う' : wd.capped === 'min' ? '。下限 ' + yen(wd.min) + ' を使う' : '');
    if (wd.capped === 'max') res.notes.push('賃金日額が上限（' + yen(wd.max) + '）を超えるため、育児休業給付金は上限の額になります（67%の期間は月 ' + yen(pctFloor(wd.max * 30, k.rateHigh)) + '）。');
    if (wd.capped && wd.old) res.notes.push(jp(parseDate(k.caps[0].from)) + 'より前に始まる休業は、その日からの上限・下限で計算しています。');

    // 育児休業給付金
    res.leave = null;
    if (!mother && d.papa.use && d.papa.only) {
      // 産後パパ育休だけの人: 育休の期間は無い
    } else if (leaveEnd < leaveStart) {
      if (d.leaveEnd) res.messages.push('育児休業の終了日が開始日より前です（' + jp(leaveStart) + '〜' + jp(leaveEnd) + '）。');
    } else {
      if (extend && leaveEnd > res.reach24) {
        res.messages.push('育休は、延ばしても子が2歳になる前日までです。' + jp(res.reach24) + 'までで計算しています。');
        leaveEnd = res.reach24;
      }
      // 延長の回数: 1歳から1歳6か月まで 1、2歳まで 2。給付は、達する日の前日まで
      var stage = !extend || leaveEnd <= tatsu ? 0 : leaveEnd <= res.reach18 ? 1 : 2;
      var payEnd = Math.min(leaveEnd, stage === 2 ? res.reach24 - 1 : stage === 1 ? res.reach18 - 1 : payLimit);
      if (stage) {
        res.notes.push('1歳を過ぎた分の給付は、認可保育所などに入れないときなどに限り出ます。' + jp(tatsu) + 'までに市区町村へ、' + jp(bday1) + '以前の入所を申し込み、延長事由認定申告書・申込書の写し・入所保留の通知を勤め先へ。' +
          (stage === 2 ? '1歳6か月（' + jp(res.reach18) + 'まで）でも、もう一度同じ申し込みと書類が要ります。' : ''));
      } else if (leaveEnd > tatsu) res.messages.push('子が1歳になった後の育児休業（保育所に入れないときの延長など）は、この計算の対象外です。1歳の誕生日の前々日までで計算しています。');
      var used = res.papa ? res.papa.paidDays : 0;
      var periods = payEnd >= leaveStart ? ikukyuPeriods(leaveStart, payEnd, function (ps) { return wageDaily(wage6, ps).daily; }, used) : [];
      var sum = periods.reduce(function (a, p) { return a + p.amount; }, 0);
      res.leave = { start: leaveStart, end: leaveEnd, payEnd: payEnd, periods: periods, total: sum };
      if (extend) res.leave.stage = stage;
      segments.push({ s: leaveStart, e: leaveEnd, iku: true, label: '育休' });
      // 1か月あたりの額: 67% は最初の期間、50% は 50% が始まる期間（そこまで休まなければ、最後の期間）の日額
      var low = periods.filter(function (p) { return p.d50 > 0; })[0] || periods[periods.length - 1];
      var dHigh = periods.length ? periods[0].daily : wd.daily, dLow = low ? low.daily : wd.daily;
      var hi = pctFloor(dHigh * k.unitDays, k.rateHigh), lo = pctFloor(dLow * k.unitDays, k.rateLow);
      res.leave.dailyHigh = dHigh; res.leave.dailyLow = dLow;
      // 休業の途中で上限・下限が変わる人の、変わった後の額
      var raised = periods.filter(function (p) { return p.daily !== wd.daily; })[0];
      if (raised) {
        res.leave.raised = { from: raised.start, daily: raised.daily, high: pctFloor(raised.daily * k.unitDays, k.rateHigh), low: pctFloor(raised.daily * k.unitDays, k.rateLow), isHigh: raised.d67 > 0 };
        res.notes.push('賃金日額の' + (wd.capped === 'min' ? '下限' : '上限') + 'は毎年8月1日に変わります。' + jp(raised.start) + 'からの期間は ' + yen(raised.daily) + ' で計算しています（' + (raised.d67 ? '67%の期間は月 ' + yen(res.leave.raised.high) : '50%の期間は月 ' + yen(res.leave.raised.low)) + '）。');
      }
      res.leave.monthlyHigh = hi; res.leave.monthlyLow = lo;
      res.steps.push({ label: '育児休業給付金（1か月・67%）', amount: hi, rule: yen(dHigh) + ' × 30日 × 67%（休業開始から180日目まで。' + (used ? '産後パパ育休の ' + used + '日を通算。' : '') + '雇用保険法61条の7）' });
      res.steps.push({ label: '育児休業給付金（1か月・50%）', amount: lo, rule: yen(dLow) + ' × 30日 × 50%（181日目から）' });
      res.steps.push({ label: '育児休業給付金の合計', amount: sum, rule: jp(leaveStart) + '〜' + jp(payEnd) + '、支給単位期間 ' + periods.length + '回分' });
      if (payEnd > parseDate(k.validTo)) res.notes.push(jp(parseDate(k.validTo)) + 'より後の期間は、賃金日額の上限・下限が毎年8月1日に改定されるため、実際の額は少し変わることがあります（計算は' + jp(parseDate(k.validFrom)) + 'からの額）。');
    }

    // 出生後休業支援給付金（61条の10）
    var winEnd = late + (mother ? k.shien.motherWindowDays : k.shien.fatherWindowDays);
    var inWin = 0;
    if (res.papa) inWin += overlap(res.papa.start, res.papa.paidEnd, early, winEnd);
    if (res.leave && res.leave.periods.length) inWin += overlap(res.leave.start, res.leave.payEnd, early, winEnd);
    var spouseOk, spouseWhy;
    if (!mother) {
      spouseOk = true;
      spouseWhy = '配偶者（出産した人）は子の出生日の翌日に産後休業中か、雇用される労働者でないため、配偶者の育休は要件になりません。';
    } else if (d.spouse === 'leave14') {
      spouseOk = true; spouseWhy = '配偶者が出生後8週間の間に通算14日以上の育休（産後パパ育休を含む）を取る予定です。';
    } else if (d.spouse === 'notEmployee') {
      spouseOk = true; spouseWhy = '配偶者が雇用される労働者でない（専業主婦・主夫、自営業、フリーランスなど）ため、配偶者の育休は要件になりません。';
    } else if (d.spouse === 'none') {
      spouseOk = true; spouseWhy = '配偶者がいない（ひとり親など）ため、配偶者の育休は要件になりません。';
    } else {
      spouseOk = false; spouseWhy = '配偶者が会社員で、出生後8週間の間に14日以上の育休を取らないため、要件を満たしません。';
    }
    var created = parseDate('2025-04-01');
    var daysOk = inWin >= k.shien.minDays;
    var ok = daysOk && spouseOk && winEnd >= created;
    var shienDays = Math.min(k.shien.maxDays, inWin);
    res.shien = {
      windowStart: early, windowEnd: winEnd, daysInWindow: inWin, daysOk: daysOk, spouseOk: spouseOk, ok: ok,
      days: ok ? shienDays : 0, amount: ok ? pctFloor(wd.daily * shienDays, k.shien.rate) : 0,
      whyDays: '対象期間（' + jp(early) + '〜' + jp(winEnd) + '）の育休は ' + inWin + '日' + (daysOk ? '（14日以上）。' : '。14日以上必要です。'),
      whySpouse: spouseWhy,
    };
    if (ok) res.steps.push({ label: '出生後休業支援給付金', amount: res.shien.amount, rule: yen(wd.daily) + ' × ' + shienDays + '日 × 13%（28日まで。雇用保険法61条の10）' });

    // 出産育児一時金（本人が出産する場合は本人の健康保険から。父の場合は配偶者か自分の健康保険の家族出産育児一時金として）
    var per = d.sanka ? kp.ichiji.sanka : kp.ichiji.other;
    res.ichiji = { per: per, babies: d.babies, total: per * d.babies };

    // 社会保険料の免除
    res.segments = segments;
    var ex = exemptMonths(segments);
    var exemptList = function (months) {
      return Object.keys(months).map(Number).sort(function (a, b) { return a - b; }).map(function (mi) {
        return { mi: mi, label: monthLabel(mi), why: months[mi], premium: monthlyPremium(hyojun, mi, d) };
      });
    };
    var sumOf = function (list) { return list.reduce(function (a, x) { return a + x.premium.total; }, 0); };
    res.exempt = exemptList(ex);
    res.exemptTotal = sumOf(res.exempt);
    // 産後パパ育休と育休の間が土日・祝日だけの時に、その日に働いた場合。免除の月が変わる時だけ
    res.exemptIfWorked = null;
    if (res.papa && res.leave && res.leave.start > res.papa.end + 1) {
      var exW = exemptMonths(segments, true);
      if (Object.keys(exW).join() !== Object.keys(ex).join()) {
        var listW = exemptList(exW);
        res.exemptIfWorked = { from: res.papa.end + 1, to: res.leave.start - 1, exempt: listW, total: sumOf(listW) };
      }
    }
    res.premiumNow = monthlyPremium(hyojun, monthIndex(Math.max(early, parseDate('2026-04-01'))), d);

    // 合計
    res.total = (res.teate ? res.teate.total : 0) + (res.papa ? res.papa.amount : 0) + (res.leave ? res.leave.total : 0) + res.shien.amount;
    res.totalWithIchiji = res.total + res.ichiji.total;

    // 休業中の手取りの目安（給付は非課税・社会保険料は免除・住民税は前年の所得にかかる）
    // 13%の上乗せがある月: 育休が産後パパ育休に続いていれば上乗せの全部が、離れていれば育休の日の分だけが、30日の中に入る
    var shienMonth = 0;
    if (ok && res.leave && res.leave.periods.length) {
      var papaIn = res.papa && res.leave.start > res.papa.end + 1 ? overlap(res.papa.start, res.papa.paidEnd, early, winEnd) : 0;
      shienMonth = pctFloor(wd.daily * Math.max(0, Math.min(shienDays, inWin) - papaIn), k.shien.rate);
    }
    var benefitHigh = res.leave ? res.leave.monthlyHigh : 0;
    res.tedori = {
      high: benefitHigh - d.juminzei,
      low: (res.leave ? res.leave.monthlyLow : 0) - d.juminzei,
      shien: shienMonth,
      withShien: benefitHigh + shienMonth,
      before: d.tedori,
      ratio: d.tedori ? Math.round((benefitHigh - d.juminzei) / d.tedori * 1000) / 10 : null,
    };

    // 育児時短就業給付金（育休から続けて時短で復帰する場合）
    if (d.jitan.use) {
      // 復帰する月の額で計算する（限度額は、8月1日以後の支給対象月から新しい額）
      var back = parts((res.leave ? res.leave.end : res.papa ? res.papa.end : leaveEnd) + 1), backDay = dayOf(back.y, back.m, 1);
      var base = wageDaily(wage6, backDay).daily * 30;
      var jr = jitanAmount(base, d.jitan.salary, backDay);
      res.jitan = { base: base, salary: d.jitan.salary, amount: jr.amount, pct: jr.pct, rule: jr.rule || '', reason: jr.reason, until: bday1 + 365 - 1 };
    }

    // 受け取りの目安（申請の時期で前後する。断定しない）
    var pays = [];
    pays.push({ mi: monthIndex(birth), name: '出産育児一時金', amount: res.ichiji.total, note: '直接支払制度なら健康保険から病院へ直接支払われ、窓口では差額だけ払います' });
    if (res.teate) pays.push({ mi: monthIndex(res.teate.period.end + 30), name: '出産手当金', amount: res.teate.total, note: '産後休業が終わってからまとめて申請した場合。受付から10営業日以内（協会けんぽ）' });
    var shienPaid = false;
    if (res.papa) {
      pays.push({ mi: monthIndex(Math.max(res.papa.end, late + k.papaWindowDays) + 30), name: '出生時育児休業給付金', amount: res.papa.amount, note: '出生から8週間たった後に申請。支給決定から約1週間で振込' });
      if (ok && overlap(res.papa.start, res.papa.paidEnd, early, winEnd) >= k.shien.minDays) {
        pays.push({ mi: monthIndex(Math.max(res.papa.end, late + k.papaWindowDays) + 30), name: '出生後休業支援給付金', amount: res.shien.amount, note: '産後パパ育休の給付金と一緒に申請' });
        shienPaid = true;
      }
    }
    if (res.leave) {
      var ps2 = res.leave.periods;
      for (var i = 0; i < ps2.length; i += 2) {
        var grp = ps2.slice(i, i + 2);
        var amt = grp.reduce(function (a, p) { return a + p.amount; }, 0);
        var gEnd = grp[grp.length - 1].end;
        pays.push({ mi: monthIndex(gEnd + 30), name: '育児休業給付金（' + grp.map(function (p) { return p.no; }).join('・') + '回目の期間）', amount: amt, note: jp(grp[0].start) + '〜' + jp(gEnd) + ' の分。期間が終わってから会社が申請し、支給決定から約1週間で振込' });
        if (i === 0 && ok && !shienPaid) {
          pays.push({ mi: monthIndex(gEnd + 30), name: '出生後休業支援給付金', amount: res.shien.amount, note: '初回の育児休業給付金と一緒に申請' });
          shienPaid = true;
        }
      }
    }
    res.payments = pays;

    // 月ごとの表（休業の状態・社会保険料・住民税・受け取りの目安）
    var firstM = Math.min.apply(null, segments.map(function (x) { return monthIndex(x.s); }).concat([monthIndex(birth)]));
    var lastM = Math.max.apply(null, segments.map(function (x) { return monthIndex(x.e); }).concat(pays.map(function (p) { return p.mi; })));
    var rows = [];
    for (var mi = firstM; mi <= lastM && rows.length < 36; mi++) {
      var y = Math.floor(mi / 12), m = mi % 12 + 1;
      var ms = dayOf(y, m, 1), me = dayOf(y, m, daysInMonth(y, m));
      var st = segments.filter(function (x) { return overlap(x.s, x.e, ms, me) > 0; }).map(function (x) { return x.label; });
      var rc = pays.filter(function (p) { return p.mi === mi; });
      rows.push({
        mi: mi, label: monthLabel(mi), state: st.length ? st.join('・') : '仕事（休業なし）',
        exempt: !!ex[mi], premium: monthlyPremium(hyojun, mi, d).total, juminzei: d.juminzei,
        receipts: rc, receiptTotal: rc.reduce(function (a, p) { return a + p.amount; }, 0),
      });
    }
    res.months = rows;
    return res;
  }

  // --- 休む日を動かすと、保険料の免除の月数が増える境目 ---
  // 動かすのは、日付を入れた育休・産後パパ育休だけ。免除の月と額は、日付を替えて calc を呼び直した答えから取る。月数が増えない・給付の減りが免除の増えより大きい・賞与の免除が減る動かし方は返さない
  var SHIFT_MAX = 14, EXTEND_MAX = 3, SHIFT_ROWS = 3;
  /**
   * @param {object} raw 入力（calc と同じ）
   * @returns {Array} 近い境目を 3 つまで。[{ kind: 'extend'（終わりを延ばす）|'earlier'|'later'（同じ日数のまま）|'bonus'（延ばすと 1 か月を超え、賞与も免除）,
   *   part: 'leave'|'papa'|'both'（続けて取る 2 つを一緒に動かす）, days, start, end, added: [月], removed: [月], diff: 免除の額の差, pay: 給付の合計の差, work: 産後パパ育休の日を 14 日に数えている, months: [bonus の月] }]
   */
  function exemptShifts(raw) {
    var base = calc(raw, { extend: true }), d = base.input;
    if (!base.ok || base.messages.length || base.exemptIfWorked) return [];
    var pa = base.papa, le = base.leave && (d.leaveEnd ? base.leave : null);
    var parts2 = [];
    if (pa && base.leave && base.leave.start === pa.end + 1) { if (le) parts2.push({ part: 'both', s: pa.start, e: le.end }); }
    else {
      if (le) parts2.push({ part: 'leave', s: le.start, e: le.end });
      if (pa) parts2.push({ part: 'papa', s: pa.start, e: pa.end });
    }
    var first = Math.min(base.birth, base.due);
    var monthsOf = function (r) { return r.exempt.map(function (x) { return x.mi; }); };
    // 賞与の保険料が免除になる月: 月末に休んでいる月。育休は、続けて 1 か月を超える時だけ（健保法159条1項の柱書き・159条の3）
    // worked: 2 つの育休の間の土日・祝日に働いた時（1 つとみなさない）
    var bonusMonths = function (r, worked) {
      var ms = [];
      mergeLeaves(r.segments, worked).forEach(function (x) {
        if (x.iku && x.e <= reachDay(x.s, 1)) return;
        for (var m = monthIndex(x.s); m < monthIndex(x.e + 1); m++) if (ms.indexOf(m) < 0) ms.push(m);
      });
      return ms.sort(function (a, b) { return a - b; });
    };
    var minus = function (a, b) { return a.filter(function (m) { return b.indexOf(m) < 0; }); };
    var newBonus = function (r, worked) { return minus(bonusMonths(r, worked), bonusMonths(base, worked)); };
    var lostBonus = function (r, worked) { return minus(bonusMonths(base, worked), bonusMonths(r, worked)).length > 0; };
    // 動かした日付で計算し直す。取れない日・働いたかで答えが分かれる日・1歳を過ぎて延長の条件が要る日・上乗せの給付が無くなる日・賞与の免除が減る日は、比べない
    var moved = function (p, ds, de) {
      if (p.s + ds < first) return null;
      var x = normalizeInput(d);
      if (p.part !== 'leave') {
        x.papa.start = fmt(pa.start + ds);
        x.papa.end = fmt(pa.end + (p.part === 'both' ? ds : de));
      }
      if (p.part !== 'papa') {
        if (!base.mother) x.leaveStart = fmt(base.leave.start + ds);
        x.leaveEnd = fmt(base.leave.end + de);
      } else if (base.leave) x.leaveStart = fmt(base.leave.start);
      var r = calc(x, { extend: true });
      if (r.messages.length || r.exemptIfWorked || (r.leave && r.leave.stage) !== (base.leave && base.leave.stage) || (base.shien.ok && !r.shien.ok)) return null;
      if (lostBonus(r, false) || lostBonus(r, true)) return null;
      return r;
    };
    var was = monthsOf(base), rows = [];
    var find = function (p, kind, max) {
      for (var n = 1; n <= max; n++) {
        var ds = kind === 'extend' ? 0 : kind === 'later' ? n : -n, de = kind === 'extend' ? n : ds;
        var r = moved(p, ds, de);
        if (!r || r.exempt.length <= base.exempt.length) continue;
        var diff = r.exemptTotal - base.exemptTotal, pay = r.total - base.total;
        if (diff + pay <= 0) continue;
        var now = monthsOf(r), added = minus(now, was);
        rows.push({
          kind: kind, part: p.part, days: n, start: p.s + ds, end: p.e + de,
          added: added, removed: minus(was, now),
          diff: diff, pay: pay,
          // 産後パパ育休の間に働く日は、14 日に数えない（健保則135条4項）
          work: !!r.papa && r.exempt.some(function (x) { return x.why === '14' && added.indexOf(x.mi) >= 0 && monthIndex(r.papa.start) === x.mi; }),
        });
        return;
      }
    };
    // 終わりを延ばすと、賞与の免除の月が増える
    var bonus = function (p) {
      // 元から 1 か月を超えている育休で増える月は、上の 1 行（月の保険料）と同じ日なので、重ねて出さない
      if (mergeLeaves(base.segments).some(function (x) { return x.iku && x.s <= p.e && p.e <= x.e && x.e > reachDay(x.s, 1); })) return;
      for (var n = 1; n <= EXTEND_MAX; n++) {
        var r = moved(p, 0, n);
        // 間の土日に働いても働かなくても増える月だけ
        var ms = r ? newBonus(r, false).filter(function (m) { return newBonus(r, true).indexOf(m) >= 0; }) : [];
        if (!ms.length) continue;
        rows.push({ kind: 'bonus', part: p.part, days: n, start: p.s, end: p.e + n, added: [], removed: [], diff: 0, pay: r.total - base.total, work: false, months: ms });
        return;
      }
    };
    parts2.forEach(function (p) {
      find(p, 'extend', EXTEND_MAX);
      bonus(p);
      if (base.mother) return;   // 産後休業の翌日から始まる
      find(p, 'earlier', SHIFT_MAX);
      find(p, 'later', SHIFT_MAX);
    });
    return rows.slice(0, SHIFT_ROWS);
  }

  // --- ファイルへの書き出し・読み込み（D31） ---
  function toExportFile(data, now) {
    return { tool: TOOL_ID, version: FILE_VERSION, exportedAt: (now || new Date()).toISOString(), data: normalizeInput(data) };
  }
  function fromExportFile(obj) {
    if (!obj || typeof obj !== 'object') return { ok: false, message: 'ファイルの形式が違います（JSON ではありません）。' };
    if (obj.tool !== TOOL_ID) return { ok: false, message: 'このツール（育休・産休の計算）で書き出したファイルではありません。' };
    if (typeof obj.version !== 'number' || obj.version > FILE_VERSION) return { ok: false, message: '新しいバージョンのファイルのため読み込めません。ページを再読み込みしてからお試しください。' };
    if (!obj.data || typeof obj.data !== 'object') return { ok: false, message: 'ファイルに入力内容がありません。' };
    return { ok: true, data: normalizeInput(obj.data), exportedAt: obj.exportedAt };
  }

  var api = {
    TOOL_ID: TOOL_ID, FILE_VERSION: FILE_VERSION,
    parseDate: parseDate, fmt: fmt, jp: jp, monthLabel: monthLabel, ouDate: ouDate, firstBirthday: firstBirthday, reachDay: reachDay,
    hyojunFromSalary: hyojunFromSalary, hyojunKounen: hyojunKounen,
    under12Amount: under12Amount, teateDaily: teateDaily, teatePeriod: teatePeriod, wageDaily: wageDaily, ikukyuPeriods: ikukyuPeriods,
    jitanAmount: jitanAmount, exemptMonths: exemptMonths, monthRanges: monthRanges, monthlyPremium: monthlyPremium,
    calc: calc, exemptShifts: exemptShifts, normalizeInput: normalizeInput, toExportFile: toExportFile, fromExportFile: fromExportFile,
  };
  if (isNode) module.exports = api;
  else root.Ikukyu = api;
})(this);
