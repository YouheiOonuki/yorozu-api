// 試験が外へ要求を出さない守り（yorozu-plans Q-1639・D1352 の (7)、D1372・Q-1660）。package.json の test が node --import でこれを先に読む。
// 正本は youheioonuki.github.io の tools/common/no-net.mjs。各 repo の tests/ か test/ に、tools/sync-common.mjs がまるごと配る（ここは手で直さない）。
// globalThis.fetch の既定を「宛先を字に出して投げる」にする。外を相手にする試験は、その試験の中で fetch を差し替える（この上に乗る）。
// 手元の口（loopback: localhost・127.0.0.1・[::1]。ポートは問わない）への要求だけは元の fetch へ渡す。ほかの宛先を通すときは、ここに名指しで書く。守るのは fetch だけ
const realFetch = globalThis.fetch;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
globalThis.fetch = async function noNet(input, init) {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  let host = null;
  try { host = new URL(url).hostname; } catch { /* 字が URL でなければ外として投げる */ }
  if (LOOPBACK.has(host)) return realFetch(input, init);
  const method = (init && init.method) || (input && input.method) || 'GET';
  throw new Error(`試験から外への fetch は止める（no-net.mjs）: ${method} ${url}`);
};
