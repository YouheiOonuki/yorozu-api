// MCP の接続の頭の説明（initialize の instructions）が、tools/list の道具の全部の分野を日英で言う（yorozu-plans QUEUE Q-2282）
import test from 'node:test';
import assert from 'node:assert/strict';
import { mcp, mcpTools } from '../src/app.mjs';
import { CALCS } from '../src/calcs.mjs';

// CALCS の外で足している道具 → 分野を借りる計算
const BORROW = { list_high_cost_medical_categories: 'calc_high_cost_medical_expense' };

const read = () => mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).result.instructions;
function listed(text) {
  const [ja, en] = text.split('\n');
  return { ja: /^日本の制度・学校・くらしの計算（(.+?)）。/.exec(ja)[1].split('、'), en: /^Calculators for Japan: (.+?)\. Each result/.exec(en)[1].split(', ') };
}
/** 説明と道具の一覧の食い違いを全部返す（無ければ空） */
function gaps() {
  const list = listed(read());
  const out = [];
  const used = { ja: new Set(), en: new Set() };
  for (const { name } of mcpTools()) {
    const calc = CALCS.find((c) => c.tool === (BORROW[name] || name));
    for (const l of ['ja', 'en']) {
      const area = calc?.area?.[l];
      if (!area || !list[l].includes(area)) out.push(name + ' の分野が説明に無い: ' + l);
      else used[l].add(area);
    }
  }
  for (const l of ['ja', 'en']) {
    if (new Set(list[l]).size !== list[l].length) out.push('同じ分野が 2 回: ' + l);
    for (const a of list[l]) if (!used[l].has(a)) out.push('道具の無い分野: ' + a);
  }
  return out;
}

test('説明の分野の集合が、tools/list の道具の分野と日英で一致する', () => {
  assert.deepEqual(gaps(), []);
});

test('分野を書かずに道具を 1 本足すと、上の試験が落ちる。書けば説明に入る', () => {
  const fake = { name: 'fake', tool: 'calc_fake', title: '見本', description: { ja: '見本', en: 'Sample' }, params: {}, schema: {}, check: () => null, required: [] };
  CALCS.push(fake);
  try {
    assert.ok(gaps().includes('calc_fake の分野が説明に無い: ja'));
    fake.area = { ja: '見本の分野' };
    assert.ok(gaps().includes('calc_fake の分野が説明に無い: en'));
    fake.area.en = 'sample field';
    assert.deepEqual(gaps(), []);
    assert.match(read(), /見本の分野.*\n.*sample field/);
  } finally {
    CALCS.splice(CALCS.indexOf(fake), 1);
  }
});

test('出典と「目安」を添える字がある', () => {
  assert.match(read(), /答えに出典と「目安」であることを添えてください。/);
  assert.match(read(), /cite them and say the result is an estimate\.$/);
});
