// 本体（src/index.mjs は Workers の入口で、これを default で出すだけ）
// yorozu-api: yorozu-craft の計算を JSON で返す API と、同じ計算のリモート MCP サーバー（Cloudflare Workers。yorozu-plans ROADMAP 7.17 の K134）
//   GET  /v1                      計算の一覧
//   GET  /v1/<計算>?<入力>         計算（入れ子は a.b=… 、配列は rows.0.cost=…。true/false は文字で）
//   POST /v1/<計算>  JSON の本文   同じ（入力を URL に載せたくないとき）
//   GET  /v1/kogaku/categories     高額療養費の所得区分の表
//   GET  /v1/shienkin/model        子ども・子育て支援金の国のモデル試算
//   GET  /v1/now                   次の改定（今日より後の最初の施行日。制度の改定カレンダーから。K141）
//   POST /mcp                      MCP（Streamable HTTP、JSON の応答だけ。状態を持たない）
// 決まり: 認証なし・入力を保存しない（console.log もしない。数は Cloudflare のダッシュボードの要求数だけ）・
//   どの返り値にも meta（出典・確認日・免責の文・写した元の commit）を付ける
import { CALCS, DISCLAIMER } from './calcs.mjs';
import SOURCES from '../vendor/SOURCES.json' with { type: 'json' };
import { nextKaitei, todayJst } from './now.mjs';

export const VERSION = '0.1.0';
/** 自分で持つ名前だけを引く（constructor・toString など、Object が元から持つ名前に当てない） */
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const BY_NAME = Object.fromEntries(CALCS.map((c) => [c.name, c]));
const CATEGORIES = BY_NAME.kogaku.extraInput.categories;
const BY_TOOL = Object.fromEntries(CALCS.map((c) => [c.tool, c]));

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, mcp-protocol-version, mcp-session-id',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};
const json = (body, status = 200) => new Response(JSON.stringify(body, null, 2) + '\n', { status, headers: HEADERS });

export function meta(calc, input) {
  const m = calc.meta(input || {});
  return { calc: calc.name, page: calc.page, source: m.source, checked: m.checked, disclaimer: DISCLAIMER.ja, disclaimer_en: DISCLAIMER.en, lib: m.lib, api_version: VERSION };
}

// 配列の添字の上限。大きい添字（rows.4294967294）で長さ 43 億の配列を作ると、字に直す所で返ってこない。受ける件数の上限（いちばん多い欄で 600）より大きいので、丸めた物は検査が断る
const MAX_INDEX = 1000;
// 名前の段の上限（rows.0.cost は 3 段）。今ある欄のいちばん深い段。これより深い名前の欄は無い
const FIELDS = CALCS.flatMap((c) => [c, ...Object.values(c.extraInput || {})].flatMap((x) => x.fields)).map((k) => k.split('.'));
const MAX_DEPTH = Math.max(...FIELDS.map((s) => s.length));
const TOP = new Set(FIELDS.map((s) => s[0]));   // どれかの計算が受ける、いちばん上の名前
// クエリ（a.b=1&rows.0.cost=2）を入れ子のオブジェクトにする。数字は lib の正規化（num など）が読むので文字のまま、true/false だけ真偽にする
export function parseQuery(params) {
  const out = {};
  for (const [k, raw] of params) {
    const v = raw === 'true' ? true : raw === 'false' ? false : raw;
    const path = k.split('.', MAX_DEPTH + 1);
    if (path.includes('__proto__')) continue;
    if (path.length > MAX_DEPTH || !TOP.has(path[0])) { out[k] = v; continue; }   // 入れ子を作らず、名前のまま渡す。検査が「という欄はありません」で断る
    let o = out;
    let replace;   // 今の o を、親の同じ所で置き換える
    path.forEach((seg, i) => {
      const index = /^\d+$/.test(seg);
      if (Array.isArray(o) && !index) { o = { ...o }; replace(o); }   // 配列に入れてよいのは添字だけ。length などの名前が来たら配列でない物にして、検査が断る
      const p = Array.isArray(o) ? Math.min(Number(seg), MAX_INDEX) : seg;
      if (i === path.length - 1) { o[p] = v; return; }
      if (typeof own(o, p) !== 'object' || o[p] === null) o[p] = i === 0 && /^\d+$/.test(path[1]) ? [] : {};   // 配列の欄は rows.0.cost の形だけなので、添字は 2 段目だけ
      const parent = o;
      replace = (x) => { parent[p] = x; };
      o = o[p];
    });
  }
  return out;
}

/**
 * required（MCP の schema と同じ）の欄が入力に無ければ、計算せずに入力の誤りを返す（yorozu-plans 7.70 D343）。
 * 前は 9 本のうち 7 本が、必須の欄が無くても 0 などで計算して 200 を返していた（schema と動きが食い違っていた）
 */
function runCalc(calc, input) {
  const miss = (calc.required || []).find((k) => input == null || input[k] === undefined || input[k] === null || input[k] === '');
  if (miss) return { result: { ok: false, error: miss, message: miss + ' が要ります / ' + miss + ' is required' }, meta: meta(calc, {}) };
  const bad = calc.check(input);
  if (bad) return { result: bad, meta: meta(calc, {}) };   // 確かめを通らない入力は meta にも渡さない（変な形の値で投げる）
  const result = calc.run(input);
  if (hasNonFinite(result, calc.constants)) return { result: { ok: false, error: 'input', message: '入力の数が大きすぎて計算できません。小さい数で送ってください / The numbers are too large to calculate. Send smaller ones' }, meta: meta(calc, input) };
  return { result, meta: meta(calc, input) };
}
/** 結果に有限でない数（JSON では黙って null になる）が在るか。constants は、値の表をそのまま返す欄（上限の無い段を Infinity で持つ）なので見ない */
function hasNonFinite(o, skip = []) {
  if (typeof o === 'number') return !Number.isFinite(o);
  return typeof o === 'object' && o !== null && Object.entries(o).some(([k, v]) => !skip.includes(k) && hasNonFinite(v));
}

function index(base) {
  return {
    title: 'yorozu-craft の計算 API（認証なし・入力を保存しない）',
    version: VERSION,
    docs: 'https://yorozu-craft.com/api/',
    mcp: base + '/mcp',
    disclaimer: DISCLAIMER.ja,
    disclaimer_en: DISCLAIMER.en,
    lib: Object.fromEntries(Object.entries(SOURCES.repos).map(([r, x]) => [r, { repo: x.url, commit: x.commit }])),
    calcs: CALCS.map((c) => ({ name: c.name, url: base + '/v1/' + c.name, mcp_tool: c.tool, title: c.title, description: c.description, params: c.params, required: c.required, page: c.page,
      ...(c.extra ? { extra: Object.keys(c.extra).map((k) => base + '/v1/' + c.name + '/' + k) } : {}) })),
  };
}

/* ---------- MCP（JSON-RPC 2.0。Streamable HTTP の POST に JSON で答える） ---------- */
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export function mcpTools() {
  const tools = CALCS.map((c) => ({
    name: c.tool,
    title: c.title,
    description: c.description.ja + '\n' + c.description.en,
    inputSchema: { type: 'object', properties: Object.fromEntries(Object.entries(c.params).map(([k, v]) => [k, { description: v, ...c.schema[k] }])), required: c.required, additionalProperties: true },
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  }));
  tools.push({
    name: 'list_high_cost_medical_categories', title: '高額療養費の所得区分の表',
    description: '高額療養費の所得区分（cat の id）と、各区分の上限額の式。calc_high_cost_medical_expense の前に呼びます。\nIncome categories (cat ids) and cap formulas for the Japan high-cost medical expense benefit. Call before calc_high_cost_medical_expense.',
    inputSchema: { type: 'object', properties: { period: { description: CATEGORIES.params.period, ...CATEGORIES.schema.period } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  });
  return tools;
}
/** 接続の頭の説明。分野の一覧は計算の定義（CALCS の area）から作り、ここには書かない（Q-2282） */
export function mcpInstructions() {
  return '日本の制度・学校・くらしの計算（' + CALCS.map((c) => c.area?.ja).join('、') + '）。結果の meta に出典・確認日・免責の文があるので、答えに出典と「目安」であることを添えてください。\n'
    + 'Calculators for Japan: ' + CALCS.map((c) => c.area?.en).join(', ') + '. Each result carries meta.source, meta.checked and a disclaimer; cite them and say the result is an estimate.';
}
function callTool(name, args) {
  // schema の欄の名前は「spouse.has」「rows.0.cost」の形なので、MCP の client はその名前のまま平らに送ってくる。
  // GET の ?a.b= と同じく入れ子に直してから計算に渡す（直さないと配偶者・明細などの欄が黙って無視されていた: 2026-10-16）。入れ子で送られたものはそのまま
  args = args && typeof args === 'object' && !Array.isArray(args) ? parseQuery(Object.entries(structuredClone(args))) : {};
  if (name === 'list_high_cost_medical_categories') {
    return { result: CATEGORIES.check(args) || BY_NAME.kogaku.extra.categories(args), meta: meta(BY_NAME.kogaku, args) };
  }
  const c = typeof name === 'string' ? own(BY_TOOL, name) : null;
  if (!c) return null;
  return runCalc(c, args);
}
export function mcp(msg) {
  const rpc = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  // 本文が null・数値などのとき msg.id を読むと TypeError になり 500 が返っていた（10-19 の Workers の点検 #5）。msg?.id で -32600 を返す
  const okId = msg?.id === null || typeof msg?.id === 'string' || Number.isFinite(msg?.id);
  const err = (code, message) => ({ jsonrpc: '2.0', id: okId ? msg.id : null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(-32600, 'Invalid Request');
  if (msg.id === undefined) return null;   // 通知（notifications/initialized など）には答えない
  if (!okId) return err(-32600, 'Invalid Request: id must be a string, a number or null');
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params && msg.params.protocolVersion;
      return rpc({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'yorozu-craft', title: 'yorozu-craft 制度の計算', version: VERSION },
        instructions: mcpInstructions(),
      });
    }
    case 'ping': return rpc({});
    case 'tools/list': return rpc({ tools: mcpTools() });
    case 'tools/call': {
      const p = msg.params || {};
      let out;
      try { out = callTool(p.name, p.arguments); } catch (e) { return rpc({ content: [{ type: 'text', text: '計算できませんでした / Calculation failed' }], isError: true }); }
      if (!out) return err(-32602, 'Unknown tool: ' + (typeof p.name === 'string' ? p.name : typeof p.name));
      const isError = out.result?.ok === false;   // HTTP が 400 になる時と同じ（必須の欄が無い・欄の形が違う・計算の側が断る）。どの欄の何がだめかは result に入っている
      return rpc({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, ...(isError ? { isError } : {}) });
    }
    default: return err(-32601, 'Method not found');
  }
}

const MAX_BATCH = 20;   // MCP の一括の件数の上限（64 KB の束で返りが 96 MB になった）
const MAX_BODY = 65536;
const TOO_LARGE = new Error('too large');
/**
 * 本文を読みながら MAX_BODY バイトで止める（QUEUE Q-038）。content-length の無い（chunked）本文も素通りしない。
 * 超えたら TOO_LARGE を投げる（呼び出し側で 413）。読めない JSON は SyntaxError（400）
 */
async function readBody(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) throw TOO_LARGE;
  let text = '';
  if (request.body) {
    const reader = request.body.getReader();
    const chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_BODY) { try { await reader.cancel(); } catch { /* 止めるだけ */ } throw TOO_LARGE; }
      chunks.push(value);
    }
    const buf = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.byteLength; }
    text = new TextDecoder().decode(buf);
  }
  return text ? JSON.parse(text) : {};
}

export const handler = {
  /** 入口。どこで投げても CORS つきの JSON で返す（中身は出さない） */
  async fetch(request) {
    try { return await route(request); } catch { return json({ error: 'サーバーの内部の誤り / internal error' }, 500); }
  },
};

async function route(request) {
  const url = new URL(request.url);
  const base = url.origin;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });

  if (path === '/mcp') {
    if (request.method !== 'POST') return json({ error: 'POST で JSON-RPC を送ってください（SSE の GET はありません） / Use POST' }, 405);
    let body;
    try { body = await readBody(request); } catch (e) { return e === TOO_LARGE ? json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } }, 413) : json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    if (Array.isArray(body)) {
      if (body.length > MAX_BATCH) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `一括で送れるのは ${MAX_BATCH} 件までです / Invalid Request: up to ${MAX_BATCH} messages per batch` } });
      const out = body.map(mcp).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202, headers: HEADERS });
    }
    const out = mcp(body);
    return out ? json(out) : new Response(null, { status: 202, headers: HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'GET か POST / GET or POST' }, 405);
  if (path === '/' || path === '/v1') return json(index(base));
  // 次の改定（K141）。?date=YYYY-MM-DD はテストと確かめ用（無ければ日本時間の今日）。トップが毎回読むので 1 時間だけ端に置いてよい
  if (path === '/v1/now') {
    const d = url.searchParams.get('date');
    const today = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayJst();
    return new Response(JSON.stringify(nextKaitei(today), null, 2) + '\n', { headers: { ...HEADERS, 'cache-control': d ? 'no-store' : 'public, max-age=3600' } });
  }
  const m = /^\/v1\/([a-z-]+)(?:\/([a-z]+))?$/.exec(path);
  const calc = m && own(BY_NAME, m[1]);
  if (!calc) return json({ error: 'not found', calcs: base + '/v1' }, 404);
  let input;
  try { input = request.method === 'POST' ? await readBody(request) : parseQuery(url.searchParams); } catch (e) { return e === TOO_LARGE ? json({ error: '本文が大きすぎる（64 KB まで） / body too large (64 KB max)' }, 413) : json({ error: 'JSON の本文が読めない / invalid JSON body' }, 400); }
  if (m[2]) {
    const fn = own(calc.extra, m[2]);
    if (!fn) return json({ error: 'not found' }, 404);
    // 本体の計算（runCalc）と同じく、投げたら 400 の JSON（10-19 の Workers の点検 #6。前は 500 で JSON でも CORS 付きでもなかった）
    try {
      const bad = calc.extraInput[m[2]].check(input);
      if (bad) return json({ result: bad, meta: meta(calc, {}) }, 400);
      return json({ result: fn(input), meta: meta(calc, input) });
    } catch { return json({ error: '計算できませんでした / calculation failed', meta: meta(calc, {}) }, 400); }
  }
  let out;
  try { out = runCalc(calc, input); } catch { return json({ error: '計算できませんでした / calculation failed', meta: meta(calc, {}) }, 400); }   // 確かめの途中で投げる値（深い入れ子など）も在るので、meta に入力を渡さない
  // 入力の誤り（run が { ok: false, error: 欄の名前 } を返した）は 400。中身は 200 のときと同じ形（yorozu-plans ROADMAP 7.69.1）
  return json(out, out.result && out.result.ok === false ? 400 : 200);
}
