// 年末調整（/v1/nenmatsu・calc_year_end_tax_adjustment）が受ける欄と値の表
import Tax from '../vendor/seido-keisan/lib/tax2026.js';
import { yen, oneOf, own, inputOf } from './input.mjs';
import { SPOUSE, SELF, HOKEN, relatives } from './family-fields.mjs';

const MAX = 1e10;   // lib の num の上限
const FROM = Tax.years[Tax.CURRENT].chosei.from;
export const NENMATSU_INPUT = inputOf({
  year: oneOf(Object.keys(Tax.years), '年分', 'tax year', { as: 'num', def: Tax.CURRENT }),
  income: yen('給与の収入金額', '', { max: MAX }), withheld: yen('源泉徴収された税額', '', { max: MAX }), shakai: yen('社会保険料', '', { max: MAX }), shokibo: yen('小規模企業共済等掛金', '', { max: MAX }),
  ...HOKEN, ...SPOUSE,
  relatives: relatives(['その年の12月31日', 'December 31 of the year']),
  ...SELF,
  jutaku: yen('住宅借入金等特別控除の額', '', { max: MAX }),
  choseiFamily: {
    kind: 'bool', accepts: [true, false, 'true', 1, 0, '1'],
    ja: '23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいるか（true/false）。配偶者の扶養に入れている子も数える。給与が' + FROM / 10000 + '万円を超え、入れた家族から分からない時に、所得金額調整控除を入れるかを決める',
    en: 'Do you have a dependent relative under 23, or are you, your spouse living in the same household or a dependent relative a special disabled person (true/false)? Count children claimed as dependents by your spouse. When salary is over ' + FROM.toLocaleString('en-US') + ' yen and the family entered does not settle it, this decides whether the exemption of amount of income adjustment is included',
  },
  chosei: own('', { hidden: true }),   // calcs.mjs の runNenmatsu
});
