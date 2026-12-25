// 入力の表と検査（yorozu-plans QUEUE Q-2290）: どの道具も、知らない値・知らない欄を黙って既定に落とさない。表の値と欄は、写した lib が受けるものと同じ
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import W from '../src/index.mjs';
import { mcp, mcpTools } from '../src/app.mjs';
import { CALCS } from '../src/calcs.mjs';
import Juminzei from '../vendor/seido-keisan/lib/juminzei.js';
import Kogaku from '../vendor/seido-keisan/lib/kogaku.js';
import KogakuV from '../vendor/seido-keisan/lib/kogaku-values.js';
import Shienkin from '../vendor/seido-keisan/lib/shienkin.js';
import Ikukyu from '../vendor/seido-keisan/lib/ikukyu.js';
import Iryohi from '../vendor/seido-keisan/lib/iryohi.js';
import Koko from '../vendor/seido-keisan/lib/koko.js';
import Dattai from '../vendor/seido-keisan/lib/pension-refund.js';
import TakeHome from '../vendor/seido-keisan/lib/take-home.js';

const by = Object.fromEntries(CALCS.map((c) => [c.name, c]));
const NOW = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
const LIBS = { juminzei: Juminzei, kogaku: Kogaku, shienkin: Shienkin, ikukyu: Ikukyu, iryohi: Iryohi, koko: Koko, dattai: Dattai, 'take-home': TakeHome };
// どの道具も通る最小の入力
const BASE = {
  juminzei: { income: 5000000, shakai: 700000 }, kogaku: { cat: Kogaku.periodFor(NOW).cats[0].id, rows: [{ cost: 1000000 }] }, 'nenkin-kuriage': { birth: '1961-04-02', kiso: 800000 },
  shienkin: { amount: 300000 }, invoice: { uriage: 5500000 }, wareki: { date: '令和8年1月1日' }, gakunen: { birth: '2018-05-01' }, tonight: {},
  ikukyu: { dueDate: '2026-10-01', salary: 300000 }, iryohi: { hiyo: 300000, income: 5000000, kojo: 1000000 }, koko: { fee: 450000 }, dattai: { ep: { months: 36, last: '2026-03', salary: 250000 } }, kaitei: {},
  'take-home': { amount: 300000 }, yobosesshu: { birth: '2026-01-15' }, naishin: { pref: 'tokyo', g: Object.fromEntries(['kokugo', 'shakai', 'sugaku', 'rika', 'eigo', 'ongaku', 'bijutsu', 'hotai', 'gika'].map((k) => [k, 3])) },
  shusseki: { total: 70, ratio: '2/3' }, atonannichi: { date: '2027-01-01' }, loan: { principal: 30000000, years: 35, rate: 1 }, denki: { items: [{ watt: 100, hours: 5, days: 30 }] },
  'denki-kaikae': { oldWatt: 100, newWatt: 50, hours: 5, days: 30 }, shaho: { weeklyHours: 25, employer: '51+' }, nenmatsu: { income: 5000000 },
};
// 欄の形は通り、計算の側が断る入力: [計算, 差し替える欄, error]
const RUN_BAD = [
  ['nenmatsu', { income: 100000000 }, 'income'], ['wareki', { date: '2026-02-30' }, 'date'], ['gakunen', { birth: 'abc' }, 'birth'], ['tonight', { pref: 'abc' }, 'pref'],
  ['ikukyu', { dueDate: '2026-02-30' }, 'dueDate'], ['ikukyu', { salary: undefined }, 'salary'], ['iryohi', { mode: 'shotoku' }, 'shotoku'], ['iryohi', { kojo: undefined }, 'kojo'],
  ['koko', { fee: undefined }, 'fee'], ['koko', { feeMode: 'unit' }, 'unitFee'], ['dattai', { ep: undefined }, 'ep.months'], ['kaitei', { date: '2026-02-30' }, 'date'],
  ['take-home', { amount: 0 }, 'amount'], ['take-home', { bonus: 100000000 }, 'amount'], ['yobosesshu', { birth: '2026-02-30' }, 'birth'], ['yobosesshu', { today: '2026-02-30' }, 'today'],
  ['naishin', { pref: 'kanagawa' }, 'g2'], ['naishin', { g: undefined }, 'g'], ['shusseki', { total: 0 }, 'total'], ['shusseki', { ratio: 'abc' }, 'ratio'],
  ['atonannichi', { date: '2026-02-30' }, 'date'], ['atonannichi', { end: '2026-02-30' }, 'end'], ['loan', { principal: 0 }, 'input'], ['loan', { years: 'abc' }, 'years'], ['loan', { rate: -1 }, 'input'],
  ['denki', { items: [] }, 'items'], ['denki-kaikae', { oldWatt: undefined }, 'oldWatt'], ['denki-kaikae', { method: 'annual' }, 'oldAnnualKwh'], ['shaho', { weeklyHours: 0 }, 'weeklyHours'],
];
const put = (input, path, v) => { const o = structuredClone(input); const s = path.split('.'); let at = o; s.slice(0, -1).forEach((k, i) => { at = at[k] ??= /^\d+$/.test(s[i + 1]) ? [] : {}; }); at[s.at(-1)] = v; return o; };
const read = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
const leaves = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (Array.isArray(v) ? leaves(v[0] ?? {}, at + k + '.0.') : v && typeof v === 'object' ? leaves(v, at + k + '.') : [at + k]));
const post = async (name, body) => { const r = await W.fetch(new Request('http://localhost/v1/' + name, { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };

test('どの道具も、最小の入力は通り、知らない欄は 400。「_」「utm_」で始まる名前は無視して同じ答え', async () => {
  assert.deepEqual(Object.keys(BASE).sort(), CALCS.map((c) => c.name).sort());
  for (const c of CALCS) {
    const ok = await post(c.name, BASE[c.name]);
    assert.equal(ok.status, 200, c.name);
    const seen = await post(c.name, { ...BASE[c.name], _: 1, _cb: 'x', utm_source: 'mail' });
    assert.deepEqual([seen.status, seen.result], [200, ok.result], c.name);
    for (const k of ['zzz', '__proto__x', 'utm', 'constructor']) {
      const bad = await post(c.name, { ...BASE[c.name], [k]: 1 });
      assert.deepEqual([bad.status, bad.result.error], k.startsWith('_') ? [200, undefined] : [400, k], c.name + ' ' + k);
    }
    const t = mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: c.tool, arguments: { ...BASE[c.name], zzz: 1 } } }).result;
    assert.deepEqual([t.isError, t.structuredContent.result.error], [true, 'zzz'], c.name);
  }
  // 印を無視するのは、いちばん上だけ
  assert.equal((await post('take-home', { amount: 1, kids: { _x: 1 } })).result.error, 'kids._x');
});

test('MCP の isError は、HTTP が 400 になる時と同じ。必須の欄が無い時も、計算の側が断る時も付く', async () => {
  const call = (name, args) => mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result;
  const same = async (c, args, error) => {
    const h = await post(c.name, args), t = call(c.tool, args), at = c.name + ' ' + JSON.stringify(args);
    assert.deepEqual([h.status, t.isError, t.structuredContent.result.ok, t.structuredContent.result.error], [400, true, false, error], at);
    assert.deepEqual(t.structuredContent.result, h.result, at);
  };
  let n = 0;
  for (const c of CALCS) {
    assert.ok(!('isError' in call(c.tool, BASE[c.name])), c.name);
    for (const k of c.required) for (const v of [undefined, null, '']) { await same(c, JSON.parse(JSON.stringify({ ...BASE[c.name], [k]: v })), k); n += 1; }
  }
  assert.equal(n, 3 * CALCS.reduce((a, c) => a + c.required.length, 0));
  // 欄の形は通り、計算の側が断る入力（check は null）
  for (const [name, part, error] of RUN_BAD) {
    const args = { ...BASE[name], ...part };
    assert.equal(by[name].check(args), null, name + ' ' + JSON.stringify(part));
    await same(by[name], args, error);
  }
  assert.ok(!('isError' in call('list_high_cost_medical_categories', {})));
  assert.equal(call('list_high_cost_medical_categories', { period: 'r10' }).isError, true);
});

test('説明の在る欄は全部、入れ子と配列の形でも形の違う値を 400 にする', async () => {
  // 計算の側が前から断る欄と、額に影響しない注意の欄（country）・名前だけの欄は別
  const run = { wareki: ['date'], tonight: ['pref'], dattai: ['country'], denki: ['items.0.name'] };
  for (const c of CALCS) for (const k of Object.keys(c.params)) {
    if (run[c.name]?.includes(k)) continue;
    const r = await post(c.name, put({ ...BASE[c.name], ...(/AnnualKwh$/.test(k) && c.name === 'denki-kaikae' ? { method: 'annual', oldAnnualKwh: 100, newAnnualKwh: 50 } : {}) }, k, { zzz: 1 }));
    assert.ok(r.status === 400 || r.result.ok === false, c.name + ' ' + k + ' ' + r.status);
  }
});

test('enum の値は、lib が既定に落とさずにそのまま受ける。enum に無い値は 400', async () => {
  let n = 0;
  for (const t of mcpTools()) {
    const c = CALCS.find((x) => x.tool === t.name);
    if (!c) continue;
    const props = Object.entries(t.inputSchema.properties).flatMap(([k, p]) => (p.items ? Object.entries(p.items.properties).map(([x, q]) => [k + '.0.' + x, q]) : [[k, p]]));
    for (const [k, p] of props) {
      if (!p.enum || (c.name === 'naishin' && k !== 'pref')) continue;
      for (const v of p.enum) {
        const extra = c.name === 'kogaku' && k === 'cat' ? { period: KogakuV.PERIODS.find((x) => x.cats.some((y) => y.id === v)).id } : c.name === 'kogaku' && k === 'period' ? { cat: KogakuV.PERIODS.find((x) => x.id === v).cats[0].id } : k === 'feeMode' ? { type: 'tsu' } : {};
        const input = put({ ...BASE[c.name], ...extra }, k, v);
        assert.equal(c.check(input), null, c.name + ' ' + k + ' ' + v);
        if (LIBS[c.name] && !['nendo'].includes(k)) assert.equal(read(LIBS[c.name].normalizeInput(input), k), v, c.name + ' ' + k);
        n += 1;
      }
      for (const v of ['zzz', 99, true, ['x'], {}]) assert.equal(c.check(put(BASE[c.name], k, v))?.error, k, c.name + ' ' + k + ' ' + JSON.stringify(v));
    }
  }
  assert.ok(n > 200, String(n));
});

test('lib の normalizeInput が読む欄は、説明に無い欄も検査が受ける', () => {
  for (const [name, L] of Object.entries(LIBS)) {
    const keys = leaves(L.normalizeInput({ ...BASE[name], relatives: [{}] }));
    assert.ok(keys.length > 3, name);
    for (const k of keys) {
      const bad = by[name].check(put({}, k, 'zzz'));
      assert.ok(!bad || !/There is no input/.test(bad.message), name + ' ' + k + ' ' + bad?.message);
    }
    for (const k of Object.keys(by[name].params)) assert.ok(keys.includes(k) || k === 'nendo' || (name === 'juminzei' && k === 'relatives') || (name === 'kogaku' && k === 'period'), name + ' ' + k);
  }
});

test('住民税の家族の値と英語は年末調整と同じ。違うのは、いつの年齢かだけ', () => {
  const prop = (name) => mcpTools().find((t) => t.name === by[name].tool).inputSchema.properties;
  const [j, n] = [prop('juminzei'), prop('nenmatsu')];
  for (const k of ['self.shogai', 'self.kafu', 'self.kinro', 'spouse.has', 'spouse.incomeType', 'spouse.amount', 'spouse.over70', 'spouse.shogai']) assert.deepEqual(j[k], n[k], k);
  const same = (s) => s.replaceAll('年度の前の年の', 'その年の').replaceAll('the year before the residence tax year', 'the year');
  assert.equal(same(JSON.stringify(j.relatives)), JSON.stringify(n.relatives));
  const src = readFileSync(new URL('../vendor/seido-keisan/lib/juminzei.js', import.meta.url), 'utf8');
  assert.deepEqual(j.relatives.items.properties.age.enum, JSON.parse(/var AGES = (\[.*?\])/.exec(src)[1].replaceAll("'", '"')));
});

test('黙って違う額を返していた入力は、欄の名前と通る値を返して断る', async () => {
  const cases = [
    ['juminzei', { relatives: [{ age: 10 }] }, 'relatives.0.age', '16-18 (16 to 18)'], ['juminzei', { spouse: { has: 'false' } }, 'spouse.has', 'true'], ['juminzei', { nendo: 'reiwa9' }, 'nendo', '2027'],
    ['take-home', { period: 'yearly' }, 'period', 'year（年収）'], ['take-home', { pref: '東京' }, 'pref', 'tokyo（'], ['take-home', { kids: { u16: 11 } }, 'kids.u16', '10'],
    ['shienkin', { kind: 'kokuhoo' }, 'kind', 'kokuho'], ['shienkin', { mode: 'month' }, 'mode', 'hyojun'], ['shienkin', { amount: '300,000' }, 'amount', '数字'],
    ['kogaku', { rows: [{ cost: '1,000,000' }] }, 'rows.0.cost', '数字'], ['kogaku', { rows: [{ cost: 1, age: 75 }] }, 'rows.0.age', 'o70'], ['kogaku', { rows: [{ cost: 1, rate: 30 }] }, 'rows.0.rate', '0.3'], ['kogaku', { cat: 'zz' }, 'cat', '年収'],
    ['iryohi', { mode: 'salary' }, 'mode', 'kyuyo'], ['iryohi', { rateMode: 'manual', rate: 15 }, 'rate', '20'], ['ikukyu', { spouse: { has: true } }, 'spouse', 'leave14'], ['ikukyu', { leaveStart: '2026/12/01' }, 'leaveStart', 'YYYY-MM-DD'],
    ['koko', { pref: '東京' }, 'pref', '東京都'], ['koko', { type: 'full' }, 'type', 'zen'], ['dattai', { left: '2026-02-30' }, 'left', 'YYYY-MM-DD'], ['dattai', { np: { last: 'last month' } }, 'np.last', 'YYYY-MM'],
    ['denki', { items: [{ watt: '1,000', hours: 1, days: 1 }] }, 'items.0.watt', '数字'], ['denki', { items: [{ watt: 1, hours: 25, days: 1 }] }, 'items.0.hours', '24'], ['invoice', { year: 2026 }, 'year', '2027'], ['invoice', { kubun: 7 }, 'kubun', '6'],
    ['nenkin-kuriage', { age: 59 }, 'age', '60'], ['nenkin-kuriage', { mon: 12 }, 'mon', '11'], ['loan', { prepayments: [{ month: 12, amount: 1000000, type: 'term' }] }, 'prepayments.0.type', 'shorten'], ['loan', { rule5: 0 }, 'rule5', 'false'],
    ['shaho', { fullTimeHours: 'x' }, 'fullTimeHours', '数字'], ['atonannichi', { yearly: 1 }, 'yearly', 'true'], ['tonight', { date: '10/11' }, 'date', 'YYYY-MM-DD'], ['naishin', { gaku: 501 }, 'gaku', '500'], ['naishin', { ratio: '112' }, 'ratio', '7:3'],
  ];
  for (const [name, part, error, word] of cases) {
    const r = await post(name, { ...BASE[name], ...part });
    assert.deepEqual([r.status, r.result.error], [400, error], name + ' ' + JSON.stringify(part) + ' ' + JSON.stringify(r.result).slice(0, 200));
    assert.ok(r.result.message.includes(word), r.result.message);
  }
  // 返事の文を作る側（yorozu-line）が読む
  assert.deepEqual((await post('invoice', { uriage: 1, year: 2026 })).result.accepts, ['2027', '2028', '2029']);
  assert.equal((await post('juminzei', { income: 100000001 })).result.max, 100000000);
  assert.equal((await post('nenkin-kuriage', { ...BASE['nenkin-kuriage'], mon: 12 })).result.max, 11);
  assert.equal((await post('naishin', { ratio: '7:3', pref: 'constructor' })).status, 400);
  assert.equal((await post('naishin', { ...BASE.naishin, gaku: 1, kyoka: { toString: 1 } })).status, 400);
  assert.equal((await post('denki', { items: [{ watt: '1' + ' '.repeat(60000) + 'x' }] })).status, 400);
  const flat = await post('kogaku', { cat: BASE.kogaku.cat, 'rows.0.cost': 1000000 });   // 平らな名前は GET と MCP の形
  assert.deepEqual([flat.status, flat.result.error], [400, 'rows.0.cost']);
  assert.match(flat.result.message, /"rows": \[\{ "cost"/);
  const cats = await W.fetch(new Request('http://localhost/v1/kogaku/categories?period=r10'));
  assert.deepEqual([cats.status, (await cats.json()).result.error], [400, 'period']);
});
