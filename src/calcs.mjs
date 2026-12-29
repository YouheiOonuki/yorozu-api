// 計算の一覧（API と MCP の両方が使う）。計算そのものはしない: vendor/ に写したサイトの lib/*.js の関数を呼ぶだけ
// 各項目: name（URL の名前）・tool（MCP のツール名、英語）・title・area（分野の短い名前、日英。MCP の接続の頭の説明に並ぶ）・description（日英）・params（受け取る入力の説明）・
//         schema（MCP の inputSchema で欄ごとに説明へ足す型と enum）・check(input)（計算の前の入力の検査）。この 3 つは input.mjs の inputOf が欄の表から作る・
//         run(input) → 結果（lib の戻り値。年末調整・住民税・手取りは、入れていない控除の note を足すことがある）・meta() → 出典と確認日（値ファイルの SOURCES・CHECKED から）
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
import { tonight, meteorSource } from './tonight.mjs';

import { inputOf, num as number, yen, bool, oneOf, mapOf, date, list, own } from './input.mjs';
import { CHOSEI_FAMILY, SPOUSE, SELF, HOKEN, relatives, hide } from './family-fields.mjs';
import { withChosei } from './chosei.mjs';
import { calcKogaku } from './kogaku-rate.mjs';
import { NENMATSU_INPUT } from './nenmatsu-input.mjs';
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
  if (p.kind === 'wareki') {
    const era = Calc.eraByKey(p.era);
    if (!era || !era.preMeiji) return null;
    const r = Calc.toSeireki(p.era, p.year, p.m, p.d);
    if (!r.ok) return { ok: false, error: r.error, era: { key: era.key, kanji: era.kanji }, last: r.last ?? null };
    y = r.y;
    eras = Calc.preErasOfYear(y).map((x) => eraItem(x.era, x.year));
    // 慶応 4 年（1868）は明治元年（慶応4年1月1日にさかのぼって明治元年とした）
    if (!eras.length) eras = [eraItem(era, p.year), eraItem(Calc.eraByKey('meiji'), 1)];
  } else {
    y = p.y;
    eras = Calc.preErasOfYear(y).map((x) => eraItem(x.era, x.year));
    if (!eras.length) return null;
  }
  return yearOnly(y, eras, Boolean(p.m), '明治より前は改元の日が旧暦のため', GengoC.preMeiji);
}
/**
 * 旧暦の間の西暦の日付（1868-01-01〜1872-12-31）→ 年の対応だけ。明治5年12月2日（1872-12-31）までは旧暦で、西暦の月日に元号を付けると別の日になる
 */
function lunarMeijiYear(date) {
  if (Calc.cmp(date, FIRST_SOLAR) >= 0) return null;
  const eras = Calc.erasOfYear(date.y).map((x) => eraItem(x.era, x.year));
  if (date.y === 1868) eras.unshift(eraItem(Calc.eraByKey('keio'), 4));   // 「慶応4年」の答えと同じ並び
  return yearOnly(date.y, eras, true, '明治5年12月2日（1872年12月31日）までは旧暦のため', GengoC.gregorianAdoption);
}
const FIRST_SOLAR = Calc.parseYmd(GengoC.gregorianAdoption.value);   // 1873-01-01
const eraItem = (era, year) => ({ key: era.key, kanji: era.kanji, year, text: Calc.formatEraYear(era, year) });
/** 年の対応だけの答え。why は月日を返さない理由、from は出典の値（constants.js） */
function yearOnly(y, eras, dateIgnored, why, from) {
  return {
    ok: true,
    yearOnly: true,
    seirekiYear: y,
    eras,
    dateIgnored,
    note: why + '、年の対応だけです（旧暦の年末は西暦の翌年の 1〜2 月）。',
    source: { label: from.source, url: from.url, checked: from.checked },
  };
}

const PERIOD = oneOf(
  KogakuV.PERIODS.map((p) => [p.id, [p.label, [p.from, p.to].map((x) => x || '').join(' to ').replace(/^ to /, 'until ').replace(/ to $/, ' onward')]]),
  '診療月の表', 'table by month of treatment', { def: ['今月の表', 'the table for the current month'] },
);

const FURUSATO_NONE = {
  furusatoNote: 'ふるさと納税の上限の目安は出ない。所得が非課税限度額に近く、所得割が減額されている（genKei）。寄附をするとこの減額が小さくなり、自己負担が2,000円を超える。',
  furusatoNote_en: 'No estimate of the furusato nozei (hometown tax donation) limit. Your income is close to the exemption threshold, so the income-based levy is already reduced (genKei). A donation makes that reduction smaller, so your own cost would exceed 2,000 yen.',
};

export const CALCS = [
  {
    name: 'nenmatsu', tool: 'calc_year_end_tax_adjustment', page: SITE + 'seido-keisan/nenmatsu/',
    title: '年末調整（所得税の年税額と還付・不足）',
    area: { ja: '年末調整', en: 'year-end tax adjustment' },
    description: {
      ja: '給与の年末調整の年調年税額と、源泉徴収された税額との差（還付か不足）を、国税庁「年末調整のしかた」の手順で計算します。',
      en: 'Year-end tax adjustment for salaried employees in Japan: annual income tax and the refund or shortfall against tax withheld, following the National Tax Agency procedure.',
    },
    ...NENMATSU_INPUT,
    required: ['income'],
    run(input) {
      const year = num(input.year, Tax.CURRENT);
      return withChosei(input, year, (i, opt) => Nenmatsu.calc(i, year, opt), (r) => r.steps.find((s) => s.key === 'income').amount);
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
    area: { ja: '住民税', en: 'residence tax' },
    description: {
      ja: '給与の人の個人住民税（所得割・均等割・森林環境税）の年税額と、非課税になるかの判定を、地方税法の手順で計算します。',
      en: 'Japanese individual residence tax for salaried employees: income-based and per-capita levies, forest environment tax, and whether you are exempt, following the Local Tax Act.',
    },
    ...inputOf({
      nendo: oneOf(Object.keys(JuminzeiV.nendo), '年度', 'residence tax year', { as: 'num', def: JuminzeiV.CURRENT }),
      income: yen('給与の収入金額', '', { max: 1e8 }), shakai: yen('社会保険料', '', { max: 1e10 }), 'city.shitei': bool('政令指定都市'),
      ...SELF,
      'self.parent': oneOf({ mother: ['母', 'mother'], father: ['父', 'father'] }, 'ひとり親の別', 'which single parent you are', { def: 'mother' }),
      'self.minor': bool('未成年'), 'self.seikatsuhogo': bool('生活扶助を受けている'),
      ...SPOUSE,
      relatives: relatives(['年度の前の年の12月31日', 'December 31 of the year before the residence tax year']),
      choseiFamily: CHOSEI_FAMILY,
      // lib が読むが、まだ説明していない欄
      ...hide(HOKEN),
      ...hide({
        shokibo: yen('', '', { max: 1e10 }), chosei: bool(''),
        'jutaku.amount': yen('', '', { max: 1e10 }), 'jutaku.year': oneOf(['h26_27', 'h28_r3', 'r4_r7', 'r8']), 'jutaku.tokutei': bool(''),
        'city.kyuchi': oneOf([1, 2, 3], '', '', { as: 'num' }), 'city.custom': bool(''), 'city.prefRate': number('', '', { strip: /[%％\s]/g, max: 20 }), 'city.cityRate': number('', '', { strip: /[%％\s]/g, max: 20 }),
        'city.prefKinto': yen('', '', { max: 100000 }), 'city.cityKinto': yen('', '', { max: 100000 }),
      }),
    }),
    required: ['income'],
    constants: ['y'],   // 年度の値の表
    run(input) {
      const nendo = num(input.nendo, JuminzeiV.CURRENT);
      const r = withChosei(input, JuminzeiV.nendo[nendo].taxYear, (i, opt) => Juminzei.calc(i, nendo, opt), () => Juminzei.normalizeInput(input).income);
      // 所得割が減額されている人には、lib がふるさと納税の上限を出さない（furusato が null）。その訳を画面と同じ中身で返す
      return !r.furusato && r.genKei > 0 && nendo === JuminzeiV.CURRENT ? { ...r, ...FURUSATO_NONE } : r;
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
    ...inputOf({
      period: PERIOD,
      cat: oneOf([...new Set(KogakuV.PERIODS.flatMap((p) => p.cats.map((c) => c.id)))], '所得区分の id（categories で調べる。period で変わる）', '', {
        brief: true, valuesFor: (i) => mapOf(((i.period && Kogaku.periodById(i.period)) || Kogaku.periodFor(thisMonth())).cats.map((c) => [c.id, [c.name]])),
      }),
      plan: oneOf({ kenpo: ['健保・国保', 'employees\' health insurance or National Health Insurance'], kouki: ['後期高齢者医療', 'medical care system for the elderly aged 75 and over'] }, '医療保険', 'health insurance', { def: 'kenpo' }),
      rows: list(null, 12, '', '', { hidden: true }),
      'rows.0.cost': number('医療費の総額（円、10 割）'),
      'rows.0.age': oneOf({ u70: ['70歳未満', 'under 70'], o70: ['70歳以上', '70 or older'] }, '年齢', 'age', { def: 'u70' }),
      'rows.0.place': oneOf({ in: ['入院', 'inpatient'], out: ['外来', 'outpatient'] }, '入院か外来', 'inpatient or outpatient', { def: 'in' }),
      'rows.0.rate': oneOf(KogakuV.RATES, '窓口の負担割合', 'co-payment rate', { as: 'num', def: ['年齢・保険・所得区分・診療月から決める（70歳未満 0.3、70〜74歳 0.2、75歳以上 0.1 か 0.2、70歳以上の現役並み 0.3）。小学校に入る前の子と、2027年7月診療分までの75歳以上の一般は、入れると正確', 'The rate is decided from age, plan, income category and month (0.3 under 70, 0.2 at 70 to 74, 0.1 or 0.2 at 75 or over, 0.3 for the income categories of about 3.7 million yen or more at 70 or over; set it for children before elementary school, and for the general category at 75 or over until July 2027)'] }),
      many: bool('多数回該当'),
      ...hide({ 'rows.0.who': oneOf(['self', 'f1', 'f2', 'f3', 'f4']), 'rows.0.paid': number(''), yearPaid: number('') }),
    }),
    required: ['cat'],
    run(input) { return calcKogaku(input, thisMonth()); },
    meta() { return { source: src(KogakuV.SOURCES), checked: KogakuV.CHECKED, lib: lib('seido-keisan', ['lib/kogaku.js', 'lib/kogaku-values.js']) }; },
    extraInput: { categories: inputOf({ period: PERIOD }) },
    extra: {
      categories(input) {
        const p = input.period ? Kogaku.periodById(input.period) : Kogaku.periodFor(thisMonth());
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
    ...inputOf({
      birth: date('生年月日（YYYY-MM-DD。1900 年から）', '', { from: 1900 }),
      kiso: number('65 歳からの老齢基礎年金（年額、円）'), kosei: number('65 歳からの老齢厚生年金（年額、円）'),
      age: number('受け取り始める年齢（60〜75）', '', { min: 60, max: 75 }), mon: number('その年齢の何か月目か（0〜11）', '', { max: 11 }),
      ...hide({ sep: bool(''), kAge: number('', '', { min: 65, max: 75 }), kMon: number('', '', { max: 11 }), wage: number(''), workTo: number('', '', { min: 66, max: 80 }) }),
    }),
    required: ['birth', 'kiso'],
    run(input) { return Kuriage.calc(input, thisMonth()); },
    meta() { return { source: src(KuriageV.SOURCES), checked: KuriageV.CHECKED, lib: lib('seido-keisan', ['lib/kuriage.js', 'lib/kuriage-values.js']) }; },
  },
  {
    name: 'shienkin', tool: 'calc_child_support_levy', page: SITE + 'seido-keisan/shienkin/',
    title: '子ども・子育て支援金（給与から引かれる額）',
    area: { ja: '子ども・子育て支援金', en: 'child support contribution' },
    description: {
      ja: '会社員・任意継続の子ども・子育て支援金の月額と賞与の額を、標準報酬月額 × 支援金率で計算します。国保・後期は国のモデル試算（/v1/shienkin/model）を返します。',
      en: 'Japan child and child-rearing support contribution deducted from pay: monthly and bonus amounts from the standard monthly remuneration times the contribution rate. For National Health Insurance and the late-stage elderly system, returns the government model estimates.',
    },
    ...inputOf({
      kind: oneOf({
        kaisha: ['会社員・公務員', 'company employee or public servant'], ninkei: ['任意継続', 'voluntarily continued health insurance after leaving a job'],
        kokuho: ['国民健康保険', 'National Health Insurance'], kouki: ['後期高齢者医療', 'medical care system for the elderly aged 75 and over'],
      }, '医療保険', 'health insurance', { def: 'kaisha' }),
      mode: oneOf({ salary: ['月給。等級を引く', 'monthly salary, the grade is looked up'], hyojun: ['標準報酬月額', 'standard monthly remuneration'] }, 'amount に入れた額', 'what amount is', { def: 'salary' }),
      amount: number('月給か標準報酬月額（円）'), bonus: number('賞与（円）'),
    }),
    required: ['amount'],
    run(input) { return Shienkin.calc(input); },
    meta() { return { source: src(uniqBy([...ShienkinV.SOURCES, ...IkukyuV.SOURCES], 'url')), checked: [ShienkinV.CHECKED, IkukyuV.CHECKED].sort().at(-1), lib: lib('seido-keisan', ['lib/shienkin.js', 'lib/shienkin-values.js', 'lib/ikukyu-values.js']) }; },
    extraInput: { model: inputOf({}) },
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
    ...inputOf({
      year: oneOf(Object.keys(InvoiceV.years), '年分', 'tax year', { as: 'num', def: InvoiceV.defaultYear }),
      uriage: yen('課税売上（税込、円）', '', { max: 1e11 }), kubun: oneOf([1, 2, 3, 4, 5, 6], '簡易課税の事業区分（1〜6）', '', { as: 'num', brief: true }),
      shiire: yen('インボイスのある課税仕入（税込、円）', '', { max: 1e11 }), noinv: yen('インボイスのない課税仕入（税込、円）', '', { max: 1e11 }), henkan: yen('返品・値引き（税込、円）', '', { max: 1e11 }),
      ...hide({ noinvLate: yen('', '', { max: 1e11 }), kijun: oneOf(['le10m', 'le50m', 'gt50m']) }),
    }),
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
    ...inputOf({
      date: own('日付の文字列（和暦か西暦）。明治より前は年だけ'),
    }),
    required: ['date'],
    run(input) {
      const text = String(input.date || '');
      const pre = preMeijiYear(text);
      if (pre) return pre;
      const r = Calc.inputToDate(text);
      if (!r.ok) return r;
      const lunar = lunarMeijiYear(r.date);
      if (lunar) return lunar;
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
    ...inputOf({
      birth: own('生年月日（YYYY-MM-DD）'), fy: number('年度（西暦。既定は今の年度）', '', { min: 1, int: true }),
    }),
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
      ja: '都道府県（空なら東京都）の県庁の場所で、その日の 21 時（日本時間）に南に見える星座 3 つ・月齢と月の出入り・明るい惑星 1 つと、星空のページの URL を返します。date を省くと日本時間の今日の夜で、午前 6 時より前は前の日の夜です。しぶんぎ座・ペルセウス座・ふたご座流星群の極大の前後の夜は、流星群の名前・見ごろの時間帯・放射点が昇る時刻（21 時に出ていれば null）も返します。ほかの流星群は扱いません。meteorRange は極大の値を持つ期間で、covered が false の日は、meteor が null でも流星群が無いという意味ではありません。場所は都道府県か、県庁所在地の市の名前（那覇、横浜市など）で、ほかの市町村や位置情報は受けません。',
      en: 'For a Japanese prefecture (default Tokyo), returns three constellations in the southern sky at 21:00 JST from the prefectural office, the moon\'s age and rise and set times, one bright planet, and a link to the star map. If date is omitted, it uses tonight in JST; before 6:00 a.m. JST, that is the night of the previous day. On nights around the peak of the Quadrantid, Perseid and Geminid meteor showers, it also returns the name of the shower, the best viewing time and the time the radiant rises (null if it is already up at 21:00). Other meteor showers are not included. meteorRange is the period for which peak data is held; on dates where covered is false, a null meteor does not mean there is no meteor shower. The place is the Japanese name of a prefecture or a prefectural capital city (such as 那覇 or 横浜市); other cities and coordinates are not accepted.',
    },
    ...inputOf({
      pref: own('都道府県か、県庁所在地の市の名前（「大阪」「大阪府」「那覇」「横浜市」）。空なら東京都'), date: date('YYYY-MM-DD（空なら日本時間の今日。午前 6 時より前は前の日）'),
    }),
    required: [],
    run(input) { return tonight(input); },
    meta(input) {
      const m = meteorSource(input);
      return {
        source: [
          { label: 'Yale Bright Star Catalogue, 5th Revised Ed.（Hoffleit & Warren 1991。星の位置と明るさ。ほしぞらさんぽの星表と同じ）', url: SITE + 'hoshizora-sanpo/' },
          { label: '都道府県庁の位置: 国土地理院「地理院地図」の住所検索と国土数値情報（ほしぞらさんぽ フル版の render/prefectures.js）', url: SITE + 'hoshizora-night/' },
          ...(m ? [{ label: `${m.label}（${m.checked} 確認）`, url: m.url }] : []),
        ],
        checked: '2026-10-03',
        lib: lib('hoshizora-night', ['engine/astro.js', 'engine/data.js', 'engine/official-events.js', 'render/prefectures.js', 'render/look.js']),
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
