// 年末調整（/v1/nenmatsu・calc_year_end_tax_adjustment）が受ける欄と値の表
import Tax from '../vendor/seido-keisan/lib/tax2026.js';
import { yen, oneOf, own, inputOf } from './input.mjs';
import { CHOSEI_FAMILY, SPOUSE, SELF, HOKEN, relatives } from './family-fields.mjs';

const MAX = 1e10;   // lib の num の上限
export const NENMATSU_INPUT = inputOf({
  year: oneOf(Object.keys(Tax.years), '年分', 'tax year', { as: 'num', def: Tax.CURRENT }),
  income: yen('給与の収入金額', '', { max: MAX }), withheld: yen('源泉徴収された税額', '', { max: MAX }), shakai: yen('社会保険料', '', { max: MAX }), shokibo: yen('小規模企業共済等掛金', '', { max: MAX }),
  ...HOKEN, ...SPOUSE,
  relatives: relatives(['その年の12月31日', 'December 31 of the year']),
  ...SELF,
  jutaku: yen('住宅借入金等特別控除の額', '', { max: MAX }),
  choseiFamily: CHOSEI_FAMILY,
  chosei: own('', { hidden: true }),   // chosei.mjs
});
