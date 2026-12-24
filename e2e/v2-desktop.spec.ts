import {test,expect,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {PDFDocument,StandardFonts} from 'pdf-lib';
const base='/zubaer-ahmed-PDF-TEST/';
async function pdf(name:string,pages=3){const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);for(let i=1;i<=pages;i++)doc.addPage([420,594]).drawText(`${name} page ${i}`,{x:40,y:520,size:20,font});return {name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};}
const tabs=(page:Page)=>page.getByRole('group',{name:'Open documents'});
async function openAt(page:Page,file:Awaited<ReturnType<typeof pdf>>){const chooser=page.waitForEvent('filechooser');await page.keyboard.press('Control+o');await (await chooser).setFiles(file);await expect(tabs(page).locator('[data-active]')).toContainText(file.name);await expect(page.locator('.df2-reader-text').first()).toBeVisible();}
const audit=async(page:Page)=>expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']).analyze()).violations.map(item=>({id:item.id,targets:item.nodes.map(node=>node.target)}))).toEqual([]);

test('the start page offers opening, the main tools and the recent documents',async({page})=>{
  await page.goto(base);await expect(page.getByRole('heading',{name:'Welcome to DocFlow'})).toBeVisible();await audit(page);
  const chooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'Select files'}).click();await (await chooser).setFiles(await pdf('Contract'));
  await expect(page).toHaveURL(/preview\/work$/);await expect(page.locator('.df2-reader-text').first()).toContainText('Contract page 1');
  await page.getByRole('link',{name:'DocFlow home'}).click();const row=page.locator('.dt-recent tbody tr');await expect(row).toHaveCount(1);await expect(row).toContainText('Opened');
  await page.getByRole('button',{name:'Picture view'}).click();await expect(page.locator('.dt-recent-grid li')).toHaveCount(1);await audit(page);await page.reload();
  await page.getByRole('link',{name:'See all tools'}).click();await expect(page.getByRole('heading',{name:'All tools',level:1})).toBeVisible();await expect(page.locator('.dt-group').first()).toHaveText('Main tools');await audit(page);
});
test('several documents stay open in tabs, and unsaved comments survive switching',async({page})=>{
  await page.goto(base);await openAt(page,await pdf('First'));await openAt(page,await pdf('Second',2));await expect(tabs(page).locator('.dt-tab')).toHaveCount(2);
  // The quick tool opens the comment editor with the pen ready.
  await page.getByRole('toolbar',{name:'Quick tools'}).getByRole('button',{name:'Add note'}).click();await expect(page).toHaveURL(/annotate\/work$/);await expect(tabs(page).locator('.dt-tab')).toHaveCount(2);
  await expect(page.locator('[data-ph-do="add:comment"][aria-pressed=true]')).toHaveCount(1);const box=(await page.locator('[data-page-canvas]').boundingBox())!;await page.mouse.click(box.x+120,box.y+150);
  await expect(page.locator('.df2-edit-object')).toHaveCount(1);await page.getByRole('textbox',{name:'Note text'}).fill('Please check');
  await tabs(page).getByRole('button',{name:'First.pdf',exact:true}).click();await expect(page.locator('.df2-reader-text').first()).toContainText('First page 1');await expect(tabs(page).getByLabel('Unsaved changes')).toHaveCount(1);
  await tabs(page).getByRole('button',{name:/^Second.pdf/}).click();await expect(page).toHaveURL(/annotate\/work$/);await expect(page.locator('.df2-edit-object')).toHaveCount(1);
  // Going home keeps the work as well, and closing asks first.
  await page.getByRole('link',{name:'DocFlow home'}).click();let asked=0;page.on('dialog',dialog=>{asked++;void (asked===1?dialog.dismiss():dialog.accept());});
  await page.getByRole('button',{name:'Close Second.pdf'}).click();await expect(tabs(page).locator('.dt-tab')).toHaveCount(2);
  await page.getByRole('button',{name:'Close Second.pdf'}).click();await expect(tabs(page).locator('.dt-tab')).toHaveCount(1);
  await page.getByRole('button',{name:'Close First.pdf'}).click();await expect(tabs(page).locator('.dt-tab')).toHaveCount(0);expect(asked).toBe(2);
});
test('the top bar continues with the open document and can keep changes first',async({page})=>{
  await page.goto(base);await openAt(page,await pdf('Report'));
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Organize pages'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(3);await expect(tabs(page).locator('.dt-tab')).toHaveCount(1);
  await page.locator('.df2-plan-check').first().check();await page.getByRole('toolbar',{name:'Document tools'}).getByRole('button',{name:'Delete'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(2);
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Edit PDF'}).click();const ask=page.getByRole('dialog',{name:'Keep your changes?'});await ask.getByRole('button',{name:'Cancel'}).click();await expect(page.locator('.df2-plan-row')).toHaveCount(2);
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Edit PDF'}).click();await ask.getByRole('button',{name:'Keep changes'}).click();
  await expect(page).toHaveURL(/edit-pdf\/work$/);await expect(page.locator('[data-page-label]')).toContainText('/ 2');await expect(tabs(page).locator('.dt-tab')).toHaveCount(1);
  await page.locator('.df2-crumbs').getByRole('link',{name:'All tools'}).click();await expect(page).toHaveURL(/preview\/work$/);await expect(page.locator('.dt-tools')).toBeVisible();
});
test('panels, page number, zoom and shortcuts work as in a desktop program',async({page})=>{
  await page.goto(base);await openAt(page,await pdf('Manual',5));await audit(page);const stage=page.locator('.df2-page-stage'),side=page.getByRole('navigation',{name:'Side panels'});
  const before=(await stage.boundingBox())!.width;await page.keyboard.press('F4');await expect(page.locator('.dt-tools')).toBeHidden();await expect.poll(async()=>(await stage.boundingBox())!.width).toBeGreaterThan(before+200);
  await page.getByRole('button',{name:'Show tool list'}).click();await expect(page.locator('.dt-tools')).toBeVisible();
  await side.getByRole('button',{name:'Bookmarks'}).click();await expect(page.getByRole('complementary',{name:'Comments and bookmarks'})).toContainText('This document has no bookmarks.');await side.getByRole('button',{name:'Bookmarks'}).click();await expect(page.getByRole('complementary',{name:'Comments and bookmarks'})).toBeHidden();
  await side.getByRole('spinbutton',{name:'Page number'}).fill('4');await page.keyboard.press('Enter');await expect(page.locator('[data-page-label]')).toContainText('Page 4 / 5');
  await stage.focus();await page.keyboard.press('End');await expect(page.locator('[data-page-label]')).toContainText('Page 5 / 5');await page.keyboard.press('ArrowLeft');await expect(page.locator('[data-page-label]')).toContainText('Page 4 / 5');
  await page.keyboard.press('Control+=');await expect(page.locator('[data-zoom-label]')).toHaveText('115%');await page.keyboard.press('Control+2');await expect(page.locator('[data-zoom-label]')).toHaveText('100%');
  await page.getByRole('button',{name:'Menu',exact:true}).click();const menu=page.getByRole('dialog',{name:'Menu'});await expect(menu.getByRole('button',{name:'Print'})).toBeVisible();const spot=(await menu.boundingBox())!;expect(spot.x).toBeLessThan(40);expect(spot.y).toBeLessThan(60);
  await menu.getByRole('button',{name:'Keyboard shortcuts'}).click();await expect(page.getByRole('dialog',{name:'Keyboard shortcuts'})).toContainText('Go to page');await audit(page);await page.keyboard.press('Escape');
  await stage.focus();await page.keyboard.press('u');await expect(page).toHaveURL(/annotate\/work$/);await expect(page.locator('[data-ph-do="add:native-highlight"][aria-pressed=true]')).toHaveCount(1);
  for(const width of [900,1024,1366,1920]){await page.setViewportSize({width,height:760});await expect(page.locator('[data-run]')).toBeInViewport({ratio:1});expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);}
});
test('text being typed survives when the page is drawn again',async({page})=>{
  await page.goto(base);await openAt(page,await pdf('Letter'));await page.getByRole('button',{name:'Add note'}).click();await expect(page).toHaveURL(/annotate\/work$/);
  const note=page.getByRole('toolbar',{name:'Document tools'}).getByRole('button',{name:'Note'});await expect(note).toHaveAttribute('aria-pressed','true');await page.keyboard.press('Escape');await expect(note).not.toHaveAttribute('aria-pressed','true');
  await note.press('Enter');
  const field=page.locator('textarea[name=editorText]');await field.selectText();await page.keyboard.type('First half');
  await page.keyboard.press('Control+=');await expect(page.locator('[data-zoom-label]')).toHaveText('115%');await page.waitForTimeout(600);
  await expect(field).toBeFocused();await page.keyboard.type(', second half');await expect(field).toHaveValue('First half, second half');
  await field.blur();await expect(page.locator('.df2-edit-object')).toHaveAccessibleName(/First half, second half/);
  // Everything typed after the zoom is one undo step, everything before it another.
  const undo=page.getByRole('group',{name:'Document actions'}).getByRole('button',{name:'Undo last change'});
  await undo.click();await expect(page.locator('.df2-edit-object')).toHaveAccessibleName('comment on page 1: First half');
  await undo.click();await expect(page.locator('.df2-edit-object')).toHaveAccessibleName(/Add your note/);
});
test('Escape stops a tool and Delete removes the selected item, wherever the keyboard is',async({page})=>{
  await page.goto(base);await openAt(page,await pdf('Letter'));await page.getByRole('button',{name:'Add note'}).click();
  const note=page.getByRole('toolbar',{name:'Document tools'}).getByRole('button',{name:'Note'}),item=page.locator('.df2-edit-object');await expect(note).toHaveAttribute('aria-pressed','true');
  await note.focus();await page.keyboard.press('Escape');await expect(note).not.toHaveAttribute('aria-pressed','true');
  await note.press('Enter');await expect(item).toHaveCount(1);await note.focus();
  await page.keyboard.press('Delete');await expect(item).toHaveCount(0);
  await note.press('Enter');await expect(item).toHaveAttribute('aria-pressed','true');await note.focus();await page.keyboard.press('Escape');await expect(item).toHaveAttribute('aria-pressed','false');
  // In a text field the same keys only change the text.
  await item.click();const field=page.locator('textarea[name=editorText]');await field.fill('Keep me');await field.press('Backspace');await expect(item).toHaveCount(1);await expect(field).toHaveValue('Keep m');
});
