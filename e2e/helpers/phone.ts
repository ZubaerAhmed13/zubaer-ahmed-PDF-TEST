import {expect,type Page} from '@playwright/test';
/** Opens the settings of the current tool in the phone layout, whichever control offers them. */
export async function showOptions(page:Page):Promise<void>{
  const pane=page.locator('[data-options-pane]');
  if(/opened/.test(await pane.getAttribute('class')??''))return;
  const button=page.locator('[data-mobile-options]');
  if(await button.isVisible())await button.click();
  else{await page.getByRole('button',{name:'More actions'}).click();await page.getByRole('button',{name:'All settings'}).click();}
  await expect(pane).toHaveClass(/opened/);
}
