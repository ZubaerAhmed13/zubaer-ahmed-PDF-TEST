import {expect,test} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {PDFDocument} from 'pdf-lib';
import {pages} from '../scripts/tool-pages/content.mjs';
const base='/zubaer-ahmed-PDF-TEST/',site='https://docflow-pdf-tools.vercel.app/';
const pdf=async(name:string)=>{const doc=await PDFDocument.create();doc.addPage([400,500]).drawText(name,{x:30,y:440,size:16});return {name,mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};};

test('every tool has a real page with its own title, address, steps, questions and valid data for search engines',async({request})=>{
  const map=await(await request.get(base+'sitemap.xml')).text();expect((map.match(/<loc>/g)??[]).length).toBe(pages.length+2);expect(await(await request.get(base+'robots.txt')).text()).toContain(`Sitemap: ${site}sitemap.xml`);
  // Works against the local build and against the published site.
  const there=async(path:string,type:string)=>{const reply=await request.head(base+path);expect(reply.status(),path).toBe(200);expect(reply.headers()['content-type'],path).toContain(type);},known=new Set(pages.map(entry=>entry.slug));
  for(const entry of pages){
    const reply=await request.get(`${base}tools/${entry.slug}/`),html=await reply.text(),address=`${site}tools/${entry.slug}/`;expect(reply.status(),entry.slug).toBe(200);
    expect(html,entry.slug).toContain(`<link rel="canonical" href="${address}">`);expect(map).toContain(`<loc>${address}</loc>`);expect(html.match(/<h1>/g)).toHaveLength(1);
    const data=[...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(match=>JSON.parse(match[1]!) as {'@type':string});expect(data.map(item=>item['@type'])).toEqual(expect.arrayContaining(['BreadcrumbList','WebApplication','FAQPage']));
    // Ratings are only allowed when real people gave them.
    expect(html).not.toMatch(/aggregateRating|ratingValue|reviewCount/);
    await there(`guides/${entry.slug}.webp`,'image/webp');if(entry.film){await there(`guides/${entry.slug}.mp4`,'video/mp4');expect(data.map(item=>item['@type'])).toContain('VideoObject');}
    for(const [,link] of html.matchAll(/href="\.\.\/\.\.\/tools\/([^"#/]+)\/"/g))expect(known.has(link!),`${entry.slug} → ${link}`).toBe(true);
  }
});
for(const width of [1280,390])test(`pages are clean and accessible at ${width} pixels`,async({page})=>{
  const problems:string[]=[];page.on('console',message=>{if(message.type()==='error')problems.push(message.text());});page.on('pageerror',error=>problems.push(error.message));await page.setViewportSize({width,height:844});
  for(const path of ['tools/','tools/redact-pdf/','tools/pdf-to-excel/']){
    await page.goto(base+path);await expect(page.locator('h1')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),path).toBeLessThanOrEqual(0);
    expect((await new AxeBuilder({page}).analyze()).violations.map(item=>item.id),path).toEqual([]);
  }
  expect(problems).toEqual([]);
});
test('files from the page open in the right tool with the right settings, and are deleted from the hand-over',async({page})=>{
  const messages:string[]=[];page.on('console',message=>{if(message.text().startsWith('The files could not'))messages.push(message.text());});page.on('pageerror',error=>messages.push(error.message));
  await page.goto(base+'tools/pdf-to-excel/');await page.locator('[data-files]').setInputFiles({name:'photo.txt',mimeType:'text/plain',buffer:Buffer.from('x')});await expect(page.getByRole('status')).toHaveText('“photo.txt” does not fit here. Choose PDF files.');
  await page.locator('[data-files]').setInputFiles(await pdf('Zahlen & Köln.pdf'));await expect(page.locator('.df2-work').or(page.locator('.ph-toast')),messages.join(' | ')).toBeVisible();expect(messages).toEqual([]);await expect(page.locator('.df2-work')).toBeVisible();await expect(page).toHaveURL(/#\/tools\/pdf-to-images/);
  await expect(page.locator('.df2-file')).toContainText('Zahlen & Köln.pdf');await expect(page.locator('[name=format]')).toHaveValue('xlsx');await expect(page.locator('[data-page-label]')).toContainText('1');
  expect(await page.evaluate(async()=>[(await indexedDB.databases()).some(item=>item.name==='docflow-page-handoff'),sessionStorage.getItem('docflow-page-handoff')])).toEqual([false,null]);
  // Left behind by a tab that was closed in between.
  await page.evaluate(()=>new Promise<void>(resolve=>{const opening=indexedDB.open('docflow-page-handoff',1);opening.onupgradeneeded=()=>{opening.result.createObjectStore('files').put({name:'old.pdf',type:'',at:Date.now()-300_000,bytes:new ArrayBuffer(1)},0);};opening.onsuccess=()=>{opening.result.close();resolve();};}));await page.goto('about:blank');await page.goto(base);
  await expect.poll(()=>page.evaluate(async()=>(await indexedDB.databases()).some(item=>item.name==='docflow-page-handoff'))).toBe(false);
  await page.goto(base+'tools/merge-pdf/');await page.locator('[data-files]').setInputFiles([await pdf('a.pdf'),await pdf('b.pdf')]);await expect(page.locator('.df2-file')).toHaveCount(2);
});
test('the app links to the pages, and the pages stay reachable after the app was installed for offline use',async({page,browserName})=>{
  await page.goto(base);await expect(page.getByRole('navigation',{name:'How the tools work'}).getByRole('link',{name:'Redact PDF'})).toHaveAttribute('href',base+'tools/redact-pdf/');
  await page.goto(base+'#/tools/compare');await expect(page.getByRole('link',{name:/How it works/})).toHaveAttribute('href',base+'tools/compare-pdf/');
  if(browserName==='chromium')await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>undefined));
  await page.reload();await page.getByRole('link',{name:/How it works/}).click();await expect(page.getByRole('heading',{level:1})).toHaveText('Compare PDF');await page.goto(base+'tools/compare-pdf/');await expect(page.getByRole('heading',{level:1})).toHaveText('Compare PDF');
  await page.setViewportSize({width:390,height:844});await page.goto(base+'#/more');await expect(page.getByRole('link',{name:/How the tools work/})).toHaveAttribute('href',base+'tools/');
});
