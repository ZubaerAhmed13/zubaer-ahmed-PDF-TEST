/** Hands the chosen files to DocFlow on the same device. Nothing is sent over the network. */
const area = document.querySelector('[data-drop]'), input = document.querySelector('[data-files]'), status = document.querySelector('[data-status]'), store = 'docflow-page-handoff';
const start = area?.dataset ?? {}, app = () => { location.href = new URL('../../#/tools/' + start.tool, location.href).href; };
const note = count => { try { sessionStorage.setItem(store, JSON.stringify({ tool: start.tool, options: JSON.parse(start.options || '{}'), at: Date.now(), count })); } catch { /* The tool opens without the files. */ } };
/** The files wait in the database of this browser until the app has opened. */
const keep = files => new Promise((resolve, reject) => {
  const opening = indexedDB.open(store, 1); opening.onupgradeneeded = () => opening.result.createObjectStore('files'); opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const base = opening.result, work = base.transaction('files', 'readwrite'), shelf = work.objectStore('files'); shelf.clear(); files.forEach((file, index) => shelf.put(file, index));
    work.oncomplete = () => { base.close(); resolve(); }; work.onerror = work.onabort = () => { base.close(); reject(work.error); };
  };
});
async function take(list) {
  let files = [...list]; if (!files.length) return;
  const accepted = start.accept.split(','), wrong = files.find(file => !accepted.includes('.' + (file.name.split('.').pop() ?? '').toLowerCase()));
  if (wrong) { status.textContent = `“${wrong.name}” does not fit here. Choose ${start.kinds}.`; return; }
  if (!('multiple' in start)) files = files.slice(0, 1);
  status.textContent = '';
  try { await keep(await Promise.all(files.map(async file => ({ name: file.name, type: file.type, at: Date.now(), bytes: await file.arrayBuffer() })))); note(files.length); }
  catch (error) { console.warn('The files could not be passed on.', String(error)); note(files.length); }
  app();
}
if (area && input) {
  input.addEventListener('change', () => { void take(input.files); });
  area.addEventListener('dragover', event => { event.preventDefault(); area.setAttribute('data-over', ''); });
  area.addEventListener('dragleave', () => area.removeAttribute('data-over'));
  area.addEventListener('drop', event => { event.preventDefault(); area.removeAttribute('data-over'); void take(event.dataTransfer?.files ?? []); });
  document.querySelectorAll('[data-start]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); note(0); app(); }));
}
