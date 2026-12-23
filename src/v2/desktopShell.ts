import {getTool,groups,mainTools,v2Tools} from './catalog';
import {icon,toolIcon} from './icons';
import {fileSize} from './phoneApp';
import type {RecentFile} from './recentFiles';

/** Screens with room for a tool panel, the page and a side bar next to each other. Everything else uses the phone layout or its in-between sizes. */
export const DESKTOP_QUERY='(min-width:900px) and (min-height:521px)';
export const isDesktop=():boolean=>matchMedia(DESKTOP_QUERY).matches;
export type OpenDocument={id:number;name:string;tool:string;dirty:boolean};
export type SidePanel='pages'|'bookmarks'|'comments'|'none';
const esc=(value:string):string=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const setting=(key:string):string|null=>{try{return localStorage.getItem(key);}catch{return null;}};
const remember=(key:string,value:string):void=>{try{localStorage.setItem(key,value);}catch{/* The choice then lasts until the next visit. */}};

export const readPanel=():SidePanel=>{const value=setting('docflow.side-panel');return value==='bookmarks'||value==='comments'||value==='none'?value:'pages';};
export const writePanel=(panel:SidePanel):void=>remember('docflow.side-panel',panel);
export const toolPanelOpen=():boolean=>setting('docflow.tool-panel')!=='0';
export const setToolPanel=(open:boolean):void=>remember('docflow.tool-panel',open?'1':'0');
export const recentAsGrid=():boolean=>setting('docflow.recent-view')==='grid';
export const setRecentGrid=(grid:boolean):void=>remember('docflow.recent-view',grid?'grid':'list');

/** One tab for each open document, as in a desktop program. */
export function documentTabs(documents:readonly OpenDocument[],active:number):string{
  return `<div class="dt-tabs" role="group" aria-label="Open documents">${documents.map(item=>`<div class="dt-tab" ${item.id===active?'data-active':''}><button type="button" data-dt-tab="${item.id}" ${item.id===active?'aria-current="true"':''} title="${esc(item.name)}">${icon('file')}<span>${esc(item.name)}</span>${item.dirty?'<i role="img" aria-label="Unsaved changes"></i>':''}</button><button type="button" class="dt-tab-close" data-dt-close="${item.id}" aria-label="Close ${esc(item.name)}">${icon('close')}</button></div>`).join('')}</div>`;
}
/** Every tool that opens a PDF, in the order people use them. The active one is marked. */
export function toolList(active:string):string{
  const usable=v2Tools.filter(tool=>tool.readiness==='active'&&tool.accepts.split(',').includes('application/pdf')&&tool.id!=='preview'),first=['pdf-to-images','edit-pdf','annotate','sign-visual','merge','organize','compress','protect-pdf'];
  const row=(id:string)=>{const tool=getTool(id)!;return `<li><button type="button" data-dt-tool="${id}" ${id===active?'aria-current="true"':''}><span aria-hidden="true" data-tool-category="${esc(tool.category)}">${toolIcon(id)}</span>${esc(tool.name)}</button></li>`;};
  const rest=usable.filter(tool=>!first.includes(tool.id));
  return `<div class="dt-tools"><ul>${first.map(row).join('')}</ul>${groups.filter(group=>group.id!=='all').map(group=>{const items=rest.filter(tool=>tool.category===group.id);return items.length?`<h2>${esc(group.label)}</h2><ul>${items.map(tool=>row(tool.id)).join('')}</ul>`:'';}).join('')}</div>`;
}
const side=(panel:SidePanel,name:string,label:string)=>`<button type="button" data-dt-panel="${panel}" aria-label="${label}" title="${label}" aria-pressed="false">${icon(name)}</button>`;
/** The narrow bar on the right: panels above, page number, fit and zoom below. */
export function sideBar(viewer:boolean,files:boolean):string{
  return `<nav class="dt-side" aria-label="Side panels"><div class="dt-side-top">${viewer?side('comments','note','Comments')+side('bookmarks','bookmark','Bookmarks'):''}${side('pages',files?'file':'pages',files?'Files and pages':'Page thumbnails')}</div><div class="dt-side-bottom"><label class="dt-page"><input type="number" min="1" step="1" data-dt-page aria-label="Page number" value="1" autocomplete="off"><span data-dt-pages></span></label></div></nav>`;
}
export function infoPanel():string{return `<aside class="dt-info" aria-label="Comments and bookmarks"><div class="df2-pane-title"><strong data-dt-info-title>Comments</strong><button type="button" class="dt-x" data-dt-panel="none" aria-label="Close side panel">${icon('close')}</button></div><div data-dt-info></div></aside>`;}
/** The small toolbar on the page while a document is being read. */
export function quickToolbar():string{
  const button=(action:string,name:string,label:string,key='')=>`<button type="button" data-dt-quick="${action}" title="${label}${key?' ('+key+')':''}" ${action==='select'?'aria-pressed="true"':''}>${icon(name)}<span>${label}</span></button>`;
  return `<div class="ph-toolbar dt-quick" role="toolbar" aria-label="Quick tools">${button('select','cursor','Select text')}${button('add:comment','note','Add note','S')}${button('add:native-highlight','highlight','Highlight text','U')}${button('add:ink','draw','Draw freehand','D')}${button('add:text','addText','Add text','X')}${button('sign','sign','Sign')}${button('all','more','More tools')}</div>`;
}

const when=(at:Date):string=>at.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
function recentTable(items:readonly RecentFile[],grid:boolean):string{
  const kind=(file:File)=>(file.name.split('.').pop()??'').slice(0,4).toUpperCase();
  const picture=(item:RecentFile)=>item.thumb?`<img src="${item.thumb}" alt="">`:`<span class="ph-badge" aria-hidden="true">${esc(kind(item.file))}</span>`;
  const menu=(item:RecentFile)=>`<button type="button" class="ph-icon" data-ph-recent-menu="${item.id}" aria-label="Actions for ${esc(item.file.name)}">${icon('more')}</button>`;
  if(grid)return `<ul class="dt-recent-grid">${items.map(item=>`<li><button type="button" data-ph-recent="${item.id}">${picture(item)}<b>${esc(item.file.name)}</b><small>${esc(kind(item.file))} · ${fileSize(item.file.size)}</small></button>${menu(item)}</li>`).join('')}</ul>`;
  return `<table class="dt-recent"><thead><tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Time</th><th scope="col">Size</th><th><span class="df2-sr-only">Actions</span></th></tr></thead><tbody>${items.map(item=>`<tr><td><button type="button" data-ph-recent="${item.id}">${picture(item)}<span><b>${esc(item.file.name)}</b><small>${esc(kind(item.file))}</small></span></button></td><td>${item.result?'Created':'Opened'}</td><td>${when(item.at)}</td><td>${fileSize(item.file.size)}</td><td>${menu(item)}</td></tr>`).join('')}</tbody></table>`;
}
/** Start page with navigation on the left, recommended tools and the recent documents of this visit. */
export function desktopHome(items:readonly RecentFile[],tools:boolean,favorites:readonly string[]):string{
  const link=(href:string,name:string,label:string,current=false)=>`<a href="${href}" ${current?'aria-current="page"':''}>${icon(name)}<span>${label}</span></a>`;
  const nav=`<nav class="dt-nav" aria-label="Home sections"><div>${link('#/','home','Home',!tools)}${link('#/all-tools','tools','All tools',tools)}</div>
    ${favorites.length?`<div><h2>Starred tools</h2>${favorites.map(id=>`<a href="#/tools/${id}">${toolIcon(id)}<span>${esc(getTool(id)!.name)}</span></a>`).join('')}</div>`:''}
    <div><h2>Files</h2><button type="button" data-ph-open>${icon('open')}<span>Your computer</span></button></div>
    <div><h2>Settings</h2><button type="button" data-open-offline>${icon('offline')}<span>Offline use</span></button><button type="button" data-dt-keys>${icon('keyboard')}<span>Keyboard shortcuts</span></button></div>
    <p>${icon('shield')}<span>Your files stay on this computer. Nothing is uploaded.</span></p></nav>`;
  if(tools)return nav;
  const grid=recentAsGrid();
  return nav+`<section class="dt-start" aria-labelledby="dt-start-title"><h1 id="dt-start-title">Welcome to DocFlow</h1>
    <div class="dt-recommended"><div class="dt-recommended-head"><h2>Recommended tools for you</h2><a class="dt-pill" href="#/all-tools">See all tools</a></div>
      <div class="dt-cards"><div class="dt-drop" data-dt-drop><div><b>Open a document</b><p>Drop files here, or choose them from your computer.</p></div><button type="button" class="dt-pill dt-pill-main" data-ph-open>Select files</button></div>
        <div class="dt-card"><b>Office files to PDF</b><p>Turn Word, Excel and PowerPoint files into PDFs.</p><a class="dt-pill" href="#/tools/office-pdf">Create a PDF</a></div></div>
      <div class="dt-mains" role="group" aria-label="Popular PDF tools">${mainTools.map(id=>`<a href="#/tools/${id}"><span data-tool-category="${esc(getTool(id)!.category)}" aria-hidden="true">${toolIcon(id)}</span>${esc(getTool(id)!.name)}</a>`).join('')}</div></div>
    <div class="dt-recent-head"><h2>Recent</h2>${items.length?`<div role="group" aria-label="View of recent documents"><button type="button" class="ph-icon" data-dt-recent="list" aria-label="List view" aria-pressed="${!grid}">${icon('list')}</button><button type="button" class="ph-icon" data-dt-recent="grid" aria-label="Picture view" aria-pressed="${grid}">${icon('grid')}</button></div>`:''}</div>
    ${items.length?recentTable(items,grid)+'<p class="dt-note">This list lasts until you close this browser tab. Save the files you want to keep.</p>':`<div class="dt-empty">${icon('file')}<b>No documents yet</b><p>Documents you open or create in this visit appear here.</p></div>`}
  </section>`;
}
const keys:[string,[string,string][]][]=[
  ['Document',[['Ctrl O','Open'],['Ctrl S','Save the result'],['Ctrl P','Print'],['Ctrl F','Find in the document'],['Ctrl K','Find a tool'],['Ctrl Z','Undo'],['Ctrl Shift Z','Redo']]],
  ['Pages',[['← →','Previous or next page'],['Home End','First or last page'],['Ctrl G','Go to page']]],
  ['View',[['Ctrl + −','Zoom in or out'],['Ctrl 0','Fit the whole page'],['Ctrl 1','Actual size'],['Ctrl 2','Fit the width'],['F4','Show or hide the tool panel']]],
  ['Tools',[['S','Add note'],['U','Highlight'],['D','Draw'],['X','Add text'],['K','Stamp'],['Esc','Stop using a tool'],['Delete','Delete the selected item']]]
];
export function openKeys():void{
  const mac=/Mac|iPhone|iPad/.test(navigator.platform),dialog=document.createElement('dialog');dialog.className='dt-keys';dialog.setAttribute('aria-labelledby','dt-keys-title');
  dialog.innerHTML=`<div class="df2-pane-title"><strong id="dt-keys-title">Keyboard shortcuts</strong><button type="button" class="dt-x" aria-label="Close">${icon('close')}</button></div><div class="dt-keys-body">${keys.map(([title,rows])=>`<section><h3>${title}</h3><dl>${rows.map(([key,text])=>`<div><dt>${key.replace('Ctrl',mac?'⌘':'Ctrl').split(' ').map(part=>`<kbd>${part}</kbd>`).join(' ')}</dt><dd>${text}</dd></div>`).join('')}</dl></section>`).join('')}</div>`;
  dialog.querySelector('button')!.addEventListener('click',()=>dialog.close());dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});dialog.addEventListener('close',()=>dialog.remove());
  document.body.append(dialog);dialog.showModal();
}
/** Asks what to do with changes before another tool opens the same document. */
export function askChanges(next:string):Promise<'keep'|'discard'|null>{
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');let answer:'keep'|'discard'|null=null;dialog.className='df2-ask dt-ask';dialog.setAttribute('aria-labelledby','dt-ask-title');
    dialog.innerHTML=`<form method="dialog"><h2 id="dt-ask-title">Keep your changes?</h2><p>They can be applied to the document before ${esc(next)} opens.</p><div><button type="button" class="df2-btn df2-btn-outline" data-answer="">Cancel</button><button type="button" class="df2-btn df2-btn-outline" data-answer="discard">Discard</button><button type="button" class="df2-btn df2-btn-main" data-answer="keep">Keep changes</button></div></form>`;
    dialog.addEventListener('click',event=>{const button=event.target instanceof Element?event.target.closest<HTMLElement>('[data-answer]'):null;if(!button)return;answer=button.dataset.answer==='keep'?'keep':button.dataset.answer==='discard'?'discard':null;dialog.close();});
    dialog.addEventListener('close',()=>{dialog.remove();resolve(answer);});document.body.append(dialog);dialog.showModal();dialog.querySelector<HTMLElement>('[data-answer=keep]')!.focus();
  });
}
/** Lets the small toolbar be dragged by its handle, and keeps it inside the page area. */
export function dragToolbar(bar:HTMLElement):()=>void{
  const grip=document.createElement('span');grip.className='dt-grip';grip.setAttribute('aria-hidden','true');grip.title='Drag to move';bar.prepend(grip);
  let from:{x:number;y:number;left:number;top:number}|null=null;
  const place=(left:number,top:number)=>{const area=bar.parentElement!;bar.style.left=Math.max(6,Math.min(area.clientWidth-bar.offsetWidth-6,left))+'px';bar.style.top=Math.max(6,Math.min(area.clientHeight-bar.offsetHeight-6,top))+'px';};
  const down=(event:PointerEvent)=>{from={x:event.clientX,y:event.clientY,left:bar.offsetLeft,top:bar.offsetTop};grip.setPointerCapture(event.pointerId);event.preventDefault();};
  const move=(event:PointerEvent)=>{if(from)place(from.left+event.clientX-from.x,from.top+event.clientY-from.y);},up=()=>{from=null;};
  grip.addEventListener('pointerdown',down);grip.addEventListener('pointermove',move);grip.addEventListener('pointerup',up);grip.addEventListener('pointercancel',up);
  return ()=>grip.remove();
}
