// 計算の入力の表 → 引数の説明（/v1・openapi・MCP）・MCP の schema（型と enum）・計算の前の検査。道具の側は「受ける欄と値の表」だけを持ち、検査を書かない。
// 写した lib の normalizeInput は、知らない値と知らない欄を黙って既定に落とす（画面は選択肢しか送らないので困らない）。API では違う答えになるので、ここで断る。
// 値の集合が lib と同じかは tests/input.test.mjs・tests/nenmatsu-input.test.mjs が見る
//
// 表の形: { 欄の名前: 欄 }。名前は「spouse.has」（入れ子）・「rows.0.cost」（配列の 1 件ごと）も書ける。欄は下の関数で作り、共通の付け足しは
//   hidden: true  受けて検査するが、説明と schema には載せない（lib が読むが、まだ説明していない欄）
//   def           省略したときの値（説明に書く。[日本語, 英語] でもよい）

/** 金額・数。o: min（既定 0）・above（これより大きい）・max・int・strip（lib が読み飛ばす字）・suffix（後ろに付いてよい単位）・unit。max は (input) => 数 でもよい */
export const num = (ja, en, o = {}) => ({ kind: 'num', ja, en, min: 0, ...o });
/** 桁区切り・空白・「円」を読み飛ばす lib の金額（円） */
export const yen = (ja, en, o = {}) => num(ja.includes('円') ? ja : ja + '（円）', en && en + ' (yen)', { strip: /[,，\s円]/g, unit: true, ...o });
/** 真偽。o.accepts は通す値（lib の読み方に合わせる） */
export const bool = (ja, en, o = {}) => ({ kind: 'bool', ja: ja.includes('true/false') ? ja : ja + '（true/false）', en: en && en + ' (true/false)', accepts: [true, false, 'true', 1, 0, '1'], ...o });
/**
 * 決まった値のどれか。values は { 値: [日本語, 英語] } か [[値, [日本語, 英語]]] か [値]。
 * o: as（'num'＝数でも数の字でもよい・'str'＝字にして比べる）・brief（説明に値を並べない。schema と誤りの返りには出る）・valuesFor(input)（ほかの欄で受ける値が変わる時）
 */
export const oneOf = (values, ja, en, o = {}) => ({ kind: 'enum', values: mapOf(values), ja, en, ...o });
export const mapOf = (v) => new Map(Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? x : [x, null])) : Object.entries(v));
/** 日付など、読めるかを関数で見る字。form は受ける形の字 */
export const text = (form, reads, ja, en, o = {}) => ({ kind: 'text', form, reads, ja, en, ...o });
const realDate = (v) => {
  const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return Boolean(m) && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === v;
};
/** 日付（YYYY-MM-DD）。o.from・o.to は受ける年 */
export const date = (ja, en, { from, to, ...o } = {}) => text(
  ['実在する日付（YYYY-MM-DD' + (from ? '。' + from + ' 年' + (to ? '〜' + to + ' 年' : 'から') : '') + '）', 'a real date, YYYY-MM-DD' + (from ? (to ? ', ' + from + ' to ' + to : ', ' + from + ' or later') : '')],
  (v) => realDate(v) && (!from || +v.slice(0, 4) >= from) && (!to || +v.slice(0, 4) <= to), ja, en, o,
);
/** 配列。item は 1 件ごとの表、max は件数の上限 */
export const list = (item, max, ja, en, o = {}) => ({ kind: 'list', item, max, ja, en, ...o });
/** 計算の側（run）が自分で断る欄。ここでは見ない */
export const own = (ja, o = {}) => ({ kind: 'own', ja, ...o });

const label = (v, l, i) => v + (l && l[i] && l[i] !== String(v) ? (i ? ' (' + l[i] + ')' : '（' + l[i] + '）') : '');
const listJa = (values) => [...values].map(([v, l]) => label(v, l, 0)).join('・');
const listEn = (values) => [...values].map(([v, l]) => label(v, l, 1)).join(', ');
const defOf = (f, i) => (Array.isArray(f.def) ? f.def[i] : f.def);
const shown = (fields) => Object.entries(fields).filter(([, f]) => !f.hidden);

const ja = (f) => f.ja + (f.kind === 'enum' && !f.brief ? ': ' + listJa(f.values) + (f.def === undefined ? '' : '。省略すると ' + defOf(f, 0)) : '');
const en = (f) => f.en + (f.kind === 'enum' && !f.brief ? ': ' + listEn(f.values) + (f.def === undefined ? '' : '. ' + defOf(f, 1) + ' if omitted') : '');
function describe(f, name) {
  if (f.kind === 'list' && f.item) {
    const each = (g) => shown(f.item).map(([k, x]) => k + '=' + g(x)).join(' | ');
    const [k0, f0] = shown(f.item).find(([, x]) => x.kind === 'enum');
    const eg = name + '.0.' + k0 + '=' + [...f0.values.keys()][0];
    return f.ja + '（' + f.max + '人まで。GET では ' + eg + ' の形）。1人ごとに ' + each(ja) + ' / ' + f.en + ' (up to ' + f.max + '. In GET, ' + eg + '). For each: ' + each(en);
  }
  return ja(f) + (f.en ? ' / ' + en(f) : '');
}
function schemaOf(f) {
  if (f.kind === 'enum') return f.as === 'num' ? { enum: [...f.values.keys()].map(Number) } : f.as === 'str' ? { enum: [...f.values.keys()] } : { type: 'string', enum: [...f.values.keys()] };
  if (f.kind === 'bool') return { type: 'boolean' };
  if (f.kind === 'list' && f.item) {
    return { description: f.ja + ' / ' + f.en, type: 'array', maxItems: f.max, items: { type: 'object', properties: Object.fromEntries(shown(f.item).map(([k, x]) => [k, { description: describe(x, k), ...schemaOf(x) }])), additionalProperties: false } };
  }
  return {};
}

const empty = (v) => v === undefined || v === null || v === '';   // 空は「入れていない」
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const cut = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
const fail = (path, j, e) => ({ ok: false, error: cut(path, 60), message: j + ' / ' + e });
// more は、返事の文を作る側（LINE）が読む形の「通る値」: accepts（決まった値の一覧）・max（数の上限）
// 断る文に出す値（[日本語, 英語]）。長い字は頭だけを、配列とオブジェクトは中身を見ずに種類だけを出す。数を JSON.stringify に渡すと Infinity が null になる
const sent = (v) => {
  if (typeof v === 'object' && v !== null) return Array.isArray(v) ? ['配列', 'an array'] : ['オブジェクト', 'an object'];
  const s = cut(typeof v === 'string' ? JSON.stringify(v.slice(0, 60)) : String(v), 40);
  return [s, s];
};
const refuse = (path, v, j, e, more) => ({ ...fail(path, path + ' の ' + sent(v)[0] + ' は使えません。' + j, path + ': ' + sent(v)[1] + ' is not accepted. ' + e), ...more });
const unknown = (path, names) => (names.length
  ? fail(path, cut(path, 60) + ' という欄はありません。使える欄は ' + names.join('・'), 'There is no input named ' + cut(path, 60) + '. Use ' + names.join(', '))
  : fail(path, cut(path, 60) + ' という欄はありません', 'There is no input named ' + cut(path, 60)));

function checkNumber(path, f, v, input) {
  const max = typeof f.max === 'function' ? f.max(input) : f.max;
  let s = v;
  if (typeof s === 'string') {
    if (f.strip) s = s.replace(f.strip, '');
    if (f.suffix) s = s.trim().replace(f.suffix, '');
  }
  const n = typeof s === 'number' ? s : typeof s === 'string' ? Number(s) : NaN;
  if (Number.isFinite(n) && (f.above === undefined ? n >= f.min : n > f.above) && (max === undefined || n <= max) && (f.below === undefined || n < f.below) && (!f.int || Number.isInteger(n))) return null;
  const range = [];
  const rangeEn = [];
  if (f.above !== undefined) { range.push(f.above + ' より大きい'); rangeEn.push('greater than ' + f.above); } else if (max === undefined) { range.push(f.min + ' 以上の'); rangeEn.push('of ' + f.min + ' or more'); }
  if (f.below !== undefined) { range.push(f.below + ' より小さい'); rangeEn.push('less than ' + f.below); }
  if (max !== undefined) { range.push(f.above === undefined ? f.min + ' から ' + max + ' までの' : max + ' 以下の'); rangeEn.push(f.above === undefined ? 'from ' + f.min + ' to ' + max : 'up to ' + max); }
  return refuse(path, v, range.join('、') + (f.int ? '整数' : '数字') + (f.unit ? '（円）' : '') + 'です', 'Use ' + (f.int ? 'an integer' : 'a number') + (f.unit ? ' of yen' : '') + ' ' + rangeEn.join(', '), max === undefined ? undefined : { max });
}
// 有限でない数（JSON の 1e999）と、数に直すと有限でなくなる字（"1e999"・"Infinity"・"NaN"・長い桁）
const nonFinite = (v) => (typeof v === 'number' ? !Number.isFinite(v) : typeof v === 'string' && (Math.abs(Number(v)) === Infinity || /^\s*[+-]?nan\s*$/i.test(v)));
const refuseNonFinite = (path, v) => refuse(path, v, '有限の数を送ってください', 'Send a finite number');
function checkValue(path, f, v, input) {
  if (empty(v)) return null;
  if (f.kind === 'own' ? nonFinite(v) : nonFinite(v) && typeof v === 'number') return refuseNonFinite(path, v);
  if (f.kind === 'own') return null;
  if (f.kind === 'num') return checkNumber(path, f, v, input);
  if (f.kind === 'bool') return f.accepts.includes(v) ? null : refuse(path, v, 'true か false（JSON では引用符なし）です', 'Use true or false (without quotes in JSON)');
  if (f.kind === 'text') return f.reads(v) ? null : refuse(path, v, f.form[0] + 'です', 'Use ' + f.form[1]);
  if (f.kind === 'list') return checkList(path, f, v, input);
  const values = f.valuesFor?.(input) || f.values;
  const scalar = typeof v === 'string' || typeof v === 'number';
  const ok = f.as === 'num' ? scalar && [...values.keys()].some((x) => Number(x) === Number(v)) : f.as === 'str' ? scalar && [...values.keys()].some((x) => String(x) === String(v)) : values.has(v) || Boolean(f.also?.includes(v));
  return ok ? null : refuse(path, v, listJa(values) + ' のどれかです', 'Use one of ' + listEn(values), { accepts: [...values.keys()] });
}
function checkGroup(path, fields, v, input) {
  const names = (shown(fields).length ? shown(fields) : Object.entries(fields)).map(([k]) => k);
  if (!isObj(v)) return refuse(path, v, names.join('・') + ' を持つ入れ子です', 'Use an object with ' + names.join(', '));
  for (const k of Object.keys(v)) {
    const bad = Object.hasOwn(fields, k) ? checkValue(path + '.' + k, fields[k], v[k], input) : unknown(path + '.' + k, names.map((x) => path + '.' + x));
    if (bad) return bad;
  }
  return null;
}
function checkList(path, f, v, input) {
  const names = shown(f.item).map(([k]) => k).join(', ');
  if (!Array.isArray(v)) return refuse(path, v, '1件ごとの { ' + names + ' } の配列です', 'Use an array of { ' + names + ' }');
  if (v.length > f.max) return fail(path, path + ' は ' + f.max + ' 件までです', path + ': up to ' + f.max + ' items');
  for (const i of Object.keys(v)) {
    const bad = checkGroup(path + '.' + i, f.item, v[i], input);
    if (bad) return bad;
  }
  return null;
}

/** 表 → { params: 引数の説明, schema: MCP の型と enum, fields: 欄の名前の全部, check(input): 入力の誤り { ok: false, error: 欄, message } か null } */
export function inputOf(fields) {
  // 検査が引く形（入れ子は group、配列は list）にまとめる
  const top = {};
  for (const [k, f] of Object.entries(fields)) {
    const seg = k.split('.');
    if (seg.length === 1) top[k] = f.kind === 'list' ? { ...f, item: { ...f.item } } : { ...f };
    else if (seg.length === 2) {
      const g = (top[seg[0]] ??= { kind: 'group', fields: {} });
      if (g.kind === 'own') Object.assign(g, { kind: 'group', ownShape: true, fields: {} });   // 形は run が断り、中の欄だけここで見る
      g.fields[seg[1]] = f;
    }
    else ((top[seg[0]] ??= { kind: 'list', item: {} }).item ??= {})[seg[2]] = f;
  }
  const visible = (f) => (!f.hidden && (f.kind !== 'group' || f.ownShape)) || Object.values(f.fields || f.item || {}).some((x) => !x.hidden);
  const names = Object.keys(top).filter((k) => visible(top[k]));
  const nested = (k) => {
    const s = k.split('.');
    return s.length === 3 ? '{ "' + s[0] + '": [{ "' + s[2] + '": … }] }' : '{ "' + s[0] + '": { "' + s[1] + '": … } }';
  };
  return {
    params: Object.fromEntries(shown(fields).map(([k, f]) => [k, describe(f, k)])),
    schema: Object.fromEntries(shown(fields).map(([k, f]) => [k, schemaOf(f)])),
    fields: Object.keys(fields),   // 説明に載せない欄（hidden）も含む全部の名前。壊れた入力の試験（tests/robust.test.mjs）が当てる
    check(input) {
      for (const [k, v] of Object.entries(input ?? {})) {
        if (/^(_|utm_)/.test(k)) continue;   // キャッシュよけ・計測の印
        const f = Object.hasOwn(top, k) ? top[k] : null;
        let bad;
        if (!f) {
          const flat = /^([a-z0-9]+)\.(?:\d+\.)?[a-z0-9]+$/i.exec(k);   // JSON の本文に「spouse.has」を平らに入れた（GET と MCP は入れ子に直してから来る）
          bad = flat && Object.hasOwn(top, flat[1]) && top[flat[1]].kind !== 'num' ? fail(k, cut(k, 60) + ' は、JSON の本文では入れ子（' + nested(k) + ' の形）で送ります', cut(k, 60) + ': in a JSON body, send it nested, like ' + nested(k)) : unknown(k, names);
        } else bad = f.kind === 'group' ? (empty(v) ? null : f.ownShape && !isObj(v) ? (nonFinite(v) ? refuseNonFinite(k, v) : null) : checkGroup(k, f.fields, v, input)) : checkValue(k, f, v, input);
        if (bad) return bad;
      }
      return null;
    },
  };
}
