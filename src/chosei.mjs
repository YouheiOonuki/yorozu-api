// 所得金額調整控除（年末調整・住民税・手取り）の入れ方。画面と同じく、入力の家族か choseiFamily で当たる時に入れる（yorozu-plans D1936）
import Tax from '../vendor/seido-keisan/lib/tax2026.js';

const NOTE = {
  ja: '所得金額調整控除は入れていない。23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいれば、choseiFamily=true を足すと入る。',
  en: 'The exemption of amount of income adjustment is not included. If you have a dependent relative under 23, or if you, your spouse living in the same household or a dependent relative is a special disabled person, add choseiFamily=true to include it.',
};
const blank = (v) => v === undefined || v === null || v === '';

/**
 * calc(入力, opt) を呼ぶ。引数 chosei が在れば、家族を見ずにそのとおりに入れる・入れない。
 * 給与が 850 万円を超えるのに、当たるかが入力から分からない時は、入れずに引数の名前を note で返す
 * @param {(r: object) => number} incomeOf 答えから給与の年額を読む
 */
export function withChosei(input, taxYear, calc, incomeOf) {
  const given = !blank(input.chosei);
  // lib は真偽の true だけを読むので、check を通った "true"・1 などを真偽に直す
  const family = blank(input.choseiFamily) ? undefined : !!input.choseiFamily;
  const r = calc({ ...input, choseiFamily: family }, { chosei: given ? !!input.chosei : 'auto' });
  const unknown = r.ok !== false && r.ready !== false && !given && family === undefined && !r.choseiMaybe && incomeOf(r) > Tax.years[taxYear].chosei.from;
  return unknown ? { ...r, note: NOTE.ja, note_en: NOTE.en } : r;
}
