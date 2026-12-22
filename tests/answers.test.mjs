// 口の答えを本文まで固める（yorozu-plans QUEUE Q-1555、ROADMAP 7.303 の D1316）: node --test tests/*.test.mjs
// ほかの試験は答えの一部の欄だけを見ているので、compatibility_date を動かす前に、口の 1 つずつについて
// 決まった入力に対する答え（状態・見出し・本文のバイトの数と sha256）を tests/answers.json に写し、それと同じかを見る。
// 本文そのものは写さない（全部で 0.9 MB になる）。違った時は、その口を手で聞いて前の答え（git の main）と比べる。
// 時刻で変わる口（今日の /v1/now、今月の /v1/kogaku/categories。時計を 4 つの日に動かして見た）は、時計を 2026-12-01 12:00（日本時間）に止めて聞く。
// 計算の口は入力に日付を渡している。全部の口を同じ止めた時計で聞くので、入力に日付を持たない口が増えても同じ答えになる。
// 既定は Worker の fetch を直接呼ぶ。API_BASE=http://… を付けると、本当の HTTP で聞く（wrangler dev で workerd を通す確かめ用）。
//   その時は時計を止められないので、時計で変わる口（clock の印）は飛ばす。
// 本文の「写した元の commit」（vendor/SOURCES.json の repos.*.commit）は、sha256 を取る前に同じ長さの 0 に置き換える（写し直しで答えが動かないように。Q-1584）
// 答えを写し直す: ANSWERS_WRITE=1 node --test tests/answers.test.mjs（計算や写した lib を変えて、答えが変わるのが正しい時だけ）
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import W from '../src/index.mjs';
import { CALCS } from '../src/calcs.mjs';

const FILE = join(dirname(fileURLToPath(import.meta.url)), 'answers.json');
// 本文から外す値は SOURCES.json から読む（40 字の 16 進を全部、とはしない）
const COMMITS = Object.values(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'SOURCES.json'), 'utf8')).repos).map((x) => x.commit);
const BASE = process.env.API_BASE ? process.env.API_BASE.replace(/\/$/, '') : null;
const WRITE = process.env.ANSWERS_WRITE === '1';
const NOW = Date.parse('2026-12-01T03:00:00Z');

// 計算ごとの決まった入力（api.test.mjs の samples と同じ字）
const G4 = ['kokugo', 'shakai', 'sugaku', 'rika', 'eigo', 'ongaku', 'bijutsu', 'hotai', 'gika'].map((k) => 'g.' + k + '=4').join('&');
const SAMPLES = {
  nenmatsu: 'income=5000000&withheld=100000&shakai=700000', juminzei: 'income=5000000&shakai=700000',
  kogaku: 'period=r8&cat=u&rows.0.cost=1000000', 'nenkin-kuriage': 'birth=1962-04-02&kiso=1200000&age=62',
  shienkin: 'kind=kaisha&mode=hyojun&amount=300000', invoice: 'year=2027&uriage=7700000',
  wareki: 'date=' + encodeURIComponent('令和8年5月1日'), gakunen: 'birth=2019-04-02&fy=2026', tonight: 'pref=' + encodeURIComponent('大阪') + '&date=2026-10-11',
  ikukyu: 'role=father&wage6=1800000&dueDate=2027-01-10&leaveStart=2027-01-10&leaveEnd=2027-06-30',
  iryohi: 'hiyo=500000&hoten=200000&mode=kyuyo&income=7140000&kojo=3269196', koko: 'setchi=shiritsu&type=zen&fee=480000&pref=' + encodeURIComponent('千葉県'),
  dattai: 'ep.months=30&ep.last=2026-08&ep.avg=300000', kaitei: 'date=2026-09-25', 'take-home': 'amount=300000', yobosesshu: 'birth=2026-05-10&today=2026-10-03',
  naishin: 'pref=tokyo&' + G4, shusseki: 'total=70&ratio=' + encodeURIComponent('2/3') + '&absent=10', atonannichi: 'date=2026-12-25&today=2026-09-25',
  loan: 'principal=30000000&years=35&rate=1.0', denki: 'items.0.method=wh&items.0.watt=1000&items.0.hours=1&items.0.days=30',
  shaho: 'weeklyHours=25&employer=' + encodeURIComponent('51+') + '&date=2026-10-01',
  'denki-kaikae': 'method=wh&oldWatt=1000&newWatt=500&hours=1&days=30&price=18600',
};
const flat = (q) => Object.fromEntries(new URLSearchParams(q));
const JSON_H = { 'content-type': 'application/json' };
let id = 0;
const rpc = (method, params, extra = {}) => ({ method: 'POST', path: '/mcp', headers: JSON_H, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}), ...extra }) });

const CASES = [
  ['GET /', { path: '/' }],
  ['GET /v1', { path: '/v1' }],
  ['GET /v1/', { path: '/v1/' }],
  ...CALCS.map((c) => ['GET /v1/' + c.name, { path: '/v1/' + c.name + '?' + SAMPLES[c.name] }]),
  ...['nenmatsu', 'denki'].map((n) => ['POST /v1/' + n, { method: 'POST', path: '/v1/' + n, headers: JSON_H, body: JSON.stringify(flat(SAMPLES[n])) }]),
  ['GET /v1/nenmatsu 必須の欄なし', { path: '/v1/nenmatsu' }],
  ['GET /v1/shaho 入力の誤り', { path: '/v1/shaho?weeklyHours=25&employer=big' }],
  ['POST /v1/kogaku', { method: 'POST', path: '/v1/kogaku', headers: JSON_H, body: JSON.stringify({ period: 'r8', cat: 'u', rows: [{ cost: 1000000 }] }) }],
  ['POST /v1/kogaku 平らな名前', { method: 'POST', path: '/v1/kogaku', headers: JSON_H, body: JSON.stringify(flat(SAMPLES.kogaku)) }],
  ['GET /v1/kogaku/categories?period=r8', { path: '/v1/kogaku/categories?period=r8' }],
  ['GET /v1/kogaku/categories 今月', { path: '/v1/kogaku/categories', clock: true }],
  ['GET /v1/shienkin/model', { path: '/v1/shienkin/model' }],
  ['GET /v1/kogaku/nope', { path: '/v1/kogaku/nope' }],
  ['GET /v1/now?date=2026-09-25', { path: '/v1/now?date=2026-09-25' }],
  ['GET /v1/now 今日', { path: '/v1/now', clock: true }],
  ['GET /v1/nope', { path: '/v1/nope' }],
  ['PUT /v1', { method: 'PUT', path: '/v1' }],
  ['OPTIONS /v1/nenmatsu', { method: 'OPTIONS', path: '/v1/nenmatsu' }],
  ['POST /v1/nenmatsu 読めない JSON', { method: 'POST', path: '/v1/nenmatsu', headers: JSON_H, body: '{' }],
  ['POST /v1/nenmatsu 64 KB を超える', { method: 'POST', path: '/v1/nenmatsu', headers: JSON_H, body: ' '.repeat(65537) }],
  ['GET /mcp', { path: '/mcp' }],
  ['MCP initialize', rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })],
  ['MCP initialize 知らない版', rpc('initialize', { protocolVersion: '1999-01-01' })],
  ['MCP ping', rpc('ping')],
  ['MCP tools/list', rpc('tools/list')],
  ...CALCS.map((c) => ['MCP tools/call ' + c.tool, rpc('tools/call', { name: c.tool, arguments: flat(SAMPLES[c.name]) })]),
  ['MCP tools/call list_high_cost_medical_categories', rpc('tools/call', { name: 'list_high_cost_medical_categories', arguments: { period: 'r8' } })],
  ['MCP tools/call 知らない道具', rpc('tools/call', { name: 'nope', arguments: {} })],
  ['MCP 知らないメソッド', rpc('nope/nope')],
  ['MCP 通知', { method: 'POST', path: '/mcp', headers: JSON_H, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }],
  ['MCP まとめて', { method: 'POST', path: '/mcp', headers: JSON_H, body: JSON.stringify([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]) }],
  ['MCP 本文が null', { method: 'POST', path: '/mcp', headers: JSON_H, body: 'null' }],
  ['MCP 読めない JSON', { method: 'POST', path: '/mcp', headers: JSON_H, body: '{' }],
];

// 見出しは Worker が自分で付ける物だけを比べる（wrangler dev や Node が足す物は外す）
const OWN = ['content-type', 'access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'cache-control', 'x-content-type-options'];
async function ask({ method = 'GET', path, headers, body }) {
  const init = { method, headers, body };
  const res = BASE ? await fetch(BASE + path, init) : await W.fetch(new Request('http://localhost' + path, init));
  let text = await res.text();
  if (BASE) text = text.replaceAll(BASE, 'http://localhost');
  for (const h of COMMITS) text = text.replaceAll(h, '0'.repeat(h.length));
  const buf = Buffer.from(text, 'utf8');
  return { status: res.status, headers: Object.fromEntries(OWN.map((k) => [k, res.headers.get(k)])), bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
}

test('口の答え（状態・見出し・本文）が tests/answers.json と同じ', async (t) => {
  if (!BASE) mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    const want = WRITE ? {} : JSON.parse(readFileSync(FILE, 'utf8'));
    const got = {};
    for (const [name, c] of CASES) {
      if (BASE && c.clock) { t.diagnostic('時計で変わるので飛ばした: ' + name); continue; }
      got[name] = await ask(c);
      if (!WRITE) assert.deepStrictEqual(got[name], want[name], name);
    }
    if (WRITE) writeFileSync(FILE, JSON.stringify(got, null, 1) + '\n');
    else if (!BASE) assert.deepStrictEqual(Object.keys(got), Object.keys(want), '口の数と並び');
  } finally {
    if (!BASE) mock.timers.reset();
  }
});

test('固めた口は、計算の全部と MCP の道具の全部を含む', () => {
  const names = CASES.map(([n]) => n);
  for (const c of CALCS) {
    assert.ok(names.includes('GET /v1/' + c.name), c.name);
    assert.ok(names.includes('MCP tools/call ' + c.tool), c.tool);
    for (const k of Object.keys(c.extra || {})) assert.ok(names.some((n) => n.startsWith('GET /v1/' + c.name + '/' + k)), c.name + '/' + k);
  }
});
