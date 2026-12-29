// yorozu-plans ROADMAP 7.35.2 K156: 今夜の星空（/v1/tonight）。47 都道府県 × 4 季節、月齢を国立天文台の朔の表と突き合わせる、場所は都道府県と県庁所在地の市、保存しない
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import W from '../src/index.mjs';
import { tonight, moonAge, findPref, PREF_NAMES, jstMs, dir8 } from '../src/tonight.mjs';

// 国立天文台 暦計算室「令和 8 年（2026）暦要項 朔弦望」の朔（中央標準時）。https://eco.mtk.nao.ac.jp/koyomi/yoko/2026/rekiyou263.html（2026-10-11 確認）
const NEW_MOONS_2026 = ['01-19T04:52', '02-17T21:01', '03-19T10:23', '04-17T20:52', '05-17T05:01', '06-15T11:54', '07-14T18:44', '08-13T02:37', '09-11T12:27', '10-11T00:50', '11-09T16:02', '12-09T09:52']
  .map((s) => Date.parse(`2026-${s}:00+09:00`));
const SEASONS = ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15'];

test('47 都道府県 × 4 季節で答えが組み立つ（星座 3 つ・月・URL）。星座は南の半分（方位 90〜270°）・高さ 20° 以上', () => {
  assert.equal(PREF_NAMES.length, 47);
  for (const name of PREF_NAMES) for (const date of SEASONS) {
    const r = tonight({ pref: name, date });
    assert.equal(r.ok, true, name + date);
    assert.equal(r.constellations.length, 3, `${name} ${date}`);
    for (const c of r.constellations) {
      assert.ok(c.az >= 90 && c.az <= 270 && c.alt >= 20, `${name} ${date} ${c.name} ${c.az} ${c.alt}`);
      assert.ok(c.find.startsWith(c.dir + 'の空、高さ'), c.find);
    }
    assert.ok(typeof r.moon.age === 'number' && r.moon.age >= 0 && r.moon.age < 30);
    assert.match(r.url, /^https:\/\/yorozu-craft\.com\/hoshizora-night\/m\/\d{2}\/#\d+\.\d+,\d+\.\d+,\d+$/);
  }
});

test('月齢: 2026 年の 1 月 22 日から 12 月 22 日までの毎月 1・8・15・22 日の正午で、国立天文台の朔の表から出した月齢（直前の朔からの日数）と 1 以内', () => {
  let worst = 0;
  for (let m = 1; m <= 12; m++) for (const d of [1, 8, 15, 22]) {
    const noon = jstMs(`2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, 12);
    const prev = NEW_MOONS_2026.filter((t) => t <= noon).at(-1);
    if (prev === undefined) continue; // 最初の朔（1 月 19 日）より前は、この表では決まらない
    const want = (noon - prev) / 86400e3;
    const diff = Math.abs(moonAge(noon) - want);
    worst = Math.max(worst, diff);
    assert.ok(diff <= 1, `2026-${m}-${d}: 計算 ${moonAge(noon).toFixed(2)} / 暦 ${want.toFixed(2)}`);
  }
  assert.ok(worst < 0.5, `いちばん大きい差 ${worst.toFixed(2)} 日`);
});

test('場所は都道府県と県庁所在地の市だけ: 「大阪」「大阪府」は受け、ほかの市町村・かな・緯度経度は受けない。空なら東京都', () => {
  assert.equal(findPref('大阪').name, '大阪府');
  assert.equal(findPref('大阪府').name, '大阪府');
  assert.equal(findPref('北海道').name, '北海道');
  assert.equal(findPref('').name, '東京都');
  for (const bad of ['おおさか', '34.69,135.52']) assert.equal(tonight({ pref: bad }).ok, false, bad);
  assert.deepEqual([dir8(0), dir8(90), dir8(180), dir8(225), dir8(359)], ['北', '東', '南', '南西', '北']);
});

test('47 都道府県の短い名前・正式な名前（京都を含む）と、県庁所在地の市 46（「市」付き）は、その都道府県と同じ返り（Q-2709）', () => {
  const CITIES = { 札幌: '北海道', 盛岡: '岩手県', 仙台: '宮城県', 水戸: '茨城県', 宇都宮: '栃木県', 前橋: '群馬県', さいたま: '埼玉県', 横浜: '神奈川県', 金沢: '石川県', 甲府: '山梨県', 名古屋: '愛知県', 津: '三重県', 大津: '滋賀県', 神戸: '兵庫県', 松江: '島根県', 高松: '香川県', 松山: '愛媛県', 那覇: '沖縄県' };
  const SAME = '青森 秋田 山形 福島 千葉 新潟 富山 福井 長野 岐阜 静岡 京都 大阪 奈良 和歌山 鳥取 岡山 広島 山口 徳島 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島'.split(' ');
  assert.equal(Object.keys(CITIES).length + SAME.length, 46);
  for (const name of PREF_NAMES) for (const s of [name, name.slice(0, -1), ` ${name} `]) assert.equal(findPref(s)?.name, name, s);
  for (const [city, pref] of Object.entries(CITIES)) for (const s of [city, city + '市', ` ${city} `]) assert.equal(findPref(s)?.name, pref, s);
  for (const city of SAME) assert.equal(findPref(city + '市')?.name.slice(0, -1), city, city);
  assert.deepEqual(tonight({ pref: '那覇', date: '2027-01-03' }), tonight({ pref: '沖縄県', date: '2027-01-03' }));
});

test('ほかの市町村と、名前の一部だけが合う字は断る（Q-2709）', async () => {
  for (const bad of ['北九州', '北九州市', '堺市', '津山', '津山市', '会津', '沖縄市', '栃木市', '山梨市', '東京市', '北海道市', '大阪府市', '那覇県', '横浜市中区', '那覇市市', '市', '県', '石垣', 'constructor', '__proto__']) {
    const r = await W.fetch(new Request('http://localhost/v1/tonight?pref=' + encodeURIComponent(bad)));
    const { result } = await r.json();
    assert.deepEqual([r.status, result.ok, result.error], [400, false, 'pref'], bad);
    assert.equal(result.message, '都道府県か、県庁所在地の市の名前で送ってください（例: 星空 大阪、星空 那覇）。');
  }
});

test('/v1/tonight: 計算の一覧にあり、meta に出典と写した元。場所は pref だけで、ほかのパラメータ（lat・lon）は 400', async () => {
  const r = await W.fetch(new Request('http://localhost/v1/tonight?pref=' + encodeURIComponent('大阪') + '&date=2026-10-11'));
  const j = await r.json();
  assert.equal(j.result.pref, '大阪府');
  assert.match(j.result.url, /#34\.69,135\.52,/, '大阪府庁の場所');
  const at = await W.fetch(new Request('http://localhost/v1/tonight?pref=' + encodeURIComponent('大阪') + '&lat=0&lon=0'));
  assert.deepEqual([at.status, (await at.json()).result.error], [400, 'lat']);
  assert.ok(j.meta.source.some((s) => s.label.includes('Yale Bright Star Catalogue')));
  assert.equal(j.meta.lib.repo, 'https://github.com/YouheiOonuki/hoshizora-night');
});

test('保存しない: tonight.mjs に保存の口・console・外への fetch が無い', () => {
  const code = readFileSync(new URL('../src/tonight.mjs', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/console\.|\bKV\b|\bD1\b|\.put\(|caches|fetch\(/.test(code), false);
});
