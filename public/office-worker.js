/* Runs LibreOffice in the browser. It is a classic worker, because the engine starts its threads from a classic script. */
'use strict';
let engine = null, heap = null, kit = 0, count = 0;
const say = (type, values, transfer) => self.postMessage({ type, ...values }, transfer || []);
function text(value) { const bytes = new TextEncoder().encode(value + '\0'), at = engine._malloc(bytes.length); new Uint8Array(heap.buffer).set(bytes, at); return at; }
function withText(values, use) { const list = values.map(text); try { return use(...list); } finally { list.forEach(at => engine._free(at)); } }
function lastError() { try { const at = engine._lok_getError(kit); return at ? engine.UTF8ToString(at) : ''; } catch { return ''; } }

/** Downloads one packed part of the engine and reports how much has arrived. */
async function part(base, item, seen) {
  const response = await fetch(base + item.path + '?v=' + item.version); if (!response.ok || !response.body) throw Error('OFFICE_DOWNLOAD');
  const meter = new TransformStream({ transform(chunk, controller) { seen(chunk.byteLength); controller.enqueue(chunk); } });
  return response.body.pipeThrough(meter).pipeThrough(new DecompressionStream('gzip'));
}
function memory(pages) {
  // Phones often refuse the largest range, although a document needs far less.
  for (const maximum of [65536, 32768, 24576, 16384]) try { return new WebAssembly.Memory({ initial: pages, maximum, shared: true }); } catch { /* A smaller range follows. */ }
  throw Error('OFFICE_MEMORY');
}
async function start({ base, fonts }) {
  const plan = await (await fetch(base + 'engine.json', { cache: 'no-cache' })).json(), total = plan.code.bytes + plan.files.bytes; let done = 0;
  const seen = bytes => { done += bytes; say('progress', { step: 'download', done, total }); };
  const [module, files] = await Promise.all([
    part(base, { ...plan.code, version: plan.stamp }, seen).then(stream => WebAssembly.compileStreaming(new Response(stream, { headers: { 'Content-Type': 'application/wasm' } }))),
    part(base, { ...plan.files, version: plan.stamp }, seen).then(stream => new Response(stream).arrayBuffer())
  ]);
  if (files.byteLength !== plan.files.size) throw Error('OFFICE_DOWNLOAD');
  say('progress', { step: 'start' });
  heap = memory(plan.pages);
  await new Promise((resolve, reject) => {
    self.Module = {
      mainScriptUrlOrBlob: base + 'engine.js?v=' + plan.stamp, locateFile: path => base + path, wasmMemory: heap,
      getPreloadedPackage: () => files,
      instantiateWasm: (imports, ready) => { WebAssembly.instantiate(module, imports).then(instance => ready(instance, module), reject); return {}; },
      preRun: [() => { self.Module.ENV.SAL_LOG = '-INFO-WARN'; self.Module.ENV.MAX_CONCURRENCY = '2'; }],
      print: () => {}, printErr: () => {}, onRuntimeInitialized: resolve, onAbort: reason => { say('crash', { message: String(reason) }); reject(Error('OFFICE_START')); }
    };
    importScripts(base + 'engine.js?v=' + plan.stamp);
  });
  engine = self.Module;
  for (const path of ['/tmp', '/tmp/work']) try { engine.FS.mkdir(path); } catch { /* It exists. */ }
  // Fonts are read when LibreOffice starts.
  for (const font of fonts) engine.FS.writeFile('/instdir/share/fonts/truetype/' + font.name, new Uint8Array(font.data));
  kit = withText(['/instdir/program'], path => engine._libreofficekit_hook(path)); if (!kit) throw Error('OFFICE_START');
  engine._lok_enableSyncEvents?.();
  // A helper thread still prepares LibreOffice and needs this thread for every file it reads. A document that opens too early would have to wait for it.
  for (let last = -1, calm = 0, turn = 0; calm < 6 && turn < 400; turn++) { await new Promise(resolve => { setTimeout(resolve, 25); }); calm = engine.requests === last ? calm + 1 : 0; last = engine.requests; }
}
function save(doc, path, format, options) { return withText(['file://' + path, format, options], (url, kind, filter) => engine._lok_documentSaveAs(doc, url, kind, filter)); }
function convert({ data, extension, format, filter }) {
  const name = '/tmp/work/' + ++count, input = name + '.' + extension, output = name + '-out.' + format; let doc = 0;
  engine.FS.writeFile(input, new Uint8Array(data));
  try {
    say('progress', { step: 'open' });
    doc = withText(['file://' + input], path => engine._lok_documentLoad(kit, path)); if (!doc) throw Error('OFFICE_OPEN ' + lastError());
    const type = engine._lok_documentGetDocumentType(doc), pages = engine._lok_documentGetParts(doc);
    say('progress', { step: 'write' });
    if (!save(doc, output, format, filter || '')) throw Error('OFFICE_WRITE ' + lastError());
    const result = engine.FS.readFile(output), buffer = result.slice().buffer; if (!buffer.byteLength) throw Error('OFFICE_WRITE');
    return { buffer, type, pages };
  } finally {
    if (doc) try { engine._lok_documentDestroy(doc); } catch { /* The worker is replaced after an error. */ }
    for (const path of [input, output]) try { engine.FS.unlink(path); } catch { /* It was not written. */ }
  }
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') { await start(data); say('ready', { id: data.id }); }
    else { const { buffer, type, pages } = convert(data); say('done', { id: data.id, buffer, kind: type, parts: pages }, [buffer]); }
  } catch (error) { say('error', { id: data.id, message: error && error.message ? error.message : String(error) }); }
};
