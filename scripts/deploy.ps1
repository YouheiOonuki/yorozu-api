#Requires -Version 7
<#
.SYNOPSIS
  yorozu-api を Cloudflare Workers に上げる。頭で写した lib の drift を確かめ（元の repo の main より古ければ止まる）、テストを通してから上げ、通った後に手元の記録を書く。-DryRun は組み立てだけ（記録は書かない）。
  以前の npm run deploy（drift → テスト → 素の wrangler deploy）と同じ順で、この台本を呼ぶ形にした（yorozu-plans QUEUE Q-2062）。
  Cloudflare の認証は今までどおり wrangler 自身（npx wrangler login）。Secret Manager のトークンは読まない（yorozu-ai の cf-env.ps1 を使わない）。
  版には wrangler deploy --message で「配信した commit（短い字）と最後のマージの commit の字から取った Q 番号」を付ける。作業ツリーが汚れていれば末尾に +dirty（yorozu-cron の scripts/deploy.ps1 と同じ形）。
#>
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
# wrangler の版は package.json の devDependencies が持つ（QUEUE Q-039）
$wrangler = (Get-Content package.json -Raw | ConvertFrom-Json).devDependencies.wrangler
try {
  node tools/sync-lib.mjs --drift
  if ($LASTEXITCODE -ne 0) { throw '写した lib が元の repo の main より古い。node tools/sync-lib.mjs で写し直してから。上げない' }
  npm test --silent
  if ($LASTEXITCODE -ne 0) { throw 'テストが落ちている。上げない' }
  $rev = (git rev-parse --short HEAD | Out-String).Trim()
  $q = [regex]::Match((git log -1 --merges --format=%s HEAD | Out-String), 'Q-\d+').Value
  $message = (@($rev, $q) | Where-Object { $_ }) -join ' '
  if (git status --porcelain) { $message += ' +dirty' }
  $wr = @('-y', "wrangler@$wrangler", 'deploy', '--config', 'wrangler.toml', '--message', $message)
  if ($DryRun) { $wr += '--dry-run' }
  npx @wr
  if ($LASTEXITCODE -ne 0) { throw "wrangler deploy が失敗（終了コード $LASTEXITCODE）" }
  # 通った後の手元の記録（単位の名前・repo・commit・時刻と、vendor/ に写した元の repo・ファイル・sha256。書く関数と置き場は yorozu-plans の tools/deploy の 1 か所。Q-2062）。
  # 落ちた配信（上の throw）では来ない。-DryRun は上げていないので書かない。書けなくても配信は済んでいる（1 行出すだけ）
  if (-not $DryRun) { node tools/record-deploy.mjs }
} finally {
  Pop-Location
}
