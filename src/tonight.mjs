// 今夜の星空（yorozu-plans ROADMAP 7.35.2 K156、企画書 82）。都道府県庁の場所の、その日の 21 時（日本時間）の空。
// 計算は hoshizora-night の engine（vendor/hoshizora-night。tools/sync-lib.mjs が写したもの）。表や式をここに持たない。
//   南に見える星座 3 つ（方位 90〜270°・高さ 20° 以上で、いちばん明るい星が明るい順）・月（月齢・21 時に出ているか・出入りの時刻）・
//   明るい惑星 1 つ（高さ 10° 以上で、いちばん明るいもの）・hoshizora-night の共有 URL・流星群の見ごろの夜だけ、その群と放射点の昇る時刻（yorozu-plans Q-2698）

import Astro from '../vendor/hoshizora-night/engine/astro.js';
import Data from '../vendor/hoshizora-night/engine/data.js';
import Prefs from '../vendor/hoshizora-night/render/prefectures.js';
import Look from '../vendor/hoshizora-night/render/look.js';
import Events from '../vendor/hoshizora-night/engine/official-events.js';
import Sanpo from '../vendor/hoshizora-sanpo/data.js';

const { DEG } = Astro;
const SITE = 'https://yorozu-craft.com';
const HOUR = 21; // 見る時刻（日本時間）
const NIGHT_END = 6; // 夜の終わり（翌日の時刻）。date を省いた時は、この時刻より前なら前の日の夜
const NIGHT_MS = (24 - HOUR + NIGHT_END) * 3600e3;
const MIN_ALT_CONS = 20; // 星座の中心の高さ（度）
const MIN_ALT_PLANET = 10;
const PLANET_JA = { mercury: '水星', venus: '金星', mars: '火星', jupiter: '木星', saturn: '土星' };
const DIR8 = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
export const dir8 = (azDeg) => DIR8[Math.round((((azDeg % 360) + 360) % 360) / 45) % 8];

/** 都道府県と名前の違う、県庁所在地の市 18。写しの PREFS は市の名前を持たないので、ここだけに置く。ここに無い県は、県と同じ名前の市（東京都は市が無い） */
const CAPITALS = {
  北海道: '札幌', 岩手県: '盛岡', 宮城県: '仙台', 茨城県: '水戸', 栃木県: '宇都宮', 群馬県: '前橋', 埼玉県: 'さいたま', 神奈川県: '横浜', 石川県: '金沢',
  山梨県: '甲府', 愛知県: '名古屋', 三重県: '津', 滋賀県: '大津', 兵庫県: '神戸', 島根県: '松江', 香川県: '高松', 愛媛県: '松山', 沖縄県: '那覇',
};
const shortName = (name) => name.replace(/[都道府県]$/, '');
/** 受ける名前 → PREFS の行。都道府県（「大阪」「大阪府」）と、県庁所在地の市（「大阪市」「那覇」「那覇市」） */
const PLACES = new Map(Prefs.PREFS.flatMap((x) => {
  const city = CAPITALS[x.name] || shortName(x.name);
  return [x.name, shortName(x.name), city, ...(x.name === '東京都' ? [] : [city + '市'])].map((n) => [n, x]);
}));

/** 都道府県か、県庁所在地の市の名前（かなは受けない。全部が同じ時だけ）→ PREFS の行（{ name, lat, lon }）。空なら東京都 */
export function findPref(place) {
  return PLACES.get(String(place || '').trim() || '東京都') || null;
}

/** 日本時間の YYYY-MM-DD の h 時 → UNIX ミリ秒 */
export const jstMs = (ymd, h = HOUR) => Date.parse(`${ymd}T${String(h).padStart(2, '0')}:00:00+09:00`);
const jstYmd = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
const hhmm = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(11, 16);

/** 赤経・赤緯（ラジアン、その日の分点）→ 高さ・方位（度。方位は北から東回り） */
function altAzDeg(ra, dec, ms, lat, lon) {
  const [alt, az] = Astro.altAz(Math.sin(dec), Math.cos(dec), ra, Astro.lstRad(ms, lon), Math.sin(lat * DEG), Math.cos(lat * DEG));
  return { alt: alt / DEG, az: (((az / DEG) % 360) + 360) % 360 };
}

/** 星座ごとの中心（星の向きの平均）と、いちばん明るい星 */
function constellations(ms, lat, lon) {
  const prec = Astro.precessor(ms);
  return Data.CONS.map((c) => {
    let x = 0, y = 0, z = 0, best = null;
    for (const s of c.ss) {
      const [ra, dec] = prec(s[0] * 15 * DEG, s[1] * DEG);
      x += Math.cos(dec) * Math.cos(ra); y += Math.cos(dec) * Math.sin(ra); z += Math.sin(dec);
      if (!best || s[2] < best[2]) best = s;
    }
    const ra = Math.atan2(y, x), dec = Math.atan2(z, Math.hypot(x, y));
    const [bra, bdec] = prec(best[0] * 15 * DEG, best[1] * DEG);
    return { id: c.id, name: c.jp, season: c.season, center: altAzDeg(ra, dec, ms, lat, lon), star: { name: best[4] || null, mag: best[2], ...altAzDeg(bra, bdec, ms, lat, lon) } };
  });
}

/** 月の高さ（地心。出入りの判定に使う。地表からの視差の分は 1° 程度で、時刻の目安には足りる） */
function moonAlt(ms, lat, lon) {
  const m = Astro.moon(ms);
  return altAzDeg(m.ra, m.dec, ms, lat, lon).alt;
}

/** その夜（当日 12 時〜翌 12 時）の月の出・月の入り（10 分きざみ）。無ければ null */
function moonRiseSet(ymd, lat, lon) {
  const t0 = jstMs(ymd, 12), step = 10 * 60e3;
  let rise = null, set = null, prev = moonAlt(t0, lat, lon);
  for (let t = t0 + step; t <= t0 + 24 * 3600e3; t += step) {
    const a = moonAlt(t, lat, lon);
    if (prev < 0 && a >= 0 && rise === null) rise = t;
    if (prev >= 0 && a < 0 && set === null) set = t;
    prev = a;
  }
  return { rise, set };
}

/**
 * 月齢 ＝ 直前の朔（太陽と月の黄経がそろった時）からの日数（国立天文台の正午月齢と同じ定義）。engine の sun・moon の黄経から、
 * 1 時間のきざみでさかのぼって差が 0 をまたぐ所を見つけ、二分法で 1 分まで詰める。engine の moon().age（角度から出した値）は、この定義と最大 0.9 日ずれた（企画書 82 の 3 章）
 * 差は 1 日に 16° より速くは開かない（実際は 11〜15° ほど）ので、差を 16° で割った時間までは朔が無い。そこは 1 時間ずつ見ずに飛ばす（きざみの目は同じなので、値は変わらない。yorozu-plans Q-2727）
 */
const EL_MAX_PER_HOUR = 16 * DEG / 24;
function moonAgeDays(ms) {
  const el = (t) => { const d = Astro.moon(t).lon - Astro.sun(t).lon; return ((d % Astro.TAU) + Astro.TAU) % Astro.TAU; };
  let hi = ms, elHi = el(hi), lo;
  for (let i = 0; i < 24 * 31; i++) {
    const skip = Math.floor(elHi / EL_MAX_PER_HOUR);
    lo = hi - Math.max(skip, 1) * 3600e3;
    const elLo = el(lo);
    if (elLo > elHi) break; // 差は朔で 2π → 0 に戻る（飛ばした所では起きないので、ここに来るのは 1 時間の区間だけ）
    hi = lo; elHi = elLo;
  }
  while (hi - lo > 60e3) { const mid = (lo + hi) / 2; if (el(mid) > el(hi)) lo = mid; else hi = mid; }
  return (ms - hi) / 86400e3;
}

const PHASE = (age) => (age < 1.5 || age > 28 ? '新月のころ' : age < 6 ? '三日月のころ' : age < 9 ? '上弦の月のころ' : age < 13 ? '満月の少し前' : age < 16.5 ? '満月のころ' : age < 21 ? '満月の少し後' : age < 24 ? '下弦の月のころ' : '明け方の細い月のころ');

/** 返しうる極大: 放射点の位置を持つ 3 つの群（しぶんぎ・ペルセウス・ふたご）だけ */
const PEAKS = Events.METEOR_PEAKS.filter((m) => Sanpo.METEOR_SHOWERS[m.shower]);
/**
 * 極大の値を持つ期間（写しの COVERAGE）と、最後の極大の日。covered が false の夜の meteor の null は「流星群が無い」ではなく「値を持たない」（Q-2708）
 */
const meteorRange = (ymd) => ({
  covered: ymd >= Events.COVERAGE.from && ymd <= Events.COVERAGE.to, from: Events.COVERAGE.from, to: Events.COVERAGE.to,
  lastPeak: jstYmd(Math.max(...PEAKS.map((m) => Date.parse(m.peak)))),
});
/**
 * その夜（21 時〜翌 6 時。真ん中は 1 時 30 分）が極大から 24 時間以内の流星群。無ければ null
 */
function meteorPeak(ymd) {
  const mid = jstMs(ymd) + NIGHT_MS / 2;
  return PEAKS.find((m) => Math.abs(Date.parse(m.peak) - mid) <= 24 * 3600e3) || null;
}
/** その時刻の入る夜（正午〜翌正午）の、始まりの日 */
const nightOf = (iso) => jstYmd(Date.parse(iso) - 12 * 3600e3);
/**
 * 流星群の見ごろの夜の行。peak・best・rate・moon は国立天文台の発表の字のまま。放射点は大気の屈折を入れない高さで、分は切り上げ（ほしぞらさんぽと同じ）
 * bestPassed: 見ごろの時刻（表の view）の入る夜が、この夜より前に終わっているか
 * radiant: { up: 21 時に出ているか, neverSets: 沈まない場所か, rise: 出ていなければ翌 6 時までに昇る時刻 HH:MM（昇らなければ null）, riseDay }
 */
function meteor(ymd, lat, lon) {
  const rec = meteorPeak(ymd);
  if (!rec) return null;
  const { name, radiant } = Sanpo.METEOR_SHOWERS[rec.shower];
  const t0 = jstMs(ymd);
  const [ra, dec] = Astro.precessor(t0)(radiant[0] * DEG, radiant[1] * DEG);
  const alt = (ms) => altAzDeg(ra, dec, ms, lat, lon).alt;
  const up = alt(t0) >= 0;
  let rise = null;
  if (!up) {
    const step = 10 * 60e3, end = t0 + NIGHT_MS;
    for (let t = t0; t < end && rise === null; t += step) {
      if (alt(t + step) < 0) continue;
      let lo = t, hi = t + step;
      while (hi - lo > 1000) { const m = (lo + hi) / 2; if (alt(m) >= 0) hi = m; else lo = m; }
      rise = Math.ceil(hi / 60e3) * 60e3;
    }
  }
  return {
    id: rec.shower, name, peak: `${jstYmd(Date.parse(rec.peak))} ${hhmm(Date.parse(rec.peak))}`, best: rec.best, bestPassed: nightOf(rec.view) < ymd, rate: rec.rate, moon: rec.moon,
    radiant: { up, neverSets: lat + dec / DEG > 90, rise: rise === null ? null : hhmm(rise), riseDay: rise === null ? null : jstYmd(rise) },
  };
}
/** 流星群の行の出典（国立天文台の頁）。流星群の無い夜は null */
export function meteorSource(input = {}) {
  const rec = meteorPeak(dateOf(input));
  return rec && { label: Events.SRC[rec.src][0], url: Events.SRC[rec.src][1], checked: Events.CHECKED };
}
/** どの夜か: date（在ればそのまま）。無ければ日本時間の今日で、NIGHT_END 時より前は前の日（Q-2707） */
const dateOf = (input) => (/^\d{4}-\d{2}-\d{2}$/.test(input.date || '') ? input.date : jstYmd((input.now ?? Date.now()) - NIGHT_END * 3600e3));

/**
 * 今夜の星空。返りは { ok, pref, date, at, constellations[3], moon, planet, meteor, meteorRange, url } か { ok: false, error }
 * @param {{ pref?: string, date?: string, now?: number }} input pref は都道府県か、県庁所在地の市の名前（空なら東京都）、date は YYYY-MM-DD（空なら日本時間の今日。6 時より前は前の日）
 */
export function tonight(input = {}) {
  const pref = findPref(input.pref);
  if (!pref) return { ok: false, error: 'pref', message: '都道府県か、県庁所在地の市の名前で送ってください（例: 星空 大阪、星空 那覇）。' };
  const date = dateOf(input);
  const ms = jstMs(date);
  const { name, lat, lon } = pref;
  // まず南東〜南〜南西（112.5〜247.5°。hoshizora-night の共有 URL を開いた最初の画面に入る）から、足りなければ南の半分（90〜270°）から
  const all = constellations(ms, lat, lon).filter((c) => c.center.alt >= MIN_ALT_CONS && c.center.az >= 90 && c.center.az <= 270)
    .sort((a, b) => a.star.mag - b.star.mag || b.center.alt - a.center.alt);
  const near = all.filter((c) => c.center.az >= 112.5 && c.center.az <= 247.5);
  const south = [...near, ...all.filter((c) => !near.includes(c))]
    .slice(0, 3)
    .map((c) => ({
      id: c.id, name: c.name, dir: dir8(c.center.az), alt: Math.round(c.center.alt), az: Math.round(c.center.az),
      star: c.star.name, find: `${dir8(c.center.az)}の空、高さ${Math.round(c.center.alt)}度。${c.star.name ? `${c.star.mag < 1.5 ? 'いちばん明るい' : '明るい'}${c.star.name}がめじるし。` : ''}`,
    }));
  const m = Astro.moon(ms);
  const age = moonAgeDays(ms);
  const mp = altAzDeg(m.ra, m.dec, ms, lat, lon);
  const rs = moonRiseSet(date, lat, lon);
  const prec = Astro.precessor(ms);
  const planet = Astro.PLANET_IDS.map((id) => { const p = Astro.planet(id, ms, prec); return { id, name: PLANET_JA[id], mag: p.mag, ...altAzDeg(p.ra, p.dec, ms, lat, lon) }; })
    .filter((p) => p.alt >= MIN_ALT_PLANET).sort((a, b) => a.mag - b.mag)[0] || null;
  return {
    ok: true,
    pref: name,
    date,
    at: `${date} ${HOUR}:00`,
    constellations: south,
    moon: { age: Math.round(age * 10) / 10, phase: PHASE(age), up: mp.alt > 0, dir: dir8(mp.az), alt: Math.round(mp.alt), rise: rs.rise ? hhmm(rs.rise) : null, set: rs.set ? hhmm(rs.set) : null, riseDay: rs.rise ? jstYmd(rs.rise) : null, setDay: rs.set ? jstYmd(rs.set) : null },
    planet: planet ? { id: planet.id, name: planet.name, dir: dir8(planet.az), alt: Math.round(planet.alt), mag: Math.round(planet.mag * 10) / 10 } : null,
    meteor: meteor(date, lat, lon),
    meteorRange: meteorRange(date),
    url: Look.shareUrl(SITE, 'ja', ms, 'Asia/Tokyo', lat, lon),
  };
}

/** 月齢の計算そのもの（テストで国立天文台の朔の表と突き合わせる） */
export const moonAge = moonAgeDays;
export const PREF_NAMES = Prefs.PREFS.map((x) => x.name);
