// 高額療養費の窓口の割合（rows[].rate）を省いた時に、年齢・保険・所得区分・診療月から割合を決める。画面は割合の欄を見せて選ばせるので lib は区分を見ずに補うが、API は答えだけを返すのでここで決める
// 区分だけで決まらない人の割合の条件は、厚生労働省「高額療養費制度の見直しについて」4・5 ページの負担割合の注（https://www.mhlw.go.jp/content/10904750/001726232.pdf ）
import Kogaku from '../vendor/seido-keisan/lib/kogaku.js';

const CHILD = { ja: '小学校に入る前の子は2割', en: 'Children before elementary school pay 20%' };
const KOUKI = {
  ja: '75歳以上の一般は、課税所得が28万円以上で、年金収入とその他の所得の合計が200万円以上（75歳以上が2人以上の世帯は320万円以上）なら2割',
  en: 'People aged 75 and over in the general category pay 20% if their taxable income is 280,000 yen or more and pension plus other income is 2,000,000 yen or more (3,200,000 yen or more if two or more people in the household are 75 or over)',
};
const blank = (v) => v === undefined || v === null || v === '';

/** 割合を補って計算する。補った割合が区分だけで決まらない行が在れば、使った割合と確かめ方を note で返す */
export function calcKogaku(input, ym) {
  if (!Array.isArray(input.rows)) return Kogaku.calc(input, ym);
  const period = Kogaku.periodById(input.period) || Kogaku.periodFor(ym);
  const cat = Kogaku.catById(period, input.cat);
  const plan = Kogaku.normalizeInput(input).plan;
  const unsure = [];
  const rows = input.rows.map((row, i) => {
    if (!blank(row.rate)) return row;
    const { age } = Kogaku.normalizeRow(row, plan, i);
    const filled = { ...row, rate: Kogaku.defaultRate(age, plan, cat) };
    // 一般（年収〜約370万円）が 1 つの区分の表では、75 歳以上は 1 割か 2 割。2027 年 8 月からの表は区分が分かれていて決まる
    const why = age === 'u70' ? CHILD : plan === 'kouki' && cat.id === 'e' ? KOUKI : null;
    if (why && Kogaku.normalizeRow(filled, plan, i).cost) unsure.push({ name: 'rows.' + i, rate: filled.rate, why });
    return filled;
  });
  const r = Kogaku.calc({ ...input, rows }, ym);
  if (!r.ready || !unsure.length) return r;
  // 1 つの入力の中で、決まらない理由は 1 つ（plan が kouki なら全員 75 歳以上、kenpo なら 70 歳未満の人だけ）
  const [{ rate, why }] = unsure;
  const list = (sep, tail = '') => unsure.map((u) => u.name + tail).join(sep);
  return {
    ...r,
    note: `${list('・')} は窓口の割合を入れていないので、${rate * 10}割で計算した。${why.ja}。窓口の割合（${list('・', '.rate')}）を入れると正確。`,
    note_en: `No co-payment rate for ${list(', ')}, so ${rate * 100}% is used. ${why.en}. Set ${list(', ', '.rate')} for an exact result.`,
  };
}
