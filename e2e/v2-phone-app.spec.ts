import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {PDFDocument} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
const base='/zubaer-ahmed-PDF-TEST/',main=['Organize pages','Create PDF','Edit PDF','Export PDF','Combine files'];
async function pdf(name:string,widths:number[]){const doc=await PDFDocument.create();widths.forEach((width,i)=>doc.addPage([width,600]).drawText(name+' page '+(i+1),{x:30,y:500,size:18}));return {name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};}
async function choose(page:Page,button:string,files:Awaited<ReturnType<typeof pdf>>|Awaited<ReturnType<typeof pdf>>[]){const pending=page.waitForEvent('filechooser');await page.getByRole('button',{name:button}).click();await(await pending).setFiles(files);}
async function saved(page:Page){const pending=page.waitForEvent('download');await page.locator('.df2-output').first().click();return readFile((await(await pending).path())!);}
async function audit(page:Page){const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']).analyze();expect(report.violations.map(({id,nodes})=>({id,targets:nodes.map(node=>node.target)}))).toEqual([]);}
const bar=(page:Page)=>page.getByRole('toolbar',{name:'Document tools'});

test('the five main tools come first in the header, on the home page and in the catalogue',async({page})=>{
  await page.setViewportSize({width:1360,height:850});await page.goto(base);
  await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('link')).toHaveText(['All tools',...main]);
  await expect(page.getByLabel('Popular PDF tools').getByRole('link')).toHaveText(main);
  expect((await page.locator('.df2-toolcard .df2-toolname').allTextContents()).slice(0,5)).toEqual(main);
  for(const width of [741,760,870,1000,1360]){await page.setViewportSize({width,height:800});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),{message:'page fits '+width+' pixels'}).toBeLessThanOrEqual(0);}
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('navigation',{name:'Main tools'}).getByRole('link')).toHaveText(main);
});
test('a phone opens a document from Home, edits it, saves it and finds both under Recent',async({page})=>{
  const dialogs:string[]=[];page.on('dialog',dialog=>{dialogs.push(dialog.message());void dialog.accept();});
  await page.setViewportSize({width:390,height:844});await page.goto(base);await audit(page);
  await choose(page,'Open file',await pdf('Letter',[400,420,440]));
  await expect(page.locator('.ph-page canvas').first()).toBeVisible();await expect(page.locator('[data-page-label]')).toHaveText('Page 1 / 3');
  await page.getByRole('button',{name:'Next page'}).click();await expect(page.locator('[data-page-label]')).toHaveText('Page 2 / 3');
  await audit(page);
  await bar(page).getByRole('button',{name:'Edit',exact:true}).click();
  const add=bar(page).getByRole('button',{name:'Add text'});await expect(page.locator('[data-run]')).toBeEnabled();await add.click();
  const paper=(await page.locator('[data-page-canvas]').boundingBox())!;await page.mouse.click(paper.x+80,paper.y+300);
  await page.getByRole('textbox',{name:'Text',exact:true}).fill('Typed on a phone');
  // Letting go of the page or of a corner must not end the selection.
  await page.locator('[data-page-canvas]').evaluate(canvas=>canvas.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1})));await expect(page.locator('[data-resize=se]')).toBeVisible();
  const before=(await page.locator('.df2-edit-text').boundingBox())!;
  const corner=(await page.locator('[data-resize=se]').boundingBox())!;await page.mouse.move(corner.x+22,corner.y+22);await page.mouse.down();await page.mouse.move(corner.x+62,corner.y+42,{steps:4});await page.mouse.up();
  expect((await page.locator('.df2-edit-text').boundingBox())!.width).toBeGreaterThan(before.width+25);
  await page.getByRole('button',{name:'Blue',exact:true}).click();await audit(page);
  await page.getByRole('button',{name:'Undo last change'}).click();await page.getByRole('button',{name:'Redo change'}).click();
  await page.locator('[data-run]').click();await expect(page.locator('.df2-result')).toBeVisible();await audit(page);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loaded=await getDocument({data:new Uint8Array(await saved(page))}).promise;
  // The editor opened on the page that was being read.
  try{expect((await(await loaded.getPage(2)).getTextContent()).items.map(item=>'str'in item?item.str:'').join(' ')).toContain('Typed on a phone');}finally{await loaded.destroy();}
  await page.getByRole('button',{name:'Open document'}).click();await expect(page).toHaveURL(/preview\/work$/);await expect(page.locator('.ph-page canvas').first()).toBeVisible();
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await expect(page.locator('.ph-file')).toHaveCount(2);expect(dialogs).toEqual([]);
  await page.reload();await expect(page.locator('.ph-file')).toHaveCount(0);
});
test('leaving a phone tool with unsaved edits asks first, and Back returns to the document',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base);await choose(page,'Open file',await pdf('Plan',[400]));
  await bar(page).getByRole('button',{name:'Edit',exact:true}).click();await expect(page.locator('[data-run]')).toBeEnabled();
  await page.goBack();await expect(page).toHaveURL(/preview\/work$/);await expect(page.locator('.ph-page canvas').first()).toBeVisible();
  await bar(page).getByRole('button',{name:'Edit',exact:true}).click();await expect(page.locator('[data-run]')).toBeEnabled();
  await bar(page).getByRole('button',{name:'Add text'}).press('Enter');await expect(page.locator('[data-edit-id]')).toHaveCount(1);
  page.once('dialog',dialog=>void dialog.dismiss());await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page.locator('[data-edit-id]')).toHaveCount(1);
  page.once('dialog',dialog=>void dialog.accept());await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page).toHaveURL(/preview\/work$/);
});
test('existing text on the page opens a small sheet and is changed in place',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base+'#/tools/edit-pdf');await page.locator('[data-file-input]').setInputFiles(await pdf('Notice',[400]));
  await page.getByRole('button',{name:/Select existing text: Notice page 1/}).click();const field=page.getByLabel('Existing text',{exact:true});await expect(field).toBeVisible();await audit(page);
  await field.fill('Notice changed');await page.getByRole('button',{name:'Apply source text'}).click();
  await expect(page.locator('[data-options-pane]')).not.toHaveClass(/opened/);await expect(page.locator('[data-native-preview-status]')).toHaveText('Source changes previewed');
  await page.locator('[data-run]').click();await expect(page.locator('.df2-result')).toBeVisible();expect((await PDFDocument.load(await saved(page))).getPageCount()).toBe(1);
});
test('phone page organizer selects, rotates, duplicates and deletes several pages',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base+'#/tools/organize');await page.locator('[data-file-input]').setInputFiles(await pdf('Pages',[301,302,303,304]));
  const select=(number:number)=>page.getByRole('button',{name:new RegExp('^Select page '+number+', position')}).first();
  await select(1).click();await select(3).click();await expect(page.locator('[data-ph-title]')).toHaveText('2 selected');await audit(page);
  await bar(page).getByRole('button',{name:'Rotate'}).click();await select(1).click();await bar(page).getByRole('button',{name:'Duplicate'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(5);
  await select(3).click();await select(2).click();await bar(page).getByRole('button',{name:'Delete'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(4);
  await page.getByRole('button',{name:'Undo last change'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(5);await page.getByRole('button',{name:'Redo change'}).click();
  await page.locator('[data-run]').click();const doc=await PDFDocument.load(await saved(page));
  expect(doc.getPages().map(sheet=>[sheet.getWidth(),sheet.getRotation().angle])).toEqual([[301,90],[303,90],[303,90],[304,0]]);
});
test('Export PDF returns separate images or the text of the document',async({page})=>{
  await page.goto(base+'#/tools/pdf-to-images');await page.locator('[data-file-input]').setInputFiles(await pdf('Report',[400,400]));
  await page.locator('select[name=format]').selectOption('png');await page.locator('select[name=imageOutput]').selectOption('files');await page.locator('[data-run]').click();await expect(page.locator('.df2-output')).toHaveCount(2);
  expect((await saved(page)).subarray(1,4).toString()).toBe('PNG');
  await page.getByRole('button',{name:'Return to editing'}).click();await page.getByRole('combobox',{name:'Format',exact:true}).selectOption('text');await expect(page.locator('[name=scale]')).toBeHidden();
  await page.locator('[data-run]').click();await expect(page.locator('.df2-output').first()).toContainText('extracted-text.txt');expect((await saved(page)).toString()).toContain('Report page 2');
});
test('protecting a document removes the unprotected source from Recent',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base);await choose(page,'Open file',await pdf('Private',[400]));
  await page.getByRole('button',{name:'All tools'}).click();await audit(page);await page.getByRole('button',{name:'Protect PDF'}).click();
  await page.getByLabel('New PDF password').fill('long-enough-1');await page.getByLabel('Confirm password').fill('long-enough-1');await page.locator('[data-run]').click();
  await expect(page.locator('.df2-output')).toBeVisible();await page.evaluate(()=>{location.hash='#/';});
  await expect(page.locator('.ph-tabs')).toBeVisible();await expect(page.locator('.ph-file').filter({hasText:'Private.pdf'})).toHaveCount(0);
});
test('Create and the other tabs are accessible and fit small phones',async({page})=>{
  await page.setViewportSize({width:320,height:640});await page.goto(base);
  await page.getByRole('button',{name:'Create',exact:true}).click();await expect(page.getByRole('dialog',{name:'Create PDF'})).toBeVisible();await audit(page);await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'Create',exact:true})).toBeFocused();
  for(const tab of ['Tools','More','Home']){await page.getByRole('link',{name:tab,exact:true}).click();await expect(page.getByRole('link',{name:tab,exact:true})).toHaveAttribute('aria-current','page');await audit(page);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);}
  await page.goto(base+'#/tools/compress');await page.locator('[data-file-input]').setInputFiles(await pdf('Small',[400]));await expect(page.getByRole('combobox',{name:'Image compression'})).toBeVisible();await audit(page);
});
