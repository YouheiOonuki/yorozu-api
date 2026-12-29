// 高額療養費の窓口の割合（rows[].rate）を省いた時: node --test tests/*.test.mjs
// 期待値は、厚生労働省「高額療養費制度の見直しについて」4・5 ページの「負担割合」の列と注から（https://www.mhlw.go.jp/content/10904750/001726232.pdf）。
// 70 歳未満 3 割（義務教育就学前は 2 割）、70 歳以上は現役並み 3 割・ほかの 70〜74 歳 2 割・75 歳以上 1 割（課税所得 28 万円以上かつ年金収入等 200 万円以上は 2 割）。
// 2027 年 8 月からの表は、年収約 200 万〜約 370 万円の 2 つの区分が 70 歳以上の全員 2 割
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';
import KogakuV from '../vendor/seido-keisan/lib/kogaku-values.js';
import { mcpTools } from '../src/app.mjs';

const post = async (body) => (await W.fetch(new Request('http://localhost/v1/kogaku', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json().then((j) => j.result);
const get = async (q) => (await W.fetch(new Request('http://localhost/v1/kogaku?' + new URLSearchParams(q)))).json().then((j) => j.result);
const GENEKI = /^(a|i|u)\d?$/;   // 現役並み（年収約 370 万円から）の区分の id
const NARROW = ['e1', 'e2'];     // 2027 年 8 月からの、年収約 200 万〜約 370 万円
const want = (age, plan, cat) => (age === 'u70' && plan === 'kenpo' ? 0.3 : GENEKI.test(cat) ? 0.3 : plan === 'kenpo' ? 0.2 : NARROW.includes(cat) ? 0.2 : 0.1);

test('割合を省くと、年齢・保険・区分・診療月から決める。同じ割合を渡した時と、額が同じ', async () => {
  let n = 0;
  for (const p of KogakuV.PERIODS) for (const c of p.cats) for (const [age, plan] of [['u70', 'kenpo'], ['o70', 'kenpo'], ['o70', 'kouki']]) for (const place of ['in', 'out']) {
    const row = { cost: 200000, age, place };
    const name = [p.id, c.id, age, plan, place].join(' ');
    const r = await post({ period: p.id, cat: c.id, plan, rows: [row] });
    const rate = want(age, plan, c.id);
    assert.equal(r.rows[0].rate, rate, name);
    assert.equal(r.paid, 200000 * rate, name);
    const { note, note_en, ...rest } = r;
    assert.deepEqual(rest, await post({ period: p.id, cat: c.id, plan, rows: [{ ...row, rate }] }), name);
    n++;
  }
  assert.equal(n, KogakuV.PERIODS.reduce((s, p) => s + p.cats.length, 0) * 6);
});

test('診療月を省くと、今月の表で決める', async () => {
  const at = async (ymd, cat) => { mock.timers.enable({ apis: ['Date'], now: Date.parse(ymd + 'T12:00:00+09:00') }); try { return await post({ cat, plan: 'kouki', rows: [{ cost: 200000, place: 'out' }] }); } finally { mock.timers.reset(); } };
  assert.deepEqual([(await at('2027-07-31', 'e')).paid, (await at('2027-08-01', 'e1')).paid], [20000, 40000]);
});

test('区分だけで決まらない時は、使った割合と、割合を入れると正確な事が note に入る', async () => {
  const K = { period: 'r8', cat: 'e', plan: 'kouki', rows: [{ cost: 300000 }] };
  const k = await post(K);
  assert.match(k.note, /^rows\.0 は窓口の割合を入れていないので、1割で計算した。.*2割.*窓口の割合（rows\.0\.rate）を入れると正確。$/);
  assert.match(k.note_en, /^No co-payment rate for rows\.0, so 10% is used\. .*20%.*Set rows\.0\.rate for an exact result\.$/);
  const c = await post({ period: 'r8', cat: 'u', rows: [{ cost: 300000 }] });
  assert.match(c.note, /^rows\.0 は窓口の割合を入れていないので、3割で計算した。小学校に入る前の子は2割。/);
  assert.match(c.note_en, /30% is used\. .*before elementary school.*20%/);
  // 当たる人を足した世帯: 決まる人（70〜74 歳）と、割合を入れた人は注に出ない
  const f = await post({ period: 'r8', cat: 'e', rows: [{ cost: 100000 }, { who: 'f1', cost: 100000, age: 'o70' }, { who: 'f2', cost: 100000, rate: 0.2 }, { who: 'f3', cost: 100000 }] });
  assert.match(f.note, /^rows\.0・rows\.3 は/);
  assert.match(f.note, /（rows\.0\.rate・rows\.3\.rate）/);
});

test('割合が決まる時・渡した時・計算しない時は、note が無い', async () => {
  for (const b of [
    { period: 'r8', cat: 'e', rows: [{ cost: 1, age: 'o70' }] }, { period: 'r8', cat: 'u', plan: 'kouki', rows: [{ cost: 1 }] }, { period: 'r8', cat: 'o', plan: 'kouki', rows: [{ cost: 1 }] },
    { period: 'r9', cat: 'e1', plan: 'kouki', rows: [{ cost: 1 }] }, { period: 'r9', cat: 'e3', plan: 'kouki', rows: [{ cost: 1 }] },
    { period: 'r8', cat: 'e', plan: 'kouki', rows: [{ cost: 1, rate: 0.1 }] }, { period: 'r8', cat: 'u', rows: [{ cost: 1, rate: '0.3' }] }, { period: 'r8', cat: 'u', rows: [{ cost: 0 }] }, { period: 'r8', cat: 'u' },
  ]) { const r = await post(b); assert.deepEqual([r.note, r.note_en], [undefined, undefined], JSON.stringify(b)); }
});

test('割合を渡した時の額は、区分や月を見て替えない。空の字は省いた時と同じ', async () => {
  for (const rate of [0.1, 0.2, 0.3]) for (const [cat, period] of [['u', 'r8'], ['e', 'r8'], ['e1', 'r9']]) {
    assert.equal((await get({ period, cat, plan: 'kouki', 'rows.0.cost': 200000, 'rows.0.rate': rate })).paid, 200000 * rate);
  }
  assert.equal((await get({ period: 'r8', cat: 'u', plan: 'kouki', 'rows.0.cost': 200000, 'rows.0.rate': '' })).paid, 60000);
});

test('引数の説明（/v1・MCP）が、省いた時の決め方を日英で書く', async () => {
  const d = mcpTools().find((t) => t.name === 'calc_high_cost_medical_expense').inputSchema.properties['rows.0.rate'].description;
  assert.match(d, /省略すると 年齢・保険・所得区分・診療月から決める/);
  assert.match(d, /decided from age, plan, income category and month .* if omitted$/);
  assert.doesNotMatch(d, /後期高齢者 0\.1|0\.1 with plan kouki/);
  const v1 = await (await W.fetch(new Request('http://localhost/v1'))).json();
  assert.equal(v1.calcs.find((c) => c.name === 'kogaku').params['rows.0.rate'], d);
});
