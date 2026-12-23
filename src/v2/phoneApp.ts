import {getTool,mainTools} from './catalog';
import {icon,toolIcon} from './icons';
import type {RecentFile} from './recentFiles';
import type {V2PageEditor} from './pageEditor';

const esc=(value:string):string=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const fileSize=(value:number):string=>value<1024?value+' B':value<1048576?(value/1024).toFixed(1)+' KB':(value/1048576).toFixed(1)+' MB';

export type PhoneTab='home'|'tools'|'more';
export const phoneTab=():PhoneTab=>location.hash==='#/all-tools'?'tools':location.hash==='#/more'?'more':'home';
export type PhoneLayout='viewer'|'page'|'settings'|'grid'|'files'|'organize';
const layouts:Record<string,PhoneLayout>={
  preview:'viewer','edit-pdf':'page','sign-visual':'page',forms:'page','redact-secure':'page',organize:'organize',split:'grid','remove-pages':'grid','extract-pages':'grid','pdf-to-images':'grid',
  merge:'files','images-to-pdf':'files',compare:'files',workflow:'files',batch:'files'
};
export const phoneLayout=(id:string):PhoneLayout=>layouts[id]??'settings';
/** Short names leave room for undo, redo and Save in the top bar. */
export const phoneTitle=(id:string,name:string):string=>({'sign-visual':'Sign',organize:'Organize'})[id]??name;
/** Tools that are mainly a set of choices show them straight away. */
export const opensSettings=(id:string):boolean=>phoneLayout(id)==='settings'&&!['repair-pdf','metadata','extract-images'].includes(id)||id==='workflow'||id==='batch';
/** These keep the page clear for editing, so Save sits in the top bar. */
export const savesFromTop=(id:string):boolean=>['edit-pdf','sign-visual','organize','forms'].includes(id);

export function tabsMarkup(active:PhoneTab):string{
  const tab=(id:PhoneTab,href:string,name:string,label:string)=>`<a href="${href}" ${active===id?'aria-current="page"':''}>${icon(name)}<span>${label}</span></a>`;
  return `<nav class="ph-tabs" aria-label="App sections">${tab('home','#/','home','Home')}<button type="button" data-ph-create aria-haspopup="dialog">${icon('create')}<span>Create</span></button>${tab('tools','#/all-tools','tools','Tools')}${tab('more','#/more','settings','More')}</nav>`;
}
export function recentRows(items:readonly RecentFile[],menu=true):string{
  const time=(at:Date)=>at.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  return items.map(item=>{
    const kind=item.file.name.split('.').pop()!.slice(0,4).toUpperCase();
    return `<li class="ph-file"><button type="button" class="ph-file-open" data-ph-recent="${item.id}">${item.thumb?`<img src="${item.thumb}" alt="">`:`<span class="ph-badge" aria-hidden="true">${esc(kind)}</span>`}<span class="ph-file-text"><b>${esc(item.file.name)}</b><small>${esc(kind)} · ${fileSize(item.file.size)} · ${item.result?'Saved':'Opened'} ${time(item.at)}</small></span></button>${menu?`<button type="button" class="ph-icon" data-ph-recent-menu="${item.id}" aria-label="Actions for ${esc(item.file.name)}">${icon('more')}</button>`:''}</li>`;
  }).join('');
}
export function phoneHome(items:readonly RecentFile[],active:PhoneTab):string{
  const quick=mainTools.map(id=>`<a href="#/tools/${id}" data-ph-main="${id}"><span>${toolIcon(id)}</span>${esc(getTool(id)!.name)}</a>`).join('');
  if(active==='home')return `<section class="ph-home" aria-labelledby="ph-home-title"><h1 id="ph-home-title" class="df2-sr-only">DocFlow home</h1>
    <nav class="ph-quick" aria-label="Main tools">${quick}</nav>
    <h2>Recent</h2>
    ${items.length?`<ul class="ph-files">${recentRows(items)}</ul><p class="ph-note">This list stays in this tab and is cleared when you close it. Save the files you want to keep.</p>`
      :`<div class="ph-empty"><span>${icon('file')}</span><b>No documents yet</b><p>Open a PDF to read, edit, sign or organize it. Your files stay on this phone.</p><button type="button" class="ph-pill ph-pill-main" data-ph-open>Open file</button></div>`}
    ${items.length?`<button type="button" class="ph-fab" data-ph-open>${icon('open')}<span>Open file</span></button>`:''}
  </section>`;
  if(active==='more')return `<section class="ph-more" aria-labelledby="ph-more-title"><h1 id="ph-more-title">More</h1><ul class="ph-rows">
    <li><button type="button" data-open-offline>${icon('offline')}<span><b>Offline and storage</b><small>Prepare DocFlow for use without internet</small></span>${icon('chevron')}</button></li>
    <li><button type="button" data-open-cloud aria-label="Cloud sync">${icon('cloud')}<span><b>Cloud sync</b><small>Favourite and recent tools only, never files</small></span>${icon('chevron')}</button></li>
    <li><button type="button" data-open-search>${icon('search')}<span><b>Find a tool</b><small>Search by what you want to do</small></span>${icon('chevron')}</button></li></ul>
    <p class="ph-note">${icon('shield')}Your PDFs are processed on this device. DocFlow version 2.0.</p></section>`;
  return '<h1 class="df2-sr-only ph-only">Tools</h1>';
}
export function phoneBar(title:string,subtitle:string,actions=''):string{
  return `<div class="ph-bar"><button type="button" class="ph-icon" data-ph-back aria-label="Back">${icon('back')}</button><div class="ph-bar-title"><strong data-ph-title>${esc(title)}</strong>${subtitle?`<small data-ph-subtitle>${esc(subtitle)}</small>`:''}</div>${actions}</div>`;
}
const barButton=(action:string,name:string,label:string,extra='')=>`<button type="button" class="ph-icon" data-ph-do="${action}" aria-label="${label}" ${extra}>${icon(name)}</button>`;
export function workBarActions(id:string):string{
  if(id==='preview')return barButton('find','search','Find text')+barButton('share','share','Share or save')+barButton('menu','more','More actions');
  return (id==='edit-pdf'||id==='sign-visual'||id==='organize'?barButton('undo','undo','Undo last change','disabled')+barButton('redo','redo','Redo change','disabled'):'')+barButton('menu','more','More actions');
}
const tool=(action:string,name:string,label:string,extra='')=>`<button type="button" data-ph-do="${action}" ${extra}>${icon(name)}<span>${label}</span></button>`;
export function workToolbar(id:string):string{
  const content=id==='preview'?tool('go:edit-pdf','edit','Edit')+tool('go:sign-visual','sign','Sign')+tool('go:organize','organize','Organize')+tool('go:pdf-to-images','export','Export')+tool('all-tools','tools','All tools')
    :id==='edit-pdf'?tool('source','editText','Edit text','aria-pressed="false"')+tool('add:text','addText','Add text')+tool('image','image','Image')+tool('add:native-highlight','highlight','Highlight')+tool('add:rectangle','shape','Shape')+tool('add:comment','note','Note')
    :id==='sign-visual'?tool('sheet:draw','sign','Draw')+tool('sheet:type','keyboard','Type')
    :id==='organize'?tool('page:rotate','rotate','Rotate','disabled')+tool('page:up','left','Earlier','disabled')+tool('page:down','right','Later','disabled')+tool('page:copy','copy','Duplicate','disabled')+tool('page:remove','trash','Delete','disabled')+tool('page:view','eye','View','disabled')
    :'';
  return content?`<div class="ph-toolbar" role="toolbar" aria-label="Document tools">${content}</div>`:'';
}

const colours:[string,string][]=[['#17223d','Ink'],['#c5362f','Red'],['#d9730d','Orange'],['#ffd352','Yellow'],['#23805a','Green'],['#2866c8','Blue'],['#5c50c8','Violet'],['#ffffff','White']];
const titles:Record<string,string>={text:'Text',rectangle:'Shape',highlight:'Highlight','native-highlight':'Highlight',comment:'Note',image:'Image',signature:'Signature'};
/** Compact controls for the selected object: text, size, colour, duplicate and delete. */
export function mountObjectControls(host:HTMLElement,editor:V2PageEditor):()=>void{
  let shown='';
  return()=>{
    const item=editor.selection;
    host.hidden=!item;
    if(!item){shown='';host.replaceChildren();return;}
    const hasText=item.kind==='text'||item.kind==='comment'||item.kind==='native-highlight',hasColour=item.kind!=='image'&&item.kind!=='signature';
    if(shown!==item.id){
      shown=item.id;
      host.innerHTML=`<div class="ph-props-head"><b>${titles[item.kind]??'Object'}</b>${item.kind==='signature'?'':`<button type="button" class="ph-icon" data-prop="copy" aria-label="Duplicate">${icon('copy')}</button>`}<button type="button" class="ph-icon" data-prop="delete" aria-label="Delete">${icon('trash')}</button><button type="button" class="ph-icon ph-done" data-prop="done" aria-label="Finish this item">${icon('check')}</button></div>
        ${hasText?`<textarea rows="1" data-prop="text" aria-label="${item.kind==='text'?'Text':'Note text'}" placeholder="${item.kind==='text'?'Type your text':'Add a note'}"></textarea>`:''}
        ${item.kind==='text'?'<label class="ph-size"><span aria-hidden="true">A</span><input type="range" min="7" max="60" step="1" data-prop="size" aria-label="Text size"><span aria-hidden="true">A</span><output></output></label>':''}
        ${hasColour?`<div class="ph-colours" role="group" aria-label="Colour">${colours.map(([value,name])=>`<button type="button" data-colour="${value}" aria-label="${name}"></button>`).join('')}</div>`:''}`;
      // Colours are set in script because the page allows no inline styles.
      host.querySelectorAll<HTMLElement>('[data-colour]').forEach(button=>{button.style.setProperty('--swatch',button.dataset.colour!);});
      host.onclick=event=>{
        const button=event.target instanceof Element?event.target.closest<HTMLElement>('button'):null;if(!button)return;
        if(button.dataset.colour)editor.update({color:button.dataset.colour},true);
        if(button.dataset.prop==='delete')editor.deleteSelected();
        if(button.dataset.prop==='copy')editor.duplicateSelected();
        if(button.dataset.prop==='done')editor.deselect();
      };
      const apply=(event:Event,final:boolean)=>{
        const input=event.target;if(!(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement))return;
        if(input.dataset.prop==='text')editor.update({text:input.value},final);
        if(input.dataset.prop==='size'){editor.update({size:Number(input.value)},final);const output=host.querySelector('output');if(output)output.textContent=input.value+' pt';}
      };
      host.oninput=event=>apply(event,false);host.onchange=event=>apply(event,true);
      const text=host.querySelector<HTMLTextAreaElement>('textarea');
      if(text){
        const starter=item.text==='Your text'||item.text==='Add your note';text.value=starter?'':item.text??'';
        // Opening the keyboard is only useful for something new.
        if(starter)text.focus({preventScroll:true});
      }
    }
    const text=host.querySelector<HTMLTextAreaElement>('textarea'),size=host.querySelector<HTMLInputElement>('[data-prop=size]');
    if(text&&document.activeElement!==text&&item.text!=='Your text'&&item.text!=='Add your note')text.value=item.text??'';
    if(size&&document.activeElement!==size){size.value=String(item.size);host.querySelector('output')!.textContent=Math.round(item.size)+' pt';}
    host.querySelectorAll<HTMLElement>('[data-colour]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.colour===item.color)));
  };
}
