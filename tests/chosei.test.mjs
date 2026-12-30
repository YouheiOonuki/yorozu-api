// 住民税と手取りの所得金額調整控除（yorozu-plans QUEUE Q-2290、D1936）: 年末調整と同じ入れ方・同じ引数・同じ注意。答えは画面（lib の { chosei: 'auto' }）と同じ
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';
import { CALCS } from '../src/calcs.mjs';
import Juminzei from '../vendor/seido-keisan/lib/juminzei.js';
import TakeHome from '../vendor/seido-keisan/lib/take-home.js';
import ShoyoGensen from '../vendor/seido-keisan/lib/shoyo-gensen.js';

const plain = (x) => JSON.parse(JSON.stringify(x));
const http = async (path, body) => (await W.fetch(new Request('http://localhost' + path, body ? { method: 'POST', body: JSON.stringify(body) } : {}))).json();
const asks = (name) => {
  const tool = CALCS.find((c) => c.name === name).tool;
  const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, p + k + '.') : [[p + k, v]]));
  return [
    async (q) => (await http('/v1/' + name + '?' + new URLSearchParams(flat(q)))).result,
    async (q) => (await http('/v1/' + name, q)).result,
    async (q) => (await http('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: Object.fromEntries(flat(q)) } })).result.structuredContent.result,
  ];
};
const TOOLS = [
  { name: 'juminzei', base: { income: 10000000, shakai: 1400000 }, child: { relatives: [{ age: 'u16' }] }, low: { income: 8500000 }, edge: { income: 8500001 }, lib: (i, o) => Juminzei.calc(i, 2027, o), of: (r) => r.steps.find((s) => s.key === 'shotokuChosei')?.amount ?? 0 },
  { name: 'take-home', base: { amount: 10000000, period: 'year' }, child: { kids: { u16: 1 } }, low: { amount: 8500000, period: 'year' }, edge: { amount: 8500012, period: 'year' }, lib: (i, o) => TakeHome.calc(i, { ...o, gensen: ShoyoGensen }), of: (r) => r.tax.chosei },
];

for (const t of TOOLS) {
  test(t.name + ': 家族か choseiFamily で当たる時に入れ、分からない時は入れずに note を返す', async () => {
    const yearEnd = (await asks('nenmatsu')[1]({ income: 10000000 }));
    for (const ask of asks(t.name)) {
      const { note, note_en, ...r } = await ask(t.base);
      assert.deepEqual([note, note_en], [yearEnd.note, yearEnd.note_en]);
      assert.equal(t.of(r), 0);
      assert.deepEqual(r, plain(t.lib(t.base)));
      const yes = await ask({ ...t.base, choseiFamily: true });
      assert.equal(t.of(yes), 150000);
      assert.deepEqual(yes, plain(t.lib({ ...t.base, choseiFamily: true }, { chosei: 'auto' })));
      const child = await ask({ ...t.base, ...t.child });
      assert.equal(t.of(child), 150000);
      assert.ok(!('note' in child));
      assert.deepEqual(await ask({ ...t.base, choseiFamily: false }), r);
      assert.deepEqual(await ask(t.low), plain(t.lib(t.low)));
      assert.ok((await ask(t.edge)).note);
    }
  });
}

test('引数の説明は 3 本で同じ', () => {
  const [a, b, c] = ['nenmatsu', 'juminzei', 'take-home'].map((n) => CALCS.find((x) => x.name === n).params.choseiFamily);
  assert.ok(a);
  assert.deepEqual([b, c], [a, a]);
});

test('住民税の chosei（説明に無い引数）は、真なら必ず入れ、偽なら家族がいても入れない', async () => {
  const ask = asks('juminzei')[1];
  const base = { income: 10000000, relatives: [{ age: 'u16' }] };
  assert.deepEqual(await ask({ ...base, chosei: false }), plain(Juminzei.calc(base, 2027)));
  assert.deepEqual(await ask({ income: 10000000, chosei: true }), plain(Juminzei.calc({ income: 10000000, chosei: true }, 2027)));
});
