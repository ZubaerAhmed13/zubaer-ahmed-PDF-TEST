import {expect,test,type Page} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
import {pdfPixels} from './helpers/pdfPixels';
const base='/zubaer-ahmed-PDF-TEST/',fixtures='tests/fixtures/pictures/';
async function result(page:Page):Promise<Buffer>{await page.locator('[data-run]').click();const pending=page.waitForEvent('download');await page.locator('.df2-output').first().click();return readFile((await(await pending).path())!);}
const colour=(pixels:Awaited<ReturnType<typeof pdfPixels>>,x:number,y:number)=>{const at=(Math.floor(pixels.height*y)*pixels.width+Math.floor(pixels.width*x))*4;return [...pixels.data.slice(at,at+3)];};

test('Create PDF reads HEIC, TIFF with several pages, GIF, BMP and WebP on this device',async({page})=>{
  const outside:string[]=[];page.on('request',request=>{if(/^https?:/.test(request.url())&&new URL(request.url()).hostname!=='127.0.0.1'&&!request.url().startsWith(process.env.DOCFLOW_PRODUCTION_BASE_URL??'https://127.0.0.1'))outside.push(request.url());});
  await page.goto(base+'#/tools/images-to-pdf');await page.locator('[data-file-input]').setInputFiles(['photo.heic','scan.tif','photo.gif','photo.bmp','photo.webp','turned.tiff','jpeg.tiff'].map(name=>fixtures+name));
  await expect(page).toHaveURL(/images-to-pdf\/work$/,{timeout:30_000});await expect(page.locator('.df2-file')).toHaveCount(9);await expect(page.locator('.df2-file').nth(2)).toContainText('scan - page 2.png');
  await page.locator('[name=pageSize]').selectOption('original');await page.locator('[name=margin]').fill('0');
  const output=await result(page),pdf=await PDFDocument.load(output);expect(pdf.getPages().map(item=>[item.getWidth(),item.getHeight()])).toEqual([[240,150],[300,420],[300,420],[300,420],[60,37.5],[36,36],[120,75],[60,90],[90,60]]);
  // The corner of the photo is red; the turned TIFF has it at the top right.
  for(const [number,x,y] of [[1,.1,.1],[5,.1,.1],[7,.1,.1],[8,.9,.1],[9,.1,.1]] as const){const [r,g,b]=colour(await pdfPixels(output,number),x,y);expect(r,`page ${number}`).toBeGreaterThan(200);expect(g!+b!,`page ${number}`).toBeLessThan(110);}
  expect(outside).toEqual([]);
});
test('Combine files and other PDF tools take pictures as pages',async({page})=>{
  test.setTimeout(120_000);
  const pdf=await PDFDocument.create();pdf.addPage([400,600]);
  await page.goto(base+'#/tools/merge');await page.locator('[data-file-input]').setInputFiles([{name:'first.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())},{name:'photo.heic',mimeType:'image/heic',buffer:await readFile(fixtures+'photo.heic')},{name:'photo.webp',mimeType:'image/webp',buffer:await readFile(fixtures+'photo.webp')}]);
  await expect(page).toHaveURL(/merge\/work$/,{timeout:30_000});const combined=await PDFDocument.load(await result(page));expect(combined.getPageCount()).toBe(3);expect(Math.round(combined.getPage(1).getWidth())).toBe(842);
  await page.goto(base+'#/tools/ocr');await page.locator('[data-file-input]').setInputFiles(fixtures+'scan.tif');await expect(page).toHaveURL(/ocr\/work$/);await expect(page.locator('.df2-file')).toContainText('scan.pdf');
  await page.locator('[data-run]').click();await expect(page.locator('[data-pdf-review-canvas]')).toBeVisible({timeout:90_000});
});
test('a damaged picture gives a clear message and keeps the page usable',async({page})=>{
  await page.goto(base+'#/tools/images-to-pdf');const input=page.locator('[data-file-input]');
  for(const name of ['broken.heic','broken.tiff','broken.bmp']){await input.setInputFiles({name,mimeType:'',buffer:Buffer.from('this is not a picture at all, only some text')});await expect(page.locator('.df2-upload-note')).toContainText('could not be read');}
  await input.setInputFiles(fixtures+'photo.bmp');await expect(page).toHaveURL(/images-to-pdf\/work$/);
});
