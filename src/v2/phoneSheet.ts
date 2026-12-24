import {icon} from './icons';

/** One media query decides the layout for both CSS and behaviour: phones, upright or sideways. */
export const PHONE_QUERY='(max-width:740px),(max-height:520px) and (pointer:coarse)';
export const isPhone=():boolean=>matchMedia(PHONE_QUERY).matches;

/** Where the last press happened. On a computer, menus open right there. */
let pressed:HTMLElement|null=null;
addEventListener('pointerdown',event=>{pressed=event.target instanceof Element?event.target.closest<HTMLElement>('button,a'):null;},true);
function besideTrigger(dialog:HTMLDialogElement,trigger:HTMLElement|null):void{
  const anchor=pressed?.isConnected?pressed:trigger;if(isPhone()||!anchor||anchor===document.body||!anchor.isConnected)return;
  const box=anchor.getBoundingClientRect();if(!box.width)return;
  dialog.classList.add('dt-popup');const width=dialog.offsetWidth,height=dialog.offsetHeight,gap=6,toolbar=!!anchor.closest('.ph-toolbar:not([data-top])');
  const left=toolbar?box.right+gap:box.left,top=toolbar?box.top:box.bottom+gap;
  dialog.style.left=Math.max(8,Math.min(innerWidth-width-8,left))+'px';dialog.style.top=Math.max(8,top+height>innerHeight-8?Math.min(innerHeight-height-8,Math.max(8,toolbar?innerHeight-height-8:box.top-height-gap)):top)+'px';
}
export type SheetItem={icon:string;svg?:string;label:string;detail?:string;/** Keyboard shortcut, shown at the end of the row. */keys?:string;danger?:boolean;disabled?:boolean;checked?:boolean;run:()=>void};
export type SheetSection={title?:string;items:SheetItem[];grid?:boolean};
/** Action sheet that slides up from the bottom. Tap outside, swipe down or press Escape to close it. */
export function openSheet(title:string,sections:SheetSection[],subtitle=''):void{
  document.querySelector<HTMLDialogElement>('.ph-sheet')?.close();
  const trigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const dialog=document.createElement('dialog');dialog.className='ph-sheet';dialog.setAttribute('aria-labelledby','ph-sheet-title');
  const grab=document.createElement('div');grab.className='ph-grab';grab.setAttribute('aria-hidden','true');
  const head=document.createElement('div');head.className='ph-sheet-head';
  const heading=document.createElement('h2');heading.id='ph-sheet-title';heading.textContent=title;head.append(heading);
  if(subtitle){const small=document.createElement('p');small.textContent=subtitle;head.append(small);}
  const close=document.createElement('button');close.type='button';close.className='ph-icon';close.setAttribute('aria-label','Close');close.innerHTML=icon('close');close.addEventListener('click',()=>dialog.close());
  const top=document.createElement('div');top.className='ph-sheet-top';top.append(head,close);
  const body=document.createElement('div');body.className='ph-sheet-body';
  let chosen=false;
  for(const section of sections){
    if(!section.items.length)continue;
    if(section.title){const label=document.createElement('h3');label.textContent=section.title;body.append(label);}
    const list=document.createElement('ul');list.className=section.grid?'ph-sheet-grid':'ph-sheet-list';
    for(const item of section.items){
      const row=document.createElement('li'),button=document.createElement('button');button.type='button';button.disabled=item.disabled===true;
      if(item.danger)button.dataset.danger='';
      const mark=document.createElement('span');mark.className='ph-sheet-icon';mark.innerHTML=item.svg??icon(item.icon);
      const text=document.createElement('span');text.className='ph-sheet-text';const strong=document.createElement('b');strong.textContent=item.label;text.append(strong);
      if(item.detail){const small=document.createElement('small');small.textContent=item.detail;text.append(small);}
      button.append(mark,text);
      if(item.keys){const keys=document.createElement('kbd');keys.textContent=item.keys;button.append(keys);}
      if(item.checked!==undefined){button.setAttribute('aria-pressed',String(item.checked));if(item.checked){const tick=document.createElement('span');tick.className='ph-sheet-tick';tick.innerHTML=icon('check');button.append(tick);}}
      // File pickers and sharing need the original tap, so the action runs in the same event.
      button.addEventListener('click',()=>{chosen=true;dialog.close();item.run();});
      row.append(button);list.append(row);
    }
    body.append(list);
  }
  dialog.append(grab,top,body);
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  dialog.addEventListener('close',()=>{dialog.remove();if(!chosen&&trigger?.isConnected)trigger.focus({preventScroll:true});});
  let start=-1;
  const area=[grab,top];
  for(const node of area){
    node.addEventListener('pointerdown',event=>{if(event.target instanceof Element&&event.target.closest('button'))return;start=event.clientY;node.setPointerCapture(event.pointerId);});
    node.addEventListener('pointermove',event=>{if(start>=0)dialog.style.transform=`translateY(${Math.max(0,event.clientY-start)}px)`;});
    const finish=(event:PointerEvent)=>{if(start<0)return;const moved=event.clientY-start;start=-1;if(moved>90)dialog.close();else dialog.style.transform='';};
    node.addEventListener('pointerup',finish);node.addEventListener('pointercancel',finish);
  }
  document.body.append(dialog);dialog.showModal();besideTrigger(dialog,trigger);
}
/** Opens the system file or camera picker. Resolves with nothing when the person cancels. */
export function pickFiles(accept:string,multiple:boolean,camera=false):Promise<File[]>{
  return new Promise(resolve=>{
    const input=document.createElement('input');input.type='file';input.accept=accept;input.multiple=multiple;input.hidden=true;input.dataset.phonePicker='';
    if(camera)input.setAttribute('capture','environment');
    const done=(files:File[])=>{input.remove();resolve(files);};
    input.addEventListener('change',()=>done([...(input.files??[])]));input.addEventListener('cancel',()=>done([]));
    document.querySelectorAll('[data-phone-picker]').forEach(old=>old.remove());
    document.body.append(input);input.click();
  });
}
let toastTimer=0;
export function clearToast():void{const node=document.querySelector<HTMLElement>('.ph-toast');if(node)node.hidden=true;}
export function toast(message:string):void{
  let node=document.querySelector<HTMLElement>('.ph-toast');
  if(!node){node=document.createElement('div');node.className='ph-toast';node.setAttribute('role','status');document.body.append(node);}
  node.textContent=message;node.hidden=false;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>{node.hidden=true;},3600);
}
/** Asks for a page number in a small window. Resolves with null when it is closed. */
export function askPage(current:number,pages:number):Promise<number|null>{
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');dialog.className='df2-ask';dialog.setAttribute('aria-labelledby','df2-ask-title');
    dialog.innerHTML=`<form><h2 id="df2-ask-title">Go to page</h2><input type="number" inputmode="numeric" min="1" max="${pages}" step="1" required value="${current}" aria-label="Page number, 1 to ${pages}"><p>1 – ${pages}</p><div><button type="button" class="df2-btn df2-btn-outline">Cancel</button><button type="submit" class="df2-btn df2-btn-main">Go</button></div></form>`;
    let page:number|null=null;const field=dialog.querySelector('input')!;
    dialog.querySelector('form')!.addEventListener('submit',event=>{event.preventDefault();page=field.valueAsNumber;dialog.close();});
    dialog.querySelector('[type=button]')!.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
    dialog.addEventListener('close',()=>{dialog.remove();resolve(page);});
    document.body.append(dialog);dialog.showModal();field.select();
  });
}
