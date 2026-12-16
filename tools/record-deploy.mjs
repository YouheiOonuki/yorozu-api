// 配信が通った後に手元の記録を書く（yorozu-plans QUEUE Q-2062、D1707）。scripts/deploy.ps1 が wrangler deploy の通った後で呼ぶ。
//   node tools/record-deploy.mjs
// 書く関数と置き場は隣の yorozu-plans の tools/deploy（record-deploy.mjs・paths.mjs の UNIT_DEPLOYS）の 1 か所。ここは「写した元の一覧」を渡すだけ。
// 写した元 = vendor/ に写した全ファイル（sync-lib.mjs の FILES）。repo・元の repo の中の道・配った vendor/ のファイルの中身の sha256 を書く。
// vendor/ は手で回す tools/sync-lib.mjs が元の repo の commit からそのまま写して commit したもの（build で写すのではない）ので、今の元の main と比べるのは別の道具の役目
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FILES } from './sync-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 隣の repo の基点（Claude/Projects）: git の共通の .git の 2 つ上。worktree で開いても作業コピーの隣（yorozu-cron の tools/build-watch.mjs と同じ形）
const PROJECTS = dirname(dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim()));

/** 写した元の一覧 [{ repo, file, bytes }]。bytes は sha256 を取る vendor/ のファイルの絶対の道 */
export function copySources({ root = ROOT, files = FILES } = {}) {
  return Object.entries(files).flatMap(([repo, list]) => list.map((file) => ({ repo, file, bytes: join(root, 'vendor', repo, ...file.split('/')) })));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const deploy = join(PROJECTS, 'yorozu-plans', 'tools', 'deploy');
  try {
    const { recordDeploy, copiedEntry, describe } = await import(pathToFileURL(join(deploy, 'record-deploy.mjs')).href);
    const { UNIT_DEPLOYS } = await import(pathToFileURL(join(deploy, 'paths.mjs')).href);
    const copies = copySources().map((c) => copiedEntry(c.repo, c.file, c.bytes));
    console.log(describe('yorozu-api', recordDeploy({ file: UNIT_DEPLOYS, unit: 'yorozu-api', repoDir: ROOT, copies })), '写しの元', copies.length, '本');
  } catch (e) {
    console.error('[配信の記録] 書けなかった（配信は済んでいる）: ' + e.message);
    process.exit(1);
  }
}
