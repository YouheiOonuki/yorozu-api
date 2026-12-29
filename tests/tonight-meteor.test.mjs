// 今夜の星空の流星群（yorozu-plans Q-2698）: 見ごろの夜だけ meteor が入り、放射点の昇る時刻が県ごとに合う
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import W from '../src/index.mjs';
import { tonight, moonAge, PREF_NAMES } from '../src/tonight.mjs';
import Astro from '../vendor/hoshizora-night/engine/astro.js';
import Events from '../vendor/hoshizora-night/engine/official-events.js';

const at = (pref, date) => tonight({ pref, date });
const min = (r) => Date.parse(`${r.riseDay}T${r.rise}:00+09:00`) / 60000;

test('2027-01-03 の夜の放射点: 東京 22:27・福岡 23:28・那覇 翌 0:40 から 3 分以内、札幌は沈まない', () => {
  for (const [pref, want] of [['東京', '2027-01-03T22:27'], ['福岡', '2027-01-03T23:28'], ['沖縄', '2027-01-04T00:40']]) {
    const m = at(pref, '2027-01-03').meteor;
    assert.equal(m.name, 'しぶんぎ座流星群');
    assert.deepEqual([m.radiant.up, m.radiant.neverSets], [false, false], pref);
    assert.ok(Math.abs(min(m.radiant) - Date.parse(want + ':00+09:00') / 60000) <= 3, `${pref} ${m.radiant.rise}`);
  }
  assert.deepEqual(at('北海道', '2027-01-03').meteor.radiant, { up: true, neverSets: true, rise: null, riseDay: null });
});

test('国立天文台の字のまま', () => {
  const { radiant, ...m } = at('東京', '2027-01-03').meteor;
  assert.deepEqual(m, { id: 'quadrantids', name: 'しぶんぎ座流星群', peak: '2027-01-04 12:00', best: '4日未明（最も多いのは5時ごろ）', bestPassed: false, rate: '1時間に15〜20個程度', moon: '月の条件は良い。流星数は年による当たり外れが大きい' });
});

test('見ごろの夜を過ぎたか: 見ごろの時刻の在る夜までは false、その次の夜は true。どの群も見ごろの時刻を持つ', () => {
  for (const [date, want] of [['2027-01-03', false], ['2027-01-04', true], ['2027-08-12', false], ['2027-08-13', false], ['2027-12-14', false], ['2027-12-15', true]]) {
    for (const pref of ['東京', '北海道']) assert.equal(at(pref, date).meteor.bestPassed, want, pref + ' ' + date);
  }
  for (const m of Events.METEOR_PEAKS) assert.match(m.view, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+09:00$/, m.shower);
});

test('入る夜は極大から 24 時間以内だけ', () => {
  const nights = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10)).filter((d) => at('東京', d).meteor);
  assert.deepEqual(nights('2026-12-28', 14), ['2027-01-03', '2027-01-04']);
  assert.deepEqual(nights('2027-08-06', 14), ['2027-08-12', '2027-08-13']);
  assert.deepEqual(nights('2027-12-08', 14), ['2027-12-14', '2027-12-15']);
  assert.deepEqual(nights('2027-04-15', 90), [], '放射点の位置を持たない群は入れない');
  for (const pref of ['東京', '福岡', '沖縄', '北海道']) for (const date of ['2027-01-02', '2027-06-15']) assert.equal(at(pref, date).meteor, null, pref + ' ' + date);
});

test('47 都道府県: 21 時に出ていなければ、翌 6 時までに昇る', () => {
  for (const pref of PREF_NAMES) for (const date of ['2027-01-03', '2027-08-13', '2027-12-14']) {
    const r = at(pref, date).meteor.radiant;
    assert.equal(r.up, r.rise === null, `${pref} ${date}`);
    if (r.neverSets) assert.ok(r.up, pref);
  }
});

test('date なし: 日本時間の 6 時より前は前の日の夜、6 時からはその日の夜（Q-2707）', () => {
  const now = (s, o = {}) => tonight({ pref: '福岡', now: Date.parse(s + '+09:00'), ...o });
  const r = now('2027-01-04T01:00');
  assert.deepEqual([r.date, r.at, r.meteor.bestPassed], ['2027-01-03', '2027-01-03 21:00', false]);
  assert.ok(Math.abs(min(r.meteor.radiant) - Date.parse('2027-01-03T23:28:00+09:00') / 60000) <= 3, r.meteor.radiant.rise);
  assert.deepEqual(r, at('福岡', '2027-01-03'), 'date を渡した時と同じ返り');
  for (const [s, want] of [['2027-01-03T23:59:59', '2027-01-03'], ['2027-01-04T00:00', '2027-01-03'], ['2027-01-04T05:59:59', '2027-01-03'], ['2027-01-04T06:00', '2027-01-04'], ['2027-01-04T21:00', '2027-01-04'], ['2027-01-01T03:00', '2026-12-31']]) assert.equal(now(s).date, want, s);
  for (const s of ['2027-01-04T01:00', '2027-01-04T06:00', '2028-05-05T03:00']) assert.equal(now(s, { date: '2027-01-04' }).date, '2027-01-04', s);
});

test('date なしの未明: 出典も、返りの日付と同じ夜を指す（/v1 と MCP。Q-2707）', async () => {
  const urls = (j) => j.meta.source.filter((s) => s.url.includes('nao.ac.jp')).length;
  try {
    // 1 月 5 日の 1 時は 4 日の夜（極大から 24 時間以内）、6 時は 5 日の夜（流星群なし）。1 月 3 日の 1 時は 2 日の夜（なし）、6 時は 3 日の夜
    for (const [s, date, n] of [['2027-01-05T01:00', '2027-01-04', 1], ['2027-01-05T06:00', '2027-01-05', 0], ['2027-01-03T01:00', '2027-01-02', 0], ['2027-01-03T06:00', '2027-01-03', 1]]) {
      mock.timers.enable({ apis: ['Date'], now: Date.parse(s + '+09:00') });
      const v1 = await (await W.fetch(new Request('http://localhost/v1/tonight'))).json();
      const m = await (await W.fetch(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tonight_sky_japan', arguments: {} } }) }))).json();
      mock.timers.reset();
      for (const j of [v1, JSON.parse(m.result.content[0].text)]) assert.deepEqual([j.result.date, !!j.result.meteor, urls(j)], [date, n === 1, n], s);
    }
  } finally { mock.timers.reset(); }
});

test('極大の値を持つ期間: 外の日は covered が false で、流星群の無い夜（covered が true で meteor が null）と分かれる（Q-2708）', () => {
  const { from, to } = Events.COVERAGE;
  const day = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);
  const get = (date) => { const { meteor, meteorRange } = at('福岡', date); return [meteor?.id ?? null, meteorRange.covered]; };
  assert.deepEqual(get('2028-01-03'), [null, false]);
  assert.deepEqual(get('2027-06-15'), [null, true]);
  assert.deepEqual(get('2027-01-03'), ['quadrantids', true]);
  assert.deepEqual([day(from, -1), from, to, day(to, 1)].map((d) => get(d)[1]), [false, true, true, false]);
  assert.deepEqual(at('福岡', '2028-01-03').meteorRange, { covered: false, from, to, lastPeak: '2027-12-15' });
  // 期間は写しの表と合う: どの極大も期間の中に在り、流星群を返す夜は covered
  for (const m of Events.METEOR_PEAKS) assert.ok(m.peak.slice(0, 10) >= from && m.peak.slice(0, 10) <= to, m.shower + ' ' + m.peak);
  for (let d = day(from, -3); d <= day(to, 3); d = day(d, 1)) { const [id, covered] = get(d); assert.ok(!id || covered, d); }
});

test('出典: 流星群の夜だけ、国立天文台の頁が付く', async () => {
  const src = async (date) => (await (await W.fetch(new Request('http://localhost/v1/tonight?pref=' + encodeURIComponent('福岡') + '&date=' + date))).json()).meta.source.map((s) => s.url);
  assert.ok((await src('2027-01-03')).includes('https://www.nao.ac.jp/astro/sky/2027/01-topics03.html'));
  assert.ok(!(await src('2027-01-02')).some((u) => u.includes('nao.ac.jp')));
});

test('知らない欄の now は 400。確かめの前の値で落ちない（出典の組み立てに渡らない）', async () => {
  for (const q of ['now=x', 'now=99999999999999999', 'date=2027-99-99', 'date=x']) {
    const r = await W.fetch(new Request('http://localhost/v1/tonight?' + q));
    assert.deepEqual([r.status, (await r.json()).result.error], [400, q.split('=')[0]], q);
  }
  const r = await W.fetch(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tonight_sky_japan', arguments: { now: 'x' } } }) }));
  assert.match(await r.text(), /now/);
});

test('確かめを通らない形の値は 400。どの口も meta で落ちない', async () => {
  for (const [name, body, key] of [['tonight', { date: { toString: 1 } }, 'date'], ['nenmatsu', { income: 5000000, year: { toString: 1 } }, 'year'], ['nenmatsu', { year: { toString: 1 } }, 'income'], ['shaho', { weeklyHours: 25, employer: '51+', monthlyWage: { toString: 1, valueOf: 1 } }, 'monthlyWage']]) {
    const r = await W.fetch(new Request('http://localhost/v1/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    assert.deepEqual([r.status, (await r.json()).result.error], [400, key], name);
  }
});

test('放射点の時刻: 47 都道府県 × 流星群を返す夜の全部で、速くする前（main 4615788）の返りと同じ（Q-2727）', () => {
  const want = JSON.parse(readFileSync(new URL('./meteor-answers.json', import.meta.url), 'utf8'));
  const { from, to } = Events.COVERAGE;
  const nights = [];
  for (let d = from; d <= to; d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)) if (at('東京', d).meteor) nights.push(d);
  assert.deepEqual(nights, Object.keys(want));
  for (const d of nights) {
    const got = Object.fromEntries(PREF_NAMES.map((p) => { const r = at(p, d).meteor.radiant; return [p, r.neverSets ? '沈まない' : r.up ? '出ている' : `${r.riseDay} ${r.rise}`]; }));
    assert.deepEqual(got, want[d], d);
  }
});

test('月齢: 飛ばしながらさかのぼっても、1 時間ずつさかのぼった値と 1 ミリ秒も違わない（Q-2727）', () => {
  const el = (t) => { const d = Astro.moon(t).lon - Astro.sun(t).lon; return ((d % Astro.TAU) + Astro.TAU) % Astro.TAU; };
  const slow = (ms) => {
    let hi = ms, lo = ms - 3600e3;
    for (let i = 0; i < 24 * 31; i++, hi = lo, lo -= 3600e3) if (el(lo) > el(hi)) break;
    while (hi - lo > 60e3) { const mid = (lo + hi) / 2; if (el(mid) > el(hi)) lo = mid; else hi = mid; }
    return (ms - hi) / 86400e3;
  };
  for (let i = 0; i < 400; i++) { const ms = Date.parse('2026-01-01T12:00:00Z') + i * 2.37 * 864e5; assert.equal(moonAge(ms), slow(ms), new Date(ms).toISOString()); }
});

test('読めない日付でも、月齢の計算が終わる', () => {
  assert.ok(Number.isNaN(moonAge(NaN)));
});
