// tools/record-deploy.mjs（yorozu-plans QUEUE Q-2062）: 配信が通った後に書く記録の「写した元の一覧」と、scripts/deploy.ps1 の並び。
// 書く関数そのものの試験は yorozu-plans の tests/record-deploy.test.mjs。本番の記録は読まない・書かない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { FILES } from '../tools/sync-lib.mjs';
import { copySources } from '../tools/record-deploy.mjs';

const ps = readFileSync(new URL('../scripts/deploy.ps1', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('写した元の一覧は sync-lib.mjs の FILES の全ファイルで、どれも vendor/ に在る', () => {
  const list = copySources();
  assert.equal(list.length, Object.values(FILES).flat().length);
  assert.ok(list.length > 0);
  for (const c of list) assert.ok(existsSync(c.bytes), c.repo + '/' + c.file + ' が vendor/ に無い');
  assert.deepEqual([...new Set(list.map((c) => c.repo))], Object.keys(FILES));
});

test('deploy.ps1 の並び: drift → テスト → wrangler deploy → 記録。記録は失敗の判定より後で、-DryRun では書かない', () => {
  const at = (s) => ps.indexOf(s);
  assert.ok(at('--drift') > 0 && at('npm test') > at('--drift') && at("'deploy'") > at('npm test'), 'drift → テスト → deploy');
  assert.ok(at('wrangler deploy が失敗') > at("'deploy'") && at('tools/record-deploy.mjs') > at('wrangler deploy が失敗'));
  assert.match(ps, /if \(-not \$DryRun\) \{ node tools\/record-deploy\.mjs \}/);
  assert.match(ps, /'--message', \$message/);
});

test('npm run deploy は台本を呼ぶ（記録を書かない素の wrangler deploy を直に打つ道を残さない）', () => {
  assert.match(pkg.scripts.deploy, /scripts\/deploy\.ps1/);
  assert.ok(!/wrangler deploy/.test(pkg.scripts.deploy));
  assert.ok(existsSync(new URL('../scripts/deploy.ps1', import.meta.url)));
});
