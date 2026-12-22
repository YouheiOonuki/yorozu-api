// yorozu-plans K158: 明治より前（慶長〜慶応）は年の対応だけ。/v1/wareki と MCP が同じ答え
import test from 'node:test';
import assert from 'node:assert/strict';
import W from '../src/index.mjs';

const get = async (date) => (await W.fetch(new Request('http://localhost/v1/wareki?date=' + encodeURIComponent(date)))).json();

test('和暦の年 → 西暦の年。改元の年は 2 つの元号。月日は持たない', async () => {
  const j = await get('慶応元年');
  assert.equal(j.result.ok, true);
  assert.equal(j.result.yearOnly, true);
  assert.equal(j.result.seirekiYear, 1865);
  assert.deepEqual(j.result.eras.map((e) => e.text), ['元治2年', '慶応元年']);
  assert.match(j.result.note, /旧暦/);
  assert.equal((await get('文久3年')).result.seirekiYear, 1863);
  assert.equal((await get('慶長元年')).result.seirekiYear, 1596);
  assert.deepEqual((await get('慶応4年')).result.eras.map((e) => e.text), ['慶応4年', '明治元年']);
});

test('西暦の年（1596〜1867）→ 和暦の年。月日を入れても年だけ（dateIgnored）', async () => {
  const j = await get('1850');
  assert.deepEqual(j.result.eras.map((e) => e.text), ['嘉永3年']);
  const k = await get('1850-03-01');
  assert.equal(k.result.dateIgnored, true);
  assert.equal(k.result.seirekiYear, 1850);
});

test('範囲の外と、その元号に無い年', async () => {
  const j = await get('慶応5年');
  assert.equal(j.result.ok, false);
  assert.equal(j.result.error, 'year');
  assert.equal(j.result.last, 4);
  assert.notEqual((await get('1595')).result.yearOnly, true, '慶長より前は年の対応を返さない');
  // 明治以後は今までどおり日付で
  const s = await get('S60.4.1');
  assert.equal(s.result.seireki, '1985-04-01');
});

test('出典に日本大百科全書「日本年号一覧」がある', async () => {
  const j = await get('慶応元年');
  assert.ok(JSON.stringify(j).includes('日本年号一覧'));
});

test('旧暦の間の西暦の日付（1868-01-01〜1872-12-31）は年の対応だけ。月日に明治を付けない', async () => {
  for (const [q, y, eras] of [['1872-12-31', 1872, ['明治5年']], ['1872年12月31日', 1872, ['明治5年']], ['1870-05-05', 1870, ['明治3年']], ['1869-01-01', 1869, ['明治2年']],
    ['1868-12-31', 1868, ['慶応4年', '明治元年']], ['1868-01-25', 1868, ['慶応4年', '明治元年']], ['1868-01-24', 1868, ['慶応4年', '明治元年']], ['1868-01-01', 1868, ['慶応4年', '明治元年']]]) {
    const { result } = await get(q);
    assert.deepEqual(Object.keys(result), Object.keys((await get('1850-03-01')).result), q + ': 明治より前と同じ欄');
    assert.deepEqual([result.ok, result.yearOnly, result.dateIgnored, result.seirekiYear, result.eras.map((e) => e.text)], [true, true, true, y, eras], q);
    assert.match(result.note, /明治5年12月2日（1872年12月31日）までは旧暦/);
    assert.match(result.source.label, /改暦ノ布告/);
    assert.doesNotMatch(JSON.stringify(result.eras), /月/, q);
  }
  // 境: 1867 年は今までの注記、1873-01-01 からは日付で
  assert.match((await get('1867-12-31')).result.note, /明治より前は改元の日が旧暦/);
  const s = (await get('1873-01-01')).result;
  assert.deepEqual([s.wareki, s.abbr, s.yearOnly], ['明治6年1月1日', 'M6.1.1', undefined]);
  // MCP も同じ答え
  const r = await W.fetch(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'convert_japanese_era', arguments: { date: '1872-12-31' } } }) }));
  const body = await r.text();
  assert.ok(body.includes('明治5年'), body.slice(0, 300));
  assert.ok(!body.includes('明治5年12月31日'));
});
