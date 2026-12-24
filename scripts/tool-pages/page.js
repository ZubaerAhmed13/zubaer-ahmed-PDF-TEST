/** Hands the chosen files to DocFlow on the same device. Nothing is sent over the network. */
const area = document.querySelector('[data-drop]'), input = document.querySelector('[data-files]'), status = document.querySelector('[data-status]'), store = 'docflow-page-handoff';
const start = area?.dataset ?? {}, address = index => new URL('../../page-handoff/' + index, location.href).href, app = () => { location.href = new URL('../../#/tools/' + start.tool, location.href).href; };
const note = (names, lost = false) => { try { sessionStorage.setItem(store, JSON.stringify({ tool: start.tool, options: JSON.parse(start.options || '{}'), at: Date.now(), names, lost })); } catch { /* The tool opens without the files. */ } };
async function take(list) {
  let files = [...list]; if (!files.length) return;
  const accepted = start.accept.split(','), wrong = files.find(file => !accepted.includes('.' + (file.name.split('.').pop() ?? '').toLowerCase()));
  if (wrong) { status.textContent = `“${wrong.name}” does not fit here. Choose ${start.kinds}.`; return; }
  if (!('multiple' in start)) files = files.slice(0, 1);
  status.textContent = '';
  try {
    await caches.delete(store); const cache = await caches.open(store);
    for (const [index, file] of files.entries()) await cache.put(address(index), new Response(await file.arrayBuffer(), { headers: { 'x-docflow-at': String(Date.now()) } }));
    note(files.map(file => ({ name: file.name, type: file.type })));
  } catch (error) { console.warn('The files could not be passed on.', String(error)); note([], true); }
  app();
}
// Files from an earlier visit that never reached the app are deleted.
try { void caches.delete(store).catch(() => undefined); } catch { /* No storage, nothing to delete. */ }
if (area && input) {
  input.addEventListener('change', () => { void take(input.files); });
  area.addEventListener('dragover', event => { event.preventDefault(); area.setAttribute('data-over', ''); });
  area.addEventListener('dragleave', () => area.removeAttribute('data-over'));
  area.addEventListener('drop', event => { event.preventDefault(); area.removeAttribute('data-over'); void take(event.dataTransfer?.files ?? []); });
  document.querySelectorAll('[data-start]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); note([]); app(); }));
}
