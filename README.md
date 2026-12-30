# yorozu-api

[yorozu-craft](https://yorozu-craft.com/) の計算（年末調整・住民税・高額療養費・年金の繰上げ繰下げ・子ども子育て支援金・インボイス 2割特例の後の消費税・和暦・学年）を、JSON で返す API と、同じ計算のリモート MCP サーバーです（Cloudflare Workers。yorozu-plans ROADMAP 7.17 の K134）。

- **認証なし**。API キーもアカウントもありません
- **入力を保存しない**。console に出さず、Workers Logs を切っています（`wrangler.toml` の `[observability] enabled = false`）。数は Cloudflare のダッシュボードの要求数だけを見ます
- **アカウントは Workers Paid**。含まれる量を超えた分は課金されます。守りは、オーナーが置く spending limit と、1 回の CPU の上限（`wrangler.toml` の `[limits] cpu_ms = 50`）です
- どの返り値にも `meta`（出典 `source`・確認日 `checked`・免責の文 `disclaimer`・写した元の commit `lib`）が付きます

## 使い方

| 要求 | 中身 |
|------|------|
| `GET /v1` | 計算の一覧（入力の説明・MCP のツール名） |
| `GET /v1/<計算>?<入力>` | 計算。入れ子は `spouse.has=true`、配列は `rows.0.cost=1000000` |
| `POST /v1/<計算>`（JSON の本文） | 同じ。入力を URL に載せたくないときはこちら |
| `GET /v1/kogaku/categories?period=r8` | 高額療養費の所得区分（`cat`）の表 |
| `GET /v1/shienkin/model` | 子ども・子育て支援金の国のモデル試算 |
| `GET /v1/now` | 次の改定（今日より後の最初の施行日。制度の改定カレンダーから） |
| `POST /mcp` | MCP（Streamable HTTP。JSON で答える。状態を持たない） |

例: `GET /v1/kogaku?period=r8&cat=u&rows.0.cost=1000000&rows.0.age=u70&rows.0.place=in&rows.0.rate=0.3` → `result.limit` 92,940・`result.refund` 207,060（ACCEPTANCE 2.1 の検算 1 行目）

窓口の割合（`rows.0.rate`）を省くと、年齢・保険・所得区分・診療月から決める。区分だけで決まらない時（小学校に入る前の子、2027年7月診療分までの75歳以上の一般）は、使った割合を `result.note`・`result.note_en` に書く。

社会保険の加入（`/v1/shaho`）で月の勤務日数（`daysThreeQuarter`）を省くと、画面と同じ「わからない」で判定する。週の時間が正社員の4分の3以上で、日数しだいで加入する人は `status` が `check`、`ask` が `days` になる。

家電の電気代（`/v1/denki`）で消費電力と使う時間から計算する時は、1 日の使用時間（`hours`）と 1 か月の使用日数（`days`）が要る（無ければ 400）。買い替え（`/v1/denki-kaikae`）は、購入価格（`price`）を送った時だけ、元が取れる年数（`years`）を返す。

計算の口と MCP のツール（名前は英語、説明は日英）:

| 口 | MCP のツール | 計算 |
|------|------|------|
| `/v1/nenmatsu` | `calc_year_end_tax_adjustment` | 年末調整（所得税の年税額と還付・不足） |
| `/v1/juminzei` | `calc_residence_tax` | 住民税（個人住民税の年税額・非課税の判定） |
| `/v1/kogaku` | `calc_high_cost_medical_expense` | 高額療養費（月の自己負担の上限と払い戻し） |
| `/v1/kogaku/categories` | `list_high_cost_medical_categories` | 高額療養費の所得区分の表 |
| `/v1/nenkin-kuriage` | `calc_pension_start_age` | 年金の繰上げ・繰下げ（受け取り始める年齢と月額） |
| `/v1/shienkin` | `calc_child_support_levy` | 子ども・子育て支援金（給与から引かれる額） |
| `/v1/invoice` | `calc_consumption_tax_after_20pct_rule` | インボイス 2割特例の後の消費税（2割特例・3割特例・簡易課税・本則の比較） |
| `/v1/wareki` | `convert_japanese_era` | 和暦と西暦の変換（元号） |
| `/v1/gakunen` | `school_grade_by_birthdate` | 学年（生年月日から、その年度の学年） |
| `/v1/tonight` | `tonight_sky_japan` | 今夜の星空（都道府県庁の場所の 21 時） |
| `/v1/ikukyu` | `calc_childcare_leave_benefit` | 育休・産休の給付（出産手当金・育児休業給付金など） |
| `/v1/iryohi` | `calc_medical_expense_deduction` | 医療費控除（控除額と戻る税金の目安） |
| `/v1/koko` | `calc_high_school_tuition_support` | 高校の授業料（就学支援金と都道府県の上乗せのあとの自己負担） |
| `/v1/dattai` | `calc_pension_lump_sum_withdrawal` | 脱退一時金（外国人の厚生年金・国民年金） |
| `/v1/kaitei` | `calc_upcoming_system_changes` | 制度の改定カレンダー（次に変わる日） |
| `/v1/take-home` | `calc_take_home_pay` | 手取り（月給・賞与から、社会保険料と税を引いた額） |
| `/v1/yobosesshu` | `calc_childhood_vaccination_schedule` | 子どもの定期の予防接種（生年月日から日付の一覧） |
| `/v1/naishin` | `calc_high_school_naishin` | 内申点（公立高校入試の調査書点・総合点） |
| `/v1/shusseki` | `calc_attendance_limit` | 出席日数（休める上限と残り） |
| `/v1/atonannichi` | `calc_days_until` | ○○まであと何日（日数・毎年の日・期間の残り） |
| `/v1/loan` | `calc_mortgage_repayment` | 住宅ローンの返済（毎月の返済額・利息の総額・完済まで） |
| `/v1/denki` | `calc_appliance_electricity_cost` | 家電の電気代（1 か月・1 年の電力量と金額） |
| `/v1/denki-kaikae` | `calc_appliance_replacement_saving` | 家電の買い替え（年間の電気代の差と、元が取れる年数） |
| `/v1/shaho` | `calc_social_insurance_eligibility` | 社会保険（厚生年金・健康保険）の加入判定 |

## 計算はサイトと同じもの（手で分岐しない）

`vendor/` は、サイトのリポジトリ（`seido-keisan` の `lib/*.js`、`gengo` の `calc.js`・`constants.js`）を `tools/sync-lib.mjs` が **指定の commit からそのまま写した**ものです。写した元の commit と各ファイルの git の blob の SHA-1 を `vendor/SOURCES.json` に記録し、テスト（`node tools/sync-lib.mjs --check`）が中身と突き合わせます。`src/` は lib の関数を呼ぶだけで、税率や上限額を持ちません（テストで確かめています）。

計算を直すときは、サイトのリポジトリで直してから写し直します。

```
node tools/sync-lib.mjs --seido-keisan=../seido-keisan --gengo=../gengo --ref=origin/main
npm test
```

## テスト

`npm test`（`node --test tests/*.test.mjs`）。`tests/acceptance.test.mjs` は yorozu-plans の `docs/ACCEPTANCE.md` 2 章の検算表の全行（58 件）を、API を通して確かめます。`API_BASE=https://yorozu-api.<サブドメイン>.workers.dev node --test tests/acceptance.test.mjs` で、デプロイした Worker に本当の HTTP で同じ確認ができます。

手元で動かす: `npm install` → `npx wrangler dev`（http://127.0.0.1:8787/v1）。

## オーナーの手順（デプロイ）

1. GitHub に `YouheiOonuki/yorozu-api` を作り、このフォルダを push する
2. Cloudflare のアカウントに spending limit が置いてあるか確かめる（アカウントは Workers Paid。含まれる量を超えた分は課金される）
3. 手元で `npm install` → `npx wrangler login`（ブラウザで Cloudflare に許可）→ `npm run deploy`（テストが通ったときだけデプロイ）
   - `npm run deploy` は `scripts/deploy.ps1`（PowerShell 7）を呼ぶ。頭で `node tools/sync-lib.mjs --drift` を回し、写した lib が元のリポジトリの main より古ければ止まる（終了コード 1）。`node tools/sync-lib.mjs` で写し直し、`npm test` を通してからもう一度。デプロイが通った後に、手元の記録（`%LOCALAPPDATA%\yorozu-deploy\unit-deploys.json` の yorozu-api の行。配った commit・時刻・vendor/ に写した元の sha256。書くのは隣の yorozu-plans の `tools/deploy/record-deploy.mjs`）を書く。`-DryRun` は上げず、記録も書かない（`pwsh scripts/deploy.ps1 -DryRun`）
   - ダッシュボードから行うなら: Workers & Pages → Create → Import a repository → `yorozu-api` を選ぶ（Build command は空、Deploy command は `npx wrangler deploy`）。この道は `npm run deploy` を通らないので、写しが元のリポジトリより古くても止まりません。
4. 出てきた URL（`https://yorozu-api.<サブドメイン>.workers.dev`）で `API_BASE=… node --test tests/acceptance.test.mjs` を 1 回
5. Claude（設定 → コネクタ → カスタムコネクタを追加 → URL に `…/mcp`）か ChatGPT（開発者モードのコネクタ）から 1 回呼び、`calc_high_cost_medical_expense`（period r8・cat u・医療費 100 万円・3 割）が 92,940 円を返すことを見る

## オーナーの手順（MCP の登録簿に載せる。K190）

登録簿（registry.modelcontextprotocol.io）の名前空間 `io.github.YouheiOonuki` は、オーナーの GitHub の認証が要ります。載せる中身は `server.json`（remote だけ。npm には出さない）で、`tests/k190.test.mjs` が `/v1` の index・MCP の tools/list と食い違わないことを確かめています。手順は登録簿の公式の Quickstart（2026-10-16 確認）のとおりです。

1. `mcp-publisher` を取る: 公式の Releases の `mcp-publisher_windows_amd64.tar.gz` を落として `tar xf … mcp-publisher.exe`（PATH の通った場所へ）
2. このフォルダで `mcp-publisher login github` → 表示されたコードを https://github.com/login/device に入れて許可
3. `mcp-publisher publish`
4. 確かめる: `curl.exe "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.YouheiOonuki/yorozu-craft"` に 1 件
5. 計算を足して tools が変わったら、`src/app.mjs` の `VERSION` と `server.json` の `version`・tools を上げて 3 をもう一度（テストが version と tools の食い違いで落ちる）

## ライセンス

コードは MIT License（`LICENSE`）。`vendor/` の中身は各リポジトリのコード（MIT）の写しです。
