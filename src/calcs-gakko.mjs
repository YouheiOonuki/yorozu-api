// K150（yorozu-plans ROADMAP 7.69.1・企画書 93）: gakko-keisan（内申点・出席日数・あと何日）。
// 形は calcs.mjs の CALCS と同じ（name・tool・page・title・area（分野の短い名前、日英。MCP の接続の頭の説明に並ぶ）・description（日英）・params・required・run(input)・meta(input)）。
// 計算は vendor/ に写したサイトの lib の関数を呼ぶだけ（写さない・手で直さない。tools/sync-lib.mjs の FILES）
import Naishin from '../vendor/gakko-keisan/lib/naishin.js';
import NaishinV from '../vendor/gakko-keisan/lib/naishin-values.js';
import Shusseki from '../vendor/gakko-keisan/lib/shusseki.js';
import ShussekiV from '../vendor/gakko-keisan/lib/shusseki-values.js';
import Atonannichi from '../vendor/gakko-keisan/lib/atonannichi.js';
import AtonannichiV from '../vendor/gakko-keisan/lib/atonannichi-values.js';
import { inputOf, num, bool, oneOf, mapOf, own } from './input.mjs';
import { SITE, src, lib, todayJst } from './calc-util.mjs';

const bad = (error, message) => ({ ok: false, error, message });
const has = (v) => v !== undefined && v !== null && v !== '';
const named = (list) => src(list.map((s) => ({ label: s.name, url: s.url })));
const PREFS = Object.keys(NaishinV.PREFS);
// 9 教科の評定。lib は欠けていると null を返すだけなので、どの欄が足りないかはここで見分ける
const GRADE_KEYS = NaishinV.SUBJECTS.map((s) => s.id);
const missingGrade = (g) => !g || typeof g !== 'object' || GRADE_KEYS.some((k) => !Number.isInteger(Number(g[k])) || Number(g[k]) < 1 || Number(g[k]) > 5);
const sumOk = (x) => has(x) && Number.isInteger(Number(x)) && Number(x) >= 9 && Number(x) <= 45;
// 府県ごとに要る欄。'g2|sum2' は どちらか
const NEED = {
  tokyo: ['g'], hyogo: ['g'], kanagawa: ['g2|sum2', 'g3'],
  osaka: ['sum1', 'sum2', 'g3'], saitama: ['sum1', 'sum2', 'g3'], chiba: ['sum1', 'sum2', 'g3'],
};

const P = NaishinV.PREFS;
const idsOf = (rows) => rows.map((x) => [x.id, [x.label]]);
// 9 教科の評定（g・g2・g3 の下の欄）。説明は g・g2・g3 の行にまとめて書く
const grades = (g, ja) => ({ [g]: own(ja), ...Object.fromEntries(NaishinV.SUBJECTS.map((s) => [g + '.' + s.id, oneOf([1, 2, 3, 4, 5], '', '', { as: 'num', hidden: true })])) });
const sum9 = (ja) => num(ja, '', { min: 9, max: 45, int: true });
// 学力検査の満点（lib は範囲の外の点を無かったことにする）
const gakuMax = (i) => (i.pref === 'tokyo' ? ([3, '3'].includes(i.kyoka) ? 300 : 500) : i.pref === 'kanagawa' ? ([300, '300'].includes(i.gakuMax) ? 300 : 500) : PREFS.includes(i.pref) ? P[i.pref].gakuMax ?? 500 : 500);
const mensetsuMax = (i) => P.saitama.mensetsuBase * ([2, '2'].includes(i.mmul) ? 2 : 1);
const RATIOS = { tokyo: mapOf(idsOf(P.tokyo.ratios)), saitama: mapOf(idsOf(P.saitama.yearRatios)) };

export const CALCS_GAKKO = [
  {
    name: 'naishin', tool: 'calc_high_school_naishin', page: SITE + 'gakko-keisan/naishin/',
    title: '内申点（公立高校入試の調査書点・総合点）',
    area: { ja: '内申点', en: 'naishin school scores' },
    description: {
      ja: '東京・神奈川・兵庫・大阪・埼玉・千葉の公立高校入試について、9 教科の評定から内申点（調査書点）を計算し、学力検査の点を入れると総合点、目標を入れると必要な学力検査の点を出します。値は各県の実施要綱から。',
      en: "Japanese public high school entrance exams (Tokyo, Kanagawa, Hyogo, Osaka, Saitama, Chiba): the school report score from the nine subject grades, the total when you enter the exam score, and the exam score needed when you enter a target. Values follow each prefecture's guidelines.",
    },
    ...inputOf({
      pref: oneOf({ tokyo: ['東京', 'Tokyo'], kanagawa: ['神奈川', 'Kanagawa'], hyogo: ['兵庫', 'Hyogo'], osaka: ['大阪', 'Osaka'], saitama: ['埼玉', 'Saitama'], chiba: ['千葉', 'Chiba'] }, '府県', 'prefecture'),
      ...grades('g', '東京・兵庫: 中3の評定（1〜5）。g.kokugo・shakai・sugaku・rika・eigo・ongaku・bijutsu・hotai・gika の 9 教科'),
      ...grades('g3', '神奈川・大阪・埼玉・千葉: 中3の評定（g と同じ 9 教科）'),
      ...grades('g2', '神奈川: 中2の評定（g と同じ 9 教科）。代わりに sum2（9 教科の合計 9〜45）でもよい'),
      sum1: sum9('大阪・埼玉・千葉: 中1の 9 教科の合計（9〜45）'),
      sum2: sum9('大阪・埼玉・千葉: 中2の 9 教科の合計（9〜45）。神奈川は g2 の代わりに使える'),
      gaku: num('学力検査の合計（素点。任意）', '', { max: gakuMax }), target: num('目標の点（任意。必要な学力検査の点を出す）'),
      kyoka: oneOf([5, 3], '東京: 学力検査の教科数（5 か 3）', '', { as: 'str', brief: true }),
      ratio: oneOf([...RATIOS.tokyo, ...RATIOS.saitama], '東京: 比率（7:3・6:4・best・best64）。埼玉: 3 年の比率（112・113・111）', '', { as: 'str', brief: true, valuesFor: (i) => (Object.hasOwn(RATIOS, i.pref) ? RATIOS[i.pref] : null) }),
      esat: oneOf(Object.keys(P.tokyo.esat), '東京: ESAT-J の段階（A〜F）', '', { brief: true }),
      f: oneOf(P.kanagawa.fChoices, '神奈川: 内申の比率（2〜8）', '', { as: 'num', brief: true }), gakuMax: oneOf([500, 300], '神奈川: 学力検査の満点（500 か 300）', '', { as: 'num', brief: true }),
      gakku: oneOf(Object.keys(P.hyogo.kasan), '兵庫: 第1志望の学区（1〜5）', '', { as: 'str', brief: true }),
      type: oneOf(P.osaka.types.map((t) => [t.id, [t.name]]), '大阪: タイプ（1〜5）', '', { as: 'str', brief: true }), conv: oneOf(P.saitama.convChoices, '埼玉: 内申の換算（200・300・400）', '', { as: 'num', brief: true }),
      mmul: oneOf(P.saitama.mensetsuMul, '埼玉: 面接の倍率（1・2）', '', { as: 'num', brief: true }), mensetsu: num('埼玉: 面接の得点', '', { max: mensetsuMax }), k: oneOf(P.chiba.kChoices, '千葉: 倍率（0.5・1・2）', '', { as: 'num', brief: true }),
    }),
    required: ['pref'],
    run(input) {
      const pref = input.pref;
      for (const need of NEED[pref]) {
        if (need === 'g2|sum2') {
          if (missingGrade(input.g2) && !sumOk(input.sum2)) return bad('g2', '中2は評定 g2（9 教科、1〜5）か、9 教科の合計 sum2（9〜45）が要ります');
        } else if (need === 'g' || need === 'g3') {
          if (missingGrade(input[need])) return bad(need, need + '（評定）は ' + GRADE_KEYS.join('・') + ' の 9 教科を 1〜5 の整数で入れてください');
        } else if (!sumOk(input[need])) return bad(need, need + '（9 教科の合計）は 9〜45 の整数で入れてください');
      }
      return Naishin.calc(pref, input) || bad(pref, '計算できませんでした');
    },
    meta(input) {
      const p = PREFS.includes(input?.pref) ? P[input.pref] : P.tokyo;
      return { source: named(p.sources), checked: p.checked, lib: lib('gakko-keisan', ['lib/naishin.js', 'lib/naishin-values.js']) };
    },
  },
  {
    name: 'shusseki', tool: 'calc_attendance_limit', page: SITE + 'gakko-keisan/shusseki/',
    title: '出席日数（休める上限と残り）',
    area: { ja: '出席日数', en: 'attendance limit' },
    description: {
      ja: '授業の回数（または日数）と、学校が決めている出席の割合から、休める上限の回数と、あと何回休めるかを計算します。割合は法令の値ではなく学校ごとの決まりなので、自分で選びます。',
      en: 'The most classes (or days) you can miss and how many absences you have left, from the number of classes and the attendance ratio your school sets. The ratio is a school rule, not a value set by law, so you choose it.',
    },
    ...inputOf({
      total: own('1 年の授業の回数（または日数）'), ratio: own('必要な出席の割合: 2/3・3/4・4/5 のどれか。custom を選ぶと percent を使う'),
      percent: num('ratio=custom のときの出席の割合（%。0 より大きく 100 より小さい。小数第2位まで）', '', { above: 0, below: 100 }), absent: num('休んだ回数（任意）'), excused: num('欠席に数えない回数（出席停止・忌引など。任意）'),
    }),
    required: ['total', 'ratio'],
    run(input) {
      if (!has(input.total) || !(Number(input.total) > 0)) return bad('total', 'total（授業の回数）は 0 より大きい数で入れてください');
      const ids = ShussekiV.RATIOS.map((x) => x.id).join('・');
      if (!has(input.ratio)) return bad('ratio', 'ratio（出席の割合）が要ります。' + ids + ' か custom');
      const ratio = Shusseki.ratioOf(input.ratio, input.percent);
      if (!ratio) return bad('ratio', 'ratio は ' + ids + ' か custom（custom の percent は 0 より大きく 100 より小さい数）');
      return Shusseki.limit({ total: input.total, absent: input.absent, excused: input.excused, ratio });
    },
    meta() { return { source: named(ShussekiV.SOURCES), checked: ShussekiV.CHECKED, lib: lib('gakko-keisan', ['lib/shusseki.js', 'lib/shusseki-values.js']) }; },
  },
  {
    name: 'atonannichi', tool: 'calc_days_until', page: SITE + 'gakko-keisan/atonannichi/',
    title: '○○まであと何日（日数・毎年の日・期間の残り）',
    area: { ja: 'あと何日', en: 'days until a date' },
    description: {
      ja: '日付までの日数を数えます（今日は数えない。あしたなら 1）。毎年の日（誕生日など）は次の日と何回目かを、期間（夏休みなど）は始まる前・期間中・終わったあとと残りの日数を返します。今日は日本時間です。',
      en: 'Counts the days until a date (today is not counted; tomorrow is 1). For a yearly date such as a birthday it gives the next one and its number (the age for a birthday); for a period such as a summer break it says whether it is before, during or after, and the days left. Today is in Japan time.',
    },
    ...inputOf({
      date: own('日付（YYYY-MM-DD）'), yearly: bool('毎年くり返す日', '', { accepts: [true, false, 'true', 'false'] }), end: own('期間のおわりの日（YYYY-MM-DD。任意）'), today: own('今日の日付（YYYY-MM-DD。省略すると日本時間の今日）'),
    }),
    required: ['date'],
    run(input) {
      if (!has(input.date) || Atonannichi.parse(input.date) === null) return bad('date', 'date は実在する日付を YYYY-MM-DD で入れてください');
      if (has(input.end) && Atonannichi.parse(input.end) === null) return bad('end', 'end は実在する日付を YYYY-MM-DD で入れてください');
      if (has(input.today) && Atonannichi.parse(input.today) === null) return bad('today', 'today は実在する日付を YYYY-MM-DD で入れてください');
      const t = Atonannichi.parse(has(input.today) ? input.today : todayJst());
      const yearly = input.yearly === true || input.yearly === 'true';
      const r = Atonannichi.compute({ date: input.date, yearly, end: has(input.end) ? input.end : '' }, t);
      // lib の日付は「1970-01-01 からの日数」なので、読める形を足す
      const out = { ...r, today: Atonannichi.iso(t), targetDate: Atonannichi.iso(r.target) };
      if (r.end !== undefined) out.endDate = Atonannichi.iso(r.end);
      return out;
    },
    meta() { return { source: named(AtonannichiV.SOURCES), checked: AtonannichiV.CHECKED, lib: lib('gakko-keisan', ['lib/atonannichi.js', 'lib/atonannichi-values.js']) }; },
  },
];
