// 今夜の星空の流星群（yorozu-plans Q-2698）: 見ごろの夜だけ meteor が入り、放射点の昇る時刻が県ごとに合う
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';
import { tonight, PREF_NAMES } from '../src/tonight.mjs';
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
