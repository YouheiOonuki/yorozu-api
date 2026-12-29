// 小さな要求で、メモリと時間を使い切らせない（yorozu-plans Q-2698 の検収）。ヒープ 128 MB（Workers の上限）・10 秒の子プロセスで聞く
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mcp, handler } from '../src/app.mjs';
import { CALCS } from '../src/calcs.mjs';

const APP = new URL('../src/app.mjs', import.meta.url).href;
/** メモリは、測る前にごみを捨て、若い世代を 1 MB に絞って測る（ごみの捨て時で 55〜77 MB に散らばったため）。
 * 子プロセスで、js が作る要求（[path, body]。body が無ければ GET）を 1 つ聞く。返りは { status, len, text（頭 8,000 字）, cors, ms, mb（増えたメモリ） } */
function child(js) {
  const code = `const { handler } = await import(${JSON.stringify(APP)});
    const ask = async ([p, b]) => handler.fetch(new Request('http://localhost' + p, b === undefined ? {} : { method: 'POST', body: b }));
    await (await ask(['/v1/tonight'])).text();
    const rq = (() => { ${js} })(); gc(); const m0 = process.memoryUsage().rss, t = performance.now();
    const r = await ask(rq); const s = await r.text();
    console.log(JSON.stringify({ status: r.status, len: s.length, text: s.slice(0, 8000), cors: r.headers.get('access-control-allow-origin'), ms: performance.now() - t, mb: (process.resourceUsage().maxRSS * 1024 - m0) / 1e6 }));`;
  const p = spawnSync(process.execPath, ['--max-old-space-size=128', '--expose-gc', '--max-semi-space-size=1', '--input-type=module', '-e', code], { timeout: 10000, encoding: 'utf8' });
  assert.equal(p.status, 0, js + ' で落ちた: ' + (p.error?.message || p.stderr.trim().split('\n').find((l) => /Error|FATAL/.test(l)) || p.signal));
  return JSON.parse(p.stdout);
}
const CALL = (args) => `return ['/mcp', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"tonight_sky_japan","arguments":' + ${args} + '}}'];`;
const small = (r, at, mb = 60) => { assert.ok(r.mb < mb, `${at}: メモリ +${r.mb.toFixed(0)} MB`); assert.ok(r.ms < 1000, `${at}: ${r.ms.toFixed(0)} ms`); assert.ok(r.len < 20000, `${at}: 返り ${r.len} 字`); assert.equal(r.cors, '*'); };

test('段を重ねた名前（pref.1000.1000…）は、値を作らずに 400。GET と MCP の平らな名前', () => {
  for (const n of [1000, 3000]) {
    const r = child(`return ['/v1/tonight?pref' + '.1000'.repeat(${n}) + '=1'];`);
    small(r, 'GET ' + n);
    assert.equal(r.status, 400);
    assert.match(r.text, /という欄はありません/);
  }
  const m = child(CALL(`'{"pref' + '.1000'.repeat(12000) + '":1}'`));
  small(m, 'MCP');
  assert.match(m.text, /"isError": true/);
});

test('大きな添字の名前を 64 KB 分並べても、名前の数だけ長い配列を作らない（知らない名前・無視する名前・知っている名前）', () => {
  const TOPS = JSON.stringify([...new Set(CALCS.flatMap((c) => c.fields.map((k) => k.split('.')[0])))]);
  const fill = (name) => CALL(`(() => { const T = ${TOPS}; let s = ''; for (let i = 0; ; i++) { const x = (i ? ',' : '') + JSON.stringify(${name}) + ':1'; if (s.length + x.length > 65000) return '{' + s + '}'; s += x; } })()`);
  for (const name of ["i.toString(36) + 'q.999'", "'_' + i + '.999'", "'pref.' + i + '.999'", "T[i % T.length] + '.' + (i / T.length | 0) + '.999'"]) {
    const r = child(fill(name));
    small(r, name, name.startsWith('T[') ? 60 : 30);   // 値を作らない名前は 3〜17 MB。どれかの計算が受ける名前は、入れ子を作るので 50 MB 前後。穴が在ると、知らない名前で 65 MB を超える
    assert.equal(/"isError": true/.test(r.text), !name.startsWith("'_'"), name);
  }
});

test('今ある欄の、いちばん深い名前は通る', async () => {
  const deepest = CALCS.flatMap((c) => c.fields).reduce((a, k) => (k.split('.').length > a.split('.').length ? k : a));
  const r = await handler.fetch(new Request('http://localhost/v1/kogaku?cat=u&rows.0.cost=1000000'));
  assert.equal(r.status, 200);
  assert.equal(deepest.split('.').length, 3);
});

test('深い値・幅の広い値を本文で直接送っても、返りの文は短く、重くならない', () => {
  const D = `'['.repeat(32000) + ']'.repeat(32000)`, WIDE = `'[' + '0,'.repeat(32000) + '0]'`, KEYS = `'{' + Array.from({ length: 6000 }, (_, i) => '"k' + i + '":1').join(',') + '}'`;
  for (const v of [D, WIDE, KEYS]) {
    for (const [name, key] of [['tonight', 'date'], ['nenmatsu', 'income'], ['shaho', 'monthlyWage']]) {
      const r = child(`return ['/v1/${name}', '{${name === 'shaho' ? '"weeklyHours":25,"employer":"51+",' : ''}"${key}":' + ${v} + '}'];`);
      small(r, name + ' ' + v.slice(0, 20));
      const j = JSON.parse(r.text.slice(0, r.text.indexOf('"meta"')).replace(/,\s*$/, '}'));
      assert.deepEqual([r.status, j.result.error], [400, key]);
      assert.ok(j.result.message.length < 300, j.result.message);
    }
    small(child(CALL(`'{"date":' + ${v} + '}'`)), 'MCP ' + v.slice(0, 20));
  }
});

test('断る文に出す値: 字と数は今のまま、配列とオブジェクトは種類だけ', () => {
  const c = CALCS.find((x) => x.name === 'nenmatsu');
  const msg = (income) => c.check({ income }).message;
  assert.match(msg('abc'), /^income の "abc" は使えません。.* \/ income: "abc" is not accepted\./);
  assert.match(msg('x'.repeat(50000)), /^income の "x{39}… は使えません。/);
  assert.match(msg(-1), /^income の -1 は使えません。/);
  assert.match(msg([1, 2]), /^income の 配列 は使えません。.* \/ income: an array is not accepted\./);
  assert.match(msg({ a: 1 }), /^income の オブジェクト は使えません。.* \/ income: an object is not accepted\./);
});

test('MCP の id は、字・有限の数・null だけ。ほかは -32600 と id: null', () => {
  for (const id of ['a', '', 0, -1, 1.5, null]) assert.deepEqual(mcp({ jsonrpc: '2.0', id, method: 'ping' }), { jsonrpc: '2.0', id, result: {} });
  for (const id of [[], {}, [1], true, false, Infinity, NaN]) for (const m of ['ping', 'nope', 7]) {
    const r = mcp({ jsonrpc: '2.0', id, method: m });
    assert.deepEqual([r.id, r.error.code], [null, -32600]);
  }
  for (const n of [4000, 32000]) for (const rest of [',"jsonrpc":"2.0","method":"ping"', '']) {
    const r = child(`return ['/mcp', '{"id":' + '['.repeat(${n}) + ']'.repeat(${n}) + '${rest}}'];`);
    small(r, 'id ' + n);
    const j = JSON.parse(r.text);
    assert.deepEqual([j.id, j.error.code], [null, -32600]);
  }
});

test('MCP の一括は 20 件まで。超えたら 1 件も動かさずに -32600', async () => {
  const send = async (n) => { const r = await handler.fetch(new Request('http://localhost/mcp', { method: 'POST', body: JSON.stringify(Array(n).fill({ jsonrpc: '2.0', id: 1, method: 'ping' })) })); return r.json(); };
  assert.equal((await send(20)).length, 20);
  const over = await send(21);
  assert.deepEqual([over.id, over.error.code], [null, -32600]);
  assert.match(over.error.message, /20/);
  small(child(`return ['/mcp', '[' + Array(1000).fill('{"jsonrpc":"2.0","id":1,"method":"tools/list"}').join(',') + ']'];`), '束');
});

test('どこで投げても、CORS つきの JSON の 500 を返す', async () => {
  const r = await handler.fetch({ method: 'GET', get url() { throw new Error('秘密の中身'); } });
  assert.equal(r.status, 500);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const t = await r.text();
  assert.ok(JSON.parse(t).error);
  assert.doesNotMatch(t, /秘密/);
});
