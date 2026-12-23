import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import JSZip from 'jszip';
import {PDFDict,PDFDocument,PDFName,PDFString,StandardFonts,rgb} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
const base='/zubaer-ahmed-PDF-TEST/',n=PDFName.of;
async function letter(pages=2){
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);
  for(let i=1;i<=pages;i++){
    const page=doc.addPage([420,600]);page.drawText('Letter number '+i,{x:40,y:540,size:20,font});
    ['The garden path will be repaired in spring.','Please keep the garden gate closed until then.','Thank you for your patience and help.'].forEach((line,k)=>page.drawText(line,{x:40,y:490-k*18,size:12,font}));
    [['Item','Cost'],['Stones','1,240.50'],['Sand','310.00'],['Work','2,500.00']].forEach((row,k)=>{page.drawText(row[0]!,{x:40,y:400-k*18,size:12,font});page.drawText(row[1]!,{x:240-font.widthOfTextAtSize(row[1]!,12),y:400-k*18,size:12,font});});
  }
  doc.getPage(0).node.addAnnot(doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[40,484,300,502],Border:[0,0,0],A:{S:'URI',URI:PDFString.of('https://example.com/garden')}})));
  return {name:'letter.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};
}
async function open(page:Page,tool:string,pages=2){await page.goto(base+'#/tools/'+tool);await page.locator('[data-file-input]').setInputFiles(await letter(pages));}
async function result(page:Page){await page.locator('[data-run]').click();const pending=page.waitForEvent('download');await page.locator('.df2-output').first().click();return readFile((await(await pending).path())!);}
async function audit(page:Page){const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']).analyze();expect(report.violations.map(({id,nodes})=>({id,targets:nodes.map(node=>node.target)}))).toEqual([]);}
const bar=(page:Page)=>page.getByRole('toolbar',{name:'Document tools'});
async function drag(page:Page,from:[number,number],to:[number,number]){
  const box=(await page.locator('[data-page-canvas]').boundingBox())!,at=([x,y]:[number,number]):[number,number]=>[box.x+x/420*box.width,box.y+y/600*box.height];
  await page.mouse.move(...at(from));await page.mouse.down();await page.mouse.move(...at(to),{steps:8});await page.mouse.up();
}
const annotations=async(bytes:Buffer,page=0)=>{const doc=await PDFDocument.load(bytes);return (doc.getPage(page).node.Annots()?.asArray()??[]).map(ref=>doc.context.lookup(ref,PDFDict)).filter(item=>String(item.get(n('Subtype')))!=='/Link');};

for(const [name,width,height] of [['phone',390,844],['desktop',1360,850]] as const)test(`comments follow the text and are saved as real PDF comments on a ${name}`,async({page})=>{
  await page.setViewportSize({width,height});await open(page,'annotate');await expect(page.locator('[data-run]')).toBeEnabled();
  const stop=()=>page.getByRole('button',{name:'Stop using this tool'}).click();
  await bar(page).getByRole('button',{name:'Highlight',exact:true}).click();await page.waitForTimeout(400);
  await drag(page,[60,107],[120,125]);await expect(page.locator('.df2-edit-native-highlight')).toHaveCount(1);await stop();
  await bar(page).getByRole('button',{name:'Draw',exact:true}).click();await drag(page,[60,160],[200,190]);await drag(page,[60,215],[200,215]);await expect(page.locator('.df2-edit-ink')).toHaveCount(1);await audit(page);await stop();
  await bar(page).getByRole('button',{name:'Shapes'}).click();await page.getByRole('dialog').getByRole('button',{name:'Arrow',exact:true}).click();await drag(page,[300,220],[220,170]);
  await page.getByRole('button',{name:'Blue',exact:true}).click();await page.getByRole('button',{name:'Finish this item'}).click();
  const saved=await result(page),marks=await annotations(saved);
  expect(marks.map(item=>String(item.get(n('Subtype'))))).toEqual(['/Highlight','/Ink','/Line']);
  // Two marked lines of text, and two strokes in one drawing.
  expect(marks[0]!.lookup(n('QuadPoints'))!.toString().match(/[\d.]+/g)).toHaveLength(16);
  const strokes=marks[1]!.lookup(n('InkList'))!.toString().match(/\[/g)!;expect(strokes.length).toBe(3);
  expect(String(marks[2]!.lookup(n('LE')))).toContain('OpenArrow');
});
test('forms are filled with checkmarks, the date and a typed signature',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page,'sign-visual',1);await expect(page.locator('[data-run]')).toBeEnabled();
  await bar(page).getByRole('button',{name:'Check',exact:true}).click();await drag(page,[60,300],[60,300]);await drag(page,[60,340],[60,340]);await expect(page.locator('.df2-edit-check')).toHaveCount(2);
  await page.getByRole('button',{name:'Stop using this tool'}).click();await bar(page).getByRole('button',{name:'Date'}).click();await drag(page,[60,420],[60,420]);await expect(page.locator('.df2-edit-text')).toHaveCount(1);await page.getByRole('button',{name:'Finish this item'}).click();
  await bar(page).getByRole('button',{name:'Signature'}).click();await audit(page);await page.getByRole('button',{name:'Type',exact:true}).click();await page.locator('[name=signatureText]').fill('Ada Example');await page.locator('[data-signature-type]').click();
  await expect(page.locator('.df2-edit-signature')).toHaveCount(1);
  const saved=await result(page);expect(await annotations(saved)).toHaveLength(0);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loaded=await getDocument({data:new Uint8Array(saved)}).promise;
  try{const text=(await(await loaded.getPage(1)).getTextContent()).items.map(item=>'str'in item?item.str:'').join(' ');expect(text).toContain(String(new Date().getFullYear()));}finally{await loaded.destroy();}
});
test('the viewer finds text, opens links, and marks selected text',async({page})=>{
  await page.setViewportSize({width:1360,height:850});await open(page,'preview',3);await expect(page.locator('[data-page-text="1"]')).toContainText('garden path');await audit(page);
  await expect(page.locator('a[data-page-link]')).toHaveAttribute('href','https://example.com/garden');await expect(page.locator('a[data-page-link]')).toHaveAttribute('rel',/noopener/);
  await page.keyboard.press('Control+f');await page.getByRole('searchbox',{name:'Find in this document'}).fill('GARDEN');await expect(page.locator('[data-find-count]')).toHaveText('1 of 6');
  for(let i=0;i<4;i++)await page.getByRole('button',{name:'Next match'}).click();await expect(page.locator('[data-find-count]')).toHaveText('5 of 6');await expect(page.locator('[data-page-label]')).toHaveText('Page 3 / 3');await expect(page.locator('[data-find-hit=current]')).toBeInViewport();
  await page.getByRole('searchbox',{name:'Find in this document'}).fill('nowhere');await expect(page.locator('[data-find-count]')).toHaveText('No matches');await page.keyboard.press('Escape');
  await page.getByRole('spinbutton',{name:'Page number',exact:true}).fill('1');await page.getByRole('button',{name:'Go to page',exact:true}).click();await expect(page.locator('[data-page-label]')).toHaveText('Page 1 / 3');
  const line=page.locator('[data-page-text="1"] span').filter({hasText:'Please keep'});await expect(line).toBeInViewport();
  // The page scrolls smoothly, so its final place has to be reached first.
  let place=-1;await expect.poll(async()=>{const now=Math.round((await line.boundingBox())!.y),same=now===place;place=now;return same;},{intervals:[250]}).toBe(true);
  const box=(await line.boundingBox())!;
  await page.mouse.move(box.x+2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width+60,box.y+box.height/2,{steps:10});await page.mouse.up();
  expect(await page.evaluate(()=>getSelection()!.toString().trim())).toBe('Please keep the garden gate closed until then.');
  await page.getByRole('toolbar',{name:'Selected text'}).getByRole('button',{name:'Strike out'}).click();await expect(page.locator('.df2-edit-strikeout')).toHaveCount(1);await expect(page.locator('[data-run]')).toBeEnabled();
  const marks=await annotations(await result(page));expect(marks.map(item=>String(item.get(n('Subtype'))))).toEqual(['/StrikeOut']);
});
test('a phone reads with search, bookmarks and night mode',async({page})=>{
  await page.setViewportSize({width:390,height:844});await open(page,'preview',2);await expect(page.locator('.ph-page canvas').first()).toBeVisible();
  await page.locator('.ph-bar').getByRole('button',{name:'Find in this document'}).click();await page.getByRole('searchbox').fill('gate');await expect(page.locator('[data-find-count]')).toHaveText('1 of 2');await audit(page);await page.getByRole('button',{name:'Close search'}).click();await expect(page.locator('[data-find-hit]')).toHaveCount(0);
  await page.getByRole('button',{name:'More actions'}).click();await page.getByRole('button',{name:'Go to page'}).click();await page.getByRole('spinbutton',{name:/Page number/}).fill('2');await page.getByRole('button',{name:'Go',exact:true}).click();await expect(page.locator('[data-page-label]')).toHaveText('Page 2 / 2');
  await page.getByRole('button',{name:'More actions'}).click();await page.getByRole('button',{name:'Night mode'}).click();await expect(page.locator('.df2-work')).toHaveAttribute('data-night','');await audit(page);
});
test('Export PDF writes editable Word, Excel and PowerPoint files on the device',async({page})=>{
  const uploads:string[]=[];page.on('request',request=>{if(!['GET','HEAD'].includes(request.method()))uploads.push(request.url());});
  await open(page,'pdf-to-images');const part=async(format:string,path:string)=>{await page.locator('select[name=format]').selectOption(format);const zip=await JSZip.loadAsync(await result(page));const text=await zip.file(path)!.async('string');await page.getByRole('button',{name:'Return to editing'}).click();return {zip,text};};
  const word=await part('docx','word/document.xml');expect(word.text).toContain('The garden path will be repaired in spring.');expect(word.text).toContain('<w:tbl>');expect(word.text).toContain('w:hyperlink');expect(word.text.match(/<w:sectPr>/g)).toHaveLength(2);
  const excel=await part('xlsx','xl/worksheets/sheet1.xml');expect(excel.text).toContain('<v>1240.5</v>');expect(excel.text).toContain('Stones');expect(Object.keys(excel.zip.files).filter(name=>/worksheets\/sheet/.test(name))).toHaveLength(2);
  const slides=await part('pptx','ppt/slides/slide2.xml');expect(slides.text).toContain('Letter number 2');expect(Object.keys(slides.zip.files).some(name=>/media\/page1/.test(name))).toBe(true);
  expect(uploads).toEqual([]);
});
test('Word export keeps a page with a coloured side box in place, and running text on simple pages',async({page})=>{
  const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),sheet=doc.addPage([500,700]);
  sheet.drawRectangle({x:320,y:420,width:140,height:200,color:rgb(.15,.23,.41)});
  for(let i=0;i<8;i++)sheet.drawText(`Main text line number ${i} of the notice`,{x:40,y:600-i*16,size:11,font});
  for(let i=0;i<3;i++)sheet.drawText(`Side note ${i}`,{x:335,y:590-i*18,size:11,font,color:rgb(1,1,1)});
  doc.addPage([500,700]).drawText('A simple second page',{x:40,y:600,size:11,font});
  await page.goto(base+'#/tools/pdf-to-images');await page.locator('[data-file-input]').setInputFiles({name:'notice.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
  await page.locator('select[name=format]').selectOption('docx');await expect(page.getByLabel('Layout')).toBeVisible();await audit(page);
  const text=async(layout:string)=>{await page.getByLabel('Layout').selectOption(layout);const zip=await JSZip.loadAsync(await result(page));await page.getByRole('button',{name:'Return to editing'}).click();return zip.file('word/document.xml')!.async('string');};
  const auto=await text('auto'),boxes=[...auto.matchAll(/<wp:anchor.*?<\/wp:anchor>/gs)].map(match=>match[0]);
  const side=boxes.find(box=>box.includes('Side note 0'))!;expect(side).toContain('Side note 2');expect(side).not.toContain('Main text');expect(side).toContain('w:val="ffffff"');expect(boxes.some(box=>box.includes('behindDoc="1"'))).toBe(true);
  expect(auto.slice(auto.lastIndexOf('</wp:anchor>'))).toContain('A simple second page');expect(auto.match(/<w:sectPr>/g)).toHaveLength(2);
  expect(await text('flow')).not.toContain('<wp:anchor');expect((await text('exact')).split('<wp:anchor').some(box=>box.includes('A simple second page'))).toBe(true);
  await page.locator('select[name=format]').selectOption('xlsx');await expect(page.getByLabel('Layout')).toBeHidden();
});
test('Organize inserts pages from another PDF and blank pages, and extracts a selection',async({page})=>{
  await page.setViewportSize({width:1360,height:850});await open(page,'organize',2);await expect(page.locator('.df2-plan-row')).toHaveCount(2);
  await page.getByRole('checkbox',{name:'Mark page 1, position 1'}).check();await bar(page).getByRole('button',{name:'Insert'}).click();await page.getByRole('button',{name:/Blank page/}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(3);
  const extra=await PDFDocument.create();extra.addPage([333,444]);await bar(page).getByRole('button',{name:'Insert'}).click();const pending=page.waitForEvent('filechooser');await page.getByRole('button',{name:/From another PDF/}).click();await(await pending).setFiles({name:'extra.pdf',mimeType:'application/pdf',buffer:Buffer.from(await extra.save())});
  await expect(page.locator('.df2-plan-row')).toHaveCount(4);await audit(page);
  const all=await PDFDocument.load(await result(page));expect(all.getPages().map(sheet=>sheet.getWidth())).toEqual([420,420,333,420]);
  await page.getByRole('button',{name:'Return to editing'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(4);
  await page.getByRole('checkbox',{name:/Mark inserted page 1/}).check();await bar(page).getByRole('button',{name:'Extract'}).click();const wait=page.waitForEvent('download');await page.locator('.df2-output').click();const part=await PDFDocument.load(await readFile((await(await wait).path())!));expect(part.getPages().map(sheet=>sheet.getWidth())).toEqual([333]);
});
test('Protect PDF can limit printing and copying without a password for opening',async({page})=>{
  await open(page,'protect-pdf',1);await page.getByText('Limit printing, copying and editing').click();await page.getByLabel('Limit what people can do with this PDF').check();
  await page.locator('[data-run]').click();await expect(page.locator('[data-run-status]')).toContainText('permissions password');await page.getByLabel('Permissions password').fill('owner-secret-1');await audit(page);
  const saved=await result(page),{getDocument,PermissionFlag}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loaded=await getDocument({data:new Uint8Array(saved)}).promise;
  try{const allowed=await loaded.getPermissions();expect(allowed).not.toBeNull();expect(allowed).not.toContain(PermissionFlag.PRINT);expect(allowed).not.toContain(PermissionFlag.COPY);}finally{await loaded.destroy();}
  expect(await page.evaluate(()=>JSON.stringify({...localStorage}))).not.toContain('owner-secret-1');
});
test('redaction marks every match of a word and removes it from the result',async({page})=>{
  await open(page,'redact-secure',2);await page.getByLabel('Find text to redact').fill('garden');await page.getByRole('button',{name:'Mark every match'}).click();await expect(page.locator('[data-redact-count]')).toContainText('4 areas · 2 on page 1');
  await page.getByRole('button',{name:'Mark every match'}).click();await expect(page.locator('[data-redact-error]')).toContainText('already marked');
  await page.getByRole('button',{name:'Undo area change'}).click();await expect(page.locator('[data-redact-count]')).toContainText('0 areas');await page.getByRole('button',{name:'Redo area change'}).click();await audit(page);
  await page.locator('[name=confirmRasterization]').check();const saved=await result(page);expect(saved.includes('garden')).toBe(false);expect((await PDFDocument.load(saved)).getPageCount()).toBe(2);
});
test('an item added straight after turning the page lands on the new page and stays selected',async({page})=>{
  await page.setViewportSize({width:1360,height:850});await open(page,'annotate',2);await expect(page.locator('[data-run]')).toBeEnabled();
  // Both presses happen before the next page has been drawn.
  await page.evaluate(()=>{document.querySelector<HTMLElement>('[data-page-next]')!.click();document.querySelector<HTMLElement>('[data-ph-do="add:comment"]')!.click();});
  await expect(page.locator('[data-render-status]')).toHaveText('Page 2 of 2');await expect(page.locator('textarea[name=editorText]')).toBeVisible();
  await page.locator('textarea[name=editorText]').fill('On page two');await page.locator('textarea[name=editorText]').blur();
  const saved=await result(page);expect(await annotations(saved,0)).toHaveLength(0);expect(await annotations(saved,1)).toHaveLength(1);
});
