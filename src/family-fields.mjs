// 年末調整と住民税で同じ、本人・配偶者・親族の欄（lib の nenmatsu.js と juminzei.js が同じ値を受ける）。用語の英語は国税庁の年末調整の英語の案内に合わせる
import Tax from '../vendor/seido-keisan/lib/tax2026.js';
import { yen, bool, oneOf, list } from './input.mjs';

const SHOGAI = {
  none: ['なし', 'no'], ippan: ['障害者', 'disabled person'],
  tokubetsu: ['特別障害者', 'special disabled person'], dokyo: ['同居特別障害者', 'special disabled person living together'],
};
const INCOME_TYPE = { kyuyo: ['給与の収入金額', 'gross salary'], shotoku: ['合計所得金額', 'total amount of income'] };
const AGE = [   // 「70」が数の順で前に出ないように、並びを配列で持つ
  ['u16', ['16歳未満', 'under 16']], ['16-18', ['16〜18歳', '16 to 18']], ['19-22', ['19〜22歳', '19 to 22']], ['23-69', ['23〜69歳', '23 to 69']],
  ['70', ['70歳以上', '70 or older']], ['70dokyo', ['70歳以上の同居老親等', 'elderly parent living together or the like, 70 or older']],
];
const MAX = 1e10;   // lib の num の上限

export const SPOUSE = {
  'spouse.has': bool('配偶者あり。ほかの spouse.* は true の時だけ使う', 'you have a spouse. The other spouse.* inputs are used only when this is true'),
  'spouse.incomeType': oneOf(INCOME_TYPE, '配偶者の収入の種類', "type of the spouse's income", { def: 'kyuyo' }),
  'spouse.amount': yen('配偶者の spouse.incomeType の金額', "the spouse's amount for spouse.incomeType", { max: MAX }),
  'spouse.over70': bool('配偶者が70歳以上', 'the spouse is 70 or older'),
  'spouse.shogai': oneOf(SHOGAI, '配偶者の障害', "the spouse's disability", { def: 'none' }),
};
/** at は、いつの年齢か（[日本語, 英語]） */
export const relatives = (at) => list({
  age: oneOf(AGE, at[0] + 'の年齢の区分', 'age group on ' + at[1], { def: '23-69' }),
  incomeType: oneOf(INCOME_TYPE, '収入の種類', 'type of income', { def: 'kyuyo' }),
  amount: yen('incomeType の金額', 'amount for incomeType', { max: MAX }),
  shogai: oneOf(SHOGAI, '障害', 'disability', { def: 'none' }),
}, 20, '配偶者のほかの親族の配列', 'array of relatives other than the spouse');
const { dokyo, ...SELF_SHOGAI } = SHOGAI;   // 本人に「同居」は無い
export const SELF = {
  'self.shogai': oneOf(SELF_SHOGAI, '本人の障害', 'your own disability', { def: 'none' }),
  'self.kafu': oneOf({ none: ['該当しない', 'neither'], kafu: ['寡婦', 'widow'], hitorioya: ['ひとり親', 'single parent'] }, '本人の寡婦・ひとり親', 'whether you are a widow or a single parent', { def: 'none' }),
  'self.kinro': bool('本人が勤労学生', 'you are a working student'),
};
export const HOKEN = {
  'seimei.newIppan': yen('一般の生命保険料（新）', 'life insurance premium, new policy', { max: MAX }), 'seimei.oldIppan': yen('一般の生命保険料（旧）', 'life insurance premium, former policy', { max: MAX }),
  'seimei.kaigo': yen('介護医療保険料', 'medical care insurance premium', { max: MAX }),
  'seimei.newNenkin': yen('個人年金保険料（新）', 'personal pension insurance premium, new policy', { max: MAX }), 'seimei.oldNenkin': yen('個人年金保険料（旧）', 'personal pension insurance premium, former policy', { max: MAX }),
  'jishin.jishin': yen('地震保険料', 'earthquake insurance premium', { max: MAX }), 'jishin.oldLong': yen('旧長期損害保険料', 'former long-term casualty insurance premium', { max: MAX }),
};
const FROM = Tax.years[Tax.CURRENT].chosei.from;
/** 所得金額調整控除の問い（手取りも同じ） */
export const CHOSEI_FAMILY = {
  kind: 'bool', accepts: [true, false, 'true', 1, 0, '1'],
  ja: '23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいるか（true/false）。配偶者の扶養に入れている子も数える。給与が' + FROM / 10000 + '万円を超え、入れた家族から分からない時に、所得金額調整控除を入れるかを決める',
  en: 'Do you have a dependent relative under 23, or are you, your spouse living in the same household or a dependent relative a special disabled person (true/false)? Count children claimed as dependents by your spouse. When salary is over ' + FROM.toLocaleString('en-US') + ' yen and the family entered does not settle it, this decides whether the exemption of amount of income adjustment is included',
};
/** 表の欄を全部「受けるが説明に載せない」にする */
export const hide = (fields) => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, { ...f, hidden: true }]));
