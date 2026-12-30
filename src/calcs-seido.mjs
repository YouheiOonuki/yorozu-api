// K150（yorozu-plans ROADMAP 7.69.1・企画書 93）: seido-keisan の残り（育休・医療費控除・高校無償化・脱退一時金・改定・手取り・予防接種）。
// 形は calcs.mjs の CALCS と同じ（name・tool・page・title・area（分野の短い名前、日英。MCP の接続の頭の説明に並ぶ）・description（日英）・params・required・run(input)・meta(input)）。
// 計算は vendor/ に写したサイトの lib の関数を呼ぶだけ（写さない・手で直さない。tools/sync-lib.mjs の FILES）
// 入力が足りない・形が違うときは run が { ok: false, error: '<欄名>', message } を返す
import Ikukyu from '../vendor/seido-keisan/lib/ikukyu.js';
import IkukyuV from '../vendor/seido-keisan/lib/ikukyu-values.js';
import Iryohi from '../vendor/seido-keisan/lib/iryohi.js';
import IryohiV from '../vendor/seido-keisan/lib/iryohi-values.js';
import Koko from '../vendor/seido-keisan/lib/koko.js';
import KokoV from '../vendor/seido-keisan/lib/koko-values.js';
import Dattai from '../vendor/seido-keisan/lib/pension-refund.js';
import DattaiV from '../vendor/seido-keisan/lib/dattai-values.js';
import Kaitei from '../vendor/seido-keisan/lib/kaitei.js';
import KaiteiV from '../vendor/seido-keisan/lib/kaitei-values.js';
import TakeHome from '../vendor/seido-keisan/lib/take-home.js';
import TakeHomeV from '../vendor/seido-keisan/lib/take-home-values.js';
import ShoyoGensen from '../vendor/seido-keisan/lib/shoyo-gensen.js';
import KyuyoGensenV from '../vendor/seido-keisan/lib/kyuyo-gensen-values.js';
import Tax from '../vendor/seido-keisan/lib/tax2026.js';
import JuminzeiV from '../vendor/seido-keisan/lib/juminzei-values.js';
import ShienkinV from '../vendor/seido-keisan/lib/shienkin-values.js';
import Yobosesshu from '../vendor/seido-keisan/lib/yobosesshu.js';
import YobosesshuV from '../vendor/seido-keisan/lib/yobosesshu-values.js';
import { inputOf, num, yen, bool, oneOf, date, text, own } from './input.mjs';
import { CHOSEI_FAMILY, hide } from './family-fields.mjs';
import { withChosei } from './chosei.mjs';
import { SITE, src, uniqBy, lib, todayJst } from './calc-util.mjs';

const bad = (error, message) => ({ ok: false, error, message });
const blank = (v) => v === undefined || v === null || v === '';
// いくつかの値ファイルを使う計算の確認日は、いちばん古いもの（どの出典もその日までには確かめてある）
const earliest = (...dates) => dates.filter(Boolean).sort()[0];

// 協会けんぽの支部（値は lib の鍵）
const KYOKAI = Object.entries(IkukyuV.hoken.kyokai).map(([k, x]) => [k, [x[0]]]);
const ymd = (ja, o) => date(ja, '', { from: 2000, to: 2100, ...o });   // ikukyu.js の parseDate の年
const kingaku = (ja, o) => yen(ja, '', { max: 1e11, ...o });            // iryohi.js の amount の上限
const HONNIN = { none: ['当たらない', 'none of these'], shogai: ['障害者', 'disabled person'], minor: ['未成年者', 'minor'], kafu: ['寡婦', 'widow'], hitorioya: ['ひとり親', 'single parent'] };
const DATTAI_YEN = /[,，\s円¥]/g;                                       // pension-refund.js の num が読み飛ばす字
// 手取りの、給与と賞与から引かれる所得税の表（国税庁）
const GENSEN_SRC = [
  { label: `国税庁「${KyuyoGensenV.YEARS[TakeHomeV.payYear].label} 源泉徴収税額表」月額表`, url: KyuyoGensenV.YEARS[TakeHomeV.payYear].getsugaku.url },
  { label: `国税庁「${KyuyoGensenV.YEARS[TakeHomeV.payYear].label} 源泉徴収税額表」賞与に対する源泉徴収税額の算出率の表`, url: ShoyoGensen.RITSU[TakeHomeV.payYear].url },
];
const TAKE_YEN = /[,，\s¥円]/g;                                         // take-home.js の num が読み飛ばす字
const kids = (ja) => num(ja, '', { strip: TAKE_YEN, max: 10 });          // 同じく MAX_KIDS
const months = (ja) => num(ja, '', { strip: DATTAI_YEN });
const ym = (ja) => text(['年月（YYYY-MM。1990 年〜2100 年）', 'a month, YYYY-MM, 1990 to 2100'], (v) => typeof v === 'string' && Dattai.normalizeInput({ ep: { last: v } }).ep.last !== null, ja, '');

export const CALCS_SEIDO = [
  {
    name: 'ikukyu', tool: 'calc_childcare_leave_benefit', page: SITE + 'seido-keisan/ikukyu/',
    title: '育休・産休の給付（出産手当金・育児休業給付金など）',
    area: { ja: '育休・産休の給付', en: 'maternity and childcare leave' },
    description: {
      ja: '会社員本人の出産手当金・出産育児一時金・出生時育児休業給付金・育児休業給付金・出生後休業支援給付金・育児時短就業給付金の目安と、産休・育休中の社会保険料の免除を、健康保険法・雇用保険法の式で計算します。',
      en: 'Estimates of the benefits for an employee on maternity and childcare leave in Japan: the maternity allowance, the childbirth lump sum, the childcare leave benefits, the post-birth leave support benefit, the reduced-hours childcare benefit, and the social insurance premium exemption, following the Health Insurance Act and the Employment Insurance Act.',
    },
    ...inputOf({
      role: oneOf({ mother: ['母', 'mother'], father: ['父', 'father'] }, '本人', 'your role', { def: 'mother' }),
      dueDate: own('出産予定日（YYYY-MM-DD）'), birthDate: ymd('生まれた日（YYYY-MM-DD。生まれたあとに入れる）'), babies: oneOf([1, 2, 3], '子の人数（1〜3）', '', { as: 'num', brief: true }),
      salary: yen('月給（円）。標準報酬月額が分かれば hyojun'), hyojun: yen('標準報酬月額'), wage6: yen('休業前 6 か月の賃金の合計（円、賞与を除く）'),
      under12: bool('健康保険に入って 12 か月未満'), leaveStart: ymd('育休の開始日'), leaveEnd: ymd('育休の終了日'),
      'papa.use': bool('産後パパ育休を使う'),
      'papa.only': bool('産後パパ育休だけ取る（続けて育児休業を取らない。papa.use=true と一緒に）', 'take only the paternity leave at birth, with no childcare leave after it; use with papa.use=true'),
      'papa.start': ymd('産後パパ育休の開始日'), 'papa.end': ymd('産後パパ育休の終了日'),
      spouse: oneOf({
        leave14: ['会社員などで、生まれてから8週間の間に14日以上の育休を取る', 'an employee who takes 14 days or more of childcare leave within 8 weeks of the birth'],
        notEmployee: ['専業主婦（主夫）・自営業・フリーランスなど', 'not an employee, such as a homemaker or self-employed'],
        none: ['配偶者がいない', 'no spouse'], noLeave: ['会社員などで、育休を取らないか14日未満', 'an employee who takes no leave or less than 14 days'],
      }, '配偶者', 'spouse', { def: 'leave14' }),
      pref: oneOf(KYOKAI, '協会けんぽの支部（tokyo など）', '', { brief: true, also: ['custom'] }), over40: bool('40 歳以上'),
      juminzei: yen('月の住民税', '', { max: 1e6 }), 'jitan.use': bool('育児時短就業給付金を計算する'), 'jitan.salary': yen('時短中の月の賃金'),
      ...hide({ sanka: bool(''), customRate: num('', '', { strip: /[%％\s]/g, max: 20 }), tedori: yen(''), nenshu: yen('', '', { max: 1e8 }) }),
    }),
    required: ['dueDate'],
    run(input) {
      if (!Ikukyu.parseDate(input.dueDate)) return bad('dueDate', 'dueDate は出産予定日（YYYY-MM-DD）');
      const d = Ikukyu.normalizeInput(input);
      if (!d.salary && !d.hyojun && !d.wage6) return bad('salary', 'salary（月給）か hyojun（標準報酬月額）か wage6（休業前 6 か月の賃金）のどれかが要る');
      return Ikukyu.calc(input);
    },
    meta() { return { source: src(IkukyuV.SOURCES), checked: IkukyuV.CHECKED, lib: lib('seido-keisan', ['lib/ikukyu.js', 'lib/ikukyu-values.js', 'lib/holidays-values.js']) }; },
  },
  {
    name: 'iryohi', tool: 'calc_medical_expense_deduction', page: SITE + 'seido-keisan/iryohi/',
    title: '医療費控除（控除額と戻る税金の目安）',
    area: { ja: '医療費控除', en: 'medical expense deduction' },
    description: {
      ja: '支払った医療費から医療費控除の額（またはセルフメディケーション税制の額）を、国税庁の明細書の計算欄の順で出し、戻る所得税と住民税の減額の目安を計算します。給与の収入（income）か、総所得金額等（mode=shotoku と shotoku）のどちらかが要ります。',
      en: 'Japan medical expense deduction: the deduction (or the self-medication tax deduction) in the order of the National Tax Agency statement form, with an estimate of the income tax refund and the residence tax reduction. Either the salary income (income) or the total income (mode=shotoku with shotoku) is needed.',
    },
    ...inputOf({
      hiyo: kingaku('支払った医療費の合計'), hoten: kingaku('保険金などで補てんされる額'),
      mode: oneOf({ kyuyo: ['給与の収入から', 'from the salary income'], shotoku: ['総所得金額等を直接', 'total income entered directly'] }, '所得の入れ方', 'how income is entered', { def: 'kyuyo' }),
      income: kingaku('給与の収入金額（円。mode=kyuyo のとき）'), shotoku: kingaku('総所得金額等（円。mode=shotoku のとき）'), kojo: kingaku('所得控除の合計（円、医療費控除の前）'),
      shakai: kingaku('所得控除が分からないときの社会保険料'),
      rateMode: oneOf({ auto: ['課税所得から自動で決める', 'decided from taxable income'], manual: ['rate を使う', 'use rate'] }, '税率の決め方', 'how the tax rate is set', { def: 'auto' }),
      rate: oneOf(IryohiV.rates, '税率 %（rateMode=manual のとき。' + IryohiV.rates.join('・') + '）', '', { as: 'num', brief: true }),
      'self.use': bool('セルフメディケーション税制も比べる'), 'self.torikumi': bool('健康診断などの取組をしている'),
      'self.amount': kingaku('対象医薬品の購入費'), 'self.hoten': kingaku('対象医薬品の補てん額'), jumin: bool('住民税の減額も出す'),
      ninzu: num('同一生計配偶者と扶養親族（16 歳未満を含む）の人数（0〜5。住民税の所得割の非課税限度額に使う。無ければ 0）'),
      honnin: oneOf(HONNIN, '本人の区分（源泉徴収票の本人の欄。住民税の非課税〈合計所得金額 135 万円以下〉の判定だけに使う）', 'your category on the withholding slip, used only to judge exemption from residence tax', { def: 'none' }),
      ...hide({ 'p2.income': kingaku(''), 'p2.kojo': kingaku(''), 'p2.ninzu': num(''), 'p2.honnin': oneOf(HONNIN), 'p2.torikumi': bool('') }),
    }),
    // 給与の収入（income）か総所得金額等（mode=shotoku と shotoku）の択一なので、必ず要るのは hiyo だけ（D343）
    required: ['hiyo'],
    run(input) {
      const r = Iryohi.calc(input);
      if (r.ready) return r;
      const msg = {
        hiyo: 'hiyo は支払った医療費の合計（円）', income: 'income は給与の収入金額（円）。総所得金額等で入れるなら mode=shotoku と shotoku',
        shotoku: 'shotoku は総所得金額等（円）', kojo: 'kojo は所得控除の合計（円）。分からなければ shakai（社会保険料）か、rateMode=manual と rate',
      };
      const f = r.missing[0] || 'hiyo';
      return bad(f, msg[f] || f + ' が足りない');
    },
    meta() {
      const y = Tax.years[IryohiV.year];
      return { source: src(uniqBy([...IryohiV.SOURCES, ...y.SOURCES], 'url')), checked: earliest(IryohiV.CHECKED, y.CHECKED || Tax.CHECKED), lib: lib('seido-keisan', ['lib/iryohi.js', 'lib/iryohi-values.js', 'lib/nenmatsu.js', 'lib/tax2026.js']) };
    },
  },
  {
    name: 'koko', tool: 'calc_high_school_tuition_support', page: SITE + 'seido-keisan/koko-mushoka/',
    title: '高校の授業料（就学支援金と都道府県の上乗せのあとの自己負担）',
    area: { ja: '高校の就学支援金', en: 'high school tuition support' },
    description: {
      ja: '高校の授業料から国の就学支援金と、東京都・大阪府・神奈川県・埼玉県・愛知県・兵庫県の私立の上乗せを引いた自己負担を、学年ごとに計算して合計します。授業料は、年額（fee）か、単位制の 1 単位の授業料と単位数（feeMode=unit と unitFee・units）のどちらかで入れます。',
      en: 'Japan high school tuition: the out-of-pocket amount after the national tuition support and the added support of Tokyo, Osaka, Kanagawa, Saitama, Aichi and Hyogo for private schools, calculated for each school year and summed. Enter the tuition either as a yearly amount (fee) or, for credit-based schools, as the fee per credit and the number of credits (feeMode=unit with unitFee and units).',
    },
    ...inputOf({
      fee: yen('授業料（年額、円）。単位制は feeMode=unit と unitFee・units'),
      setchi: oneOf({ shiritsu: ['私立', 'private'], koritsu: ['公立', 'public'], kokuritsu: ['国立', 'national'] }, '設置者', 'type of school operator', { def: 'shiritsu' }),
      type: oneOf({
        zen: ['高校の全日制', 'high school, full-time course'], tei: ['高校の定時制', 'high school, part-time course'], tsu: ['高校の通信制', 'high school, correspondence course'], toku: ['特別支援学校の高等部', 'special needs education school, upper secondary department'],
        kosen: ['高専の1〜3年', 'college of technology, years 1 to 3'], senshu: ['専修学校の高等課程', 'specialized training college, upper secondary course'], senshu_tsu: ['専修学校の高等課程・通信制', 'specialized training college, upper secondary course, correspondence'],
      }, '学校の種類', 'type of school', { def: 'zen' }),
      feeMode: oneOf({ year: ['fee の年額', 'the yearly amount in fee'], unit: ['単位制。unitFee と units', 'credit-based, unitFee and units'] }, '授業料の入れ方', 'how tuition is entered', { def: 'year' }),
      unitFee: yen('1 単位の授業料'), units: num('年の単位数', '', { strip: /[,，\s円]/g }), pref: oneOf(KokoV.PREFS, '都道府県の名前（「東京都」など）', '', { brief: true }), years: oneOf([3, 4], '3 か 4', '', { as: 'num', brief: true }),
      shisetsu: yen('施設整備費など（年額、円）'), nyugaku: yen('入学金'),
      status: oneOf({ shin: ['新制度の対象', 'requirements met'], gai: ['新制度の対象外', 'requirements not met'] }, '在留資格などの区分', 'whether the nationality and residence status requirements of the new program are met', { def: 'shin' }),
      ...hide({
        osakaSuishin: bool(''), kanagawaIn: bool(''), saitamaIn: bool(''), saitamaKubun: oneOf(['none', 'k2', 'k1', 'hogo']), aichiIn: bool(''), hyogoIn: bool(''), hyogoHikazei: bool(''),
        'gai.kubun': oneOf(['c', 'b', 'a']), 'gai.zaiko': bool(''), 'gai.ryugaku': bool(''),
      }),
    }),
    // 年額（fee）か単位制（feeMode=unit と unitFee・units）の択一なので、必ず要る欄は無い（D343）
    required: [],
    run(input) {
      const r = Koko.calc(input);
      if (r.ready) return r;
      if (r.missing && r.missing.length) return bad(r.missing[0], r.missing[0] + ' が足りない（fee は授業料の年額、単位制は unitFee と units）');
      return bad('status', r.why || 'この入力は計算しません');
    },
    meta() { return { source: src(KokoV.SOURCES), checked: KokoV.CHECKED, lib: lib('seido-keisan', ['lib/koko.js', 'lib/koko-values.js']) }; },
  },
  {
    name: 'dattai', tool: 'calc_pension_lump_sum_withdrawal', page: SITE + 'seido-keisan/dattai-ichiji/',
    title: '脱退一時金（外国人の厚生年金・国民年金）',
    area: { ja: '脱退一時金', en: 'pension lump-sum withdrawal' },
    description: {
      ja: '日本を出る外国人の脱退一時金の額（厚生年金・国民年金）と、源泉徴収された額、退職所得の選択課税での還付の目安、請求の期限を、日本年金機構の表の順で計算します。厚生年金の月数（ep.months）か国民年金の月数（np.months）のどちらかが要ります。',
      en: 'Lump-sum withdrawal payment for foreign residents leaving Japan: the amount from the employees\' pension and the national pension, the tax withheld, an estimate of the refund through the retirement income election, and the claim deadline, following the Japan Pension Service tables. Either the months of employees\' pension (ep.months) or the months of national pension (np.months) is needed.',
    },
    ...inputOf({
      'ep.months': months('厚生年金の被保険者期間の月数'), 'ep.last': ym('厚生年金の最終月（YYYY-MM）'), 'ep.avg': num('平均標準報酬額（円。分かるとき）', '', { strip: DATTAI_YEN, max: 1e8 }), 'ep.salary': months('平均の月給（円。avg の代わり）'),
      'ep.bonus': months('賞与 1 回の額（円）'), 'ep.bonusCount': num('賞与を受けた回数', '', { strip: DATTAI_YEN, max: 200 }), 'np.months': months('国民年金の保険料を全額納めた月数'), 'np.last': ym('最後に納めた月（YYYY-MM）'),
      'np.q1': months('4 分の 1 免除の月数'), 'np.half': months('半額免除の月数'), 'np.q3': months('4 分の 3 免除の月数'),
      left: text(['実在する日付（YYYY-MM-DD。1990 年〜2100 年）', 'a real date, YYYY-MM-DD, 1990 to 2100'], (v) => typeof v === 'string' && Dattai.normalizeInput({ left: v }).left !== null, '日本に住所を有しなくなった日（YYYY-MM-DD）', ''),
      japanese: bool('日本国籍がある'), disability: bool('障害年金などの受給権がある'),
      country: own('出身国の鍵（社会保障協定の注意に使う）'), refund: bool('還付の目安を出す'), otherRetirement: bool('同じ年にほかの退職金もある'),
    }),
    required: [],
    run(input) {
      const r = Dattai.calc(input);
      // claimDeadline は頁の「請求は〜まで」と同じ日付（lib の claimDeadline。日本を出た後まで厚生年金に入っていた人は最終月の翌月 1 日を 1 日目に数えて 2 年）。払われない人には出さない
      if (r.ready) return { ...r, claimDeadline: r.payable ? Dattai.claimDeadline(r.input.left, r.input.ep.months ? r.input.ep.last : null) : null };
      const f = r.missing[0] === 'any' ? 'ep.months' : r.missing[0];
      return bad(f, f === 'ep.months' ? 'ep.months（厚生年金の月数）か np.months（国民年金の月数）が要る' : f + ' が足りない');
    },
    meta() { return { source: src(DattaiV.SOURCES), checked: DattaiV.CHECKED, lib: lib('seido-keisan', ['lib/pension-refund.js', 'lib/dattai-values.js']) }; },
  },
  {
    name: 'kaitei', tool: 'calc_upcoming_system_changes', page: SITE + 'seido-keisan/kaitei/',
    title: '制度の改定カレンダー（次に変わる日）',
    area: { ja: '制度の改定予定', en: 'rule changes' },
    description: {
      ja: '指定した日（空なら日本時間の今日）以後の、税・社会保険・子育てなどの制度の施行日を日付順に返します。いちばん近い日の分は next にまとめ、日数も付けます（その日に施行の行は 0）。',
      en: 'Upcoming effective dates of Japanese tax, social insurance and child-rearing rules on or after a given date (default: today in Japan time), in date order. The nearest date is returned as next, with the number of days (0 on the day itself).',
    },
    ...inputOf({
      date: own('基準の日（YYYY-MM-DD。空なら日本時間の今日）。この日に施行の行も、days_until が 0 で入る'),
      cat: oneOf(KaiteiV.CATS.map((c) => [c.key, [c.label, { zei: 'tax', shaho: 'social insurance and pensions', kosodate: 'child-rearing and education', other: 'other' }[c.key]]]), '分野の絞り込み', 'field to filter by'),
    }),
    required: [],
    run(input) {
      const today = blank(input.date) ? todayJst() : String(input.date);
      const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
      if (!t || new Date(Date.UTC(+t[1], +t[2] - 1, +t[3])).toISOString().slice(0, 10) !== today) return bad('date', 'date は YYYY-MM-DD');
      const cat = blank(input.cat) ? null : String(input.cat);
      const catLabel = Object.fromEntries(KaiteiV.CATS.map((c) => [c.key, c.label]));
      const srcBy = Object.fromEntries(KaiteiV.SOURCES.map((s) => [s.key, s]));
      const item = (it) => ({
        id: it.id, date: it.date, days_until: Kaitei.daysBetween(today, it.date), cat: it.cat, cat_label: catLabel[it.cat], title: it.title, what: it.what, who: it.who,
        tools: (it.tools || []).map((x) => ({ name: KaiteiV.TOOLS[x.key].name, note: x.note || '' })),
        sources: it.src.map((k) => ({ label: srcBy[k].label, url: srcBy[k].url })),
        url: KaiteiV.SITE + '#i-' + it.id,
      });
      const upcoming = Kaitei.sorted(KaiteiV.ITEMS).filter((it) => !Kaitei.isPast(it.date, today) && (!cat || it.cat === cat));
      const first = upcoming[0];
      return {
        ok: true, today, cat,
        next: first ? { date: first.date, days_until: Kaitei.daysBetween(today, first.date), items: upcoming.filter((it) => it.date === first.date).map(item) } : null,
        upcoming: upcoming.map(item),
        categories: KaiteiV.CATS,
      };
    },
    meta() { return { source: src(KaiteiV.SOURCES), checked: KaiteiV.CHECKED, lib: lib('seido-keisan', ['lib/kaitei.js', 'lib/kaitei-values.js']) }; },
  },
  {
    name: 'take-home', tool: 'calc_take_home_pay', page: SITE + 'seido-keisan/en/take-home-pay/',
    title: '手取り（月給・賞与から、社会保険料と税を引いた額）',
    area: { ja: '手取り', en: 'take-home pay' },
    description: {
      ja: '会社員（協会けんぽ・厚生年金・雇用保険）の月給と賞与から、社会保険料・所得税・住民税を引いた月と年の手取りを、年末調整と住民税の計算を使って出します。month.incomeTax と bonuses の incomeTax は、令和9年分の源泉徴収税額表（月額表の甲欄・賞与の算出率の表）で給与と賞与から引かれる額です（年の税額を割った額ではありません）。year.incomeTax は年末調整の後の1年の税額、nencho.withheld は1年に引かれる額、nencho.diff は12月の年末調整で戻る額（マイナスは追加で引かれる額）です。年の税額は令和8年分の控除の表（令和9年分も同じ額）、年収 2,000 万円まで。',
      en: 'Take-home pay for a salaried employee in Japan (Kyokai Kenpo health insurance, employees\' pension, employment insurance): monthly and annual pay after social insurance, income tax and residence tax, using the year-end adjustment and residence tax calculations. month.incomeTax and the incomeTax of each bonus are the amounts withheld from pay under the National Tax Agency\'s 2027 withholding tax tables (monthly table and bonus rate table), not the annual tax divided up. year.incomeTax is the tax for the full year after the year-end adjustment, nencho.withheld is the total withheld during the year, and nencho.diff is the refund in December (negative means extra tax is collected). The annual tax uses the 2026 deduction amounts, which are the same for 2027. Up to 20 million yen a year.',
    },
    ...inputOf({
      amount: yen('月給（円）。period=year のときは年収（円）', '', { strip: TAKE_YEN, max: 1e9 }), period: oneOf({ month: ['月給', 'monthly salary'], year: ['年収', 'annual salary'] }, 'amount に入れた額', 'what amount is', { def: 'month' }),
      bonus: yen('賞与の年間合計', '', { strip: TAKE_YEN, max: 1e9 }), bonusCount: oneOf([1, 2, 3], '賞与の回数（1〜3）', '', { as: 'num', brief: true }),
      pref: oneOf(KYOKAI, '協会けんぽの支部（tokyo など）', '', { brief: true }), over40: bool('40 歳以上（介護保険料。true/false）'), 'spouse.has': bool('配偶者あり'), 'spouse.income': yen('配偶者の給与の収入', '', { strip: TAKE_YEN, max: 1e9 }),
      'kids.u16': kids('16 歳未満の子の人数'), 'kids.a16': kids('16〜18 歳の人数'), 'kids.a19': kids('19〜22 歳の人数'),
      juminNow: oneOf({ same: ['引かれている', 'already deducted'], none: ['まだ無い', 'not yet'] }, '住民税', 'residence tax', { def: 'same' }),
      choseiFamily: CHOSEI_FAMILY,
    }),
    required: ['amount'],
    run(input) {
      const d = TakeHome.normalizeInput(input);
      if (!d.amount) return bad('amount', 'amount は月給（円）。period=year なら年収');
      const r = withChosei(input, TakeHomeV.taxYear, (i, o) => TakeHome.calc(i, { ...o, gensen: ShoyoGensen }), (x) => x.gross);   // 画面（en/take-home-pay/app.js）と同じ渡し方
      if (r.ready) return r;
      if (r.error === 'over') return bad('amount', '年収が 2,000 万円を超える場合は年末調整の対象外のため計算しません');
      return bad('amount', r.error ? 'amount: ' + r.error : 'amount を確かめてください');
    },
    meta() {
      const y = Tax.years[TakeHomeV.taxYear];
      return {
        source: src(uniqBy([...TakeHomeV.SOURCES, ...GENSEN_SRC, ...y.SOURCES, ...JuminzeiV.SOURCES, ...ShienkinV.SOURCES, ...IkukyuV.SOURCES, ...DattaiV.SOURCES], 'url')),
        checked: earliest(TakeHomeV.CHECKED, ShoyoGensen.CHECKED, y.CHECKED || Tax.CHECKED, JuminzeiV.CHECKED, ShienkinV.CHECKED, IkukyuV.CHECKED, DattaiV.CHECKED),
        lib: lib('seido-keisan', ['lib/take-home.js', 'lib/take-home-values.js', 'lib/shoyo-gensen.js', 'lib/kyuyo-gensen.js', 'lib/kyuyo-gensen-values.js', 'lib/getsugaku-2026.js', 'lib/getsugaku-2027.js', 'lib/nenmatsu.js', 'lib/tax2026.js', 'lib/kyuyo-table-2025.js', 'lib/kyuyo-table-2026.js', 'lib/juminzei.js', 'lib/juminzei-values.js', 'lib/ikukyu.js', 'lib/ikukyu-values.js', 'lib/shienkin.js', 'lib/shienkin-values.js', 'lib/dattai-values.js']),
      };
    },
  },
  {
    name: 'yobosesshu', tool: 'calc_childhood_vaccination_schedule', page: SITE + 'seido-keisan/yobosesshu/',
    title: '子どもの定期の予防接種（生年月日から日付の一覧）',
    area: { ja: '子どもの予防接種', en: 'childhood vaccinations' },
    description: {
      ja: '生年月日から、定期接種の各回の標準的な時期と接種できる期間を日付で一覧にし、今の時期の回・これから始まる最初の回・標準の時期を過ぎた回を示します。日付は厚生労働省の事務連絡（平成26年3月11日）の数え方です。',
      en: 'Routine childhood vaccinations in Japan: from the date of birth, the standard period and the eligible period of each dose as dates, with the doses in their standard period now, the next one to start, and those past the standard period. Dates are counted as in the Ministry of Health, Labour and Welfare notice of March 11, 2014.',
    },
    ...inputOf({
      birth: own('子の生年月日（YYYY-MM-DD）'), today: own('基準の日（YYYY-MM-DD。空なら日本時間の今日）'),
    }),
    required: ['birth'],
    run(input) {
      if (!Yobosesshu.parse(input.birth)) return bad('birth', 'birth は YYYY-MM-DD');
      const today = blank(input.today) ? todayJst() : String(input.today);
      if (!Yobosesshu.parse(today)) return bad('today', 'today は YYYY-MM-DD');
      return { ok: true, today, ...Yobosesshu.schedule(String(input.birth), today) };
    },
    meta() { return { source: src(YobosesshuV.SOURCES), checked: YobosesshuV.CHECKED, lib: lib('seido-keisan', ['lib/yobosesshu.js', 'lib/yobosesshu-values.js']) }; },
  },
];
