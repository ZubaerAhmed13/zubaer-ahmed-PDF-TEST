import {expect,test,type Page} from '@playwright/test';
import {PDFDocument,PDFName,PDFRawStream,type PDFDict} from 'pdf-lib';
import {readFile} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
import {showOptions} from './helpers/phone';
const base='/zubaer-ahmed-PDF-TEST/';
const upload=async(page:Page,tool:string,files:{name:string;bytes:Uint8Array}[])=>{
  // A fresh document avoids the unsaved-work question between uploads.
  await page.goto('about:blank');await page.goto(base+'#/tools/'+tool);
  await page.locator('[data-file-input]').setInputFiles(files.map(file=>({name:file.name,mimeType:'application/pdf',buffer:Buffer.from(file.bytes)})));
  await expect(page.locator('[data-page-label]')).toContainText('Page 1 /');
};
const plain=async(label='Hello')=>{const doc=await PDFDocument.create();doc.addPage([500,700]).drawText(label,{x:40,y:620,size:20});return doc.save();};
const images=(doc:PDFDocument)=>doc.context.enumerateIndirectObjects().flatMap(([,object])=>object instanceof PDFRawStream&&object.dict.get(PDFName.of('Subtype'))===PDFName.of('Image')?[object]:[]);

test('home page has no leftover preview wording',async({page})=>{
  await page.goto(base);await expect(page.locator('.df2-footer')).toContainText('Version 2.0');
  await expect(page.locator('body')).not.toContainText(/clean-slate|being rebuilt|connected to the new|product preview/i);
});
test('everyday words find the right tool on the home page and in the search window',async({page})=>{
  await page.goto(base);const search=page.locator('[data-tool-search]'),first=page.locator('.df2-toolcard').first();
  for(const [words,name] of [['make pdf smaller','Compress PDF'],['reduce size','Compress PDF'],['fillable','PDF forms']] as const){await search.fill(words);await expect(first).toContainText(name);}
  // Both directions between PDF and Office are found by the name of the Office program.
  await search.fill('');const all=await page.locator('.df2-toolcard').count();
  await search.fill('word');await expect(first).toContainText('Word, Excel & PowerPoint to PDF');await expect(page.locator('.df2-toolcard').filter({hasText:'Export PDF'})).toHaveCount(1);
  await search.fill('pdf to word');await expect(first).toContainText('Export PDF');await search.fill('qqqq');await expect(page.locator('[data-no-tools]')).toBeVisible();
  await search.fill('');await expect(page.locator('.df2-toolcard')).toHaveCount(all);await expect(page.locator('[data-no-tools]')).toBeHidden();
  await page.getByRole('button',{name:'Search PDF tools'}).click();await page.getByLabel('Find PDF tools').fill('make it smaller');await expect(page.locator('.df2-search-results button').first()).toContainText('Compress PDF');
});
test('compression shrinks images with colour profiles and scans saved without JPEG, and keeps their colours',async({page})=>{
  const width=1200,height=900,pixels=new Uint8Array(width*height*3);let seed=7;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){seed=Math.imul(seed,1103515245)+12345>>>0;const at=(y*width+x)*3,noise=(seed>>>16)%9;pixels[at]=150+Math.round(60*Math.sin(x/90))+noise;pixels[at+1]=90+Math.round(50*Math.cos(y/70))+noise;pixels[at+2]=60+noise;}
  const doc=await PDFDocument.create(),context=doc.context,profile=context.register(context.flateStream(new Uint8Array(200),{N:3,Alternate:'DeviceRGB'}));
  for(const space of ['DeviceRGB',['ICCBased',profile]]){
    const stream=PDFRawStream.of(context.obj({Type:'XObject',Subtype:'Image',Width:width,Height:height,BitsPerComponent:8,ColorSpace:space,Filter:'FlateDecode'} as never) as unknown as PDFDict,new Uint8Array(deflateSync(pixels)));
    const sheet=doc.addPage([600,450]),name=sheet.node.newXObject('Photo',context.register(stream));
    sheet.node.set(PDFName.of('Contents'),context.register(context.flateStream(`q 600 0 0 450 0 0 cm ${name} Do Q`)));
  }
  const input=await doc.save();
  // A canvas that has not finished drawing reads as white, so wait for the photo's colours first.
  const colour=()=>page.locator('[data-page-canvas]').evaluate((canvas:HTMLCanvasElement)=>{const data=canvas.getContext('2d')!.getImageData(canvas.width>>1,canvas.height>>1,20,20).data,sum=[0,0,0];for(let i=0;i<data.length;i+=4)for(let c=0;c<3;c++)sum[c]=sum[c]!+data[i+c]!;return sum.map(value=>value/400);});
  // Both files are measured on the same viewer screen, so only the file differs.
  await upload(page,'preview',[{name:'scan.pdf',bytes:input}]);await expect.poll(async()=>{const [,green,blue]=await colour();return green!<200&&blue!<120;},{timeout:15000}).toBe(true);const before=await colour();
  await upload(page,'compress',[{name:'scan.pdf',bytes:input}]);await page.locator('[data-run]').click();await expect(page.locator('[data-compression-summary]')).toContainText('2 images compressed');
  const pending=page.waitForEvent('download');await page.locator('.df2-output').click();const output=await readFile((await(await pending).path())!);
  expect(output.length).toBeLessThan(input.length*.5);
  const saved=images(await PDFDocument.load(output));expect(saved).toHaveLength(2);
  for(const image of saved)expect(image.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
  expect(saved.filter(image=>image.dict.get(PDFName.of('ColorSpace'))!.toString().includes('ICCBased'))).toHaveLength(1);
  await upload(page,'preview',[{name:'smaller.pdf',bytes:output}]);await expect.poll(async()=>{const [,green,blue]=await colour();return green!<200&&blue!<120;},{timeout:15000}).toBe(true);
  const after=await colour();for(let c=0;c<3;c++)expect(Math.abs(after[c]!-before[c]!)).toBeLessThan(4);
});
test('a phone has room to draw a signature, and the placed signature keeps its shape',async({page})=>{
  await page.setViewportSize({width:390,height:844});await upload(page,'sign-visual',[{name:'contract.pdf',bytes:await plain()}]);await showOptions(page);
  const pad=page.locator('.signature-drawing');await expect(pad).toBeInViewport({ratio:1});const box=(await pad.boundingBox())!;
  expect(box.width).toBeGreaterThan(300);expect(box.height).toBeGreaterThan(130);
  await page.mouse.move(box.x+40,box.y+40);await page.mouse.down();await page.mouse.move(box.x+200,box.y+90,{steps:5});await page.mouse.up();
  await page.getByRole('button',{name:'Place drawing',exact:true}).click();const placed=(await page.locator('.df2-edit-signature').boundingBox())!;
  expect(placed.width/placed.height).toBeCloseTo(box.width/box.height,0);
});
test('merge controls are fully visible and usable on a phone',async({page})=>{
  await page.setViewportSize({width:390,height:844});await upload(page,'merge',[{name:'first-document-with-a-long-name.pdf',bytes:await plain('One')},{name:'second.pdf',bytes:await plain('Two')}]);
  const down=page.locator('[data-ph-grip]').first(),remove=page.locator('[data-remove-file="0"]');
  for(const button of [down,remove]){
    const box=(await button.boundingBox())!;expect(Math.min(box.width,box.height)).toBeGreaterThan(39.5);
    expect(await button.evaluate(node=>{const r=node.getBoundingClientRect();return [[r.left+3,r.top+3],[r.right-3,r.bottom-3]].every(([x,y])=>node.contains(document.elementFromPoint(x!,y!)));})).toBe(true);
  }
  const from=(await down.boundingBox())!;await page.mouse.move(from.x+20,from.y+30);await page.mouse.down();await page.mouse.move(from.x+20,from.y+80,{steps:4});await page.mouse.move(from.x+20,from.y+125,{steps:4});await page.mouse.up();
  await expect(page.locator('.df2-file').first()).toContainText('second.pdf');
});
test('Edit PDF starts with changing existing content, and main buttons say what they do',async({page})=>{
  await page.setViewportSize({width:1360,height:900});await upload(page,'edit-pdf',[{name:'letter.pdf',bytes:await plain()}]);
  const existing=page.locator('[data-source-toggle]'),text=page.locator('[data-editor-add=text]');await expect(existing).toBeInViewport({ratio:1});
  // The panel is drawn again once the text of the page is known.
  await expect(existing).toHaveAttribute('aria-pressed','true');await expect.poll(async()=>{const first=await existing.boundingBox(),second=await text.boundingBox();return !!first&&!!second&&first.y<second.y;}).toBe(true);await expect(page.locator('[data-run]')).toContainText('Save edited PDF');
  await upload(page,'rotate',[{name:'letter.pdf',bytes:await plain()}]);await expect(page.locator('[data-run]')).toContainText('Rotate pages');
});
test('interface text is at least 12 pixels on desktop and phone',async({page})=>{
  for(const width of [1360,390]){
    await page.setViewportSize({width,height:844});
    for(const tool of ['','merge','compress','organize']){
      if(tool)await upload(page,tool,[{name:'one.pdf',bytes:await plain()}]);else await page.goto(base);
      const small=await page.evaluate(()=>{const found:string[]=[],walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(walk.nextNode()){const node=walk.currentNode.parentElement!;if(!walk.currentNode.textContent!.trim()||!node.checkVisibility()||node.closest('[aria-hidden=true],script,style'))continue;if(parseFloat(getComputedStyle(node).fontSize)<12)found.push(node.className+': '+walk.currentNode.textContent!.trim().slice(0,30));}return found;});
      expect(small).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
  }
});
