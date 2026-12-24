import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {PDFDict,PDFDocument,PDFHexString,PDFName,PDFString,StandardFonts} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
const base='/zubaer-ahmed-PDF-TEST/';
async function reviewed(){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);for(const text of ['Offer','Terms'])doc.addPage([420,594]).drawText(text,{x:40,y:520,size:22,font});
  const add=(page:number,values:Record<string,unknown>)=>{const ref=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Text',Rect:[60,430,80,450],...values} as never));doc.getPage(page).node.addAnnot(ref);return ref;};
  const root=add(1,{T:PDFString.of('Anna'),Contents:PDFHexString.fromText('Is this right?'),M:PDFString.of('D:20260105100000Z')});add(1,{T:PDFString.of('Ben'),Contents:PDFString.of('Yes, checked.'),IRT:root,RT:'R',M:PDFString.of('D:20260106100000Z')});
  return {name:'offer.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};
}
async function open(page:Page,tool:string){await page.goto(base+'#/tools/'+tool);await page.locator('[data-file-input]').setInputFiles(await reviewed());}
async function save(page:Page):Promise<Buffer>{await page.locator('[data-run]').click();await expect(page.locator('.df2-output')).toBeVisible();const pending=page.waitForEvent('download');await page.locator('.df2-output').click();return readFile((await(await pending).path())!);}
const notes=async(bytes:Buffer)=>{const doc=await PDFDocument.load(bytes),read=(dict:PDFDict,key:string)=>{const value=dict.lookup(PDFName.of(key));return value instanceof PDFHexString||value instanceof PDFString?value.decodeText():'';};return doc.getPages().flatMap((page,i)=>(page.node.Annots()?.asArray()??[]).map(ref=>doc.context.lookup(ref,PDFDict)).map(dict=>({page:i+1,text:read(dict,'Contents'),author:read(dict,'T'),answer:dict.has(PDFName.of('IRT')),state:read(dict,'State')})));};

test('comments are listed with answers; replies and a status are saved in the file',async({page})=>{
  await open(page,'annotate');const panel=page.getByRole('region',{name:/^Comments/}),comment=panel.locator('[data-comment]');
  await expect(panel.getByRole('heading')).toHaveText('Comments (1)');await expect(comment).toContainText('Is this right?');await expect(comment.getByRole('list',{name:'Replies'})).toContainText('Yes, checked.');
  await panel.getByLabel('Your name on new comments').fill('Zubaer');await panel.getByLabel('Your name on new comments').blur();
  await comment.getByRole('button',{name:/Is this right/}).click();await expect(page.locator('[data-page-label],[data-dt-page]').first()).toBeVisible();await expect(page.locator('.df2-edit-object[aria-pressed=true]')).toHaveAccessibleName(/Is this right/);
  await comment.getByRole('button',{name:'Reply',exact:true}).click();await panel.getByLabel('Your reply').fill('<b>Danke</b>, das passt.');
  // A redraw while writing must not lose the answer.
  await page.keyboard.press('Control+=');await page.waitForTimeout(400);await expect(panel.getByLabel('Your reply')).toHaveValue('<b>Danke</b>, das passt.');
  await panel.getByRole('button',{name:'Reply',exact:true}).click();await expect(comment).toContainText('<b>Danke</b>, das passt.');await comment.getByLabel('Status of this comment').selectOption('Completed');
  expect((await new AxeBuilder({page}).include('.df2-comments').analyze()).violations.map(item=>item.id)).toEqual([]);
  await page.getByRole('group',{name:'Document actions'}).getByRole('button',{name:'Undo last change'}).click();await expect(comment.getByLabel('Status of this comment')).toHaveValue('None');await comment.getByLabel('Status of this comment').selectOption('Completed');
  const list=await notes(await save(page));expect(list).toHaveLength(4);expect(list[2]).toEqual({page:2,text:'<b>Danke</b>, das passt.',author:'Zubaer',answer:true,state:''});expect(list[3]).toMatchObject({author:'Zubaer',answer:true,state:'Completed'});
});
test('a new note can be answered, a reply can be removed, and the viewer shows the conversation',async({page})=>{
  await open(page,'annotate');const panel=page.getByRole('region',{name:/^Comments/});await expect(panel.getByRole('heading')).toHaveText('Comments (1)');
  await page.getByRole('toolbar',{name:'Document tools'}).getByRole('button',{name:'Note'}).press('Enter');await page.locator('textarea[name=editorText]').fill('Second thought');await page.locator('textarea[name=editorText]').blur();
  await expect(panel.getByRole('heading')).toHaveText('Comments (2)');const mine=panel.locator('[data-comment]').first();await expect(mine).toContainText('Second thought');
  for(const text of ['One','Two']){await mine.getByRole('button',{name:'Reply',exact:true}).click();await panel.getByLabel('Your reply').fill(text);await panel.getByLabel('Your reply').press('Control+Enter');await expect(mine).toContainText(text);}
  await mine.getByRole('button',{name:'Remove this reply'}).first().click();await expect(mine.getByRole('listitem')).toHaveCount(1);
  const bytes=await save(page);expect((await notes(bytes)).map(item=>item.text)).toEqual(['Second thought','Two','Is this right?','Yes, checked.']);
  await page.goto(base+'#/tools/preview');page.on('dialog',dialog=>void dialog.accept());await page.locator('[data-file-input]').setInputFiles({name:'saved.pdf',mimeType:'application/pdf',buffer:bytes});
  await page.getByRole('button',{name:'Comments',exact:true}).first().click();await expect(page.locator('[data-dt-info]')).toContainText('↳ Two');await expect(page.locator('[data-dt-info]')).toContainText('↳ Yes, checked.');
});

test('the hint on the page never catches the tap that places a note',async({page})=>{
  await page.setViewportSize({width:1100,height:688});await open(page,'annotate');await expect(page.getByRole('region',{name:/^Comments/}).getByRole('heading')).toHaveText('Comments (1)');
  await page.getByRole('toolbar',{name:'Document tools'}).getByRole('button',{name:'Note'}).click();const hint=page.locator('.ph-toast');await expect(hint).toBeVisible();
  const box=(await hint.boundingBox())!;await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await expect(page.locator('textarea[name=editorText]')).toBeVisible();
});
