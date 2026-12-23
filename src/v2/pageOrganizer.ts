import type {PreviewController} from '../pdf/render';
import {createOrganizerDraft,type OrganizerDraft,type OrganizerPage} from './draft';
import {icon} from './icons';
import {mountTouchReorder} from './touchReorder';
import {MAX_PAGES} from '../pdf/resourceBudget';

/** Enforce the worker's output-page budget before changing the visible draft. */
export const canDuplicateOrganizerPage=(count:number):boolean=>Number.isInteger(count)&&count>0&&count<MAX_PAGES;

export type OrganizerAction='undo'|'redo'|'reset'|'up'|'down'|'copy'|'rotate'|'remove'|'select-all'|'clear'|'view';
export interface PageOrganizer {
  getOrder(): number[];
  /** Quarter turns added to each output page, in the same order as getOrder. */
  getTurns(): number[];
  /** 0 for the opened document, or the number of the inserted PDF, for each output page. */
  getSources(): number[];
  /** The selected pages in their current order, or null when nothing is selected. */
  selectedPages(): {order:number[];turns:number[];sources:number[]}|null;
  /** Adds pages after the last selected page, or at the end. Returns false when the page limit is reached. */
  insert(pages:OrganizerPage[]): boolean;
  /** Selected cards in the phone layout, where a tap selects instead of opening a preview. */
  readonly selectedCount: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  act(action:OrganizerAction): void;
  dispose(): void;
}
/**
 * Only models the order of PDF pages. Page copying is performed by the tested
 * structural PDF worker, never by DOM screenshots or page rasterization.
 */
export function mountPageOrganizer(
  host: HTMLElement,
  count: number,
  onPreview: (page: number) => void,
  draft:OrganizerDraft=createOrganizerDraft(),
  preview?:PreviewController,
  phone:{active:()=>boolean;changed:()=>void;source?:(file:number)=>PreviewController|undefined}={active:()=>false,changed:()=>{}}
): PageOrganizer {
  type Snapshot = OrganizerPage[];
  const fresh=():Snapshot=>Array.from({length:count},(_,i)=>({page:i+1,turns:0}));
  // Page objects are never changed in place, so the selection survives moves and undo.
  const selected=new Set<OrganizerPage>();
  if(!draft.order.length)draft.order=fresh();
  let order=draft.order;
  const history=draft.history;
  let future=draft.future;
  let disposed=false,thumbnailGeneration=0;
  let observer:IntersectionObserver|null=null;
  let focusIndex=-1;
  let dragFrom:number|null=null;
  host.classList.add('df2-page-plan');
  host.innerHTML=`<div class="df2-plan-title"><strong>Arrange your pages</strong><span data-plan-total role="status"></span></div>
    <p class="df2-plan-info">Drag page cards to reorder, or use the arrow buttons. Select a thumbnail for a full preview.</p>
    <div class="df2-plan-toolbar"><button type="button" data-plan-undo disabled>↶ Undo</button><button type="button" data-plan-redo disabled>↷ Redo</button><button type="button" data-plan-reset>Reset</button></div>
    <p class="df2-plan-info" data-plan-limit role="status" hidden></p>
    <div class="df2-plan-list" data-plan-list aria-label="Page order"></div>`;
  const list=host.querySelector<HTMLElement>('[data-plan-list]')!;
  const total=host.querySelector<HTMLElement>('[data-plan-total]')!;
  const limit=host.querySelector<HTMLElement>('[data-plan-limit]')!;
  const undo=host.querySelector<HTMLButtonElement>('[data-plan-undo]')!;
  const redo=host.querySelector<HTMLButtonElement>('[data-plan-redo]')!;
  const equal=(a:Snapshot,b:Snapshot):boolean=>a.length===b.length&&a.every((x,i)=>x.page===b[i]!.page&&x.turns===b[i]!.turns&&x.file===b[i]!.file);
  const announce=():void=>{host.dispatchEvent(new CustomEvent('df2-draft-change',{bubbles:true}));};
  const draw=():void=>{
    const generation=++thumbnailGeneration;
    observer?.disconnect();observer=null;
    list.querySelectorAll('canvas').forEach(canvas=>{canvas.width=1;canvas.height=1;});
    list.replaceChildren();
    const segment=document.createDocumentFragment();
    for(const item of [...selected])if(!order.includes(item))selected.delete(item);
    for(const [index,entry] of order.entries()){
      const page=entry.page,name=page?(entry.file?'inserted page ':'page ')+page:'blank page',own=page>0&&!entry.file;
      const item=document.createElement('div');item.className='df2-plan-row';item.dataset.planIndex=String(index);item.draggable=!phone.active();item.dataset.turns=String(entry.turns);item.toggleAttribute('data-selected',selected.has(entry));
      const button=document.createElement('button');button.type='button';button.className='df2-plan-page';button.dataset.planView=String(index);
      const label=document.createElement('span');label.textContent=page?(entry.file?draft.inserted[entry.file-1]?.name.replace(/\.pdf$/i,'').slice(0,18)+' · '+page:'Page '+page):'Blank page';
      if(!phone.active()){const box=document.createElement('input');box.type='checkbox';box.className='df2-plan-check';box.checked=selected.has(entry);box.dataset.planCheck=String(index);box.setAttribute('aria-label','Mark '+name+', position '+(index+1));item.append(box);}
      if(phone.active()){button.setAttribute('aria-pressed',String(selected.has(entry)));button.setAttribute('aria-label','Select '+name+', position '+(index+1));}
      const canvas=document.createElement('canvas');canvas.setAttribute('aria-hidden','true');canvas.dataset.sourcePage=String(page);canvas.dataset.sourceFile=String(entry.file??0);canvas.toggleAttribute('data-blank',!page);canvas.width=1;canvas.height=1;
      button.append(canvas,label);if(!phone.active())button.title=own?'Preview original page '+page:label.textContent;
      const tools=document.createElement('div');tools.className='df2-plan-controls';
      const actions=[
        ['up','Move '+name+' up', '↑',index===0],
        ['down','Move '+name+' down','↓',index===order.length-1],
        ['rotate','Rotate '+name,'↻',false],
        ['copy','Duplicate '+name,'⧉',!canDuplicateOrganizerPage(order.length)],
        ['remove','Remove '+name,'×',order.length===1]
      ] as const;
      for(const [action,label,symbol,disabled] of actions){
        const control=document.createElement('button');
        control.type='button';control.dataset.planAction=action;control.ariaLabel=label;
        control.title=label;if(action==='rotate')control.innerHTML=icon('rotate');else control.textContent=symbol;control.disabled=disabled;
        tools.append(control);
      }
      item.append(button,tools);segment.append(item);
    }
    list.append(segment);
    if(preview){
      let queue=Promise.resolve();const retained:HTMLCanvasElement[]=[];
      observer=new IntersectionObserver(entries=>{
        for(const entry of entries){
          if(!entry.isIntersecting)continue;
          const canvas=entry.target as HTMLCanvasElement;observer?.unobserve(canvas);
          queue=queue.then(async()=>{
            if(disposed||generation!==thumbnailGeneration||!canvas.isConnected)return;
            try{
              const file=Number(canvas.dataset.sourceFile),origin=file?phone.source?.(file):preview;if(!origin)return;
              const ok=await origin.renderThumbnail(Number(canvas.dataset.sourcePage),canvas,.26);
              if(!ok||disposed||generation!==thumbnailGeneration)return;
              retained.push(canvas);if(retained.length>24){const old=retained.shift()!;old.width=1;old.height=1;if(old.isConnected)observer?.observe(old);}
            }catch{/* Main preview reports document failures; card remains labelled. */}
          });
        }
      },{rootMargin:'100px'});
      list.querySelectorAll('canvas:not([data-blank])').forEach(canvas=>observer?.observe(canvas));
    }
    total.textContent=order.length+' output '+(order.length===1?'page':'pages');
    limit.hidden=order.length<MAX_PAGES;
    limit.textContent=limit.hidden?'':'1,000-page output limit reached. Remove a page before duplicating another.';
    undo.disabled=!history.length;redo.disabled=!future.length;
    if(focusIndex>=0){
      const row=list.querySelector<HTMLElement>(`[data-plan-index="${Math.min(focusIndex,order.length-1)}"]`);
      row?.querySelector<HTMLButtonElement>('[data-plan-action]:not(:disabled)')?.focus({preventScroll:true});
      focusIndex=-1;
    }
    phone.changed();
  };
  const commit=(next:Snapshot,index:number):void=>{
    if(!next.length||equal(order,next))return;
    history.push(order);if(history.length>75)history.shift();
    future=[];draft.future=future;order=next;draft.order=order;focusIndex=index;draw();announce();
  };
  const undoOnce=():void=>{if(!history.length)return;future.push(order);order=history.pop()!;draft.order=order;focusIndex=0;draw();announce();};
  const redoOnce=():void=>{if(!future.length)return;history.push(order);order=future.pop()!;draft.order=order;focusIndex=0;draw();announce();};
  const turned=(entry:OrganizerPage):OrganizerPage=>({...entry,turns:(entry.turns+1)%4});
  const click=(event:MouseEvent):void=>{
    const target=event.target instanceof Element?event.target.closest<HTMLElement>('button'):null;
    if(!target)return;
    if(target.hasAttribute('data-plan-reset')){selected.clear();commit(fresh(),0);return;}
    if(target.hasAttribute('data-plan-undo')){undoOnce();return;}
    if(target.hasAttribute('data-plan-redo')){redoOnce();return;}
    const row=target.closest<HTMLElement>('[data-plan-index]');if(!row)return;
    const index=Number(row.dataset.planIndex);
    if(!Number.isInteger(index)||index<0||index>=order.length)return;
    if(target.hasAttribute('data-plan-view')){
      if(!phone.active()){const entry=order[index]!;if(entry.page&&!entry.file)onPreview(entry.page);return;}
      const entry=order[index]!;if(selected.has(entry))selected.delete(entry);else selected.add(entry);
      row.toggleAttribute('data-selected',selected.has(entry));target.setAttribute('aria-pressed',String(selected.has(entry)));phone.changed();return;
    }
    const action=target.dataset.planAction;if(!action)return;
    const next=[...order];const page=next[index]!;
    if(action==='up'&&index>0){[next[index-1],next[index]]=[page,next[index-1]!];commit(next,index-1);}
    if(action==='down'&&index<next.length-1){[next[index],next[index+1]]=[next[index+1]!,page];commit(next,index+1);}
    if(action==='copy'&&canDuplicateOrganizerPage(next.length)){next.splice(index+1,0,{...page});commit(next,index+1);}
    if(action==='rotate'){next[index]=turned(page);commit(next,index);}
    if(action==='remove'&&next.length>1){next.splice(index,1);commit(next,Math.min(index,next.length-1));}
  };
  const dragStart=(event:DragEvent):void=>{
    const row=event.target instanceof Element?event.target.closest<HTMLElement>('[data-plan-index]'):null;
    if(!row||!list.contains(row)||!event.dataTransfer)return;
    const index=Number(row.dataset.planIndex);
    if(!Number.isInteger(index)||index<0||index>=order.length)return;
    dragFrom=index;
    event.dataTransfer.setData('text/plain',String(index));
    event.dataTransfer.effectAllowed='move';
  };
  const dragOver=(event:DragEvent):void=>{
    if(dragFrom!==null&&event.target instanceof Element&&event.target.closest('[data-plan-index]')){
      event.preventDefault();
      if(event.dataTransfer)event.dataTransfer.dropEffect='move';
    }
  };
  const drop=(event:DragEvent):void=>{
    const from=dragFrom;
    dragFrom=null;
    const row=event.target instanceof Element?event.target.closest<HTMLElement>('[data-plan-index]'):null;
    if(from===null||!row||!list.contains(row)||!event.dataTransfer)return;
    event.preventDefault();
    const to=Number(row.dataset.planIndex);
    if(!Number.isInteger(to)||to<0||to>=order.length||from===to)return;
    const next=[...order],page=next.splice(from,1)[0]!;
    next.splice(to,0,page);commit(next,to);
  };
  const dragEnd=():void=>{dragFrom=null;};
  host.addEventListener('click',click);
  list.addEventListener('dragstart',dragStart);list.addEventListener('dragover',dragOver);
  list.addEventListener('drop',drop);list.addEventListener('dragend',dragEnd);
  const act=(action:OrganizerAction):void=>{
    if(action==='undo'){undoOnce();return;}
    if(action==='redo'){redoOnce();return;}
    if(action==='reset'){selected.clear();commit(fresh(),0);return;}
    if(action==='select-all'||action==='clear'){selected.clear();if(action==='select-all')order.forEach(entry=>selected.add(entry));draw();return;}
    const picked=order.filter(entry=>selected.has(entry));if(!picked.length)return;
    if(action==='view'){if(picked[0]!.page&&!picked[0]!.file)onPreview(picked[0]!.page);return;}
    let next=[...order];
    if(action==='remove'){if(picked.length===order.length)return;selected.clear();next=next.filter(entry=>!picked.includes(entry));}
    if(action==='rotate')next=next.map(entry=>{if(!selected.has(entry))return entry;const copy=turned(entry);selected.delete(entry);selected.add(copy);return copy;});
    if(action==='copy'){if(order.length+picked.length>MAX_PAGES)return;next=next.flatMap(entry=>picked.includes(entry)?[entry,{...entry}]:[entry]);}
    if(action==='up'){for(let i=1;i<next.length;i++)if(selected.has(next[i]!)&&!selected.has(next[i-1]!))[next[i-1],next[i]]=[next[i]!,next[i-1]!];}
    if(action==='down'){for(let i=next.length-2;i>=0;i--)if(selected.has(next[i]!)&&!selected.has(next[i+1]!))[next[i+1],next[i]]=[next[i]!,next[i+1]!];}
    commit(next,-1);
  };
  const check=(event:Event):void=>{
    const box=event.target;if(!(box instanceof HTMLInputElement)||box.dataset.planCheck===undefined)return;
    event.stopPropagation();const entry=order[Number(box.dataset.planCheck)];if(!entry)return;if(box.checked)selected.add(entry);else selected.delete(entry);box.closest('.df2-plan-row')?.toggleAttribute('data-selected',box.checked);phone.changed();
  };
  list.addEventListener('change',check);
  const insert=(pages:OrganizerPage[]):boolean=>{
    if(!pages.length||order.length+pages.length>MAX_PAGES)return false;
    let at=order.length;order.forEach((entry,index)=>{if(selected.has(entry))at=index+1;});
    const next=[...order];next.splice(at,0,...pages);selected.clear();pages.forEach(page=>selected.add(page));commit(next,-1);
    list.querySelector(`[data-plan-index="${at}"]`)?.scrollIntoView({block:'nearest'});return true;
  };
  const stopTouch=mountTouchReorder(list,{item:'[data-plan-index]',enabled:()=>phone.active(),move:(from,to)=>{const next=[...order],entry=next.splice(from,1)[0]!;next.splice(to,0,entry);commit(next,-1);}});
  draw();
  return { act, insert, getSources:()=>order.map(entry=>entry.file??0), selectedPages:()=>{const picked=order.filter(entry=>selected.has(entry));return picked.length?{order:picked.map(entry=>entry.page),turns:picked.map(entry=>entry.turns),sources:picked.map(entry=>entry.file??0)}:null;}, get selectedCount(){return selected.size;}, get canUndo(){return history.length>0;}, get canRedo(){return future.length>0;}, getTurns:()=>order.map(entry=>entry.turns), getOrder:()=>order.map(entry=>entry.page), dispose:()=>{disposed=true;stopTouch();++thumbnailGeneration;observer?.disconnect();host.removeEventListener('click',click);list.removeEventListener('change',check);list.removeEventListener('dragstart',dragStart);list.removeEventListener('dragover',dragOver);list.removeEventListener('drop',drop);list.removeEventListener('dragend',dragEnd);dragFrom=null;host.querySelectorAll('canvas').forEach(c=>{c.width=1;c.height=1;});host.replaceChildren();}};
}
