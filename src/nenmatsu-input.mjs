// 年末調整（/v1/nenmatsu・calc_year_end_tax_adjustment）が受ける欄と値。引数の説明・MCP の schema・入力の検査を、下の FIELDS から作る。
// lib の normalizeInput は知らない値と知らない欄を黙って既定に落とす（画面は選択肢しか送らないので困らない）。API では違う税額になるので、計算の前にここで断る。
// 値の集合が lib と同じかは tests/nenmatsu-input.test.mjs が見る
import Tax from '../vendor/seido-keisan/lib/tax2026.js';

const SHOGAI = {
  none: ['なし', 'no'], ippan: ['障害者', 'disabled person'],
  tokubetsu: ['特別障害者', 'special disabled person'], dokyo: ['同居特別障害者', 'special disabled person living together'],
};
const INCOME_TYPE = { kyuyo: ['給与の収入金額', 'gross salary'], shotoku: ['合計所得金額', 'total amount of income'] };
const AGE = [   // 「70」が数の順で前に出ないように、並びを配列で持つ
  ['u16', ['16歳未満', 'under 16']], ['16-18', ['16〜18歳', '16 to 18']], ['19-22', ['19〜22歳', '19 to 22']], ['23-69', ['23〜69歳', '23 to 69']],
  ['70', ['70歳以上', '70 or older']], ['70dokyo', ['70歳以上の同居老親等', 'elderly parent living together or the like, 70 or older']],
];
const pickOf = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const yen = (ja, en) => ({ kind: 'yen', ja: ja + '（円）', en: en && en + ' (yen)' });
const bool = (ja, en) => ({ kind: 'bool', ja: ja + '（true/false）', en: en + ' (true/false)' });
const oneOf = (values, ja, en, def) => ({ kind: 'enum', values: new Map(Array.isArray(values) ? values : Object.entries(values)), def, ja, en });

/** relatives の 1 人分の欄 */
const RELATIVE = {
  age: oneOf(AGE, 'その年の12月31日の年齢の区分', 'age group on December 31 of the year', '23-69'),
  incomeType: oneOf(INCOME_TYPE, '収入の種類', 'type of income', 'kyuyo'),
  amount: yen('incomeType の金額', 'amount for incomeType'),
  shogai: oneOf(SHOGAI, '障害', 'disability', 'none'),
};
const FROM = Tax.years[Tax.CURRENT].chosei.from;
const FIELDS = {
  year: { kind: 'year', ja: '年分（' + Object.keys(Tax.years).join('・') + '。既定は今の年分）', en: 'tax year (' + Object.keys(Tax.years).join(', ') + ', the current one if omitted)' },
  income: yen('給与の収入金額'), withheld: yen('源泉徴収された税額'), shakai: yen('社会保険料'), shokibo: yen('小規模企業共済等掛金'),
  'seimei.newIppan': yen('一般の生命保険料（新）', 'life insurance premium, new policy'), 'seimei.oldIppan': yen('一般の生命保険料（旧）', 'life insurance premium, old policy'),
  'seimei.kaigo': yen('介護医療保険料', 'medical care insurance premium'),
  'seimei.newNenkin': yen('個人年金保険料（新）', 'personal pension insurance premium, new policy'), 'seimei.oldNenkin': yen('個人年金保険料（旧）', 'personal pension insurance premium, old policy'),
  'jishin.jishin': yen('地震保険料', 'earthquake insurance premium'), 'jishin.oldLong': yen('旧長期損害保険料', 'old long-term casualty insurance premium'),
  'spouse.has': bool('配偶者あり。ほかの spouse.* は true の時だけ使う', 'you have a spouse. The other spouse.* inputs are used only when this is true'),
  'spouse.incomeType': oneOf(INCOME_TYPE, '配偶者の収入の種類', "type of the spouse's income", 'kyuyo'),
  'spouse.amount': yen('配偶者の spouse.incomeType の金額', "the spouse's amount for spouse.incomeType"),
  'spouse.over70': bool('配偶者が70歳以上', 'the spouse is 70 or older'),
  'spouse.shogai': oneOf(SHOGAI, '配偶者の障害', "the spouse's disability", 'none'),
  relatives: { kind: 'relatives', max: 20, ja: '配偶者のほかの親族の配列', en: 'array of relatives other than the spouse' },
  'self.shogai': oneOf(pickOf(SHOGAI, ['none', 'ippan', 'tokubetsu']), '本人の障害', 'your own disability', 'none'),
  'self.kafu': oneOf({ none: ['該当しない', 'neither'], kafu: ['寡婦', 'widow'], hitorioya: ['ひとり親', 'single parent'] }, '本人の寡婦・ひとり親', 'whether you are a widow or a single parent', 'none'),
  'self.kinro': bool('本人が勤労学生', 'you are a working student'),
  jutaku: yen('住宅借入金等特別控除の額'),
  choseiFamily: {
    kind: 'bool',
    ja: '23歳未満の扶養親族か、特別障害者（本人・同一生計配偶者・扶養親族）がいるか（true/false）。配偶者の扶養に入れている子も数える。給与が' + FROM / 10000 + '万円を超え、入れた家族から分からない時に、所得金額調整控除を入れるかを決める',
    en: 'Do you have a dependent relative under 23, or are you, your spouse living in the same household or a dependent relative a special disabled person (true/false)? Count children claimed as dependents by your spouse. When salary is over ' + FROM.toLocaleString('en-US') + ' yen and the family entered does not settle it, this decides whether the exemption of amount of income adjustment is included',
  },
};

const listJa = (f) => [...f.values].map(([v, l]) => v + '（' + l[0] + '）').join('・');
const listEn = (f) => [...f.values].map(([v, l]) => v + ' (' + l[1] + ')').join(', ');
const ja = (f) => f.ja + (f.kind === 'enum' ? ': ' + listJa(f) + '。省略すると ' + f.def : '');
const en = (f) => f.en + (f.kind === 'enum' ? ': ' + listEn(f) + '. ' + f.def + ' if omitted' : '');
const describe = (f) => {
  if (f.kind === 'relatives') {
    const each = (g) => Object.entries(RELATIVE).map(([k, x]) => k + '=' + g(x)).join(' | ');
    return f.ja + '（' + f.max + '人まで。GET では relatives.0.age=u16 の形）。1人ごとに ' + each(ja) + ' / ' + f.en + ' (up to ' + f.max + '. In GET, relatives.0.age=u16). For each: ' + each(en);
  }
  return ja(f) + (f.en ? ' / ' + en(f) : '');
};
const schemaOf = (f) => (f.kind === 'enum' ? { type: 'string', enum: [...f.values.keys()] } : f.kind === 'bool' ? { type: 'boolean' } : {});

/** 引数の説明（/v1・openapi・MCP の道具の説明が使う） */
export const PARAMS = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, describe(f)]));
/** MCP の inputSchema で、説明のほかに付ける型と enum */
export const SCHEMA = {
  ...Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, schemaOf(f)])),
  relatives: {
    type: 'array', maxItems: FIELDS.relatives.max,
    items: { type: 'object', properties: Object.fromEntries(Object.entries(RELATIVE).map(([k, f]) => [k, { description: describe(f), ...schemaOf(f) }])), additionalProperties: false },
  },
};

// 入れ子の欄の親（seimei・jishin・spouse・self）→ 子の欄
const GROUPS = {};
for (const [k, f] of Object.entries(FIELDS)) {
  const [g, c] = k.split('.');
  if (c) (GROUPS[g] ??= {})[c] = f;
}
const TOP = [...new Set(Object.keys(FIELDS).map((k) => k.split('.')[0]))];
const empty = (v) => v === undefined || v === null || v === '';   // 空は「入れていない」
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const show = (v) => { const s = JSON.stringify(v); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
const fail = (error, j, e) => ({ ok: false, error, message: j + ' / ' + e });
const refuse = (path, v, j, e) => fail(path, path + ' の ' + show(v) + ' は使えません。' + j, path + ': ' + show(v) + ' is not accepted. ' + e);
const unknown = (path, names) => fail(path.slice(0, 60), path.slice(0, 60) + ' という欄はありません。使える欄は ' + names.join('・'), 'There is no input named ' + path.slice(0, 60) + '. Use ' + names.join(', '));

const MAX_YEN = 1e10;   // lib の num の上限
function checkValue(path, f, v) {
  if (empty(v)) return null;
  if (f.kind === 'year') return Tax.years[Number(v)] ? null : { ok: false, error: 'year', message: '年分は ' + Object.keys(Tax.years).join('・') + ' のどれか' };
  if (f.kind === 'enum') return f.values.has(v) ? null : refuse(path, v, listJa(f) + ' のどれかです', 'Use one of ' + listEn(f));
  if (f.kind === 'bool') return [true, false, 'true', 1, 0, '1'].includes(v) ? null : refuse(path, v, 'true か false（JSON では引用符なし）です', 'Use true or false (without quotes in JSON)');
  // 金額: lib と同じく、桁区切り・空白・「円」は読み飛ばす
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[,，\s円]/g, '')) : NaN;
  return n >= 0 && n <= MAX_YEN ? null : refuse(path, v, '0 から ' + MAX_YEN + ' までの数字（円）です', 'Use a number of yen from 0 to ' + MAX_YEN);
}
function checkGroup(path, fields, v) {
  if (!isObj(v)) return refuse(path, v, Object.keys(fields).join('・') + ' を持つ入れ子です', 'Use an object with ' + Object.keys(fields).join(', '));
  for (const k of Object.keys(v)) {
    const bad = Object.hasOwn(fields, k) ? checkValue(path + '.' + k, fields[k], v[k]) : unknown(path + '.' + k, Object.keys(fields).map((x) => path + '.' + x));
    if (bad) return bad;
  }
  return null;
}
function checkRelatives(v) {
  const { max } = FIELDS.relatives;
  if (!Array.isArray(v)) return refuse('relatives', v, '1人ごとの { ' + Object.keys(RELATIVE).join(', ') + ' } の配列です', 'Use an array of { ' + Object.keys(RELATIVE).join(', ') + ' }');
  if (v.length > max) return fail('relatives', 'relatives は ' + max + ' 人までです', 'relatives: up to ' + max + ' people');
  for (const i of Object.keys(v)) {
    const bad = checkGroup('relatives.' + i, RELATIVE, v[i]);
    if (bad) return bad;
  }
  return null;
}
/** 入力の誤り（{ ok: false, error: 欄, message }）。無ければ null */
export function checkNenmatsu(input) {
  for (const [k, v] of Object.entries(input)) {
    let bad = null;
    if (k === 'chosei') continue;   // 引数の説明に載せていない口（calcs.mjs の runNenmatsu）
    if (k === 'relatives') bad = empty(v) ? null : checkRelatives(v);
    else if (Object.hasOwn(GROUPS, k)) bad = empty(v) ? null : checkGroup(k, GROUPS[k], v);
    else if (Object.hasOwn(FIELDS, k) && !k.includes('.')) bad = checkValue(k, FIELDS[k], v);
    else if (/^(seimei|jishin|spouse|self|relatives)\./.test(k)) bad = fail(k.slice(0, 60), k.slice(0, 60) + ' は、JSON の本文では入れ子（{ "spouse": { "has": true } } の形）で送ります', k.slice(0, 60) + ': in a JSON body, send it nested, like { "spouse": { "has": true } }');
    else bad = unknown(k, TOP);
    if (bad) return bad;
  }
  return null;
}
