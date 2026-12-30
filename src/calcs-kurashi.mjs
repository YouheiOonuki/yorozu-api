// K150（yorozu-plans ROADMAP 7.69.1・企画書 93）: くらしの計算（住宅ローン loan-sim・電気代 denki-dai・社会保険の判定 shaho-check）。
// 形は calcs.mjs の CALCS と同じ（name・tool・page・title・area（分野の短い名前、日英。MCP の接続の頭の説明に並ぶ）・description（日英）・params・required・run(input)・meta(input)）。
// 計算は vendor/ に写したサイトの lib の関数を呼ぶだけ（写さない・手で直さない。tools/sync-lib.mjs の FILES）
import LoanCalc from '../vendor/loan-sim/calc.js';
import LoanK from '../vendor/loan-sim/constants.js';
import DenkiCalc from '../vendor/denki-dai/calc.js';
import DenkiK from '../vendor/denki-dai/constants.js';
import Shaho from '../vendor/shaho-check/judge.js';
import { inputOf, num as number, bool, oneOf, date as day, text, list, own } from './input.mjs';
import { SITE, src, lib, num, todayJst } from './calc-util.mjs';

const bad = (error, message) => ({ ok: false, error, message });

// denki-dai の num は parseFloat なので、数の後ろの単位は読める
const watt = (ja, o) => number(ja, '', { suffix: /(?:W|ワット|kWh|時間|日|台|円)$/i, ...o });
const onOff = (ja) => bool(ja, '', { accepts: [true, false, 'true', 1, '1'] });   // 既定が true の欄は、run が false だけを「無し」と読む

const DENKI_METHOD = oneOf({ wh: ['消費電力 W × 時間', 'power in W times hours'], annual: ['年間消費電力量', 'annual consumption'] }, '計算の元', 'basis of the calculation', { def: 'wh' });

export const CALCS_KURASHI = [
  {
    name: 'loan', tool: 'calc_mortgage_repayment', page: SITE + 'loan-sim/',
    title: '住宅ローンの返済（毎月の返済額・利息の総額・完済まで）',
    area: { ja: '住宅ローン', en: 'mortgage' },
    description: {
      ja: '借入額・返済期間・金利から、住宅ローンの毎月の返済額・利息の総額・完済までの月数を計算します。元利均等と元金均等、金利の変更、繰上返済（期間短縮か返済額軽減）、変動金利の 5 年ルール・125% ルールに対応します。',
      en: 'Home loan repayment: the monthly payment, total interest and number of months to repay, from the amount, term and interest rate. Covers equal-payment and equal-principal repayment, rate changes, prepayments (shorten the term or reduce the payment) and the 5-year and 125% rules for variable-rate loans.',
    },
    ...inputOf({
      principal: own('借入額（円）'), years: own('返済期間（年。1〜50）'), rate: own('最初の金利（年利 %。0〜20）'),
      method: oneOf({ annuity: ['元利均等', 'equal total payments'], principal: ['元金均等', 'equal principal payments'] }, '返済方法', 'repayment method', { def: 'annuity' }),
      rates: list(null, 600, '', '', { hidden: true }), prepayments: list(null, 600, '', '', { hidden: true }),
      'rates.0.from': number('金利を変える時期（何か月目から。2 以上）。rates.0.rate とセットで、配列 rates に何回でも', '', { min: 2 }), 'rates.0.rate': number('変えたあとの金利（年利 %）', '', { max: 20 }),
      rule5: onOff('5 年ルール（true/false。既定 true。元利均等のときだけ有効）'), rule125: onOff('125% ルール（true/false。既定 true。元利均等のときだけ有効）'),
      'prepayments.0.month': number('繰上返済をする時期（何か月目の返済のあとに）', '', { min: 1, int: true }), 'prepayments.0.amount': number('繰上返済の金額（円）', '', { above: 0 }),
      'prepayments.0.type': oneOf({ shorten: ['期間短縮', 'shorten the term'], reduce: ['返済額軽減', 'reduce the payment'] }, '繰上返済の種類', 'type of prepayment', { def: 'shorten' }),
      prepayFee: number('繰上返済 1 回あたりの手数料（円）'),
    }),
    required: ['principal', 'years', 'rate'],
    run(input) {
      const principal = num(input.principal);
      if (principal === undefined) return bad('principal', '借入額（円）を数字で送ってください');
      const years = num(input.years);
      if (years === undefined) return bad('years', '返済期間（年）を数字で送ってください');
      const rate = num(input.rate);
      if (rate === undefined) return bad('rate', '金利（年利 %）を数字で送ってください');
      const rates = [{ from: 1, rate }].concat((input.rates || []).map((r) => ({ from: num(r.from, NaN), rate: num(r.rate, NaN) })));
      const prepayments = (input.prepayments || []).map((p) => ({ month: num(p.month, NaN), amount: num(p.amount, NaN), type: p.type || 'shorten' }));
      const r = LoanCalc.simulate({
        principal, months: Math.round(years * 12), method: input.method || 'annuity', rates,
        rule5: input.rule5 !== false, rule125: input.rule125 !== false, prepayments, prepayFee: num(input.prepayFee, 0),
      });
      if (r.errors.length) return bad('input', r.errors.join(' '));
      // 毎月の返済表（rows）は長い（最長 600 行）ので返さない。合計・返済額の推移・注意だけ返す
      const { rows, errors, ...rest } = r;
      return { ok: true, ...rest };
    },
    meta() { return { source: src(LoanK.SOURCES), checked: LoanK.CHECKED, lib: lib('loan-sim', ['calc.js', 'constants.js']) }; },
  },
  {
    name: 'denki', tool: 'calc_appliance_electricity_cost', page: SITE + 'denki-dai/',
    title: '家電の電気代（1 か月・1 年の電力量と金額）',
    area: { ja: '家電の電気代', en: 'appliance electricity cost' },
    description: {
      ja: '家電ごとの消費電力と使う時間（または年間消費電力量）と電気料金の単価から、1 か月・1 年の電力量と電気代を計算し、金額の多い順に並べます。1 年は 1 か月の 12 倍です（使用日数が 30 日なら 360 日ぶん）。単価の既定は出典の目安単価です。',
      en: 'Electricity cost of home appliances: the monthly and yearly energy use and cost from each appliance\'s power and hours of use (or annual consumption) and the unit price, ranked by cost. The yearly cost is 12 times the monthly cost (so 360 days of use if you enter 30 days a month). The default unit price is the guide price in the source.',
    },
    ...inputOf({
      unitPrice: number('電気料金の単価（円/kWh。既定は出典の目安単価）', '', { above: 0 }),
      items: list(null, 40, '家電の配列（1〜40 件）。各要素の欄は下の items.0.*（items.0.watt の形で平らにも送れる）'),
      'items.0.method': DENKI_METHOD, 'items.0.name': text(['字', 'text'], (v) => typeof v === 'string' || typeof v === 'number', '名前'), 'items.0.watt': watt('消費電力（W）'),
      'items.0.hours': watt('1 日の使用時間（時間。wh のときは要る。24 まで）', { max: 24 }), 'items.0.days': watt('1 か月の使用日数（wh のときは要る。31 まで）', { max: 31 }), 'items.0.standbyW': watt('待機電力（W。wh のときだけ）'),
      'items.0.annualKwh': watt('年間消費電力量（kWh。annual のとき）'), 'items.0.qty': watt('台数（既定 1）', { above: 0 }),
      'items.0.kind': own('', { hidden: true }),   // 画面の品目の種類。計算には使わない
    }),
    required: ['items'],
    run(input) {
      const items = input.items;
      if (!items.length) return bad('items', 'items は家電の配列（1 件以上）で送ってください');
      // 時間か日数が無いと lib は 0 時間として数え、0 円を返す。買い替え（denki-kaikae）と同じく断る。lib の num は parseFloat なので、同じ読み方で見る
      for (let i = 0; i < items.length; i++) {
        if ((items[i].method || 'wh') !== 'wh') continue;
        for (const k of ['hours', 'days']) if (!(parseFloat(items[i][k]) >= 0)) return bad(`items.${i}.${k}`, `items.${i}.${k} を 0 以上の数字で（method=wh）`);
      }
      const unitPrice = num(input.unitPrice, DenkiK.UNIT_PRICE.value);
      return { ok: true, unitPrice, ...DenkiCalc.summarize(items, unitPrice) };
    },
    meta() { return { source: src([DenkiK.SOURCES[DenkiK.UNIT_PRICE.source]]), checked: DenkiK.CHECKED, lib: lib('denki-dai', ['calc.js', 'constants.js']) }; },
  },
  {
    // K150 の残り（yorozu-plans ROADMAP 7.70 の判断 6）: 画面の「買い替え比較」
    name: 'denki-kaikae', tool: 'calc_appliance_replacement_saving', page: SITE + 'denki-dai/',
    title: '家電の買い替え（年間の電気代の差と、元が取れる年数）',
    area: { ja: '家電の買い替え', en: 'appliance replacement' },
    description: {
      ja: '今の家電と買い替え先の消費電力と使う時間（method=wh）、または年間消費電力量（method=annual）のどちらかと、電気料金の単価から、年間の電力量と電気代の差を計算します。購入価格を入れると、元が取れるまでの年数も返します（差が無いか増えるときは null。購入価格を入れないときは返しません）。単価の既定は出典の目安単価です。',
      en: 'Replacing a home appliance: the yearly difference in energy use and electricity cost between the current and the new appliance, from either their power and hours of use (method=wh) or their annual consumption (method=annual), and the unit price. With the purchase price it also returns the years to pay it back (null when there is no saving or the cost goes up; left out when no price is given). The default unit price is the guide price in the source.',
    },
    ...inputOf({
      method: DENKI_METHOD, oldWatt: own('今の家電の消費電力（W。wh のとき）'), newWatt: own('買い替え先の消費電力（W。wh のとき）'),
      hours: number('1 日の使用時間（時間。wh のとき。24 まで）', '', { max: 24 }), days: number('1 か月の使用日数（wh のとき。31 まで）', '', { max: 31 }), oldAnnualKwh: own('今の家電の年間消費電力量（kWh。annual のとき）'),
      newAnnualKwh: own('買い替え先の年間消費電力量（kWh。annual のとき）'), qty: number('台数（既定 1）', '', { above: 0 }), price: number('購入価格（円。元が取れる年数に使う）'), unitPrice: number('電気料金の単価（円/kWh。既定は出典の目安単価）', '', { above: 0 }),
    }),
    // method で要る欄が変わるので、必ず要る欄は無い（D343。どちらかは description に書いた）
    required: [],
    run(input) {
      const method = input.method || 'wh';
      const need = method === 'wh' ? ['oldWatt', 'newWatt', 'hours', 'days'] : ['oldAnnualKwh', 'newAnnualKwh'];
      for (const k of need) if (!(num(input[k], NaN) >= 0)) return bad(k, k + ' を 0 以上の数字で（method=' + method + '）');
      const unitPrice = num(input.unitPrice, DenkiK.UNIT_PRICE.value);
      const p = { method, unitPrice, price: num(input.price, 0), qty: num(input.qty, 1) };
      for (const k of need) p[k] = num(input[k], 0);
      const { years, ...rest } = DenkiCalc.replacement(p);
      // 価格が無いと lib は 0 円として数え、0 年を返す。価格が在る時だけ年数を返す
      return { ok: true, method, unitPrice, ...rest, ...(num(input.price) === undefined ? {} : { years }) };
    },
    meta() { return { source: src([DenkiK.SOURCES[DenkiK.UNIT_PRICE.source]]), checked: DenkiK.CHECKED, lib: lib('denki-dai', ['calc.js', 'constants.js']) }; },
  },
  {
    name: 'shaho', tool: 'calc_social_insurance_eligibility', page: SITE + 'shaho-check/',
    title: '社会保険（厚生年金・健康保険）の加入判定',
    area: { ja: '社会保険の加入', en: 'social insurance eligibility' },
    description: {
      ja: '週の所定労働時間・勤務先の規模・学生かどうか・雇用の見込みから、パート・アルバイトが社会保険（厚生年金・健康保険）の加入対象かを判定します。勤務先の業種・人数や勤務日数を確かめないと決まらないときは status が check で、ask に確かめるもの（sole 業種と人数、size 会社の人数、days 勤務日数）が入ります。月の給与を送ると、保険料（本人負担）の目安も返します。',
      en: 'Social insurance (employees\' pension and health insurance) eligibility for part-time workers in Japan, judged from weekly contracted hours, employer size, student status and expected length of employment. When the answer depends on something still to be confirmed, status is check and ask says what: sole (line of business and headcount of a sole proprietor), size (company headcount) or days (monthly working days). If a monthly wage is sent, it also returns a guide to the employee share of the premiums.',
    },
    ...inputOf({
      weeklyHours: own('週の所定労働時間（契約上の時間）'),
      employer: oneOf({
        '51+': ['51人以上', '51 or more people'], '36-50': ['36〜50人', '36 to 50'], '21-35': ['21〜35人', '21 to 35'], '11-20': ['11〜20人', '11 to 20'], '1-10': ['10人以下', '10 or fewer'],
        public: ['国・地方公共団体', 'national or local government'], sole: ['個人経営', 'sole proprietor'], unknown: ['わからない', 'not sure'],
      }, '勤務先の規模', 'employer size'),
      fullTimeHours: number('正社員の週の所定労働時間（既定 40）', '', { above: 0 }),
      daysThreeQuarter: oneOf({ yes: ['はい', 'yes'], no: ['いいえ', 'no'], unknown: ['わからない', 'not sure'] }, '月の勤務日数が正社員の 4 分の 3 以上か', 'whether you work at least three quarters of the monthly days of a full-time employee', { def: 'unknown' }),
      overTwoMonths: oneOf({ yes: ['はい', 'yes'], no: ['いいえ', 'no'] }, '2 か月を超えて働く見込みか', 'whether you expect to work for more than two months', { def: 'yes' }),
      student: oneOf({ none: ['学生でない', 'not a student'], daytime: ['昼間の学生', 'daytime student'], other: ['夜間・通信制・定時制・休学中など', 'evening, correspondence or part-time course, on leave of absence, etc.'] }, '学生か', 'student status', { def: 'none' }),
      monthlyWage: number('月の給与（円。保険料の目安を出すとき）'), date: day('判定日 YYYY-MM-DD（省略すると日本時間の今日）'),
    }),
    required: ['weeklyHours', 'employer'],
    run(input) {
      const hours = num(input.weeklyHours);
      if (!(hours > 0)) return bad('weeklyHours', '週の所定労働時間を 0 より大きい数字で送ってください');
      const { employer, daysThreeQuarter, overTwoMonths, student } = input;
      const fullTimeHours = num(input.fullTimeHours, 40);
      const date = input.date || todayJst();
      const r = Shaho.judge({ weeklyHours: hours, fullTimeHours, daysThreeQuarter: daysThreeQuarter || 'unknown', overTwoMonths: overTwoMonths || 'yes', student: student || 'none', employer, monthlyWage: input.monthlyWage }, date);
      // 保険料の目安は、画面と同じく「対象」か「確認が必要」のときだけ
      const premium = r.status !== 'not' ? Shaho.estimatePremium(input.monthlyWage, date) : null;
      return { ok: true, date, ...r, premium };
    },
    meta(input) {
      const wage = input && num(input.monthlyWage) > 0;
      const s = Shaho.SOURCES.concat(wage ? Shaho.PREMIUM_SOURCES : []).map((x) => ({ label: x.name, url: x.url }));
      return { source: s, checked: wage && Shaho.PREMIUM_CHECKED > Shaho.CHECKED ? Shaho.PREMIUM_CHECKED : Shaho.CHECKED, lib: lib('shaho-check', ['judge.js']) };
    },
  },
];
