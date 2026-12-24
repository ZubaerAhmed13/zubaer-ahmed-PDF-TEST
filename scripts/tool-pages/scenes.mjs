/** What is shown in each recording or picture. `s` is the scene in scripts/record-guides.mjs. */
const receipts = ['Receipt 1.jpg', 'Receipt 2.jpg', 'Receipt 3.jpg'], sources = {
  'word-to-pdf': ['Garden offer.docx'], 'excel-to-pdf': ['Costs.xlsx'], 'powerpoint-to-pdf': ['Garden talk.pptx'], 'jpg-to-pdf': receipts, 'heic-to-pdf': ['IMG_1012.heic', 'IMG_1022.heic', 'IMG_1032.heic'], 'create-pdf': ['Garden offer.docx', 'Receipt 1.jpg'],
  'ocr-pdf': ['Scanned letter.pdf'], 'merge-pdf': ['Agreement.pdf', 'Garden offer.pdf', 'Receipt 1.jpg'], 'compress-pdf': ['Photo report.pdf'], 'extract-images-from-pdf': ['Photo report.pdf'], 'fill-and-sign-pdf': ['Agreement.pdf'], 'pdf-form-creator': ['Registration.pdf'], 'pdf-form-filler': ['Registration form.pdf'],
  'redact-pdf': ['Agreement.pdf'], 'protect-pdf': ['Agreement.pdf'], 'unlock-pdf': ['Protected offer.pdf'], 'repair-pdf': ['Damaged offer.pdf'], 'compare-pdf': ['Garden offer.pdf', 'Garden offer new.pdf'], 'pdf-workflow': ['Garden offer.pdf'], 'batch-pdf': ['Garden offer.pdf', 'Agreement.pdf']
};
export const files = slug => sources[slug] ?? ['Garden offer.pdf'];
const button = (s, name) => s.page.getByRole('button', { name, exact: true }).first(), tool = (s, name) => s.page.getByRole('toolbar', { name: 'Document tools' }).getByRole('button', { name, exact: true });
const opened = page => async s => { await s.run(); await s.open(page); }, pick = async (s, ...numbers) => { for (const number of numbers) await s.click(s.page.locator('.df2-page-thumbs button').nth(number - 1)); };
const straighten = async s => { await s.click(button(s, 'Find the paper and straighten it')); await s.wait(s.page.locator('.scan-corner-dot').first().waitFor()); await s.show('[data-scan-preview]'); await s.pause(1200); await s.picture(); };
export const scenes = {
  'word-to-pdf': async s => { await s.to('[name=changes]'); await s.pause(600); await s.run(); await s.open(); },
  'excel-to-pdf': opened(), 'powerpoint-to-pdf': opened(), 'create-pdf': opened(), 'repair-pdf': opened(), 'add-page-numbers-to-pdf': async s => { await s.run(); await s.open(); await s.page.mouse.move(500, 400); await s.page.mouse.wheel(0, 420); await s.page.waitForTimeout(700); },
  'jpg-to-pdf': async s => { await straighten(s); await s.run(); await s.open(); },
  'heic-to-pdf': straighten,
  'pdf-to-word': async s => { await s.to('[name=wordLayout]'); await s.pause(700); await s.picture(); await s.run(); },
  'pdf-to-excel': async s => { await pick(s, 2); },
  'pdf-to-jpg': async s => { await pick(s, 1, 3); },
  'ocr-pdf': async s => { await s.to('[name=language]'); await s.pause(700); await s.picture(); await s.run(); await s.open(); await s.click(s.page.getByRole('button', { name: /^Search|^Find/ }).last()); await s.page.keyboard.type('Maria', { delay: 90 }); await s.pause(1500); },
  'extract-images-from-pdf': async s => { await s.run(); await s.show('[data-v2-review-container] img'); await s.page.waitForTimeout(500); },
  'extract-text-from-pdf': async s => { await s.type('[name=query]', 'garden'); await s.run(); await s.page.waitForTimeout(500); await s.show('.df2-review-row'); },
  'merge-pdf': async s => { await s.click(s.page.locator('.df2-file').first().getByRole('button', { name: /down/i })); await s.pause(900); await s.picture(); await s.run(); await s.open(); },
  'split-pdf': async s => { await pick(s, 1, 2); await s.pause(700); await s.picture(); await s.run(); },
  'organize-pdf': async s => { await s.click(s.page.locator('.df2-plan-row').nth(5).getByRole('button', { name: /^Rotate/ })); const rows = s.page.locator('.df2-plan-row'); await s.to(rows.nth(4), [.5, .3]); await s.pause(200); await s.page.mouse.down(); await s.pause(150); await s.to(rows.nth(1), [.2, .35]); await s.pause(300); await s.page.mouse.up(); await s.pause(900); await s.picture(); await s.run(); await s.open(); },
  'delete-pdf-pages': async s => { await pick(s, 5, 6); }, 'extract-pdf-pages': async s => { await pick(s, 2, 3); },
  'rotate-pdf': opened(), 'crop-pdf': async s => { for (const name of ['left', 'right', 'top', 'bottom']) await s.type(`[name=${name}]`, '50'); await s.run(); await s.open(); },
  'watermark-pdf': async s => { await s.type('[name=watermark], [name=text]', 'DRAFT'); await s.run(); await s.open(); },
  'edit-pdf': async s => { await s.click('.df2-native-overlay [data-source-select="1:27"]'); await s.pause(400); const box = s.page.locator('[name=nativeText]'); await s.click(box); const text = await box.inputValue(); await box.fill(text.replace(/ by 15 February\.$/, '')); await s.pause(200); await box.pressSequentially(' by 28 February, or simply call us.', { delay: 45 }); await s.pause(300); await s.click('[data-source-apply]'); await s.pause(1800); await s.picture(); await s.run(); await s.open(); },
  'annotate-pdf': async s => {
    await s.click(tool(s, 'Highlight')); await s.drag(await s.on4(284, 416), await s.on4(328, 418)); await s.pause(500);
    await s.click(tool(s, 'Note')); await s.click(await s.on4(400, 540)); await s.pause(400); const note = s.page.locator('textarea[name=editorText]'); await note.pressSequentially('Can we start in April?', { delay: 55 }); await note.blur(); await s.pause(700);
    const panel = s.page.getByRole('region', { name: /^Comments/ }), first = panel.locator('[data-comment]').filter({ hasText: 'April' }); await s.click(first.getByRole('button', { name: 'Reply', exact: true })); const reply = panel.getByLabel('Your reply'); await s.click(reply); await reply.pressSequentially('Yes, that works.', { delay: 55 }); await s.click(panel.getByRole('button', { name: 'Reply', exact: true }).last()); await s.pause(900); await s.picture(); await s.run(); await s.open(); },
  'compress-pdf': async s => { await s.to('[name=compressionPreset]'); await s.pause(700); await s.run(); await s.pause(1200); },
  'edit-pdf-properties': async s => { await s.type('[name=title]', 'Garden offer 2027'); await s.type('[name=author]', 'Lindenhof Gardens'); },
  'fill-and-sign-pdf': async s => { await s.click(tool(s, 'Date')); await s.pause(500); await s.click(await s.on4(72, 520)); await s.pause(700); await s.type('[name=signatureText]', 'Maria Sample'); await s.click(button(s, 'Place typed signature')); await s.pause(500); await s.drag('.df2-edit-signature', await s.on4(420, 522)); await s.pause(700); await s.picture(); await s.run(); await s.open(); },
  'pdf-form-creator': async s => { await s.click(button(s, 'Find fields automatically')); await s.pause(1700); await s.picture(); await s.run(); await s.open(); },
  'pdf-form-filler': async s => { for (const [name, value] of [['Name', 'Maria Sample'], ['Street', 'Meadow Lane 7'], ['Town', 'Sampletown']]) await s.type(s.page.getByLabel(name, { exact: true }).first(), value); for (const name of ['Planting', 'Harvest']) await s.click(s.page.getByLabel(name, { exact: true }).first()); await s.page.locator('.df2-inspector').evaluate(node => { node.scrollTop = 0; }); },
  'redact-pdf': async s => { await s.type('[name=redactFind]', 'Maria Sample'); await s.click('[data-redact-find]'); await s.pause(900); await s.to('[name=redactPattern]'); await s.pause(500); await s.click('[data-redact-pattern]'); await s.pause(900); await s.drag(await s.on4(184, 252), await s.on4(349, 265)); await s.pause(500); await s.picture(); await s.run(); await s.open(); },
  'protect-pdf': async s => { await s.type('[name=securityPassword]', 'green garden 27'); await s.type('[name=confirmPassword]', 'green garden 27'); await s.click(s.page.getByText('Limit printing, copying and editing')); await s.pause(700); await s.picture(); await s.run(); },
  'unlock-pdf': async s => { await s.type('[name=securityPassword]', 'garden2027'); },
  'compare-pdf': async s => { await s.run(); await s.pause(900); await s.show('.df2-review-pages, [data-v2-review-container] img, [data-v2-review-container] canvas'); await s.pause(1800); await s.picture(); await s.click(s.page.getByRole('button', { name: /Next change/ })); await s.pause(1500); },
  'pdf-information': async s => { await s.run(); await s.show('.df2-properties'); }, 'batch-pdf': async s => { await s.run(); }, 'pdf-to-powerpoint': async s => { await pick(s, 1); }
};
