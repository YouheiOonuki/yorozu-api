// 年末調整の所得金額調整控除（yorozu-plans QUEUE Q-2290、D1936）: 画面と同じ答えになる。分からない時は入れずに、引数の名前を返す
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';
import { CALCS } from '../src/calcs.mjs';
import { mcpTools } from '../src/app.mjs';
import Nenmatsu from '../vendor/seido-keisan/lib/nenmatsu.js';

const TOOL = 'calc_year_end_tax_adjustment';
const http = async (path, body) => (await W.fetch(new Request('http://localhost' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}))).json();
const get = async (q) => (await http('/v1/nenmatsu?' + new URLSearchParams(q))).result;
const post = async (b) => (await http('/v1/nenmatsu', b)).result;
const mcp = async (a) => (await http('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: TOOL, arguments: a } })).result.structuredContent.result;
const choseiOf = (r) => r.steps.find((s) => s.key === 'chosei')?.amount;

// 国税庁 令和8年分 年末調整のしかた 110rei.pdf 57〜59 ページ（seido-keisan の tests/nenmatsu.test.js と同じ入力）
const REI = {
  income: 8970000, withheld: 156670, shakai: 1386102, jutaku: 76500,
  seimei: { newIppan: 80000, oldIppan: 35000, kaigo: 80000, newNenkin: 30000, oldNenkin: 90000 },
  jishin: { jishin: 42000, oldLong: 14800 },
  spouse: { has: true, incomeType: 'shotoku', amount: 500000 },
  relatives: [{ age: '23-69', amount: 0 }, { age: '19-22', amount: 0 }, { age: '70dokyo', amount: 0, shogai: 'ippan' }, { age: '19-22', incomeType: 'shotoku', amount: 1000000 }],
};
const flatten = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatten(v, p + k + '.') : [[p + k, v]]));

test('国税庁の設例: 引数が無くても還付 115,270 円（GET・POST・MCP の入れ子と平ら）', async () => {
  const flat = Object.fromEntries(flatten(REI));
  for (const r of [await get(flat), await post(REI), await mcp(REI), await mcp(flat)]) {
    assert.equal(r.diff, 115270);
    assert.equal(r.nenzei, 41400);
    assert.equal(choseiOf(r), 47000);
    assert.ok(!('note' in r) && !('note_en' in r));
  }
});

test('家族から分からない時は入れず、入れていない事と引数の名前を日英で返す。足せば入る', async () => {
  const base = { income: 10000000, shakai: 1400000 };
  for (const ask of [get, post, mcp]) {
    const { note, note_en, ...r } = await ask(base);
    assert.deepEqual(r, JSON.parse(JSON.stringify(Nenmatsu.calc(base, 2026))));
    assert.match(note, /所得金額調整控除は入れていない.*choseiFamily=true/);
    assert.match(note_en, /exemption of amount of income adjustment is not included.*choseiFamily=true/);
    const yes = await ask({ ...base, choseiFamily: true });
    assert.equal(choseiOf(yes), 150000);
    assert.equal(yes.taxable, r.taxable - 150000);
    assert.ok(!('note' in yes));
    // 「いない」と答えた時は、入れず、何も足さない
    assert.deepEqual(await ask({ ...base, choseiFamily: false }), r);
  }
  // JSON の本文に文字で入れても同じ
  for (const v of [true, false]) assert.deepEqual(await post({ ...base, choseiFamily: String(v) }), await post({ ...base, choseiFamily: v }));
});

test('850 万円以下では何も足さない（ちょうどと 1 円超え）。計算できない時も足さない', async () => {
  for (const choseiFamily of [undefined, true, false]) {
    const input = { income: 8500000, ...(choseiFamily === undefined ? {} : { choseiFamily }) };
    assert.deepEqual(await post(input), JSON.parse(JSON.stringify(Nenmatsu.calc(input, 2026))));
  }
  assert.ok((await post({ income: 8500001 })).note);
  const over = await post({ income: 20000001 });
  assert.equal(over.ok, false);
  assert.ok(!('note' in over));
});

test('前からの引数 chosei を渡した答えは同じ（真なら必ず入れ、偽なら入れない）', async () => {
  for (const base of [REI, { income: 10000000 }, { income: 5000000 }]) {
    for (const chosei of [true, false]) {
      const want = JSON.parse(JSON.stringify(Nenmatsu.calc(base, 2026, { chosei })));
      for (const ask of [post, mcp]) assert.deepEqual(await ask({ ...base, chosei }), want);
    }
  }
});

test('引数の説明は日英で、REST の一覧と MCP で同じ字', async () => {
  const d = CALCS.find((c) => c.name === 'nenmatsu').params.choseiFamily;
  assert.match(d, /^23歳未満の扶養親族か、特別障害者.*給与が850万円を超え.* \/ Do you have a dependent relative under 23.*over 8,500,000 yen/);
  assert.equal((await http('/v1')).calcs.find((c) => c.name === 'nenmatsu').params.choseiFamily, d);
  const t = mcpTools().find((x) => x.name === TOOL);
  assert.equal(t.inputSchema.properties.choseiFamily.description, d);
  assert.ok(t.description.includes('choseiFamily = ' + d));
});
