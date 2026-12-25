import {expect,test,type Page} from '@playwright/test';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {readFile} from 'node:fs/promises';
const base='/zubaer-ahmed-PDF-TEST/';
async function pdf(pages=3):Promise<Buffer>{const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);for(let i=1;i<=pages;i++)doc.addPage([400,500]).drawText('Original page '+i,{x:30,y:400,font,size:16});return Buffer.from(await doc.save({useObjectStreams:false}));}
async function open(page:Page,tool:string,buffer:Buffer,name='sample.pdf'){await page.goto(base+'#/tools/'+tool);await page.locator('[data-file-input]').setInputFiles({name,mimeType:'application/pdf',buffer});await expect(page.locator('[data-run]')).toBeVisible();}
async function download(page:Page):Promise<Buffer>{const pending=page.waitForEvent('download');await page.locator('.df2-output').click();return readFile((await(await pending).path())!);}
async function texts(buffer:Buffer):Promise<string[]>{const doc=await getDocument({data:new Uint8Array(buffer)}).promise;try{return await Promise.all(Array.from({length:doc.numPages},async(_,i)=>(await(await doc.getPage(i+1)).getTextContent()).items.map(item=>'str'in item?item.str:'').join('')));}finally{await doc.destroy();}}
async function locked(page:Page,reading:boolean):Promise<Buffer>{
  await open(page,'protect-pdf',await pdf());
  if(reading)for(const field of await page.locator('input[type=password]:visible').all())await field.fill('Open-me-123');
  else{await page.locator('.df2-permissions summary').click();await page.locator('[name=restrict]').check();await page.locator('[name=permissionsPassword]').fill('Owner-only-123');}
  await page.locator('[data-run]').click();return download(page);
}
test('a locked PDF is explained and goes straight to the tool that helps',async({page})=>{
  const file=await locked(page,true);await page.goto('about:blank');await open(page,'pdf-to-images',file,'letter.pdf');
  const note=page.locator('[data-trouble]');await expect(note).toContainText('This PDF has a password');await expect(note).toContainText('letter.pdf');await note.getByRole('button',{name:'Unlock this PDF'}).click();
  await expect(page).toHaveURL(/#\/tools\/unlock-pdf\/work$/);await page.locator('[name=securityPassword]').fill('wrong-password');await page.locator('[data-run]').click();await expect(page.locator('[data-run-status]')).toContainText('The password is incorrect');await expect(note).toHaveCount(0);
  await page.locator('[name=securityPassword]').fill('Open-me-123');await page.locator('[data-run]').click();expect(await texts(await download(page))).toEqual(['Original page 1','Original page 2','Original page 3']);
});
test('a PDF that only its owner may change says so',async({page})=>{
  const file=await locked(page,false);await page.goto('about:blank');await open(page,'rotate',file,'contract.pdf');await page.locator('[data-run]').click();const note=page.locator('[data-trouble]');await expect(note).toContainText('its owner has locked changes');
  await note.getByRole('button',{name:'Remove the lock'}).click();await page.locator('[name=securityPassword]').fill('Owner-only-123');await page.locator('[data-run]').click();expect(await texts(await download(page))).toHaveLength(3);
});
test('a file that is empty or not a PDF gets its own explanation, also on a phone',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page,'rotate',Buffer.from('GIF89a this is something else'),'photo.pdf');const note=page.locator('[data-trouble]');await expect(note).toContainText('This is not a PDF');
  const box=(await note.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);expect(box.y+box.height).toBeLessThanOrEqual(844);await note.getByRole('button',{name:'Close'}).click();await expect(note).toHaveCount(0);
  await page.goto('about:blank');await open(page,'rotate',Buffer.alloc(0),'nothing.pdf');await expect(note).toContainText('This file is empty');
});
test('a cut-off file is repaired from the notice',async({page})=>{
  const whole=await pdf(),cut=whole.subarray(0,whole.toString('latin1').lastIndexOf('\nxref'));await open(page,'rotate',cut,'cut.pdf');await page.locator('[data-trouble]').getByRole('button',{name:'Repair this PDF'}).click();
  await expect(page).toHaveURL(/#\/tools\/repair-pdf\/work$/);await page.locator('[data-run]').click();await expect(page.locator('.df2-review-warning')).toContainText('The file was damaged');expect(await texts(await download(page))).toEqual(['Original page 1','Original page 2','Original page 3']);
});
test('protecting a damaged file first corrects it',async({page})=>{
  const whole=await pdf(),cut=whole.subarray(0,whole.toString('latin1').lastIndexOf('\nxref'));await open(page,'protect-pdf',cut,'cut.pdf');for(const field of await page.locator('input[type=password]:visible').all())await field.fill('Open-me-123');
  await page.locator('[data-run]').click();await expect(page.locator('.df2-review-warning')).toContainText('small faults');const saved=await download(page);expect(saved.toString('latin1')).toMatch(/startxref\s+[1-9]\d*\s+%%EOF/);
});
test('a watermark and a form field take letters of any alphabet',async({page})=>{
  await open(page,'watermark',await pdf(1));await page.locator('[name=text]').fill('Доступ 日本');await page.locator('[data-run]').click();expect((await texts(await download(page)))[0]).toContain('Доступ 日本');
  const doc=await PDFDocument.create(),sheet=doc.addPage([400,300]);doc.getForm().createTextField('Name').addToPage(sheet,{x:30,y:200,width:250,height:26});await page.goto('about:blank');await open(page,'forms',Buffer.from(await doc.save()));await page.getByLabel('Name',{exact:true}).fill('জুবায়ের Привет');await page.locator('[name=flatten]').check();await page.locator('[data-run]').click();expect((await texts(await download(page)))[0]).toContain('Привет');
});
