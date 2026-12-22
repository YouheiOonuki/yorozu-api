// ===========================
// 和暦・西暦 変換と年齢早見表 — 計算ロジック（画面から切り離した純粋関数）
// DOM や localStorage に触らない。tests/*.test.js から node --test で確かめる
// 元号の境目は constants.js の ERAS から読む（日本語・英語のページで共通）
// 日付は { y, m, d } の形で持つ（タイムゾーンの影響を受けないように Date は UTC でだけ使う）
// ブラウザでは window.Calc、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var K = (typeof module !== 'undefined' && module.exports) ? require('./constants.js') : root.Constants;
  var G = (typeof module !== 'undefined' && module.exports) ? require('./gakunen-calc.js') : root.Gakunen;     // 学年（D484 の生成物）
  var Y = (typeof module !== 'undefined' && module.exports) ? require('./yakudoshi-calc.js') : root.Yakudoshi; // 厄年・年祝い（同）

  // --- 日付の道具 ---
  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function daysInMonth(y, m) { return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }
  function validDate(y, m, d) {
    return Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d) && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
  }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function ymdStr(o) { return String(o.y).padStart(4, '0') + '-' + String(o.m).padStart(2, '0') + '-' + String(o.d).padStart(2, '0'); }
  function cmp(a, b) { return (a.y - b.y) || (a.m - b.m) || (a.d - b.d); }
  function toDays(o) { return Math.round(Date.UTC(o.y, o.m - 1, o.d) / 864e5); }
  function fromDays(n) { var dt = new Date(n * 864e5); return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }; }
  function addDays(o, n) { return fromDays(toDays(o) + n); }

  /** HTML に入れる字を逃がす（& < > " '）。画面の組み立てはどれもこれを使う */
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // --- 元号 ---
  var ERAS = K.ERAS.map(function (e) {
    return Object.assign({}, e, { startD: parseYmd(e.start), endD: e.end ? parseYmd(e.end) : null });
  });
  var GREGORIAN = parseYmd(K.gregorianAdoption.value);   // 1873-01-01
  function eraByKey(key) {
    for (var i = 0; i < ERAS.length; i++) if (ERAS[i].key === key) return ERAS[i];
    return preEraByKey(key);   // 明治より前（年だけ）
  }
  /** その元号の最後の年（今の元号は null） */
  function lastYearOf(era) { return era.preMeiji ? era.last : era.endD ? era.endD.y - era.startD.y + 1 : null; }

  /**
   * 西暦の日付 → 和暦
   * @returns {{era:object, year:number, lunar:boolean}|null} 明治元年より前は null。lunar は明治 5 年までの旧暦の期間
   */
  function eraOf(date) {
    for (var i = ERAS.length - 1; i >= 0; i--) {
      var e = ERAS[i];
      if (cmp(date, e.startD) >= 0 && (!e.endD || cmp(date, e.endD) <= 0)) {
        return { era: e, year: date.y - e.startD.y + 1, lunar: cmp(date, GREGORIAN) < 0 };
      }
    }
    return null;
  }

  /**
   * 西暦の年 → その年に含まれる和暦（改元の年は 2 つ）
   * @returns {Array<{era, year, from:{y,m,d}, to:{y,m,d}, lunar:boolean}>}
   */
  function erasOfYear(y) {
    var out = [];
    var jan1 = { y: y, m: 1, d: 1 }, dec31 = { y: y, m: 12, d: 31 };
    ERAS.forEach(function (e) {
      if (cmp(e.startD, dec31) > 0) return;
      if (e.endD && cmp(e.endD, jan1) < 0) return;
      var from = cmp(e.startD, jan1) > 0 ? e.startD : jan1;
      var to = e.endD && cmp(e.endD, dec31) < 0 ? e.endD : dec31;
      out.push({ era: e, year: y - e.startD.y + 1, from: from, to: to, lunar: y < GREGORIAN.y });
    });
    return out;
  }

  // --- 明治より前（江戸期: 慶長〜慶応。K158）。改元の日は旧暦なので、年の対応だけを扱う ---
  var PRE = ((K.preMeiji && K.preMeiji.value) || []).map(function (e) { return Object.assign({ preMeiji: true }, e); });
  var PRE_FIRST = PRE.length ? PRE[0].start : null;   // 1596（慶長元年）
  function preEraByKey(key) {
    for (var i = 0; i < PRE.length; i++) if (PRE[i].key === key) return PRE[i];
    return null;
  }
  /**
   * 西暦の年 → 明治より前の和暦の年（改元の年は 2 つ）。慶長元年（1596）より前と、1868 年以後は空
   * @returns {Array<{era:object, year:number, lunar:true, preMeiji:true}>}
   */
  function preErasOfYear(y) {
    if (!PRE.length || y < PRE_FIRST || y >= ERAS[0].startD.y) return [];
    return PRE.filter(function (e) { return y >= e.start && y <= e.start + e.last - 1; })
      .map(function (e) { return { era: e, year: y - e.start + 1, lunar: true, preMeiji: true }; });
  }

  /** 和暦の年の表記: 令和元年・令和8年／Reiwa 1・Reiwa 8 */
  function formatEraYear(era, year, lang) {
    if (lang === 'en') return era.romaji + ' ' + year;
    return era.kanji + (year === 1 ? '元' : String(year)) + '年';
  }
  /** 和暦の日付の表記: 令和元年5月1日／Reiwa 1 (2019) May 1 は画面側で。旧暦の間（1872-12-31 まで）は月日が西暦と違うので年だけ */
  function formatWareki(date, lang) {
    var w = eraOf(date);
    if (!w) return '';
    if (w.lunar) return formatEraYear(w.era, w.year, lang);
    if (lang === 'en') return w.era.romaji + ' ' + w.year + ', ' + MONTHS_EN[date.m - 1] + ' ' + date.d;
    return formatEraYear(w.era, w.year) + date.m + '月' + date.d + '日';
  }
  /** 略記: R8.9.24（旧暦の間は M5） */
  function formatAbbr(date) {
    var w = eraOf(date);
    return w ? w.era.abbr + w.year + (w.lunar ? '' : '.' + date.m + '.' + date.d) : '';
  }
  var MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /**
   * 和暦 → 西暦
   * @param {string} key 元号のキー（'showa' など）
   * @param {number} year 1 以上（元年は 1）
   * @param {number} [m] 月（省略可）
   * @param {number} [d] 日（省略可）
   * @returns {{ok:true, y:number, date?:{y,m,d}, partial?:{from,to}, lunar?:boolean} | {ok:false, error:string, correct?:object, y?:number}}
   *   error: 'era'（元号が無い）| 'year'（その元号に無い年）| 'date'（存在しない日付）| 'outOfEra'（その元号の期間の外。correct に正しい和暦）
   */
  function toSeireki(key, year, m, d) {
    var pre = preEraByKey(key);
    if (pre) {
      // 明治より前: 年だけ。月日は旧暦なので直さない（入っていれば dateIgnored）
      if (!Number.isInteger(year) || year < 1) return { ok: false, error: 'year' };
      if (year > pre.last) return { ok: false, error: 'year', last: pre.last, era: pre };
      return { ok: true, y: pre.start + year - 1, era: pre, year: year, lunar: true, preMeiji: true, dateIgnored: !!m };
    }
    var era = eraByKey(key);
    if (!era) return { ok: false, error: 'era' };
    if (!Number.isInteger(year) || year < 1) return { ok: false, error: 'year' };
    var last = lastYearOf(era);
    if (last !== null && year > last) return { ok: false, error: 'year', last: last, era: era };
    if (!era.endD && year > 200) return { ok: false, error: 'year' };
    var y = era.startD.y + year - 1;
    var lunar = y < GREGORIAN.y;
    if (m === undefined || m === null || m === '') {
      var partial = erasOfYear(y).filter(function (x) { return x.era === era; })[0];
      var full = partial && partial.from.m === 1 && partial.from.d === 1 && partial.to.m === 12 && partial.to.d === 31;
      return { ok: true, y: y, era: era, year: year, partial: full ? null : { from: partial.from, to: partial.to }, lunar: lunar };
    }
    if (lunar) return { ok: true, y: y, era: era, year: year, lunar: true, dateIgnored: true };
    if (!d) d = 1;
    if (!validDate(y, m, d)) return { ok: false, error: 'date' };
    var date = { y: y, m: m, d: d };
    if (cmp(date, era.startD) < 0 || (era.endD && cmp(date, era.endD) > 0)) {
      return { ok: false, error: 'outOfEra', y: y, date: date, correct: eraOf(date) };
    }
    return { ok: true, y: y, era: era, year: year, date: date };
  }

  // --- 文字の読み取り ---

  var KANJI_DIGIT = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  /** 漢数字・元・算用数字を数に（99 まで、または 二〇二六 のような桁並び） */
  function parseJaNumber(s) {
    s = String(s || '').trim();
    if (s === '元') return 1;
    if (/^\d+$/.test(s)) return Number(s);
    if (/^[〇零一二三四五六七八九十]+$/.test(s)) {
      var i = s.indexOf('十');
      if (i < 0) return Number(s.split('').map(function (c) { return KANJI_DIGIT[c]; }).join(''));
      if (s.indexOf('十', i + 1) >= 0) return NaN;
      var tens = i === 0 ? 1 : (i === 1 ? KANJI_DIGIT[s[0]] : NaN);
      var ones = i === s.length - 1 ? 0 : (s.length - i === 2 ? KANJI_DIGIT[s[i + 1]] : NaN);
      return tens * 10 + ones;
    }
    return NaN;
  }

  function normalizeText(t) {
    var s = String(t || '');
    if (s.normalize) s = s.normalize('NFKC');
    return s.replace(/\s+/g, ' ').trim();
  }

  var ERA_WORDS = [];
  ERAS.forEach(function (e) {
    ERA_WORDS.push([e.kanji, e.key], [e.kana, e.key], [e.romaji.toLowerCase(), e.key],
      [e.romaji.toLowerCase().replace('ō', 'o'), e.key], [e.romaji.toLowerCase().replace('ō', 'ou'), e.key],
      [e.romaji.toLowerCase().replace('ō', 'oh'), e.key]);
  });
  // 明治より前は漢字・かな・ローマ字（長音の記号とアポストロフィを外した形も）
  PRE.forEach(function (e) {
    var r = e.romaji.toLowerCase();
    ERA_WORDS.push([e.kanji, e.key], [e.kana, e.key], [r, e.key], [r.replace(/[ōū]/g, function (c) { return c === 'ō' ? 'o' : 'u'; }).replace(/'/g, ''), e.key]);
  });
  ERA_WORDS.push(['syowa', 'showa'], ['taisyo', 'taisho'], ['meiji', 'meiji']);
  ERA_WORDS.sort(function (a, b) { return b[0].length - a[0].length; });

  /**
   * 1 つの入力を読む。和暦（昭和60年3月5日・S60.3.5・H31/4/30・令和元年・Showa 60）か西暦（1985・1985-03-05・1985年3月5日）
   * @returns {{kind:'wareki', era:string, year:number, m?:number, d?:number} | {kind:'seireki', y:number, m?:number, d?:number} | null}
   */
  function parseInput(text) {
    var s = normalizeText(text);
    if (!s) return null;
    var low = s.toLowerCase();
    var key = null, rest = '';
    for (var i = 0; i < ERA_WORDS.length; i++) {
      if (low.indexOf(ERA_WORDS[i][0]) === 0) { key = ERA_WORDS[i][1]; rest = s.slice(ERA_WORDS[i][0].length); break; }
    }
    if (!key) {
      var ab = /^([mtshr])\.?\s*(?=\d|元)/i.exec(s);
      if (ab) {
        var abbr = ab[1].toUpperCase();
        ERAS.forEach(function (e) { if (e.abbr === abbr) key = e.key; });
        rest = s.slice(ab[0].length);
      }
    }
    var num = '(\\d{1,3}|元|[〇一二三四五六七八九十]{1,4})';
    if (key) {
      rest = rest.trim().replace(/^[,.]\s*/, '');
      var m1 = new RegExp('^' + num + '\\s*(?:年\\s*' + '(?:' + num + '\\s*月\\s*(?:' + num + '\\s*日)?)?' + '|[./\\-\\s,]\\s*' + num + '\\s*[./\\-\\s,]\\s*' + num + ')?\\s*$').exec(rest);
      // 形 1: 60年3月5日 / 形 2: 60.3.5
      if (!m1) {
        var m2 = new RegExp('^' + num + '(?:\\s*年)?$').exec(rest);
        if (!m2) return null;
        m1 = [null, m2[1]];
      }
      var year = parseJaNumber(m1[1]);
      var mm = m1[2] || m1[4], dd = m1[3] || m1[5];
      var o = { kind: 'wareki', era: key, year: year };
      if (mm) o.m = parseJaNumber(mm);
      if (dd) o.d = parseJaNumber(dd);
      if (!Number.isFinite(o.year) || (mm && !Number.isFinite(o.m)) || (dd && !Number.isFinite(o.d))) return null;
      return o;
    }
    var w = /^(\d{4})\s*(?:年\s*(?:(\d{1,2})\s*月\s*(?:(\d{1,2})\s*日)?)?|[./\-]\s*(\d{1,2})\s*[./\-]\s*(\d{1,2}))?\s*$/.exec(s);
    if (w) {
      var r = { kind: 'seireki', y: +w[1] };
      if (w[2] || w[4]) r.m = +(w[2] || w[4]);
      if (w[3] || w[5]) r.d = +(w[3] || w[5]);
      return r;
    }
    var w2 = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (w2) return { kind: 'seireki', y: +w2[1], m: +w2[2], d: +w2[3] };
    return null;
  }

  /**
   * 入力を日付に（年齢の計算用）。和暦・西暦どちらでも。年月日がそろわないときは null
   * @returns {{ok:true, date:{y,m,d}} | {ok:false, error:string, correct?:object}}
   */
  function inputToDate(text) {
    var p = parseInput(text);
    if (!p) return { ok: false, error: 'format' };
    if (p.kind === 'seireki') {
      if (!p.m || !p.d) return { ok: false, error: 'needDate' };
      if (!validDate(p.y, p.m, p.d)) return { ok: false, error: 'date' };
      return { ok: true, date: { y: p.y, m: p.m, d: p.d } };
    }
    if (!p.m || !p.d) return { ok: false, error: 'needDate' };
    var r = toSeireki(p.era, p.year, p.m, p.d);
    if (!r.ok) return r;
    if (r.lunar) return { ok: false, error: 'lunar' };
    return { ok: true, date: r.date };
  }

  // --- 年齢 ---

  /**
   * 満年齢（ref の日の年齢）。誕生日の当日から 1 つ増える。
   * 法律上は「誕生日の前日の終わり（午後 12 時）」に年をとる（年齢計算ニ関スル法律・民法 143 条）ので、
   * どの日を見ても結果は同じ。2 月 29 日生まれは、うるう年でない年は 2 月 28 日の終わりに年をとる（3 月 1 日から＋1）
   * @returns {{years:number, kazoe:number, reach:{y,m,d}, nextBirthday:{y,m,d}, daysLived:number}|null}
   */
  function ageAt(birth, ref) {
    if (!validDate(birth.y, birth.m, birth.d) || !validDate(ref.y, ref.m, ref.d) || cmp(ref, birth) < 0) return null;
    var years = ref.y - birth.y;
    if (ref.m < birth.m || (ref.m === birth.m && ref.d < birth.d)) years--;
    var next = anniversary(birth, birth.y + years + 1);
    return {
      years: years,
      kazoe: ref.y - birth.y + 1,
      nextBirthday: next,
      reach: addDays(next, -1),                   // 次の年齢に「達する日」（法律上。誕生日の前日）
      daysLived: toDays(ref) - toDays(birth)
    };
  }
  /** y 年の誕生日（2 月 29 日生まれで平年なら 3 月 1 日＝2 月 28 日の終わりに年をとるため） */
  function anniversary(birth, y) {
    if (birth.m === 2 && birth.d === 29 && !isLeap(y)) return { y: y, m: 3, d: 1 };
    return { y: y, m: birth.m, d: birth.d };
  }

  // --- 学年（gakunen/）と年祝い（nenpyo/）は gakunen-calc.js・yakudoshi-calc.js（生成物。正本は root の tools/common/calc。yorozu-plans D484） ---

  /** 曜日（0 = 日曜）。グレゴリオ暦で数える（明治5年以前の旧暦の日付には使わない） */
  function weekdayOf(o) { return new Date(Date.UTC(o.y, o.m - 1, o.d)).getUTCDay(); }

  /**
   * きょうの年度の「何歳は何年生」（学年早見表の上の早見。行は fromAge〜toAge 歳、既定 6〜18）
   * a: 4 月 2 日〜きょうが誕生日の人（今年度の誕生日を迎えた）、b: あした〜4 月 1 日が誕生日の人（まだ）。きょうが 4 月 1 日（年度の初日）なら a は無い（null）
   * 学年は gakunen-calc.js の gradeNumber に、その組の生まれた日（a は fy−age 年 4 月 2 日、b は fy−age 年 4 月 1 日）を入れて出す。年度が替わると行も替わる
   * @returns {{fy:number, rows:Array<{age:number, a:({n:number,key:(string|null)}|null), b:{n:number,key:(string|null)}}>}}
   */
  function gradeByAge(today, fromAge, toAge) {
    var fy = G.fiscalYearOf(today);
    var keyOf = {};
    G.gradeTable(fy).forEach(function (r) { keyOf[r.n] = r.key; });
    var noA = today.m === 4 && today.d === 1;   // 4 月 2 日〜きょう が空
    var lo = fromAge === undefined ? 6 : fromAge, hi = toAge === undefined ? 18 : toAge;
    var rows = [];
    for (var age = lo; age <= hi; age++) {
      var na = G.gradeNumber({ y: fy - age, m: 4, d: 2 }, fy), nb = G.gradeNumber({ y: fy - age, m: 4, d: 1 }, fy);
      rows.push({ age: age, a: noA ? null : { n: na, key: keyOf[na] || null }, b: { n: nb, key: keyOf[nb] || null } });
    }
    return { fy: fy, rows: rows };
  }

  var api = {
    isLeap: isLeap, validDate: validDate, parseYmd: parseYmd, ymdStr: ymdStr, cmp: cmp, addDays: addDays,
    ERAS: ERAS, eraByKey: eraByKey, lastYearOf: lastYearOf, eraOf: eraOf, erasOfYear: erasOfYear, PRE_MEIJI_ERAS: PRE, preErasOfYear: preErasOfYear,
    formatEraYear: formatEraYear, formatWareki: formatWareki, formatAbbr: formatAbbr, MONTHS_EN: MONTHS_EN,
    toSeireki: toSeireki, parseJaNumber: parseJaNumber, parseInput: parseInput, inputToDate: inputToDate,
    ageAt: ageAt, anniversary: anniversary, isHayaumare: G.isHayaumare, schoolEntryYear: G.schoolEntryYear,
    schoolHistory: G.schoolHistory, gradeAt: G.gradeAt,
    fiscalYearOf: G.fiscalYearOf, gradeNumber: G.gradeNumber, gradeTable: G.gradeTable, resumeHistory: G.resumeHistory, gradeByAge: gradeByAge,
    toshiiwaiOf: Y.toshiiwaiOf,
    weekdayOf: weekdayOf, esc: esc
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(this);
