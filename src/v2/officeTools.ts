import { addOwnFont, canReadLocalFonts, expectFiles, fontFamilyOf, officeDefaults, officeReady, officeToPdf, ownFonts, removeOwnFonts, useLocalFonts, type OfficeOptions } from '../pdf/officeEngine';
import { isOffice } from '../pdf/officeFormats';
import { reloadForOffice } from './officeHandoff';

const unsupported = 'This browser cannot convert Office files. Use a current version of Chrome, Edge, Firefox or Safari, and not a private window.';
/** Prepares the page for the converter. The very first time, the page has to reload once. */
export async function prepareOfficePage(tool: string, files: readonly File[]): Promise<'ready' | 'reloading' | string> {
  if (officeReady()) return 'ready';
  return await reloadForOffice(tool, files) ? 'reloading' : unsupported;
}
export function officeOptions(values: Record<string, unknown>): OfficeOptions {
  return { fit: values.fit === 'width' || values.fit === 'page' ? values.fit : 'file', changes: values.changes === 'final' ? 'final' : 'show', archive: values.archive === true, notes: values.notes === true, comments: values.comments === true };
}
export const missingText = (names: readonly string[]): string => (names.length ? `${names.length === 1 ? 'The font' : 'The fonts'} ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''} ${names.length === 1 ? 'is' : 'are'} not available here, so a similar font was used and lines may break differently. Add the font under Fonts for an exact result.` : '');
/** Converts Office files with a small progress window, so that every PDF tool can open them. Other files stay as they are. */
export async function convertWithDialog(files: readonly File[]): Promise<{ files: File[]; missing: string[] } | null> {
  const dialog = document.createElement('dialog'), abort = new AbortController(), count = files.filter(isOffice).length; dialog.className = 'df2-office-dialog'; dialog.setAttribute('aria-labelledby', 'df2-office-title');
  dialog.innerHTML = '<h2 id="df2-office-title">Creating a PDF</h2><p data-office-name></p><progress max="100" value="0" aria-label="Conversion progress"></progress><p role="status" aria-live="polite" data-office-status>Getting ready…</p><button type="button" class="df2-btn df2-btn-outline" data-office-cancel>Cancel</button>';
  const name = dialog.querySelector<HTMLElement>('[data-office-name]')!, status = dialog.querySelector<HTMLElement>('[data-office-status]')!, bar = dialog.querySelector('progress')!;
  dialog.querySelector('[data-office-cancel]')!.addEventListener('click', () => abort.abort()); dialog.addEventListener('cancel', event => { event.preventDefault(); abort.abort(); });
  document.body.append(dialog); dialog.showModal();
  const result: File[] = [], missing = new Set<string>(); let done = 0, current = '';
  try {
    await expectFiles(files);
    for (const file of files) {
      if (!isOffice(file)) { result.push(file); continue; }
      current = file.name; name.textContent = file.name + (count > 1 ? ` · ${done + 1} of ${count}` : '');
      const pdf = await officeToPdf(file, officeDefaults, (message, percent) => { status.textContent = message; if (percent !== undefined) bar.value = (done + percent / 100) / count * 100; }, abort.signal);
      done++; pdf.missing.forEach(font => missing.add(font)); result.push(new File([pdf.buffer], file.name.replace(/\.[^.]+$/, '') + '.pdf', { type: 'application/pdf' }));
    }
    return { files: result, missing: [...missing] };
  } catch (error) {
    if (abort.signal.aborted) return null;
    throw Error(current + ': ' + (error instanceof Error ? error.message : 'It could not be converted.'), { cause: error });
  } finally { dialog.close(); dialog.remove(); }
}
/** Lets people add their own fonts, which stay in the memory of this page. */
export function mountOfficeFonts(host: HTMLElement, wanted: () => readonly string[]): void {
  const draw = (message = ''): void => {
    const names = [...new Set(ownFonts().map(font => font.family))];
    host.innerHTML = `<p>Common Office fonts are replaced by free ones with the same letter widths. For the original look, add the font files.</p>${names.length ? '<ul data-office-font-list></ul>' : ''}<div class="df2-office-font-actions"><label class="df2-subtle">Add font files<input type="file" data-office-font-files accept=".ttf,.otf" multiple></label>${canReadLocalFonts() ? '<button type="button" class="df2-subtle" data-office-local>Use fonts of this computer</button>' : ''}${names.length ? '<button type="button" class="df2-subtle" data-office-font-clear>Remove added fonts</button>' : ''}</div><p role="status" aria-live="polite" data-office-font-status></p>`;
    const list = host.querySelector('[data-office-font-list]'); for (const name of names) { const item = document.createElement('li'); item.textContent = name; list?.append(item); }
    host.querySelector('[data-office-font-status]')!.textContent = message;
    host.querySelector<HTMLInputElement>('[data-office-font-files]')!.addEventListener('change', event => { event.stopPropagation(); void (async () => {
      const files = [...(event.target as HTMLInputElement).files ?? []], bad: string[] = [];
      for (const file of files) { const data = file.size < 40 * 1048576 ? await file.arrayBuffer() : new ArrayBuffer(0), family = fontFamilyOf(data); if (family) addOwnFont({ family, name: 'own-' + file.name.replace(/[^\w.-]/g, '_'), data }); else bad.push(file.name); }
      draw(bad.length ? bad.join(', ') + ' is not a TTF or OTF font.' : `${files.length === 1 ? 'Font' : 'Fonts'} added. Create the PDF again to use ${files.length === 1 ? 'it' : 'them'}.`);
    })(); });
    host.querySelector('[data-office-font-clear]')?.addEventListener('click', () => { removeOwnFonts(); draw('The added fonts were removed.'); });
    host.querySelector('[data-office-local]')?.addEventListener('click', () => { void (async () => {
      const names = wanted(); if (!names.length) { draw('Create the PDF first. Then DocFlow knows which fonts to look for.'); return; }
      try { const added = await useLocalFonts(names); draw(added.length ? added.join(', ') + ' added. Create the PDF again to use ' + (added.length === 1 ? 'it.' : 'them.') : 'This computer has no other fonts for this document, or access was not allowed.'); }
      catch { draw('The browser did not allow access to the fonts of this computer.'); }
    })(); });
  };
  draw();
}
