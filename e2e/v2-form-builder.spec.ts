import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {PDFDocument,degrees} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
import {showOptions} from './helpers/phone';
const base='/zubaer-ahmed-PDF-TEST/';
type Setup=(doc:PDFDocument)=>void;
const twoPages:Setup=doc=>{doc.addPage([600,800]).drawText('Page one',{x:40,y:740,size:16});doc.addPage([500,700]).drawText('Page two',{x:40,y:640,size:16});};
async function open(page:Page,setup:Setup=twoPages){
  const doc=await PDFDocument.create();setup(doc);
  await page.goto(base+'#/tools/forms');
  await page.locator('[data-file-input]').setInputFiles({name:'plain.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
  await expect(page.locator('[data-form-fields]')).toContainText('form fields');
  await expect(page.locator('[data-page-label]')).toContainText('Page 1 /');
}
const create=(page:Page)=>page.locator('[name=formTask]').selectOption('create');
const add=(page:Page,label:string)=>page.getByRole('button',{name:'+ '+label,exact:true}).click();
const card=(page:Page)=>page.locator('[data-builder-list] details[open]');
async function exported(page:Page){
  await page.locator('[data-run]').click();await expect(page.locator('[data-pdf-review-status]')).toContainText('Page 1 /');
  const pending=page.waitForEvent('download');await page.locator('.df2-output').click();
  return PDFDocument.load(await readFile((await(await pending).path())!));
}
const rect=(doc:PDFDocument,name:string)=>doc.getForm().getField(name).acroField.getWidgets()[0]!.getRectangle();

test('adds real text, checkbox and dropdown fields that can be filled after export',async({page})=>{
  await open(page);await expect(page.locator('[data-form-fields]')).toContainText('no form fields yet');await create(page);
  await add(page,'Text field');await expect(card(page).getByLabel('Field name')).toBeFocused();
  await card(page).getByLabel('Field name').fill('Customer');await card(page).getByLabel('Required').check();
  await page.locator('[data-page-next]').click();await expect(page.locator('[data-page-label]')).toContainText('Page 2 / 2');
  await add(page,'Checkbox');await card(page).getByLabel('Field name').fill('Approved');
  await add(page,'Dropdown');await card(page).getByLabel('Field name').fill('Country');await card(page).getByLabel('Choices, one per line').fill('DE\nBE\n\nNL');
  const doc=await exported(page),form=doc.getForm();
  expect(form.getFields().map(field=>field.getName())).toEqual(['Customer','Approved','Country']);
  expect(form.getTextField('Customer').isRequired()).toBe(true);expect(form.getDropdown('Country').getOptions()).toEqual(['DE','BE','NL']);
  expect(doc.getPages().map(item=>item.node.Annots()?.size()??0)).toEqual([1,2]);
  const box=rect(doc,'Approved');expect(Math.abs(box.width-box.height)).toBeLessThan(1);
  // The draft survives the result page, and the exported file fills like any other form.
  await page.goBack();await expect(page.locator('[data-builder-list] details')).toHaveCount(3);
  page.on('dialog',dialog=>dialog.accept());
  await page.locator('[data-add-file]').setInputFiles({name:'fillable.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
  await expect(page.locator('[name=formTask]')).toHaveValue('fill');await page.getByLabel('Customer',{exact:true}).fill('Zubaer');
  expect((await exported(page)).getForm().getTextField('Customer').getText()).toBe('Zubaer');
});
test('dragging, resizing, keyboard and typed positions all control the exported widget',async({page})=>{
  await open(page);await create(page);await add(page,'Text field');await card(page).getByLabel('Field name').fill('Moved');
  const box=page.locator('.df2-builder-box'),canvas=(await page.locator('[data-page-canvas]').boundingBox())!;await box.scrollIntoViewIfNeeded();
  const start=(await box.boundingBox())!;await page.mouse.move(start.x+20,start.y+start.height/2);await page.mouse.down();await page.mouse.move(start.x+20+canvas.width*.2,start.y+start.height/2+canvas.height*.1,{steps:5});await page.mouse.up();
  await expect.poll(async()=>Number(await card(page).getByLabel('From left (%)').inputValue())).toBeCloseTo(30,0);
  await expect.poll(async()=>Number(await card(page).getByLabel('From top (%)').inputValue())).toBeCloseTo(20,0);
  const width=Number(await card(page).getByLabel('Width (%)').inputValue()),handle=(await box.locator('[data-resize]').boundingBox())!;
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+canvas.width*.1,handle.y+handle.height/2,{steps:4});await page.mouse.up();
  await expect.poll(async()=>Number(await card(page).getByLabel('Width (%)').inputValue())).toBeCloseTo(width+10,0);
  await card(page).getByLabel('From left (%)').fill('25');await card(page).getByLabel('From top (%)').fill('40');await card(page).getByLabel('From top (%)').press('Tab');
  await box.focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');await page.keyboard.press('Shift+ArrowDown');
  await expect(card(page).getByLabel('From left (%)')).toHaveValue('25.5');await expect(card(page).getByLabel('From top (%)')).toHaveValue('40.5');
  const height=Number(await card(page).getByLabel('Height (%)').inputValue()),result=rect(await exported(page),'Moved');
  expect(result.x).toBeCloseTo(153,0);expect(result.y+result.height).toBeCloseTo(800*(1-.405),0);expect(result.height).toBeCloseTo(8*height,0);
});
test('fields cannot leave the page or shrink below a usable size',async({page})=>{
  await open(page);await create(page);await add(page,'Checkbox');
  await card(page).getByLabel('From left (%)').fill('400');await card(page).getByLabel('From left (%)').press('Tab');
  expect(Number(await card(page).getByLabel('From left (%)').inputValue())).toBeLessThanOrEqual(97);
  await card(page).getByLabel('Width (%)').fill('0');await card(page).getByLabel('Width (%)').press('Tab');expect(Number(await card(page).getByLabel('Width (%)').inputValue())).toBeGreaterThanOrEqual(1.3);
  await card(page).getByLabel('Page',{exact:true}).fill('9');await card(page).getByLabel('Page',{exact:true}).press('Tab');await expect(card(page).getByLabel('Page',{exact:true})).toHaveValue('2');await expect(page.locator('[data-page-label]')).toContainText('Page 2 / 2');
  expect((await exported(page)).getPage(1).node.Annots()?.size()).toBe(1);
});
test('a field on a cropped, sideways page is exported exactly where it was shown',async({page})=>{
  await open(page,doc=>{const sheet=doc.addPage([600,800]);sheet.setCropBox(50,100,400,500);sheet.setRotation(degrees(90));});
  await create(page);await add(page,'Text field');await card(page).getByLabel('Field name').fill('Sideways');
  const canvas=(await page.locator('[data-page-canvas]').boundingBox())!,shown=(await page.locator('.df2-builder-box').boundingBox())!;
  const bytes=await (await exported(page)).save();page.on('dialog',dialog=>dialog.accept());await page.goBack();
  await page.locator('[data-add-file]').setInputFiles({name:'sideways.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)});
  const widget=page.getByLabel('On page 1: Sideways',{exact:true});await expect(widget).toBeVisible();
  const again=(await page.locator('[data-page-canvas]').boundingBox())!,placed=(await widget.boundingBox())!;
  for(const [axis,size] of [['x','width'],['y','height']] as const){
    expect((placed[axis]-again[axis])/again[size]).toBeCloseTo((shown[axis]-canvas[axis])/canvas[size],2);
    expect(placed[size]/again[size]).toBeCloseTo(shown[size]/canvas[size],2);
  }
});
test('empty, duplicate and already used names stop with a clear message',async({page})=>{
  await open(page,doc=>{const sheet=doc.addPage([600,800]);doc.getForm().createTextField('Taken').addToPage(sheet,{x:40,y:700,width:200,height:24});});
  await create(page);await expect(page.getByLabel('On page 1: Taken',{exact:true})).toHaveCount(0);
  const status=page.locator('[data-run-status]');await page.locator('[data-run]').click();await expect(status).toContainText('Add at least one form field');
  await add(page,'Text field');await card(page).getByLabel('Field name').fill('Taken');await page.locator('[data-run]').click();await expect(status).toContainText('already has a field named "Taken"');
  await card(page).getByLabel('Field name').fill('Same');await add(page,'Checkbox');await card(page).getByLabel('Field name').fill('Same');await page.locator('[data-run]').click();await expect(status).toContainText('unique');
  await page.locator('.df2-builder-box[aria-pressed=true]').press('Delete');await expect(page.locator('[data-builder-list] details')).toHaveCount(1);
  expect((await exported(page)).getForm().getFields().map(field=>field.getName())).toEqual(['Taken','Same']);
});
test('the builder is accessible and fits a phone screen',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page);await showOptions(page);await create(page);await add(page,'Dropdown');
  const audit=async()=>(await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']).analyze()).violations.map(({id,nodes})=>({id,targets:nodes.map(node=>node.target)}));
  expect(await audit()).toEqual([]);await page.locator('[data-close-options]').click();await expect(page.locator('.df2-builder-box')).toBeVisible();expect(await audit()).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('fields of a printed form are found, named and can be filled after export',async({page})=>{
  const doc=await PDFDocument.create(),font=await doc.embedFont('Helvetica'),sheet=doc.addPage([500,700]);
  for(const [text,x,y] of [['Name:',40,600],['Date of birth ______________',40,570],['I agree',58,502],['Signature',330,188]] as const)sheet.drawText(text,{x,y,size:11,font});
  for(const [x,y,to] of [[90,598,300],[260,200,440]] as const)sheet.drawLine({start:{x,y},end:{x:to,y},thickness:.7});sheet.drawRectangle({x:40,y:500,width:11,height:11,borderWidth:.8});
  await page.goto('/zubaer-ahmed-PDF-TEST/#/tools/forms');await page.locator('[data-file-input]').setInputFiles({name:'printed.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
  await page.locator('[name=formTask]').selectOption('create');await expect(page.locator('.df2-builder-overlay')).toBeVisible();await page.getByRole('button',{name:'Find fields automatically'}).click();
  await expect(page.locator('[data-builder-status]')).toContainText('Found 4 places to fill in');await expect(page.locator('.df2-builder-box')).toHaveCount(4);
  await page.getByRole('button',{name:'Find fields automatically'}).click();await expect(page.locator('[data-builder-status]')).toContainText('already have a field');await expect(page.locator('.df2-builder-box')).toHaveCount(4);
  await page.getByRole('button',{name:'+ Radio button'}).click();await page.getByRole('button',{name:'+ Radio button'}).click();await expect(page.locator('.df2-builder-box[data-type=radio]')).toHaveCount(2);
  await page.locator('[data-run]').click();await expect(page.locator('.df2-output')).toBeVisible();const pending=page.waitForEvent('download');await page.locator('.df2-output').click();
  const form=(await PDFDocument.load(await readFile((await(await pending).path())!))).getForm();expect(form.getFields().map(field=>field.getName())).toEqual(['Name','Date of birth','I agree','Signature','Radio button 1']);
  form.getTextField('Name').setText('Zubaer');form.getCheckBox('I agree').check();expect(form.getRadioGroup('Radio button 1').getOptions()).toEqual(['Answer 1','Answer 2']);
});
