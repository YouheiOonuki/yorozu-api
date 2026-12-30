// 年末調整の入力の検査（yorozu-plans QUEUE Q-2290）: 知らない値・知らない欄を黙って既定に落とさず、どの欄の何が、どの値なら通るかを返す。通る値の答えは lib と同じ
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import W from '../src/index.mjs';
import { mcp, mcpTools } from '../src/app.mjs';
import { CALCS } from '../src/calcs.mjs';
import Nenmatsu from '../vendor/seido-keisan/lib/nenmatsu.js';

const TOOL = 'calc_year_end_tax_adjustment';
const calc = CALCS.find((c) => c.name === 'nenmatsu');
const props = mcpTools().find((t) => t.name === TOOL).inputSchema.properties;
const item = props.relatives.items.properties;
const post = async (body) => { const r = await W.fetch(new Request('http://localhost/v1/nenmatsu', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
const get = async (q) => { const r = await W.fetch(new Request('http://localhost/v1/nenmatsu?' + new URLSearchParams(q))); return { status: r.status, ...(await r.json()) }; };
const tool = (args) => mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: TOOL, arguments: args } }).result;
const income = 5000000;

test('schema の enum は、lib が受ける値と同じ集合。どの値も説明に在る', () => {
  const src = readFileSync(new URL('../vendor/seido-keisan/lib/nenmatsu.js', import.meta.url), 'utf8');
  const list = (re) => JSON.parse(re.exec(src)[1].replaceAll("'", '"'));
  const SHOGAI = list(/var SHOGAI = (\[.*?\])/), AGES = list(/var AGES = (\[.*?\])/), TYPES = list(/var INCOME_TYPES = (\[.*?\])/);
  assert.deepEqual(item.age.enum, AGES);
  assert.deepEqual(item.shogai.enum, SHOGAI);
  assert.deepEqual(props['spouse.shogai'].enum, SHOGAI);
  assert.deepEqual(item.incomeType.enum, TYPES);
  assert.deepEqual(props['spouse.incomeType'].enum, TYPES);
  assert.deepEqual(props['self.shogai'].enum, list(/shogai: pick\(sf\.shogai, (\[.*?\])/));
  assert.deepEqual(props['self.kafu'].enum, list(/kafu: pick\(sf\.kafu, (\[.*?\])/));
  for (const p of [...Object.values(props), ...Object.values(item)]) for (const v of (p.type === 'string' && p.enum) || []) assert.ok(p.description.split(v + '（').length > 1 && p.description.split(v + ' (').length > 1, v);
  assert.deepEqual(props.year.enum, [2025, 2026]);
  for (const v of AGES) assert.ok(item.age.description.includes(v + '（') && calc.params.relatives.includes(v + '（'), v);
});

test('引数の欄は、lib の normalizeInput が読む欄と同じ', () => {
  const norm = Nenmatsu.normalizeInput({ relatives: [{}] });
  const keys = Object.entries(norm).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).map((c) => k + '.' + c) : [k]));
  // 寄附（kifu）は画面だけの欄。年末調整の計算には入らないので、口は受けずに断る
  assert.deepEqual(Object.keys(calc.params).filter((k) => k !== 'year').sort(), keys.filter((k) => !k.startsWith('kifu.')).sort());
  assert.equal(calc.check({ income, kifu: { amount: 50000 } })?.error, 'kifu');
  assert.deepEqual(Object.keys(item).sort(), Object.keys(norm.relatives[0]).sort());
});

test('通る値の全部の組の答えが lib と同じ', () => {
  const B = [true, false];
  const people = item.age.enum.flatMap((age) => item.incomeType.enum.flatMap((incomeType) => item.shogai.enum.map((shogai) => ({ age, incomeType, shogai, amount: 900000 }))));
  const spouses = B.flatMap((has) => props['spouse.incomeType'].enum.flatMap((incomeType) => B.flatMap((over70) => props['spouse.shogai'].enum.map((shogai) => ({ has, incomeType, over70, shogai, amount: 900000 })))));
  const selves = props['self.shogai'].enum.flatMap((shogai) => props['self.kafu'].enum.flatMap((kafu) => B.map((kinro) => ({ shogai, kafu, kinro }))));
  let n = 0;
  for (const year of [2025, 2026]) for (const inc of [income, 9600000]) for (const p of people) for (const spouse of spouses) for (const self of selves) {
    const input = { year, income: inc, spouse, self, relatives: [p] };
    if (calc.check(input)) assert.fail(JSON.stringify([input, calc.check(input)]));
    const got = calc.run(input);
    const want = Nenmatsu.calc(input, year, { chosei: 'auto' });
    if (got.nenzei !== want.nenzei || got.kojo !== want.kojo || got.taxable !== want.taxable) assert.fail(JSON.stringify(input));
    n += 1;
  }
  assert.equal(n, 2 * 2 * 48 * 32 * 18);
});

test('知らない値は 400・MCP は isError。欄の名前・送った値・通る値を日英で返す', async () => {
  const cases = [
    [{ relatives: [{ age: 'u16' }, { age: 10 }] }, 'relatives.1.age', ['10', 'u16（16歳未満）', '23-69 (23 to 69)']],
    [{ relatives: [{ age: 70 }] }, 'relatives.0.age', ['70（70歳以上）']],
    [{ relatives: [{ shogai: 'severe' }] }, 'relatives.0.shogai', ['"severe"', 'dokyo（同居特別障害者）']],
    [{ relatives: [{ incomeType: 'salary' }] }, 'relatives.0.incomeType', ['kyuyo']],
    [{ relatives: [{ amount: '100万' }] }, 'relatives.0.amount', ['"100万"']],
    [{ relatives: [{ age: 'u16', shougai: 'dokyo' }] }, 'relatives.0.shougai', ['relatives.0.shogai']],
    [{ relatives: [null] }, 'relatives.0', ['null']],
    [{ relatives: ['u16'] }, 'relatives.0', ['age']],
    [{ relatives: 2 }, 'relatives', ['2']],
    [{ relatives: { age: 'u16' } }, 'relatives', ['age']],
    [{ relatives: Array(21).fill({ age: 'u16' }) }, 'relatives', ['20']],
    [{ spouse: true }, 'spouse', ['spouse', 'has']],
    [{ spouse: { has: 'false' } }, 'spouse.has', ['true']],
    [{ spouse: { has: 'yes' } }, 'spouse.has', ['"yes"']],
    [{ spouse: { has: true, amount: -1 } }, 'spouse.amount', ['-1']],
    [{ spouse: { has: true, income: 1 } }, 'spouse.income', ['spouse.amount']],
    [{ self: { shogai: 'dokyo' } }, 'self.shogai', ['tokubetsu']],
    [{ self: { kafu: 'widow' } }, 'self.kafu', ['kafu（寡婦）']],
    [{ seimei: { ippan: 1 } }, 'seimei.ippan', ['seimei.newIppan']],
    [{ jishin: 50000 }, 'jishin', ['oldLong']],
    [{ shakai: '七十万' }, 'shakai', ['"七十万"']],
    [{ kids: 2 }, 'kids', ['relatives']],
    [{ choseiFamily: 'maybe' }, 'choseiFamily', ['true']],
    [{ year: 'reiwa8' }, 'year', ['2026']],
    [{ year: 2030 }, 'year', ['2026']],
  ];
  for (const [part, error, words] of cases) {
    const p = await post({ income, ...part });
    assert.equal(p.status, 400, error);
    assert.equal(p.result.ok, false);
    assert.equal(p.result.error, error);
    assert.ok(p.meta.source.length);
    for (const w of words) assert.ok(p.result.message.includes(w), error + ': ' + p.result.message);
    const t = tool({ income, ...part });
    assert.equal(t.isError, true, error);
    assert.deepEqual(t.structuredContent.result, p.result);
  }
  // 平らな形（GET・MCP）でも同じ欄の名前で返る。JSON の本文に平らな名前を入れたときは入れ子で送ると返す
  assert.equal((await get({ income, 'relatives.0.age': '10' })).result.error, 'relatives.0.age');
  assert.equal(tool({ income, 'relatives.0.age': 10 }).structuredContent.result.error, 'relatives.0.age');
  assert.match((await post({ income, 'spouse.has': true })).result.message, /入れ子/);
});

test('空・省略・桁区切り・文字の true・GET の 1 は、今までと同じく通る', async () => {
  const same = async (got, want) => { assert.equal(got.status, 200); assert.deepEqual(got.result, JSON.parse(JSON.stringify(Nenmatsu.calc(want, 2026)))); };
  await same(await post({ income: '5,000,000円', shakai: '', spouse: null, relatives: null, self: {}, seimei: '', year: '' }), { income });
  await same(await post({ income, relatives: [{}, { age: '', amount: null }] }), { income, relatives: [{}, {}] });
  await same(await post({ income, spouse: { has: 'true', over70: 1 } }), { income, spouse: { has: true, over70: true } });
  await same(await get({ income, 'spouse.has': '1', 'spouse.over70': 'false', 'relatives.0.age': '70' }), { income, spouse: { has: true }, relatives: [{ age: '70' }] });
  await same(await get({ income, 'relatives.1.age': 'u16' }), { income, relatives: [, { age: 'u16' }] });
  const ok = tool({ income, 'spouse.has': 'true', 'relatives.0.age': '16-18' });
  assert.ok(!('isError' in ok));
  assert.equal(ok.structuredContent.result.ok, true);
});

test('欄の数え上げは長い入力でも止まらない（relatives の大きな添字）・返す字に入力を長く写さない', async () => {
  assert.equal((await get({ income, 'relatives.4000000000.age': 'u16' })).result.error, 'relatives');
  assert.ok((await post({ income, ['x'.repeat(50000)]: 1 })).result.message.length < 1000);
  assert.ok((await post({ income, relatives: [{ age: 'x'.repeat(50000) }] })).result.message.length < 1000);
});
