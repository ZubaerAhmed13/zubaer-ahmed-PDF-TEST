import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else files.push(absolute);
  }
  return files;
}

const allFiles = await walk(DIST);
const cacheable = allFiles
  .map((absolute) => relative(DIST, absolute).split(sep).join('/'))
  .filter((path) => path !== 'sw.js' && path !== 'offline-manifest.json' && !path.endsWith('.map') && !path.startsWith('ocr/') && !path.startsWith('office/') && !path.startsWith('office-fonts/')
    // The HEIC reader is large and only stored when somebody opens such a picture.
    && !path.startsWith('assets/libheif-bundle')
    // Pages about the tools are read online; the app itself needs none of them.
    && !path.startsWith('tools/') && !path.startsWith('guides/') && path !== 'sitemap.xml' && path !== 'robots.txt')
  .sort();

const hash = createHash('sha256');
for (const path of cacheable) {
  hash.update(path);
  hash.update(await readFile(join(DIST, path)));
}
const version = hash.digest('hex').slice(0, 16);
const ocrPaths = allFiles.map(absolute => relative(DIST, absolute).split(sep).join('/'))
  .filter(path => path.startsWith('ocr/') && /(?:worker\.min\.js|lstm\.wasm(?:\.js)?|traineddata)$/.test(path)).sort();
async function asset(path) {
  const data = await readFile(join(DIST, path));
  return { path: './' + path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}
const coreAssets = await Promise.all(cacheable.map(asset));
const ocrAssets = await Promise.all(ocrPaths.map(asset));
const ocrVersion = createHash('sha256').update(JSON.stringify(ocrAssets)).digest('hex').slice(0, 16);
const ocrCache = 'docflow-ocr-' + ocrVersion;
// The Office converter is large, so it is only stored when somebody uses it.
const officeStamp = JSON.parse(await readFile(join(DIST, 'office', 'engine.json'), 'utf8')).stamp;
const officeFonts = createHash('sha256'); for (const path of allFiles.map(absolute => relative(DIST, absolute).split(sep).join('/')).filter(path => path.startsWith('office-fonts/')).sort()) officeFonts.update(path).update(await readFile(join(DIST, path)));
const officeCache = 'docflow-office-' + officeStamp + '-' + officeFonts.digest('hex').slice(0, 8);
const manifest = {
  version, coreCache: 'docflow-static-' + version, ocrCache,
  groups: {
    core: coreAssets,
    eng: ocrAssets.filter(a => !a.path.includes('/lang/') || a.path.endsWith('/eng.traineddata')),
    deu: ocrAssets.filter(a => !a.path.includes('/lang/') || a.path.endsWith('/deu.traineddata'))
  }
};
await writeFile(join(DIST, 'offline-manifest.json'), JSON.stringify(manifest));
const precache = ['./', ...cacheable.map((path) => `./${path}`), './offline-manifest.json'];

const source = `const CACHE_NAME = 'docflow-static-${version}';
const OCR_CACHE = '${ocrCache}';
const OFFICE_CACHE = '${officeCache}';
const PRECACHE = ${JSON.stringify(precache)};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const requests = PRECACHE.map((path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' }));
    await cache.addAll(requests);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('docflow-static-')).slice(0, -2).filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('docflow-office-') && key !== OFFICE_CACHE).map((key) => caches.delete(key)))),
    self.clients.claim()
  ]));
});

async function clientIsSafe(client) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); resolve(false); }, 2000);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data?.safe === true);
    };
    try { client.postMessage({ type: 'DOCFLOW_QUERY_WORK' }, [channel.port2]); }
    catch { clearTimeout(timer); channel.port1.close(); resolve(false); }
  });
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'SKIP_WAITING') return;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const scope = new URL(self.registration.scope);
    const appClients = clients.filter(client => {
      const url = new URL(client.url);
      return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
    });
    const approvals = await Promise.all(appClients.map(clientIsSafe));
    if (approvals.every(Boolean)) {
      event.source?.postMessage({ type: 'DOCFLOW_UPDATE_ACCEPTED' });
      await self.skipWaiting();
    }
    else event.source?.postMessage({ type: 'DOCFLOW_UPDATE_BLOCKED' });
  })());
});

async function matchStatic(request) {
  try {
    const current = await caches.open(CACHE_NAME);
    return (await current.match(request, { ignoreVary: true })) || await caches.match(request, { ignoreVary: true });
  } catch { return undefined; }
}

// The Office converter shares memory between threads. Browsers allow that only for isolated pages and their workers.
function isolated(response) {
  if (!response || !response.ok || response.type === 'opaqueredirect') return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin'); headers.set('Cross-Origin-Embedder-Policy', 'require-corp'); headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
async function office(event) {
  const cache = await caches.open(OFFICE_CACHE).catch(() => null), cached = await cache?.match(event.request, { ignoreVary: true }).catch(() => undefined);
  if (cached) return cached;
  const response = await fetch(event.request);
  // The page reads the file while a copy is stored, so the progress stays visible.
  if (response.ok && cache) event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Setup validates exact bytes before publishing to a cache. Do not pre-cache its unverified response.
  if (request.headers?.get('X-DocFlow-Prepare') === '1') {
    event.respondWith(fetch(request));
    return;
  }

  // The pages about the tools have their own addresses. Everything else is the app.
  if (url.pathname.startsWith(new URL('./tools/', self.registration.scope).pathname) || url.pathname.startsWith(new URL('./guides/', self.registration.scope).pathname)) {
    event.respondWith(fetch(request).catch(async () => request.mode === 'navigate' ? (await matchStatic(new URL('./', self.registration.scope))) || Response.error() : Response.error()));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      // Keep the running release shell until the guarded update activates.
      const installed = await matchStatic(new URL('./', self.registration.scope));
      if (installed) return isolated(installed);
      try {
        const response = await fetch(request);
        if (response.ok) {
          try {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone());
          } catch { /* Cache eviction/quota is non-fatal online. */ }
        }
        return isolated(response);
      } catch {
        return isolated((await matchStatic(request)) || (await matchStatic(new URL('./', self.registration.scope))) || (await matchStatic(new URL('./index.html', self.registration.scope))) || Response.error());
      }
    })());
    return;
  }

  const worker = request.destination === 'worker' || request.destination === 'sharedworker', scope = new URL(self.registration.scope).pathname;
  if (url.pathname.startsWith(scope + 'office/') && !url.pathname.endsWith('/engine.json') || url.pathname.startsWith(scope + 'office-fonts/')) {
    event.respondWith(office(event).then(response => worker ? isolated(response) : response));
    return;
  }

  event.respondWith((async () => {
    const isOcr = url.pathname.startsWith(new URL('./ocr/', self.registration.scope).pathname);
    const cache = await caches.open(isOcr ? OCR_CACHE : CACHE_NAME).catch(() => null);
    const cached = isOcr ? await cache?.match(request, { ignoreVary: true }).catch(() => undefined) : await matchStatic(request);
    if (cached && request.cache !== 'reload') return worker ? isolated(cached) : cached;
    const response = await fetch(request);
    if (response.ok) {
      // A quota error must never turn a successful fetch into a broken tool.
      try { await cache?.put(request, response.clone()); } catch { /* Readiness reports missing assets. */ }
    }
    return worker ? isolated(response) : response;
  })());
});
`;

await writeFile(join(DIST, 'sw.js'), source, 'utf8');
console.log(`Generated dist/sw.js with ${precache.length} precached URLs (${version}).`);
