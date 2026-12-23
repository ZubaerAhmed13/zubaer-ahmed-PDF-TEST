import {test,expect,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {readFile} from 'node:fs/promises';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {fontVariant} from '../src/pdf/fontVariant';
const base='/zubaer-ahmed-PDF-TEST/',folder='tests/fixtures/office/',png='tests/fixtures/ocr-corpus/eng-sans.png';
// The converter is large and starts slowly on small test computers.
test.describe.configure({timeout:180_000});
const wait={timeout:120_000};
async function pages(data:Buffer){const pdf=await getDocument({data:new Uint8Array(data)}).promise,list:string[]=[];for(let i=1;i<=pdf.numPages;i++)list.push((await (await pdf.getPage(i)).getTextContent()).items.map(item=>'str' in item?item.str:'').join(' ').replace(/\s+/g,' '));return {list,outline:(await pdf.getOutline())?.map(item=>item.title)??[],annotations:(await (await pdf.getPage(1)).getAnnotations()).map(item=>String(item.contentsObj?.str??'')),info:(await pdf.getMetadata()).info as Record<string,unknown>};}
async function save(page:Page,index=0){const pending=page.waitForEvent('download');await page.locator('.df2-output').nth(index).click();const item=await pending;return {name:item.suggestedFilename(),data:await readFile(await item.path())};}
async function open(page:Page,files:string[],tool='office-pdf'){await page.goto(base+'#/tools/'+tool);await page.locator('[data-file-input]').setInputFiles(files);await expect(page).toHaveURL(/office-pdf(\/work)?$/,wait);await expect(page.locator('.df2-file')).toHaveCount(files.length,wait);}
async function create(page:Page){await page.locator('[data-run]').click();await expect(page.locator('.df2-result')).toBeVisible(wait);}

test('Create PDF turns a Word file into a PDF on the very first visit, and nothing is uploaded',async({page,baseURL})=>{
const sent:string[]=[];page.on('request',request=>{if(request.method()!=='GET'||!request.url().startsWith('data:')&&!request.url().replace('blob:','').startsWith(new URL(baseURL!).origin))sent.push(request.method()+' '+request.url().slice(0,200));});
  await open(page,[folder+'sample.docx'],'images-to-pdf');
  await expect(page.locator('[data-render-status]')).toContainText('after the PDF is created');
  await create(page);await expect(page.locator('.df2-result')).toContainText('Zebra Sans Pro');
  const {name,data}=await save(page),pdf=await pages(data);expect(name).toBe('sample.pdf');
  expect(pdf.list).toHaveLength(2);expect(pdf.list[0]).toContain('First chapter');expect(pdf.list[0]).toContain('insertedword');expect(pdf.list[0]).toContain('removedword');expect(pdf.list[1]).toContain('Text on the second page');
  expect(pdf.outline).toEqual(['First chapter','Second chapter']);expect(pdf.info.Title).toBe('Office sample');
  expect(sent).toEqual([]);
});
test('tracked changes, comments and PDF/A follow the options',async({page})=>{
  await open(page,[folder+'sample.docx']);
  await expect(page.locator('[name=fit]')).toBeHidden();await expect(page.locator('[name=output]')).toBeHidden();
  await page.locator('[name=changes]').selectOption('final');await page.locator('[name=comments]').check();await page.locator('[name=archive]').check();
  await create(page);const {data}=await save(page),pdf=await pages(data);
  expect(pdf.list[0]).toContain('insertedword');expect(pdf.list[0]).not.toContain('removedword');expect(pdf.annotations.join(' ')).toContain('Please check this line.');
  expect(data.toString('latin1')).toMatch(/pdfaid:part>2|pdfaid:part="2"/);
});
test('Excel, PowerPoint and a picture become one PDF in the chosen order',async({page})=>{
  await open(page,[folder+'sample.pptx',folder+'sample.xlsx',png]);
  await page.locator('[name=fit]').selectOption('width');await create(page);
  const {data}=await save(page),pdf=await pages(data);
  expect(pdf.list).toHaveLength(5);expect(pdf.list[0]).toContain('Opening slide');expect(pdf.list[2]).toContain('Column 1 ');expect(pdf.list[2]).toContain('Column 24');expect(pdf.list[3]).toContain('42');expect(pdf.list[4]!.trim()).toBe('');
});
test('several files can become separate PDFs, and speaker notes can be added',async({page})=>{
  await open(page,[folder+'sample.pptx',folder+'sample.xlsx']);
  await page.locator('[name=output]').selectOption('each');await page.locator('[name=notes]').check();await create(page);
  await expect(page.locator('.df2-output')).toHaveCount(2);const slides=await save(page),sheets=await save(page,1);
  expect(slides.name).toBe('sample.pdf');expect((await pages(slides.data)).list.join(' ')).toContain('Speaker note 2');expect((await pages(sheets.data)).list.length).toBeGreaterThan(2);
});
test('an added font replaces the similar one, and the note about it disappears',async({page})=>{
  await open(page,[folder+'sample.docx']);await page.getByText('Fonts',{exact:true}).click();
  const font=fontVariant(new Uint8Array(await readFile('public/office-fonts/DocFlowFitComic-Regular.ttf')),'Zebra Sans Pro',{ascent:1,descent:.3});
  await page.locator('[data-office-font-files]').setInputFiles({name:'zebra.ttf',mimeType:'font/ttf',buffer:Buffer.from(font)});
  await expect(page.locator('[data-office-font-list]')).toContainText('Zebra Sans Pro');await create(page);
  await expect(page.locator('.df2-result')).not.toContainText('not available here');expect((await save(page)).data.toString('latin1')).toMatch(/\+ZebraSansPro/);
});
test('Combine files and other PDF tools open Office files directly',async({page})=>{
  await page.goto(base+'#/tools/merge');await page.locator('[data-file-input]').setInputFiles([folder+'sample.docx',folder+'sample.xlsx']);
  await expect(page.locator('.df2-file')).toHaveCount(2,wait);await expect(page.locator('.df2-file').first()).toContainText('sample.pdf');
  await page.locator('[data-run]').click();await expect(page.locator('.df2-result')).toBeVisible(wait);
  expect((await pages((await save(page)).data)).list[0]).toContain('First chapter');
});
test('a damaged and a protected file are explained, and work can be cancelled',async({page})=>{
  page.on('dialog',dialog=>void dialog.accept());
  await open(page,[folder+'sample.docx']);await page.locator('[data-run]').click();await page.getByRole('button',{name:/^Cancel/}).first().click(wait);
  await expect(page.locator('[data-run]')).toBeEnabled(wait);await expect(page.locator('.df2-result')).toHaveCount(0);
  for(const [bytes,text] of [[Buffer.from('no office file'),/could not be opened/i],[Buffer.concat([Buffer.from([0xd0,0xcf,0x11,0xe0]),Buffer.alloc(600)]),/password/]] as const){
    await page.goto(base+'#/tools');await page.goto(base+'#/tools/office-pdf');await page.locator('[data-file-input]').first().setInputFiles({name:'broken.docx',mimeType:'',buffer:bytes});
    await expect(page.locator('.df2-file')).toHaveCount(1);await page.locator('[data-run]').click();await expect(page.locator('[data-run-status]').filter({hasText:text})).toBeVisible(wait);
  }
});
test('the phone menu offers Office files, and the tool is accessible',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base);
  await page.getByRole('button',{name:'Create',exact:true}).click();const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:/From Word, Excel or PowerPoint/}).click();await (await chooser).setFiles([folder+'sample.xlsx']);
  await expect(page).toHaveURL(/office-pdf(\/work)?$/,wait);await expect(page.locator('.df2-file')).toHaveCount(1,wait);
  await page.locator('[data-run]').click();await expect(page.locator('[data-run-status]')).toBeVisible();await expect(page.locator('.df2-result')).toBeVisible(wait);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({page}).analyze()).violations.filter(item=>['serious','critical'].includes(item.impact??''))).toEqual([]);
});
