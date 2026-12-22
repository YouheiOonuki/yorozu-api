// 計算の一覧（API と MCP の両方が使う）。計算そのものはしない: vendor/ に写したサイトの lib/*.js の関数を呼ぶだけ
// 各項目: name（URL の名前）・tool（MCP のツール名、英語）・title・area（分野の短い名前、日英。MCP の接続の頭の説明に並ぶ）・description（日英）・params（受け取る入力の説明）・
//         run(input) → 結果（lib の戻り値。年末調整だけ、入れていない控除の note を足すことがある）・meta() → 出典と確認日（値ファイルの SOURCES・CHECKED から）
import Kogaku from '../vendor/seido-keisan/lib/kogaku.js';
import KogakuV from '../vendor/seido-keisan/lib/kogaku-values.js';
import Kuriage from '../vendor/seido-keisan/lib/kuriage.js';
import KuriageV from '../vendor/seido-keisan/lib/kuriage-values.js';
import Shienkin from '../vendor/seido-keisan/lib/shienkin.js';
import ShienkinV from '../vendor/seido-keisan/lib/shienkin-values.js';
import IkukyuV from '../vendor/seido-keisan/lib/ikukyu-values.js';
import Invoice from '../vendor/seido-keisan/lib/invoice.js';
import InvoiceV from '../vendor/seido-keisan/lib/invoice-values.js';
import Nenmatsu from '../vendor/seido-keisan/lib/nenmatsu.js';
import Tax from '../vendor/seido-keisan/lib/tax2026.js';
import Juminzei from '../vendor/seido-keisan/lib/juminzei.js';
import JuminzeiV from '../vendor/seido-keisan/lib/juminzei-values.js';
import Calc from '../vendor/gengo/calc.js';
import GengoC from '../vendor/gengo/constants.js';
import { tonight } from './tonight.mjs';

import { SITE, src, uniqBy, thisMonth, lib, num, ymdObj } from './calc-util.mjs';
import { CALCS_SEIDO } from './calcs-seido.mjs';
import { CALCS_GAKKO } from './calcs-gakko.mjs';
import { CALCS_KURASHI } from './calcs-kurashi.mjs';
export { thisMonth };

/**
 * 明治より前（慶長〜慶応、1596〜1867 年）の年の対応（yorozu-plans K158）。改元の日は旧暦なので月日は直さない。
 * 「慶応元年」「文久3年」（和暦）か「1850」「1850年」「1850-03-01」（西暦。月日は捨てる）。明治より前でなければ null（今までの日付の変換へ）
 */
function preMeijiYear(text) {
  const p = Calc.parseInput(text);
  if (!p) return null;
  let y;
  let eras;
  const item = (era, year) => ({ key: era.key, kanji: era.kanji, year, text: Calc.formatEraYear(era, year) });
  if (p.kind === 'wareki') {
    const era = Calc.eraByKey(p.era);
    if (!era || !era.preMeiji) return null;
    const r = Calc.toSeireki(p.era, p.year, p.m, p.d);
    if (!r.ok) return { ok: false, error: r.error, era: { key: era.key, kanji: era.kanji }, last: r.last ?? null };
    y = r.y;
    eras = Calc.preErasOfYear(y).map((x) => item(x.era, x.year));
    // 慶応 4 年（1868）は明治元年（慶応4年1月1日にさかのぼって明治元年とした）
    if (!eras.length) eras = [item(era, p.year), item(Calc.eraByKey('meiji'), 1)];
  } else {
    y = p.y;
    eras = Calc.preErasOfYear(y).map((x) => item(x.era, x.year));
    if (!eras.length) return null;
  }
  return {
    ok: true,
    yearOnly: true,
    seirekiYear: y,
    eras,
    dateIgnored: Boolean(p.m),
    note: '明治より前は改元の日が旧暦のため、年の対応だけです（旧暦の年末は西暦の翌年の 1〜2 月）。',
    source: { label: GengoC.preMeiji.source, url: GengoC.preMeiji.url, checked: GengoC.preMeiji.checked },
  };
}

/**
 * 年末調整の所得金額調整控除（yorozu-plans D1936）。画面と同じく、入れた家族か choseiFamily で当たると分かる時に入れる。
 * 給与が from を超えるのに分からない時は入れずに、その事と引数の名前を note・note_en で返す（choseiFamily=false は「いない」の答えなので、何も足さない）。
 * 引数の説明に載せていない chosei は、真なら必ず入れ、偽なら入れない
 */
const CHOSEI_FROM = { ja: (y) => y.chosei.from / 10000 + '万円', en: (y) => y.chosei.from.toLocaleString('en-US') + ' yen' };
const CHOSEI_NOTE = {
  ja: '所得金額調整控除は入れていない。23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいれば、choseiFamily=true を足すと入る。',
  en: 'The exemption of amount of income adjustment is not included. If you have a dependent relative under 23, or if you, your spouse living in the same household or a dependent relative is a special disabled person, add choseiFamily=true to include it.',
};
function runNenmatsu(input, year) {
  const given = input.chosei !== undefined && input.chosei !== null && input.chosei !== '';
  // lib は真偽の true だけを読む。JSON の本文に文字で入れた "true"・"false" も同じ答えにする
  const family = { true: true, false: false }[input.choseiFamily];
  const r = Nenmatsu.calc({ ...input, choseiFamily: family }, year, { chosei: given ? !!input.chosei : 'auto' });
  const unknown = r.ok && !given && family !== false
    && r.steps.find((s) => s.key === 'income').amount > Tax.years[year].chosei.from && !r.steps.some((s) => s.key === 'chosei');
  return unknown ? { ...r, note: CHOSEI_NOTE.ja, note_en: CHOSEI_NOTE.en } : r;
}

export const CALCS = [
  {
    name: 'nenmatsu', tool: 'calc_year_end_tax_adjustment', page: SITE + 'seido-keisan/nenmatsu/',
    title: '年末調整（所得税の年税額と還付・不足）',
    area: { ja: '年末調整', en: 'year-end tax adjustment' },
    description: {
      ja: '給与の年末調整の年調年税額と、源泉徴収された税額との差（還付か不足）を、国税庁「年末調整のしかた」の手順で計算します。',
      en: 'Year-end tax adjustment for salaried employees in Japan: annual income tax and the refund or shortfall against tax withheld, following the National Tax Agency procedure.',
    },
    params: {
      year: '年分（既定は今の年分）', income: '給与の収入金額（円）', withheld: '源泉徴収された税額（円）', shakai: '社会保険料（円）',
      shokibo: '小規模企業共済等掛金（円）', 'seimei.newIppan': '生命保険料（新・一般）など seimei.*', 'jishin.jishin': '地震保険料',
      'spouse.has': '配偶者あり（true/false）', 'spouse.amount': '配偶者の給与の収入（円）', relatives: '扶養親族の配列 [{age, incomeType, amount, shogai}]',
      jutaku: '住宅借入金等特別控除の額（円）',
      choseiFamily: '23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいるか（true/false）。配偶者の扶養に入れている子も数える。給与が' + CHOSEI_FROM.ja(Tax.years[Tax.CURRENT]) + 'を超え、入れた家族から分からない時に、所得金額調整控除を入れるかを決める'
        + ' / Do you have a dependent relative under 23, or are you, your spouse living in the same household or a dependent relative a special disabled person (true/false)? Count children claimed as dependents by your spouse. When salary is over ' + CHOSEI_FROM.en(Tax.years[Tax.CURRENT]) + ' and the family entered does not settle it, this decides whether the exemption of amount of income adjustment is included',
    },
    required: ['income'],
    run(input) {
      const year = num(input.year, Tax.CURRENT);
      if (!Tax.years[year]) return { ok: false, error: 'year', message: '年分は ' + Object.keys(Tax.years).join('・') + ' のどれか' };
      return runNenmatsu(input, year);
    },
    meta(input) {
      const year = num(input && input.year, Tax.CURRENT);
      const y = Tax.years[year] || Tax.years[Tax.CURRENT];
      return { source: src(y.SOURCES), checked: y.CHECKED || Tax.CHECKED, lib: lib('seido-keisan', ['lib/nenmatsu.js', 'lib/tax2026.js', 'lib/kyuyo-table-2025.js', 'lib/kyuyo-table-2026.js']) };
    },
  },
  {
    name: 'juminzei', tool: 'calc_residence_tax', page: SITE + 'seido-keisan/juminzei/',
    title: '住民税（個人住民税の年税額・非課税の判定）',
    area: { ja: '住民税', en: 'resident tax' },
    description: {
      ja: '給与の人の個人住民税（所得割・均等割・森林環境税）の年税額と、非課税になるかの判定を、地方税法の手順で計算します。',
      en: 'Japanese individual residence tax for salaried employees: income-based and per-capita levies, forest environment tax, and whether you are exempt, following the Local Tax Act.',
    },
    params: { nendo: '年度（既定は今の年度）', income: '給与の収入金額（円）', shakai: '社会保険料（円）', 'city.shitei': '政令指定都市（true/false）',
      'self.shogai': '本人の障害（none/ippan/tokubetsu）', 'self.kafu': '本人の寡婦・ひとり親（none/kafu/hitorioya）', 'self.parent': 'ひとり親の別（mother/father）',
      'self.kinro': '勤労学生（true/false）', 'self.minor': '未成年（true/false）', 'self.seikatsuhogo': '生活扶助を受けている（true/false）',
      'spouse.has': '配偶者あり（true/false）', 'spouse.incomeType': '配偶者の収入の種類（kyuyo=給与の収入金額 / shotoku=所得金額）', 'spouse.amount': '配偶者の収入か所得（円）',
      'spouse.over70': '配偶者が70歳以上（true/false）', 'spouse.shogai': '配偶者の障害（none/ippan/tokubetsu/dokyo）', relatives: '扶養親族の配列' },
    required: ['income'],
    run(input) {
      const nendo = num(input.nendo, JuminzeiV.CURRENT);
      if (!JuminzeiV.nendo[nendo]) return { ok: false, error: 'nendo', message: '年度は ' + Object.keys(JuminzeiV.nendo).join('・') + ' のどれか' };
      return Juminzei.calc(input, nendo);
    },
    meta() { return { source: src(JuminzeiV.SOURCES), checked: JuminzeiV.CHECKED, lib: lib('seido-keisan', ['lib/juminzei.js', 'lib/juminzei-values.js', 'lib/nenmatsu.js']) }; },
  },
  {
    name: 'kogaku', tool: 'calc_high_cost_medical_expense', page: SITE + 'seido-keisan/kogaku-ryoyohi/',
    title: '高額療養費（月の自己負担の上限と払い戻し）',
    area: { ja: '高額療養費', en: 'high-cost medical benefit' },
    description: {
      ja: '医療費の自己負担の上限額（高額療養費）と払い戻しの額を、健康保険法施行令 41・42 条の順で計算します。区分（cat）は /v1/kogaku/categories で選びます。',
      en: 'Japan high-cost medical expense benefit: the monthly out-of-pocket cap and the refund, in the order of the Health Insurance Act Enforcement Order arts. 41-42. Pick the income category (cat) from the categories list.',
    },
    params: { period: '表（r7・r8・r9。省略すると今月の表）', cat: '所得区分の id（categories で調べる）', plan: 'kenpo（健保・国保）か kouki（後期高齢者）', 'rows.0.cost': '医療費の総額（円、10 割）', 'rows.0.age': 'u70 か o70', 'rows.0.place': 'in（入院）か out（外来）', 'rows.0.rate': '窓口の負担割合（0.3 など）', many: '多数回該当（true/false）' },
    required: ['cat'],
    run(input) { return Kogaku.calc(input, thisMonth()); },
    meta() { return { source: src(KogakuV.SOURCES), checked: KogakuV.CHECKED, lib: lib('seido-keisan', ['lib/kogaku.js', 'lib/kogaku-values.js']) }; },
    extra: {
      categories(input) {
        const p = input.period ? Kogaku.periodById(input.period) : Kogaku.periodFor(thisMonth());
        if (!p) return { ok: false, error: 'period', message: 'period は ' + KogakuV.PERIODS.map((x) => x.id).join('・') + ' のどれか' };
        return { period: { id: p.id, label: p.label, from: p.from, to: p.to }, categories: p.cats, periods: KogakuV.PERIODS.map((x) => ({ id: x.id, label: x.label, from: x.from, to: x.to })) };
      },
    },
  },
  {
    name: 'nenkin-kuriage', tool: 'calc_pension_start_age', page: SITE + 'seido-keisan/nenkin-kuriage/',
    title: '年金の繰上げ・繰下げ（受け取り始める年齢と月額）',
    area: { ja: '年金の繰上げ・繰下げ', en: 'pension start age' },
    description: {
      ja: '老齢年金を 60〜75 歳のどこから受け取るかで、月額がどう変わるか（繰上げは 1 か月 0.4%、繰下げは 0.7%）を計算します。',
      en: 'Japanese old-age pension: how the monthly amount changes if you start between age 60 and 75 (0.4% less per month early, 0.7% more per month late).',
    },
    params: { birth: '生年月日（YYYY-MM-DD）', kiso: '65 歳からの老齢基礎年金（年額、円）', kosei: '65 歳からの老齢厚生年金（年額、円）', age: '受け取り始める年齢（60〜75）', mon: 'その年齢の何か月目か（0〜11）' },
    required: ['birth', 'kiso'],
    run(input) { return Kuriage.calc(input, thisMonth()); },
    meta() { return { source: src(KuriageV.SOURCES), checked: KuriageV.CHECKED, lib: lib('seido-keisan', ['lib/kuriage.js', 'lib/kuriage-values.js']) }; },
  },
  {
    name: 'shienkin', tool: 'calc_child_support_levy', page: SITE + 'seido-keisan/shienkin/',
    title: '子ども・子育て支援金（給与から引かれる額）',
    area: { ja: '子ども・子育て支援金', en: 'child support levy' },
    description: {
      ja: '会社員・任意継続の子ども・子育て支援金の月額と賞与の額を、標準報酬月額 × 支援金率で計算します。国保・後期は国のモデル試算（/v1/shienkin/model）を返します。',
      en: 'Japan child and child-rearing support levy deducted from pay: monthly and bonus amounts from the standard monthly remuneration times the levy rate. For National Health Insurance and the late-stage elderly system, returns the government model estimates.',
    },
    params: { kind: 'kaisha・ninkei・kokuho・kouki', mode: 'salary（月給から等級を引く）か hyojun（標準報酬月額）', amount: '月給か標準報酬月額（円）', bonus: '賞与（円）' },
    required: ['amount'],
    run(input) { return Shienkin.calc(input); },
    meta() { return { source: src(uniqBy([...ShienkinV.SOURCES, ...IkukyuV.SOURCES], 'url')), checked: [ShienkinV.CHECKED, IkukyuV.CHECKED].sort().at(-1), lib: lib('seido-keisan', ['lib/shienkin.js', 'lib/shienkin-values.js', 'lib/ikukyu-values.js']) }; },
    extra: {
      model() { return { fiscal_year: ShienkinV.fiscalYear, rate_percent: ShienkinV.rate, model: ShienkinV.MODEL8, mikomi: ShienkinV.MIKOMI }; },
    },
  },
  {
    name: 'invoice', tool: 'calc_consumption_tax_after_20pct_rule', page: SITE + 'seido-keisan/invoice/',
    title: 'インボイス 2割特例の後の消費税（2割特例・3割特例・簡易課税・本則の比較）',
    area: { ja: 'インボイスの2割特例後の消費税', en: 'invoice consumption tax' },
    description: {
      ja: '課税売上（税込）から、2割特例・3割特例・簡易課税・本則課税の納付税額を、国税庁の申告書の欄の順で計算して比べます（標準税率 10% だけ）。',
      en: 'Japanese consumption tax for small invoice issuers after the 20% special rule ends: compares the 20% rule, the 30% rule, simplified taxation and the general method, following the NTA return form (10% standard rate only).',
    },
    params: { year: '年分（2026〜2030 など）', uriage: '課税売上（税込、円）', kubun: '簡易課税の事業区分（1〜6）', shiire: 'インボイスのある課税仕入（税込、円）', noinv: 'インボイスのない課税仕入（税込、円）', henkan: '返品・値引き（税込、円）' },
    required: ['uriage'],
    run(input) { return Invoice.calc(input); },
    meta() { return { source: src(InvoiceV.SOURCES), checked: InvoiceV.CHECKED, lib: lib('seido-keisan', ['lib/invoice.js', 'lib/invoice-values.js']) }; },
  },
  {
    name: 'wareki', tool: 'convert_japanese_era', page: SITE + 'gengo/',
    title: '和暦と西暦の変換（元号）',
    area: { ja: '和暦', en: 'era years' },
    description: {
      ja: '「令和8年5月1日」「S60.4.1」「2026-05-01」などの日付を、西暦と和暦の両方にします（明治 6 年以降。改元の日は新しい元号）。明治より前（慶長〜慶応、1596〜1867 年）は「慶応元年」「1850」のような年だけを受け、年の対応だけを返します（改元の日が旧暦のため）。',
      en: 'Convert dates between Japanese era (Reiwa, Heisei, Showa, Taisho, Meiji) and the Western calendar, e.g. "令和8年5月1日", "S60.4.1" or "2026-05-01". For years before the Meiji era (Keichō to Keiō, 1596–1867), such as "慶応元年" or "1850", only the year is converted, because eras changed on lunisolar-calendar dates.',
    },
    params: { date: '日付の文字列（和暦か西暦）。明治より前は年だけ' },
    required: ['date'],
    run(input) {
      const text = String(input.date || '');
      const pre = preMeijiYear(text);
      if (pre) return pre;
      const r = Calc.inputToDate(text);
      if (!r.ok) return r;
      const w = Calc.eraOf(r.date);
      return { ok: true, seireki: Calc.ymdStr(r.date), wareki: Calc.formatWareki(r.date), abbr: Calc.formatAbbr(r.date), era: w ? { key: w.era.key, kanji: w.era.kanji, year: w.year } : null, weekday: '日月火水木金土'[Calc.weekdayOf(r.date)] };
    },
    meta() {
      return { source: GengoC.ERAS.map((e) => ({ label: e.source, url: e.url })).concat([{ label: GengoC.gregorianAdoption.source, url: GengoC.gregorianAdoption.url }, { label: GengoC.preMeiji.source, url: GengoC.preMeiji.url }]), checked: GengoC.ERAS.map((e) => e.checked).concat([GengoC.preMeiji.checked]).sort().at(-1), lib: lib('gengo', ['calc.js', 'constants.js']) };
    },
  },
  {
    name: 'gakunen', tool: 'school_grade_by_birthdate', page: SITE + 'gengo/gakunen/',
    title: '学年（生年月日から、その年度の学年）',
    area: { ja: '学年', en: 'school grade' },
    description: {
      ja: '生年月日から、指定した年度（4 月〜翌 3 月）の学年（年少〜大学 4 年）と小学校に入る年を出します。4 月 1 日生まれは早生まれ。',
      en: 'Japanese school grade for a birth date in a given school year (April to March), from kindergarten to university, and the year the child starts elementary school. April 1 birthdays belong to the earlier grade.',
    },
    params: { birth: '生年月日（YYYY-MM-DD）', fy: '年度（西暦。既定は今の年度）' },
    required: ['birth'],
    run(input) {
      const b = ymdObj(input.birth);
      if (!b || !Calc.validDate(b.y, b.m, b.d)) return { ok: false, error: 'birth', message: 'birth は YYYY-MM-DD' };
      const now = ymdObj(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10));
      const fy = num(input.fy, Calc.fiscalYearOf(now));
      const n = Calc.gradeNumber(b, fy);
      const row = Calc.gradeTable(fy).find((r) => r.n === n) || null;
      return { ok: true, fiscal_year: fy, grade_number: n, grade_key: row ? row.key : null, age_at_april_1: row ? row.age : null, hayaumare: Calc.isHayaumare(b), school_entry_year: Calc.schoolEntryYear(b), at_april_1: Calc.gradeAt(b, { y: fy, m: 4, d: 1 }) };
    },
    meta() {
      const k = ['schoolEntry', 'schoolYear', 'ageLaw', 'civilCode143'].map((x) => GengoC[x]);
      return { source: k.map((x) => ({ label: x.label, url: x.url })), checked: k.map((x) => x.checked).sort().at(-1), lib: lib('gengo', ['calc.js', 'constants.js']) };
    },
  },
  {
    // yorozu-plans ROADMAP 7.35.2 K156、企画書 82。LINE の「今夜の星空」が使う
    name: 'tonight', tool: 'tonight_sky_japan', page: SITE + 'hoshizora-night/',
    title: '今夜の星空（都道府県庁の場所の 21 時）',
    area: { ja: '今夜の星空', en: 'night sky' },
    description: {
      ja: '都道府県（空なら東京都）の県庁の場所で、その日の 21 時（日本時間）に南に見える星座 3 つ・月齢と月の出入り・明るい惑星 1 つと、星空のページの URL を返します。場所は都道府県だけで、市町村や位置情報は受けません。',
      en: 'For a Japanese prefecture (default Tokyo), returns three constellations in the southern sky at 21:00 JST from the prefectural office, the moon\'s age and rise and set times, one bright planet, and a link to the star map. Only prefectures are accepted, not cities or coordinates.',
    },
    params: { pref: '都道府県の名前（「大阪」「大阪府」。空なら東京都）', date: 'YYYY-MM-DD（空なら日本時間の今日）' },
    required: [],
    run(input) { return tonight(input); },
    meta() {
      return {
        source: [
          { label: 'Yale Bright Star Catalogue, 5th Revised Ed.（Hoffleit & Warren 1991。星の位置と明るさ。ほしぞらさんぽの星表と同じ）', url: SITE + 'hoshizora-sanpo/' },
          { label: '都道府県庁の位置: 国土地理院「地理院地図」の住所検索と国土数値情報（ほしぞらさんぽ フル版の render/prefectures.js）', url: SITE + 'hoshizora-night/' },
        ],
        checked: '2026-10-03',
        lib: lib('hoshizora-night', ['engine/astro.js', 'engine/data.js', 'render/prefectures.js', 'render/look.js']),
      };
    },
  },
  // K150（yorozu-plans ROADMAP 7.69.1）: 残りの計算機。グループごとのファイルに置く
  ...CALCS_SEIDO,
  ...CALCS_GAKKO,
  ...CALCS_KURASHI,
];

export const DISCLAIMER = {
  ja: 'この結果は目安です。公開された一次資料（source）の式と値で計算していますが、個別の事情は反映できません。届出・申告・受給の判断は、原文と窓口（税務署・市区町村・年金事務所・保険者など）で確かめてください。入力は保存していません。',
  en: 'This result is an estimate calculated from the published primary sources listed in "source"; it cannot reflect individual circumstances. Check the original texts and the relevant office before filing, applying or deciding. Inputs are not stored.',
};
