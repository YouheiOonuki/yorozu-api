// ===========================
// 制度の計算機 — 子どもの定期の予防接種のスケジュール（計算）
// 値は lib/yobosesshu-values.js。日付の決め方はそのファイルの冒頭（厚生労働省の事務連絡 平成26年3月11日）
// 日付は 'YYYY-MM-DD' の文字列で受け渡しする（時刻・時差を持ち込まない）
// ブラウザでは window.Yobosesshu、Node（テスト）では module.exports で使う
// ===========================
(function (root) {
  'use strict';

  var V = typeof module !== 'undefined' && module.exports ? require('./yobosesshu-values.js') : root.YobosesshuValues;

  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d), dt = new Date(t);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function fmt(o) { return o.y + '-' + (o.m < 10 ? '0' : '') + o.m + '-' + (o.d < 10 ? '0' : '') + o.d; }
  function toUtc(o) { return Date.UTC(o.y, o.m - 1, o.d); }
  function fromUtc(t) { var d = new Date(t); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
  function addDays(o, n) { return fromUtc(toUtc(o) + n * 86400000); }
  function lastDay(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  /** 生後 n 月に達した日: n か月後の同じ日の前日。同じ日が無い月は、その月の末日（事務連絡） */
  function reachMonths(b, n) {
    var mi = b.m - 1 + n, y = b.y + Math.floor(mi / 12), m = (mi % 12) + 1;
    if (b.d > lastDay(y, m)) return { y: y, m: m, d: lastDay(y, m) };
    return addDays({ y: y, m: m, d: b.d }, -1);
  }
  /** 年度の初日（4 月 1 日）と末日（3 月 31 日） */
  function fiscalYear(o) { return o.m >= 4 ? o.y : o.y - 1; }
  /** 小学校就学の始期: 6 歳の誕生日（満 6 歳に達した日の翌日）以後の最初の 4 月 1 日（学校教育法 17 条） */
  function schoolStart(b) {
    var bd6 = addDays(reachMonths(b, 72), 1);   // 6 歳の誕生日（2 月 29 日生まれは 3 月 1 日）
    var y = bd6.m < 4 || (bd6.m === 4 && bd6.d === 1) ? bd6.y : bd6.y + 1;
    return { y: y, m: 4, d: 1 };
  }

  /** 1 つの指定（{ m } { y } { d } { fyStart } { fyEnd } { school, end } { birth }）→ 日付 */
  function resolve(b, spec) {
    if (spec.birth) return b;
    if (spec.m != null) return reachMonths(b, spec.m);
    if (spec.y != null) return reachMonths(b, spec.y * 12);
    if (spec.d != null) return addDays(b, spec.d);
    if (spec.fyStart != null) return { y: fiscalYear(reachMonths(b, spec.fyStart * 12)), m: 4, d: 1 };
    if (spec.fyEnd != null) return { y: fiscalYear(reachMonths(b, spec.fyEnd * 12)) + 1, m: 3, d: 31 };
    if (spec.school != null) {
      var s = schoolStart(b), d = { y: s.y + spec.school, m: 4, d: 1 };
      return spec.end ? addDays(d, -1) : d;
    }
    throw new Error('unknown spec');
  }
  function range(b, pair) { return pair ? { from: fmt(resolve(b, pair[0])), to: fmt(resolve(b, pair[1])) } : null; }

  /** o に受けた回から、間隔（{ days } か { months } 以上）をあけた最初の日。数え方は yobosesshu-values.js の冒頭 */
  function after(o, gap) {
    if (gap.days != null) return addDays(o, gap.days + 1);
    var mi = o.m - 1 + gap.months, y = o.y + Math.floor(mi / 12), m = (mi % 12) + 1, last = lastDay(y, m);
    return o.d > last ? addDays({ y: y, m: m, d: last }, 1) : { y: y, m: m, d: o.d };
  }
  /** いちばん短い間隔で受けていった時に、全部の回が期間の終わり（end）までに入る、1 回目の最後の日 */
  function lastStart(steps, end) {
    var limit = toUtc(end);
    function finish(first) {
      var days = [first];
      steps.forEach(function (s, i) { days.push(after(days[s.from == null ? i : s.from], s)); });
      return toUtc(days[days.length - 1]);
    }
    var d = end;
    while (finish(d) > limit) d = addDays(d, -1);
    return fmt(d);
  }

  /** いまの状態（today と範囲の比較）。std は標準の時期、target は定期接種の期間 */
  function status(today, std, target) {
    if (target && today > target.to) return 'ended';          // 定期接種の期間が終わった
    if (!std) return 'follow';                                 // 前の回から数える
    if (today < std.from) return 'before';
    if (today <= std.to) return 'now';
    return 'late';                                             // 標準の時期は過ぎたが、定期接種の期間内
  }

  /** 標準の時期を過ぎた日に、まだ 1 回も受けていない子が始める時の回数。to はその回数で始められる最後の日 */
  function lateStart(b, list, today) {
    var hit = (list || []).filter(function (x) { return today <= fmt(resolve(b, x.to)); })[0];
    return hit ? { times: hit.times, how: hit.how, to: fmt(resolve(b, hit.to)) } : null;
  }

  function later(a, c) { return toUtc(a) >= toUtc(c) ? a : c; }
  function earlier(a, c) { return toUtc(a) <= toUtc(c) ? a : c; }

  /**
   * 受けた日から、次の回を出す
   * @param {object} b 生まれた日  @param {object} v ワクチン（VACCINES の 1 つ）  @param {string[]} given 受けた日（1 回目から順に。空は ''）
   * @returns {null | {labels, gaps, done, next, error}} null は受けた日が 1 つも無い時。labels はこの子の回の名前（入力の欄の数）、gaps は回ごとの間隔の文
   *   next.state: date（次の最初の日が出る）・over（間隔をあけると期間の後）・ask（間隔や回数が決まりの字で決まらない）・ended（今日が期間の後）
   *   next.overs: 期間の後になる回ごとの { label, index, from（いちばん短い間隔で数えた最初の日）, to（期間の終わり）, days（終わりから何日後か） }。その回より前のまだの回は、最初の日か今日のうち後の日に受けた時で数える
   *   error.kind: order（前の回が空・前の回より前）・future（今日より後）・range（定期接種の期間の外）・short（決まった間隔より短い）
   */
  function progress(b, v, given, today) {
    given = (given || []).slice();
    while (given.length && !given[given.length - 1]) given.pop();
    var from = resolve(b, v.target[0]), end = resolve(b, v.target[1]);
    var first = parse(given[0]), course = v;
    if (first && v.courses) course = v.courses.filter(function (c) { return toUtc(first) <= toUtc(resolve(b, c.to)); })[0] || v;
    var steps = (course.steps || (v.courses ? v.courses[0].steps : [])).slice();
    // 肺炎球菌: 初回 2 回目が生後 12 か月を超えたら、初回 3 回目は行わない
    steps = steps.filter(function (s, i) { return !(s.dropAfter && given[i] && parse(given[i]) && toUtc(parse(given[i])) > toUtc(resolve(b, s.dropAfter))); });
    var labels = [course.one || v.one || v.doses[0].label].concat(steps.map(function (s) { return s.label; }));
    var gaps = [''].concat(steps.map(function (s) { return s.gap || ''; }));
    if (!given.length) return null;
    var two = v.two && first && toUtc(first) <= toUtc(resolve(b, v.two.to));

    var days = [];
    function earliest(i) {   // i 回目（0 から）の最初の日
      var s = steps[i - 1], base = s.from == null ? i - 1 : s.from, d = after(days[base], s);
      if (s.min) d = later(d, resolve(b, s.min));
      return d;
    }
    function fail(i, kind) { return { labels: labels, gaps: gaps, done: days.map(fmt), next: null, error: { index: i, kind: kind } }; }
    // 2 回で終える受け方で終わったか（HPV）
    function finished() { return days.length === steps.length + 1 || (two && days.length === 2 && toUtc(days[1]) >= toUtc(after(days[0], v.two))); }
    for (var i = 0; i < given.length && i < labels.length; i++) {
      var d = parse(given[i]);
      if (!d || (i && toUtc(d) <= toUtc(days[i - 1]))) return fail(i, 'order');
      if (fmt(d) > today) return fail(i, 'future');
      if (toUtc(d) < toUtc(from) || toUtc(d) > toUtc(end)) return fail(i, 'range');
      if (i && toUtc(d) < toUtc(earliest(i))) return fail(i, 'short');
      days.push(d);
      if (finished()) break;
    }
    if (finished()) return { labels: labels.slice(0, days.length), done: days.map(fmt), next: null, error: null };

    var n = days.length, s = steps[n - 1], at = earliest(n), next = { label: s.label, state: 'date', from: fmt(at), std: null, usual: '', two: null, tail: false, overs: [] };
    next.ends = (v.ends || [{ label: '', to: v.target[1] }]).slice(s.endsFrom || 0).map(function (e) { return { label: e.label, to: fmt(resolve(b, e.to)) }; });
    var limit = s.limit && resolve(b, s.limit);
    // すぐ前の回でない回から数える間隔（B型肝炎の 3 回目）は、前の回との間隔が実施要領の字に無い。前の回から 27 日あかない日は出さない
    var near = s.from != null && s.from < n - 1 && toUtc(at) < toUtc(after(days[n - 1], { days: 27 }));
    if (today > fmt(end)) next.state = 'ended';
    else if (near || (limit && (toUtc(at) > toUtc(limit) || today > fmt(limit)))) next.state = 'ask';
    else if (toUtc(at) > toUtc(end)) next.state = 'over';
    if (next.state === 'over') next.overs = [{ label: s.label, index: n, from: fmt(at), to: fmt(end), days: Math.round((toUtc(at) - toUtc(end)) / 86400000) }];
    if (next.state !== 'date') { next.from = next.state === 'over' ? next.from : ''; return { labels: labels, gaps: gaps, done: days.map(fmt), next: next, error: null }; }
    // 標準の時期: 間隔か年齢で決まる範囲のうち、最初の日から期間の終わりまで
    var std = null;
    if (s.age) std = [resolve(b, s.age[0]), resolve(b, s.age[1])];
    else if (s.std) std = s.std.map(function (x) { return after(days[n - 1], s.days != null ? { days: x } : { months: x }); });
    if (std) { std = [later(std[0], at), earlier(std[1], end)]; if (toUtc(std[0]) <= toUtc(std[1])) next.std = { from: fmt(std[0]), to: fmt(std[1]) }; }
    // 標準の日。間隔をあけられないか、その日に受けると後の回が期間の後になる時は出さない
    function usual(u, min, then) { var d = after(days[u.from], u); return toUtc(d) >= toUtc(min) && toUtc(then ? after(d, then) : d) <= toUtc(end) ? fmt(d) : ''; }
    if (s.usual) next.usual = usual(s.usual, at, steps[n]);
    if (two && n === 1) { var t = after(days[0], v.two); next.two = { from: fmt(t), usual: usual(v.two.usual, t) }; }
    // 次の回は間に合っても、その後の回が期間の後になるか（いちばん短い間隔で）
    if (!v.ends && !next.two) {
      var kept = days.slice(); days.push(later(at, parse(today)));
      while (days.length <= steps.length) days.push(later(earliest(days.length), addDays(days[days.length - 1], 1)));
      next.tail = steps.length > n && toUtc(days[days.length - 1]) > toUtc(end);
      // 期間の後になる回と、間隔から数えた最初の日・期間の終わりから何日後か。前の回との間隔が字に無い回（B型肝炎の 3 回目）が、前の回から 27 日あかない時は日を出さない
      if (next.tail) next.overs = days.map(function (d, i) { return { label: labels[i], index: i, from: fmt(d), days: Math.round((toUtc(d) - toUtc(end)) / 86400000), near: i > n && steps[i - 1].from != null && steps[i - 1].from < i - 1 && toUtc(d) < toUtc(after(days[i - 1], { days: 27 })) }; })
        .filter(function (o) { return o.index > n && o.days > 0 && !o.near; }).map(function (o) { return { label: o.label, index: o.index, from: o.from, to: fmt(end), days: o.days }; });
      days = kept;
    }
    return { labels: labels, gaps: gaps, done: days.map(fmt), next: next, error: null };
  }

  /** 受けた日が入ったワクチンの行（受けた回・次の回・その後の回） */
  function progressRows(v, p, base, today) {
    var rows = p.done.map(function (d, i) { return Object.assign({}, base, { dose: p.labels[i], status: 'done', done: d }); });
    var x = p.next;
    if (x) {
      var st = x.state === 'ended' ? 'ended' : x.state !== 'date' ? 'ask' : today < (x.std || x).from ? (today < x.from ? 'before' : 'open') : !x.std ? 'open' : today <= x.std.to ? 'now' : 'late';
      rows.push(Object.assign({}, base, { dose: x.label, status: st, std: x.std, next: x }));
    }
    function over(i) { return x && x.overs.filter(function (o) { return o.index === i; })[0] || null; }
    p.labels.forEach(function (l, i) { if (i >= p.done.length + (x ? 1 : 0)) rows.push(Object.assign({}, base, { dose: l, gap: p.gaps[i], over: over(i), status: x && x.state === 'ended' ? 'ended' : over(i) ? 'ask' : 'follow' })); });
    return rows.map(function (r, i) { return Object.assign(r, { id: v.id + '-p' + i, first: i === 0, progress: true }); });
  }

  /**
   * 生年月日から一覧を作る
   * @param {string} birth 'YYYY-MM-DD'  @param {string} today 'YYYY-MM-DD'
   * @param {object} [given] 受けた日。{ hepb: ['2026-07-01', ''], … }。1 回目が無いか合わないワクチンの行は、受けた日が無い時と同じ。途中の回が合わない時は、その前の回までを出し、次の回は出さない
   * @returns {{rows, now, next}} rows はワクチン・回ごと。now は標準の時期に入っている回、next はこれから始まる最初の回の日
   */
  function schedule(birth, today, given) {
    var b = parse(birth);
    if (!b) return null;
    var rows = [];
    V.VACCINES.forEach(function (v) {
      var target = range(b, v.target);
      var ends = (v.ends || []).map(function (e) { return { label: e.label, to: fmt(resolve(b, e.to)) }; });
      var p = given && today ? progress(b, v, given[v.id], today) : null;
      if (p && p.done.length) {
        rows = rows.concat(progressRows(v, p, { vaccine: v.id, name: v.name, short: v.short, girls: !!v.girls, std: null, stdText: '', gap: '', target: target, targetText: v.targetText, note: v.note, ends: ends, lastStart: null, lateStart: null, lateNote: '' }, today));
        return;
      }
      var last = v.lastStart ? lastStart(v.steps, resolve(b, v.target[1])) : '';
      v.doses.forEach(function (d, i) {
        var std = range(b, d.std), st = today ? status(today, std, target) : null;
        rows.push({ id: v.id + '-' + i, vaccine: v.id, name: v.name, short: v.short, girls: !!v.girls, dose: d.label, first: i === 0,
          std: std, stdText: d.stdText || '', gap: d.gap || '', target: target, targetText: v.targetText, note: v.note,
          status: st, ends: ends,
          lastStart: i === 0 && last && st !== 'ended' ? { to: last, passed: !!today && today > last } : null, lateStart: st === 'late' ? lateStart(b, d.lateStart, today) : null,
          lateNote: st === 'late' && d.lateNote ? d.lateNote : '' });   // lateNote: 過ぎた後は国がすすめていない回だけ
      });
    });
    var now = rows.filter(function (r) { return r.status === 'now'; });
    var upcoming = rows.filter(function (r) { return r.status === 'before' && r.std; }).sort(function (a, c) { return a.std.from < c.std.from ? -1 : a.std.from > c.std.from ? 1 : 0; });
    var next = upcoming.length ? { date: upcoming[0].std.from, rows: upcoming.filter(function (r) { return r.std.from === upcoming[0].std.from; }) } : null;
    var late = rows.filter(function (r) { return r.status === 'late'; });
    return { birth: birth, rows: rows, now: now, next: next, late: late };
  }

  /** 期間が終わった MR の行のうち、令和6年度のワクチンの不足で延長に当たり得る子か。当たり得れば延長の終わりの日、なければ '' */
  function extended(r, today) {
    var e = V.MR_EXT;
    return e.ids.indexOf(r.vaccine) >= 0 && r.status === 'ended' && r.target.to >= e.from && r.target.to <= e.to && today <= e.until ? e.until : '';
  }
  /** いま受ける回が在る生ワクチンが 2 種類以上並ぶか（この間隔の内に受けた生ワクチンも数える） */
  function live(s, today) {
    var ids = V.LIVE.ids.filter(function (id) {
      return s.rows.some(function (r) {
        return r.vaccine === id && (r.done ? today < fmt(after(parse(r.done), V.LIVE)) : r.status === 'now' || r.status === 'late' || (r.next && r.status !== 'ended'));
      });
    });
    return ids.length > 1;
  }

  /** 'YYYY-MM-DD' → '2026年5月10日' */
  function ja(s) { var o = parse(s); return o ? o.y + '年' + o.m + '月' + o.d + '日' : ''; }
  /** 'YYYY-MM-DD' → '2026/5/10'（表用の短い形） */
  function short(s) { var o = parse(s); return o ? o.y + '/' + o.m + '/' + o.d : ''; }

  var api = { parse: parse, fmt: fmt, reachMonths: function (b, n) { return fmt(reachMonths(parse(b), n)); },
    schoolStart: function (b) { return fmt(schoolStart(parse(b))); }, resolve: function (b, spec) { return fmt(resolve(parse(b), spec)); },
    after: function (d, gap) { return fmt(after(parse(d), gap)); },
    progress: function (birth, id, given, today) { return progress(parse(birth), V.VACCINES.filter(function (v) { return v.id === id; })[0], given, today); },
    schedule: schedule, status: status, extended: extended, live: live, ja: ja, short: short };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Yobosesshu = api;
})(this);
