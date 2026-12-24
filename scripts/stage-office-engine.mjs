import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Prepares LibreOffice (WebAssembly) for the website: only the needed files, more threads, a table of matching fonts, compressed. */
const root = resolve('.'), source = join(root, 'node_modules', '@matbee', 'libreoffice-converter'), output = join(root, 'public', 'office');
const replaceOnce = (text, from, to, what) => { const at = text.indexOf(from); if (at < 0 || text.indexOf(from, at + 1) >= 0) throw Error('The office engine changed: ' + what); return text.slice(0, at) + to + text.slice(at + from.length); };

const script = await readFile(join(source, 'wasm', 'soffice.js'), 'utf8'), data = await readFile(join(source, 'wasm', 'soffice.data')), wasm = await readFile(join(source, 'wasm', 'soffice.wasm'));
const stamp = createHash('sha256').update(script).update(await readFile(join(root, 'scripts', 'stage-office-engine.mjs'))).update(await readFile(join(root, 'src', 'pdf', 'office-asian-fonts.json'))).digest('hex').slice(0, 16);
if (await readFile(join(output, 'stamp.txt'), 'utf8').catch(() => '') === stamp) { console.log('The office engine is already staged.'); process.exit(0); }
await rm(output, { force: true, recursive: true }); await mkdir(output, { recursive: true });

// Fonts that repeat others, pictures of the program window and samples are not needed for conversion.
// DejaVu Sans Mono is left out because LibreOffice reads it in thousands of tiny steps, which can hold up the first document for a minute.
const unneeded = /\/(LinLibertine|LinBiolinum|NotoSans-|NotoSerif-|DejaVuSansMono|DejaVuSansCondensed|DejaVuSerifCondensed|DejaVuMathTeXGyre|DejaVuSans-ExtraLight|GenBas|GenBkBas|DavidCLM|FrankRuehlCLM|FrankRuhlHofshi|MiriamCLM|MiriamLibre|MiriamMonoCLM|NachlieliCLM|DavidLibre|AmiriQuran|ReemKufi|NotoSansLisu|NotoKufiArabic)[^/]*$|^\/android\/|images_[a-z]+\.zip$|\/intro[^/]*\.png$|\/program\/shell\//;
const list = [...script.matchAll(/\{filename:"([^"]+)",start:(\d+),end:(\d+)\}/g)]; if (list.length < 1500) throw Error('The office engine changed: file list.');
const parts = [], entries = [], swaps = []; let at = 0;
const add = (filename, bytes) => { entries.push(`{filename:${JSON.stringify(filename)},start:${at},end:${at + bytes.length}}`); parts.push(bytes); at += bytes.length; };
/** fontconfig ignores capitals, but not spaces. */
const written = Object.fromEntries(['Aptos Light', 'Aptos SemiBold', 'Aptos Display', 'Aptos Display SemiBold', 'Aptos Narrow', 'Segoe UI', 'Segoe UI Light', 'Segoe UI Semibold', 'Segoe UI Semilight', 'Book Antiqua', 'Palatino Linotype', 'Century Gothic', 'Century Schoolbook', 'Bookman Old Style', 'Comic Sans MS', 'Trebuchet MS', 'Gill Sans MT', 'Gill Sans', 'Lucida Sans Unicode', 'Lucida Grande', 'Lucida Sans', 'Calibri Light', 'Helvetica Neue', 'HelveticaNeueLT Std', 'Arial MT', 'Arial Bold', 'Arial Unicode MS', 'Microsoft Sans Serif', 'MS Sans Serif', 'Myriad Pro', 'CG Times', 'Times New Roman Bold', 'Times New Roman PSMT', 'Baskerville Old Face', 'Bell MT'].map(name => [name.toLowerCase().replace(/ /g, ''), name]));
/** Fonts of Office that have a free counterpart with the same letter widths. */
function substitutes(text) {
  const sans = 'Normal,SansSerif', serif = 'Normal,Serif', pairs = [];
  for (const [family, names, kind, then] of [['aptos', 'aptos aptoslight aptossemibold', sans, 'carlito'], ['aptosdisplay', 'aptosdisplay aptosdisplaysemibold', sans, 'carlito'], ['verdana', 'verdana', sans, 'dejavusans'], ['tahoma', 'tahoma', sans, 'liberationsans'], ['segoe', 'segoeui segoeuilight segoeuisemibold segoeuisemilight', sans, 'liberationsans'],
    ['georgia', 'georgia', serif, 'liberationserif'], ['garamond', 'garamond', serif, 'liberationserif'], ['antiqua', 'bookantiqua', serif, 'liberationserif'], ['palatino', 'palatinolinotype palatino', serif, 'liberationserif'], ['gothic', 'centurygothic', sans, 'liberationsans'], ['schoolbook', 'centuryschoolbook newcenturyschlbk century', serif, 'liberationserif'], ['bookman', 'bookmanoldstyle', serif, 'liberationserif'],
    ['comic', 'comicsansms', sans, 'liberationsans'], ['trebuchet', 'trebuchetms', sans, 'liberationsans'], ['candara', 'candara', sans, 'carlito'], ['corbel', 'corbel', sans, 'carlito'], ['constantia', 'constantia', serif, 'caladea'], ['gill', 'gillsansmt gillsans', sans, 'carlito'], ['lucida', 'lucidasansunicode lucidagrande lucidasans', sans, 'dejavusans'], ['consolas', 'consolas', 'Fixed,SansSerif', 'liberationmono'], ['aptosnarrow', 'aptosnarrow', sans, 'liberationsansnarrow']])
    for (const name of names.split(' ')) pairs.push([name, 'docflowfit' + family + ';' + then + ';', kind]);
  for (const name of ['helveticaneue', 'helveticaneueltstd', 'helveticalt', 'arialmt', 'arialbold', 'arialunicodems', 'microsoftsansserif', 'mssansserif', 'univers', 'myriadpro']) pairs.push([name, 'liberationsans;', sans]);
  for (const name of ['timeslt', 'cgtimes', 'timesroman', 'times', 'timesnewromanbold', 'timesnewromanpsmt', 'baskervilleoldface', 'bellmt', 'perpetua']) pairs.push([name, 'liberationserif;', serif]);
  pairs.push(['calibrilight', 'carlito;', sans]);
  for (const [name, list] of pairs) swaps.push([written[name] ?? name, list.split(';')[0]]);
  for (const [name, list, kind] of pairs) {
    const node = `<node oor:name="${name}" oor:op="replace"><prop oor:name="SubstFonts"><value>`, found = text.indexOf(node);
    if (found >= 0) { if (!text.startsWith(list.split(';')[0], found + node.length)) text = text.slice(0, found + node.length) + list + (list.endsWith(';') ? '' : ';') + text.slice(found + node.length); continue; }
    const anchor = text.indexOf('<node oor:name="calibri" oor:op="replace">'); if (anchor < 0) throw Error('The office engine changed: font table.');
    text = text.slice(0, anchor) + node + list.replace(/;$/, '') + `</value></prop><prop oor:name="FontType"><value>${kind}</value></prop></node>` + text.slice(anchor);
  }
  return text;
}
for (const [, filename, start, end] of list) {
  if (unneeded.test(filename)) continue;
  let bytes = data.subarray(Number(start), Number(end));
  if (filename.endsWith('/registry/main.xcd')) bytes = Buffer.from(substitutes(bytes.toString('utf8')));
  add(filename, bytes);
}

// The same table for fontconfig, which LibreOffice asks first.
swaps.push(['DejaVu Sans Mono', 'liberationmono']);
const asian = JSON.parse(await readFile(join(root, 'src', 'pdf', 'office-asian-fonts.json'), 'utf8')); for (const [kind, { names }] of Object.entries(asian)) for (const name of names) swaps.push([name, 'docflowfit' + kind]);
const spelled = { docflowfitaptosdisplay: 'DocFlow Fit Aptos Display', liberationsans: 'Liberation Sans', liberationserif: 'Liberation Serif', liberationmono: 'Liberation Mono', carlito: 'Carlito', docflowfitaptosnarrow: 'Liberation Sans Narrow' };
const rule = ([from, to]) => { const name = spelled[to] ?? 'DocFlow Fit ' + to.replace('docflowfit', '').replace(/^./, letter => letter.toUpperCase()); return `<match target="pattern"><test name="family" compare="eq"><string>${from}</string></test><edit name="family" mode="append" binding="same"><string>${name}</string></edit></match>`; };
add('/instdir/share/fontconfig/conf.d/20-docflow.conf', Buffer.from(`<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n<fontconfig>\n${swaps.map(rule).join('\n')}\n${[['sans-serif', 'Liberation Sans'], ['serif', 'Liberation Serif'], ['monospace', 'Liberation Mono']].map(([from, to]) => `<alias binding="strong"><family>${from}</family><prefer><family>${to}</family></prefer></alias>`).join('\n')}\n<alias binding="weak"><family>sans-serif</family><accept><family>Droid Sans Fallback</family><family>NanumGothic</family></accept></alias>\n</fontconfig>\n`));

// LibreOffice waits for helper threads while it blocks the thread that would start them, so enough must exist from the beginning.
let engine = replaceOnce(script, 'var pthreadPoolSize=4;', 'var pthreadPoolSize=16;', 'thread pool');
// WebKit can miss the call that wakes a thread waiting with Atomics.waitAsync, until something else happens in that thread. A small timer makes sure of it.
// The same defect and remedy: https://github.com/Automattic/kandelo/pull/1955
engine = replaceOnce(engine, 'ENVIRONMENT_IS_PTHREAD=ENVIRONMENT_IS_WORKER&&self.name?.startsWith("em-pthread");', 'ENVIRONMENT_IS_PTHREAD=ENVIRONMENT_IS_WORKER&&self.name?.startsWith("em-pthread");if(ENVIRONMENT_IS_PTHREAD&&/AppleWebKit/.test(navigator.userAgent)&&!/Chrome\\//.test(navigator.userAgent))setInterval(()=>{},10);', 'thread wake-up');
// The worker sees with this number when the helper threads have finished their work.
engine = replaceOnce(engine, 'function __emscripten_receive_on_main_thread_js(funcIndex,emAsmAddr,callingThread,numCallArgs,args){', 'function __emscripten_receive_on_main_thread_js(funcIndex,emAsmAddr,callingThread,numCallArgs,args){Module.requests=(Module.requests||0)+1;', 'requests');
const first = engine.indexOf('loadPackage({files:['), last = engine.indexOf('}],remote_package_size:', first), tail = engine.indexOf('}', last + 24); if (first < 0 || last < 0) throw Error('The office engine changed: package.');
engine = engine.slice(0, first) + `loadPackage({files:[${entries.join(',')}],remote_package_size:${at}` + engine.slice(tail);
// Start with 256 MB instead of 1 GB. More is added when a document needs it.
const memory = Buffer.from([0x02, 0x03, 0x80, 0x80, 0x01, 0x80, 0x80, 0x04]), place = wasm.indexOf(memory); if (place < 0 || place > 400000) throw Error('The office engine changed: memory.');
const patched = Buffer.from(wasm); patched[place + 3] = 0xa0; patched[place + 4] = 0x00;
// While the main thread waits, it looks once per millisecond for requests of other threads, which send tens of thousands of them. Now it looks 20 times as often.
const slice = Buffer.from('44000000000000f03f44000000000000594020021b2107', 'hex'), wait = patched.indexOf(slice); if (wait < 0 || patched.indexOf(slice, wait + 1) >= 0) throw Error('The office engine changed: waiting.');
patched.writeDoubleLE(0.05, wait + 1);

const write = async (name, bytes) => { const packed = gzipSync(bytes, { level: 9 }); await writeFile(join(output, name), packed); return { path: name, bytes: packed.length, size: bytes.length }; };
// Names without .gz: some hosts would otherwise unpack the files on the way.
const [code, files] = [await write('engine.wasm.bin', patched), await write('engine.data.bin', Buffer.concat(parts))];
await writeFile(join(output, 'engine.js'), engine);
await writeFile(join(output, 'engine.json'), JSON.stringify({ stamp, pages: 4096, code, files }));
await writeFile(join(output, 'stamp.txt'), stamp);
console.log(`Staged the office engine: ${((code.bytes + files.bytes) / 1048576).toFixed(1)} MB to download, ${entries.length} files, ${(await stat(join(output, 'engine.js'))).size} bytes of script.`);
