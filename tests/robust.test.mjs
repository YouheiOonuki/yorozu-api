// 壊れた入力でも 500 にしない（2026-10-19 の Workers の点検 #5・#6）: MCP の本文が null・[null]・数値なら -32600、
// /v1/<計算>/<extra> の関数が投げたら 400 の JSON（CORS 付き）
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';
import { mcp } from '../src/app.mjs';
import { CALCS } from '../src/calcs.mjs';
import { BASE, put } from './base-input.mjs';

const post = (path, body) => W.fetch(new Request('http://localhost' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));

test('MCP: 本文が null・数値・[null] でも -32600 の JSON（500 にしない）', async () => {
  assert.equal(mcp(null).error.code, -32600);
  assert.equal(mcp(7).error.code, -32600);
  for (const body of ['null', '7', '[null]']) {
    const r = await post('/mcp', body);
    assert.notEqual(r.status, 500, body);
    const j = await r.json();
    const one = Array.isArray(j) ? j[0] : j;
    assert.equal(one.error.code, -32600, body);
    assert.equal(one.id, null, body);
  }
});

test('/v1/<計算>/<extra>: 関数が投げたら 400 の JSON で CORS 付き', async () => {
  const c = CALCS.find((x) => x.extra);
  assert.ok(c, 'extra を持つ計算がある');
  const k = Object.keys(c.extra)[0];
  const orig = c.extra[k];
  c.extra[k] = () => { throw new Error('boom'); };
  try {
    const r = await W.fetch(new Request(`http://localhost/v1/${c.name}/${k}`));
    assert.equal(r.status, 400);
    assert.ok(r.headers.get('access-control-allow-origin'));
    assert.match((await r.json()).error, /calculation failed/);
  } finally { c.extra[k] = orig; }
});

/* ---------- 全部の計算の全部の欄（説明に載せない欄と、入れ子の途中の名前も）に、変な形の値を入れる（yorozu-plans Q-2698） ---------- */
const DEEP = '"@@DEEP@@"';   // 本文の字の上で、9,000 段の入れ子に置き換える（JSON.stringify ではスタックがあふれて作れない）
const body = (o) => JSON.stringify(o).replaceAll(DEEP, '['.repeat(9000) + ']'.repeat(9000));
const ODD = [
  null, true, false, 0, -1, 1.5, 1e308, {}, { zzz: 1 }, { toString: 1 }, { toString: 1, valueOf: 1 }, { length: 3 }, { length: 4294967295 }, [], [[]], [null], [{}], [{ toString: 1 }],
  '', ' ', 'abc', '5', '1e999', '__proto__', 'constructor', '\u0000', '\ud800', '2026-99-99', '99999-01-01', '0000-00-00', 'x'.repeat(30000), '9'.repeat(30000), JSON.parse(DEEP),
];
const flatten = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatten(v, at + k + '.') : [[at + k, String(v)]]));
const BY = Object.fromEntries(CALCS.map((c) => [c.name, c]));
const show = (v) => String(JSON.stringify(v)).slice(0, 40);
const places = (c) => [...new Set(c.fields.flatMap((k) => k.split('.').map((_, i, a) => a.slice(0, i + 1).join('.'))))];
/** 投げたら（Workers では 500）どの入力かを添えて落とす。答えの状態と本文を返す */
async function ask(at, path, init) {
  let r;
  try { r = await W.fetch(new Request('http://localhost' + path, init)); } catch (e) { assert.fail(at + ' が投げた: ' + e.message); }
  assert.ok(r.status < 500, at + ' ' + r.status);
  return { status: r.status, json: await r.json() };
}

test('fields は、説明の在る欄を全部含む', () => {
  for (const c of CALCS) for (const k of Object.keys(c.params)) assert.ok(c.fields.includes(k), c.name + ' ' + k);
});

test('REST の POST: 全部の欄 × 変な形の値で 500 が 0 件（200 か 400）', async () => {
  let n = 0;
  for (const c of CALCS) for (const k of places(c)) for (const v of ODD) for (const base of [BASE[c.name], {}]) {
    const at = `POST ${c.name} ${k}=${show(v)}`;
    const r = await ask(at, '/v1/' + c.name, { method: 'POST', body: body(put(base, k, v)) });
    assert.ok([200, 400].includes(r.status), at + ' ' + r.status);
    assert.ok(r.json.meta.source.length, at);
    n += 1;
  }
  assert.ok(n > 15000, String(n));
});

test('REST の GET: 全部の欄 × 変な字と変な名前（入れ子・大きな添字）で 500 が 0 件', async () => {
  let n = 0;
  for (const c of CALCS) for (const k of places(c)) {
    const qs = ODD.filter((v) => typeof v === 'string' && v.length < 10000).map((v) => new URLSearchParams({ [k]: v }).toString());
    for (const s of ['.toString=1', '.valueOf=1&' + k + '.toString=1', '.0=1', '.a.b=1', '.length=99999999', '.0=1&' + k + '.length=4294967295', '.0=1&' + k + '.push=1', '.4294967294=1', '.0=1&' + k + '.4294967294=1', '.4294967294.x=1', '=1&' + k + '.x=2']) qs.push(k + s);
    const base = new URLSearchParams(flatten(BASE[c.name])).toString();
    for (const q of qs) for (const b of ['', base + '&']) {
      const at = `GET ${c.name}?${b}${q}`;
      assert.ok([200, 400].includes((await ask(at, `/v1/${c.name}?${b}${q}`)).status), at);
      n += 1;
    }
  }
  assert.ok(n > 5000, String(n));
});

test('MCP: 全部の欄 × 変な形の値（入れ子と平らな名前）で 500 が 0 件。答えは結果か isError', async () => {
  let n = 0;
  for (const c of CALCS) for (const k of places(c)) for (const v of ODD) for (const args of [put(BASE[c.name], k, v), { ...BASE[c.name], [k]: v }, { ...BASE[c.name], [k + '.4294967294']: v }]) {
    const at = `MCP ${c.tool} ${k}=${show(v)}`;
    const r = await ask(at, '/mcp', { method: 'POST', body: body({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: c.tool, arguments: args } }) });
    assert.equal(r.status, 200, at);
    assert.ok(r.json.result.isError || 'result' in r.json.result.structuredContent, at);
    n += 1;
  }
  assert.ok(n > 20000, String(n));
});

test('入力の全体・道具の名前・extra の口が変な形でも 500 が 0 件', async () => {
  const cat = 'list_high_cost_medical_categories';
  for (const v of ODD) {
    for (const c of CALCS) {
      await ask(`POST ${c.name} 本文 ${show(v)}`, '/v1/' + c.name, { method: 'POST', body: body(v) });
      await ask(`MCP ${c.tool} arguments ${show(v)}`, '/mcp', { method: 'POST', body: body({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: c.tool, arguments: v } }) });
      for (const x of Object.keys(c.extra || {})) for (const b of [v, { period: v }]) await ask(`POST ${c.name}/${x} ${show(b)}`, `/v1/${c.name}/${x}`, { method: 'POST', body: body(b) });
    }
    for (const params of [v, { name: v, arguments: {} }, { name: cat, arguments: v }, { name: cat, arguments: { period: v } }]) await ask('MCP params ' + show(params), '/mcp', { method: 'POST', body: body({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) });
  }
});

test('大きな添字は、長い配列を作らずに断る（和暦の date・星空の pref が返ってこなかった）', async () => {
  const get = async (q) => { const r = await ask(q, '/v1/' + q); return [r.status, r.json.result.error]; };
  assert.deepEqual(await get('tonight?pref.4294967294=1'), [400, 'pref']);
  assert.deepEqual(await get('wareki?date.0=1&date.4294967294=1'), [400, 'format']);
  assert.deepEqual(await get('kogaku?cat=u&rows.4294967294.cost=1'), [400, 'rows']);
  assert.deepEqual(await get('loan?principal=1&years=1&rate=1&prepayments.601.month=1'), [400, 'prepayments']);
});

test('配列に添字でない名前（length・push）を書いても、長い配列を作らずに断る。GET と MCP の平らな名前の両方', async () => {
  for (const [name, args, error] of [
    ['wareki', { 'date.0': '1', 'date.length': '4294967295' }, 'format'], ['tonight', { 'pref.0': '1', 'pref.length': '4294967295' }, 'pref'],
    ['kogaku', { cat: 'u', 'rows.0.cost': '1', 'rows.length': '4294967295' }, 'rows'], ['kogaku', { cat: 'u', 'rows.0.cost': '1', 'rows.push': '1' }, 'rows'], ['kogaku', { cat: 'u', 'rows.length': '4294967295', 'rows.0.cost': '1' }, 'rows'],
  ]) {
    const at = name + ' ' + Object.keys(args).join('&');
    const g = await ask('GET ' + at, `/v1/${name}?` + new URLSearchParams(args));
    assert.deepEqual([g.status, g.json.result.error], [400, error], at);
    const m = await ask('MCP ' + at, '/mcp', { method: 'POST', body: body({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: BY[name].tool, arguments: args } }) });
    assert.deepEqual([m.json.result.isError, m.json.result.structuredContent.result.error], [true, error], at);
  }
  // 頭に 0 の付いた添字も、同じ 1 件に入る（黙って捨てない）
  assert.equal((await ask('00', '/v1/kogaku?cat=' + BASE.kogaku.cat + '&rows.00.cost=x')).json.result.error, 'rows.0.cost');
});

test('Object が元から持つ名前は、口・extra・道具・メソッド・欄のどれでも当たらない', async () => {
  const rpc = async (method, params) => (await ask(method, '/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json;
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    for (const p of [k, k + '/name', 'kogaku/' + k, 'tonight/' + k]) assert.equal((await ask(p, '/v1/' + p)).status, 404, p);
    assert.equal((await rpc('tools/call', { name: k, arguments: {} })).error.code, -32602, k);
    assert.equal((await rpc(k)).error.code, -32601, k);
    if (k === '__proto__') continue;   // 欄の名前の「_」の始まりは無視する決まり
    const g = await ask(k, '/v1/take-home?amount=300000&' + k + '=1');
    assert.deepEqual([g.status, g.json.result.error], [400, k]);
    const m = await rpc('tools/call', { name: BY['take-home'].tool, arguments: { amount: 300000, [k]: 1 } });
    assert.deepEqual([m.result.isError, m.result.structuredContent.result.error], [true, k]);
  }
  assert.equal((await rpc('tools/call', { name: { toString: 1 } })).error.code, -32602);
});

/* ---------- 有限でない数 ---------- */
// 結果の中の有限でない数（JSON では null になる）の場所。表として返す欄（constants）は見ない
const nonFinite = (o, at = '') => (typeof o === 'number' ? (Number.isFinite(o) ? [] : [at]) : o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => nonFinite(v, at + '.' + k)) : []);
test('有限でない数の入力は、全部の数の欄で 400（JSON の 1e999・文字の 1e999・Infinity・NaN・400 桁）', async () => {
  const text = { denki: ['items.0.name'] };   // 名前の字は数でない
  let n = 0;
  for (const c of CALCS) for (const k of places(c)) for (const raw of ['1e999', '-1e999', '"1e999"', '"Infinity"', '"-Infinity"', '"NaN"', '"' + '9'.repeat(400) + '"']) {
    if (raw[0] === '"' && text[c.name]?.includes(k)) continue;
    const at = `${c.name} ${k}=${raw.slice(0, 20)}`;
    const b = JSON.stringify(put(BASE[c.name], k, '@@V@@')).replace('"@@V@@"', raw);
    assert.equal((await ask(at, '/v1/' + c.name, { method: 'POST', body: b })).status, 400, at);
    n += 1;
  }
  assert.ok(n > 1000, String(n));
  assert.match((await ask('字', '/v1/shusseki', { method: 'POST', body: '{"total":1e999,"ratio":"2/3"}' })).json.result.message, /Infinity/);
});

test('大きすぎる数で結果が有限でなくなる時は 400。200 の結果に有限でない数が混ざらない', async () => {
  let n = 0;
  for (const c of CALCS) for (const k of places(c)) for (const v of [0, 1, 1000, 1e6, 1e8, 1e12, 1e20, 1e200, 1e308]) {
    const input = put(BASE[c.name], k, v);
    const at = `${c.name} ${k}=${v}`;
    const r = await ask(at, '/v1/' + c.name, { method: 'POST', body: JSON.stringify(input) });
    let raw;
    try { raw = c.check(input) ? null : c.run(input); } catch { raw = null; }
    const { ...rest } = raw || {};
    for (const x of c.constants || []) delete rest[x];
    const bad = nonFinite(rest);
    if (bad.length) { assert.deepEqual([r.status, r.json.result.error], [400, 'input'], at + ' ' + bad[0]); n += 1; }
    if (r.status === 200) assert.doesNotMatch(JSON.stringify(r.json.result), /NaN|Infinity/, at);
  }
  assert.ok(n > 5, String(n));
  // 正しい入力の null は残る
  assert.equal((await ask('meteor', '/v1/tonight?date=2027-06-15')).json.result.meteor, null);
  // 住民税の結果に入る速算表は、いちばん上の段の上限が無い（null）。これは誤りにしない
  assert.equal((await ask('juminzei', '/v1/juminzei?income=5000000')).status, 200);
});
