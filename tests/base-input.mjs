// 入力の試験（input.test.mjs・robust.test.mjs）が共に使う、計算ごとの最小の入力
import Kogaku from '../vendor/seido-keisan/lib/kogaku.js';

const NOW = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
// どの道具も通る最小の入力
export const BASE = {
  juminzei: { income: 5000000, shakai: 700000 }, kogaku: { cat: Kogaku.periodFor(NOW).cats[0].id, rows: [{ cost: 1000000 }] }, 'nenkin-kuriage': { birth: '1961-04-02', kiso: 800000 },
  shienkin: { amount: 300000 }, invoice: { uriage: 5500000 }, wareki: { date: '令和8年1月1日' }, gakunen: { birth: '2018-05-01' }, tonight: {},
  ikukyu: { dueDate: '2026-10-01', salary: 300000 }, iryohi: { hiyo: 300000, income: 5000000, kojo: 1000000 }, koko: { fee: 450000 }, dattai: { ep: { months: 36, last: '2026-03', salary: 250000 } }, kaitei: {},
  'take-home': { amount: 300000 }, yobosesshu: { birth: '2026-01-15' }, naishin: { pref: 'tokyo', g: Object.fromEntries(['kokugo', 'shakai', 'sugaku', 'rika', 'eigo', 'ongaku', 'bijutsu', 'hotai', 'gika'].map((k) => [k, 3])) },
  shusseki: { total: 70, ratio: '2/3' }, atonannichi: { date: '2027-01-01' }, loan: { principal: 30000000, years: 35, rate: 1 }, denki: { items: [{ watt: 100, hours: 5, days: 30 }] },
  'denki-kaikae': { oldWatt: 100, newWatt: 50, hours: 5, days: 30 }, shaho: { weeklyHours: 25, employer: '51+' }, nenmatsu: { income: 5000000 },
};
/** 入力の写しの、path（spouse.has・rows.0.cost）の所に v を入れる */
export const put = (input, path, v) => { const o = structuredClone(input); const s = path.split('.'); let at = o; s.slice(0, -1).forEach((k, i) => { at = at[k] ??= /^\d+$/.test(s[i + 1]) ? [] : {}; }); at[s.at(-1)] = v; return o; };
