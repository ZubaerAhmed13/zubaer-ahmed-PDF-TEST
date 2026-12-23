/** Keeps chosen Office files over the one reload that isolates the page after the first visit. They are deleted as soon as they are read. */
const store = 'docflow-office-handoff', address = (index: number): string => new URL('office-handoff/' + index, document.baseURI).href;
export interface OfficeHandoff { tool: string; files: File[] }
const waitForWorker = async (): Promise<boolean> => {
  if (!('serviceWorker' in navigator)) return false;
  const ready = await Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise<false>(resolve => { setTimeout(() => resolve(false), 20_000); })]);
  if (!ready) return false;
  for (let i = 0; i < 40 && !navigator.serviceWorker.controller; i++) await new Promise(resolve => { setTimeout(resolve, 100); });
  return navigator.serviceWorker.controller !== null;
};
/** Stores the files and reloads. Returns false when this browser cannot isolate the page. */
export async function reloadForOffice(tool: string, files: readonly File[]): Promise<boolean> {
  try {
    if (sessionStorage.getItem('docflow-office-reload') === '1') { sessionStorage.removeItem('docflow-office-reload'); return false; }
    if (!await waitForWorker()) return false;
    await caches.delete(store); const cache = await caches.open(store);
    await cache.put(address(0), new Response(JSON.stringify({ tool, at: Date.now(), names: files.map(file => ({ name: file.name, type: file.type })) })));
    for (const [index, file] of files.entries()) await cache.put(address(index + 1), new Response(file));
    sessionStorage.setItem('docflow-office-reload', '1'); location.reload(); return true;
  } catch { return false; }
}
export async function takeOfficeHandoff(): Promise<OfficeHandoff | null> {
  try {
    if (!await caches.has(store)) return null;
    const cache = await caches.open(store), note = await (await cache.match(address(0)))?.json() as { tool: string; at: number; names: { name: string; type: string }[] } | undefined;
    const files = note && Date.now() - note.at < 120_000 && sessionStorage.getItem('docflow-office-reload') === '1' ? await Promise.all(note.names.map(async ({ name, type }, index) => new File([await (await cache.match(address(index + 1)))!.blob()], name, { type }))) : null;
    await caches.delete(store); return note && files ? { tool: note.tool, files } : null;
  } catch { return null; }
}
export const officeReloadDone = (): void => { try { sessionStorage.removeItem('docflow-office-reload'); } catch { /* Storage is not available. */ } };
/** True when the page came back in the middle of a conversion, as phones do when the memory runs out. */
export function stoppedWhileConverting(): boolean { try { const stopped = sessionStorage.getItem('docflow-office-running') === '1'; sessionStorage.removeItem('docflow-office-running'); return stopped; } catch { return false; } }
