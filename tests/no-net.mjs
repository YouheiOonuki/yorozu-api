// 試験が外へ要求を出さない守り（Q-1639、D1352 の (7)）。package.json の test が node --import でこれを先に読む。
// globalThis.fetch の既定を「宛先を字に出して投げる」にする。外を相手にする試験は、その試験の中で fetch を差し替える（この上に乗る）。
// 手元の口も通さない。通す宛先を足すときは、ここに名指しで書く
globalThis.fetch = async function noNet(input, init) {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  const method = (init && init.method) || (input && input.method) || 'GET';
  throw new Error(`試験から外への fetch は止める（no-net.mjs）: ${method} ${url}`);
};
