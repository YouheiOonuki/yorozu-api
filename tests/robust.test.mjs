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
  null, true, false, 0, -1, 1.5, 1e308, {}, { zzz: 1 }, { toString: 1 }, { toString: 1, valueOf: 1 }, { length: 3 }, [], [[]], [null], [{}], [{ toString: 1 }],
  '', ' ', 'abc', '5', '1e999', '__proto__', 'constructor', '\u0000', '\ud800', '2026-99-99', '99999-01-01', '0000-00-00', 'x'.repeat(30000), '9'.repeat(30000), JSON.parse(DEEP),
];
const flatten = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatten(v, at + k + '.') : [[at + k, String(v)]]));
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
    for (const s of ['.toString=1', '.valueOf=1&' + k + '.toString=1', '.0=1', '.a.b=1', '.length=99999999', '.4294967294=1', '.0=1&' + k + '.4294967294=1', '.4294967294.x=1', '=1&' + k + '.x=2']) qs.push(k + s);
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
