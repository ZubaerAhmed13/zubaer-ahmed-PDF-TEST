import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

async function source(name: string, widths: number[]) {
  const pdf = await PDFDocument.create();
  for (const width of widths) pdf.addPage([width, 500]);
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
}

test('phone file list previews, moves and removes sources from the row menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/zubaer-ahmed-PDF-TEST/#/tools/merge');
  await page.locator('[data-file-input]').setInputFiles([
    await source('report.pdf', [310, 320]),
    await source('report.pdf', [410, 420, 430]),
  ]);
  const files = page.locator('.df2-file');
  const indicator = page.locator('[data-page-label]');
  const menu = (index: number) => page.getByRole('button', { name: new RegExp('^Actions for .*, file ' + index + '$') });
  await expect(files).toHaveCount(2);
  await expect(page.locator('[data-page-canvas]')).toBeHidden();
  await expect(indicator).toHaveText('Page 1 / 2');
  await menu(1).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect.poll(async () => (await page.locator('[data-page-canvas]').boundingBox())?.width ?? 0).toBeGreaterThan(340);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await menu(2).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('[data-page-canvas]')).toBeVisible();
  await expect(indicator).toHaveText('Page 1 / 3');
  await expect.poll(async () => (await page.locator('[data-page-canvas]').boundingBox())?.width ?? 0).toBeGreaterThan(340);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(indicator).toHaveText('Page 2 / 3');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(files.first()).toBeVisible();

  await menu(2).click();
  await page.getByRole('button', { name: 'Move up', exact: true }).click();
  await expect(files.first()).toContainText('report.pdf');
  await page.locator('[data-add-file]').setInputFiles(await source('appendix.pdf', [510]));
  await expect(files).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove appendix.pdf' }).click();
  await expect(files).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

  await page.locator('[data-run]').click();
  const pending = page.waitForEvent('download');
  await page.locator('.df2-output').click();
  const path = await (await pending).path();
  if (!path) throw Error('Missing merged PDF');
  const output = await PDFDocument.load(await readFile(path));
  expect(output.getPages().map(p => p.getWidth())).toEqual([410, 420, 430, 310, 320]);
});

test('dragging a Merge source moves it to the drop position without changing the active preview', async ({ page }) => {
  await page.goto('/zubaer-ahmed-PDF-TEST/#/tools/merge');
  await page.locator('[data-file-input]').setInputFiles([
    await source('first.pdf', [310, 320]),
    await source('second.pdf', [410, 420]),
    await source('third.pdf', [510, 520]),
  ]);
  const files = page.locator('.df2-file');
  await page.getByRole('button', { name: 'Preview second.pdf, document 2' }).click();
  const indicator = page.locator('[data-page-label]');
  await expect(indicator).toHaveText('Page 1 / 2');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(indicator).toHaveText('Page 2 / 2');
  const handle = files.nth(2).locator('[data-merge-drag-handle]');
  await expect(handle).toBeVisible();
  await handle.dragTo(files.first());
  await expect(files.nth(0)).toContainText('third.pdf');
  await expect(files.nth(1)).toContainText('first.pdf');
  await expect(files.nth(2)).toContainText('second.pdf');
  await expect(page.getByRole('button', { name: 'Preview second.pdf, document 3' })).toHaveAttribute('aria-pressed', 'true');
  await expect(indicator).toHaveText('Page 2 / 2');
  await page.locator('[data-run]').click();
  const pending = page.waitForEvent('download');
  await page.locator('.df2-output').click();
  const path = await (await pending).path();
  if (!path) throw Error('Missing merged PDF');
  const output = await PDFDocument.load(await readFile(path));
  expect(output.getPages().map(p => p.getWidth())).toEqual([510, 520, 310, 320, 410, 420]);
});
