import {runWorkerOperation,type RunningOperation} from '../pdf/workerClient';
import {displaySize} from '../pdf/editModel';
import type {NativeEditPlan,NativeInspection,NativeLayoutChange,NativeObject,NativeParagraph} from '../pdf/nativeModel';
import type {MovedArea} from '../pdf/moveAnnotations';
import {editFontNames} from '../pdf/editFonts';
import type {EditorDraft,SourceValues} from './draft';

const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
type SourceFocus={area:'panel'|'overlay';selector:string;start?:number;end?:number;direction?:'forward'|'backward'|'none'};
type Item={id:string;kind:NativeObject['kind'];ids:string[];text:string;editable:boolean;reason?:string|undefined;font?:string|undefined;rect:NativeObject['rect'];paragraph?:NativeParagraph};
/** DOM boxes select immutable source IDs; the canvas alone shows edited content. */
export class V2NativeEditor {
  private panel=document.createElement('section');
  private overlay=document.createElement('div');
  private inspections=new Map<number,NativeInspection>();
  private page=1;
  private generation=0;
  private destroyed=false;
  private operation:RunningOperation|null=null;
  private applying=false;
  private status='';
  private validationFocus:SourceFocus|null=null;
  constructor(private paper:HTMLElement,private canvas:HTMLCanvasElement,host:HTMLElement,private file:File,private draft:EditorDraft,private commit:(plan:NativeEditPlan,preview:ArrayBuffer,moves:{page:number;areas:MovedArea[]})=>void,private hideEditableHighlights:boolean){
    this.panel.className='df2-native-panel';this.panel.setAttribute('aria-label','Existing PDF content');this.panel.tabIndex=-1;
    // Changing what is already on the page is the main reason to open this tool, so it comes first.
    const additions=host.querySelector('.df2-editor-panel');if(additions)additions.before(this.panel);else host.append(this.panel);
    this.overlay.className='df2-native-overlay';this.overlay.setAttribute('role','group');this.overlay.setAttribute('aria-label','Existing PDF text and images');paper.append(this.overlay);
    this.panel.addEventListener('click',this.click);this.panel.addEventListener('input',this.input);this.panel.addEventListener('change',this.change);
    this.overlay.addEventListener('click',this.click);this.canvas.addEventListener('docflow-page-rendered',this.rendered);this.paint();
  }
  private rendered=()=>this.paintOverlay();
  get busy():boolean{return this.applying;}
  get hasPending():boolean{return Object.keys(this.draft.native.pending).length>0;}
  show(page:number):void{
    if(this.page!==page){++this.generation;this.operation?.cancel();this.operation=null;this.applying=false;this.validationFocus=null;this.page=page;this.status='';this.paint();}
    if(this.draft.native.enabled&&!this.inspections.has(page))void this.inspect();else this.paintOverlay();
  }
  refresh():void{this.paint();}
  get enabled():boolean{return this.draft.native.enabled;}
  setEnabled(on:boolean):void{if(on===this.enabled)return;this.draft.native.enabled=on;this.paint();this.show(this.page);}
  private async inspect():Promise<void>{
    const generation=++this.generation,page=this.page;this.operation?.cancel();this.status='Inspecting existing content…';this.paint();
    try{
      const buffer=await this.file.arrayBuffer();if(this.destroyed||generation!==this.generation)return;
      this.operation=runWorkerOperation('native-edit-inspect',[{name:this.file.name,type:'application/pdf',buffer}],{page},()=>{});
      const result=await this.operation.result;if(this.destroyed||generation!==this.generation)return;
      this.inspections.set(page,JSON.parse(String(result.info?.inspection)) as NativeInspection);this.status='Select a paragraph or an image.';this.paint();
    }catch(e){if(!this.destroyed&&generation===this.generation){this.status=e instanceof Error?e.message:'Source inspection failed.';this.paint();}}
    finally{if(generation===this.generation)this.operation=null;}
  }
  /** What a person can pick on the page: whole paragraphs, images, and anything that did not fit into a paragraph. */
  private items():Item[]{
    const inspection=this.inspections.get(this.page);if(!inspection)return [];
    const inside=new Set(inspection.paragraphs.flatMap(paragraph=>paragraph.ids)),fonts=new Map(inspection.objects.map(object=>[object.id,object.font]));
    return [...inspection.paragraphs.map((paragraph):Item=>({id:paragraph.id,kind:'text',ids:paragraph.ids,text:paragraph.text,editable:paragraph.editable,reason:paragraph.reason,font:fonts.get(paragraph.id),rect:paragraph.rect,paragraph})),
      ...inspection.objects.filter(object=>object.kind!=='other'&&!inside.has(object.id)&&!(object.kind==='text'&&!object.text?.trim())).map((object):Item=>({id:object.id,kind:object.kind,ids:[object.id],text:object.text??'',editable:object.editable&&object.kind!=='text',reason:object.reason??(object.kind==='text'?'This text cannot be changed.':undefined),font:object.font,rect:object.rect}))];
  }
  private item():Item|undefined{return this.items().find(item=>item.ids.includes(this.draft.native.selected??''));}
  /** The place of an item after earlier changes on this page. */
  private rect(item:Item):NativeObject['rect']{
    const layout=this.draft.history.current.source?.layout,changed=layout?.paragraphs[item.id];if(changed)return changed;
    const object=this.inspections.get(this.page)?.objects.find(entry=>entry.id===item.id),moved=layout?.moved[item.id];
    return object&&moved?{...item.rect,x:item.rect.x+moved.x-object.rect.x,y:item.rect.y+moved.y-object.rect.y}:item.rect;
  }
  private saved(item:Item):SourceValues{
    const paragraph=item.paragraph,change=this.draft.history.current.source?.edits.find(edit=>edit.id===item.id),base:SourceValues={text:item.text,font:'original',size:Math.round((paragraph?.size??12)*10)/10,color:paragraph?.color??'#000000',align:paragraph?.align??'left',push:true};
    return change?.kind==='paragraph'?{text:change.text,font:change.font,size:change.size??base.size,color:change.color??base.color,align:change.align??base.align,push:change.push!==false}:base;
  }
  private removed(item:Item):boolean{const edits=this.draft.history.current.source?.edits??[];return item.ids.every(id=>edits.some(edit=>edit.id===id&&edit.kind==='remove'));}
  private focusSnapshot(area:'panel'|'overlay'):SourceFocus|null{
    const root=area==='panel'?this.panel:this.overlay,active=document.activeElement;
    if(!(active instanceof HTMLElement)||active===root||!root.contains(active))return null;
    const attribute=['name','data-source-select','data-source-toggle','data-source-apply','data-source-remove','data-source-discard','data-source-image'].find(key=>active.hasAttribute(key));
    if(!attribute)return null;
    const focus:SourceFocus={area,selector:`[${attribute}="${CSS.escape(active.getAttribute(attribute)!)}"]`};
    if((active instanceof HTMLInputElement&&active.type==='text'||active instanceof HTMLTextAreaElement)&&active.selectionStart!==null){focus.start=active.selectionStart;focus.end=active.selectionEnd??focus.start;focus.direction=active.selectionDirection??'none';}
    return focus;
  }
  private restoreFocus(focus:SourceFocus|null):void{
    if(!focus)return;
    const root=focus.area==='panel'?this.panel:this.overlay;
    let target=root.querySelector<HTMLElement>(focus.selector);
    if(!target||target.closest('[hidden]'))target=this.panel.querySelector<HTMLElement>(`[data-source-select="${CSS.escape(this.draft.native.selected??'')}"]`)??this.panel.querySelector('[data-source-toggle]');
    if(!target)return;
    if(target.matches(':disabled')){
      if(this.applying){this.validationFocus=focus;this.panel.focus({preventScroll:true});}
      return;
    }
    target.focus({preventScroll:true});
    if((target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement)&&focus.start!==undefined)target.setSelectionRange(focus.start,focus.end??focus.start,focus.direction);
  }
  private paint():void{
    if(this.destroyed)return;
    const focus=!this.applying&&document.activeElement===this.panel&&this.validationFocus?this.validationFocus:this.focusSnapshot('panel');
    this.panel.setAttribute('aria-busy',String(this.applying));
    const {enabled,pending}=this.draft.native,item=this.item(),source=this.draft.history.current.source,off=this.applying?'disabled':'';
    const values=item?pending[item.id]??this.saved(item):null,removed=item?this.removed(item):false;
    const choice=(name:string,label:string,value:string,options:[string,string][])=>`<label>${label}<select name="${name}" ${off}>${options.map(([key,text])=>`<option value="${key}" ${value===key?'selected':''}>${text}</option>`).join('')}</select></label>`;
    const fields=item&&values?`<label>Existing text<textarea name="nativeText" aria-label="Existing text" rows="5" maxlength="10000" ${off}>${escape(values.text)}</textarea></label>
      <div class="df2-source-look"><label>Size (pt)<input name="nativeSize" type="number" min="3" max="200" step="0.5" value="${values.size}" ${off}></label><label>Text colour<input name="nativeColor" type="color" value="${values.color}" ${off}></label>
      ${choice('nativeAlign','Alignment',values.align,[['left','Left'],['center','Centred'],['right','Right'],['justify','Justified']])}${choice('nativeFont','Font',values.font,[['original','Original'],['similar','Matching font']])}</div>
      <label class="df2-check"><input name="nativePush" type="checkbox" ${values.push?'checked':''} ${off}> Move the text below if needed</label><button type="button" data-source-apply ${off}>Apply change</button>`:'';
    this.panel.innerHTML=`<h2>Change existing text or images</h2>${enabled?'':'<p>Turn this on, then click any outlined paragraph or image on the page.</p>'}<button type="button" data-source-toggle aria-pressed="${enabled}">${enabled?'Lock existing content':'Select existing content'}</button>
      ${enabled?`<p>Change a whole paragraph and its lines rearrange themselves. Removing text here is not secure redaction.</p>
      ${item?`<div class="df2-source-properties"><strong>${escape(item.font?.replace(/^[A-Z]{6}\+/,'')??(item.kind==='image'?'Image':item.kind))}</strong>${!item.editable?`<p>${escape(item.reason??'Unsupported content.')}</p>`:
        `${removed?'<p>Removed from the result. Undo to restore.</p>':item.kind==='text'?fields:`<label>Replace this image<input type="file" data-source-image accept="image/png,image/jpeg" ${off}></label>`}
        <button type="button" data-source-remove ${this.applying||removed?'disabled':''}>${item.kind==='text'?'Remove this text':'Remove this image'}</button>`}</div>`:''}`:''}
      <p data-source-status role="status" aria-live="polite">${escape(this.status)}</p>${this.hasPending?'<button type="button" data-source-discard>Discard unapplied source changes</button>':''}
      ${enabled?`<div class="df2-source-list" role="group" aria-label="Source objects on page ${this.page}">${this.items().map(o=>`<button type="button" data-source-select="${o.id}" aria-pressed="${item?.id===o.id}">${escape(o.kind==='text'?(o.text.length>90?o.text.slice(0,88)+'…':o.text)||'Text':'Image')}${source?.edits.some(e=>o.ids.includes(e.id))?' · changed':''}</button>`).join('')}</div>`:''}`;
    this.paintOverlay();
    this.restoreFocus(focus);if(!this.applying)this.validationFocus=null;
  }
  private paintOverlay():void{
    const focus=this.focusSnapshot('overlay');
    this.overlay.hidden=!this.draft.native.enabled;this.overlay.replaceChildren();
    const inspection=this.inspections.get(this.page);if(!inspection){this.restoreFocus(focus);return;}
    const size=displaySize(inspection.frame),bounds=this.canvas.getBoundingClientRect();
    const origin=this.paper.getBoundingClientRect();
    Object.assign(this.overlay.style,{left:bounds.x-origin.x+'px',top:bounds.y-origin.y+'px',right:'auto',bottom:'auto',width:bounds.width+'px',height:bounds.height+'px'});
    const chosen=this.item();
    for(const item of this.items()){
      if(this.removed(item))continue;
      const button=document.createElement('button'),rect=this.rect(item);button.type='button';button.dataset.sourceSelect=item.id;
      button.setAttribute('aria-label',`Select existing ${item.kind}: ${item.text?item.text.slice(0,160):'image'}`);button.setAttribute('aria-pressed',String(item.id===chosen?.id));
      Object.assign(button.style,{left:rect.x/size.width*100+'%',top:rect.y/size.height*100+'%',width:Math.max(1,rect.width)/size.width*100+'%',height:Math.max(1,rect.height)/size.height*100+'%'});
      this.overlay.append(button);
    }
    this.restoreFocus(focus);
  }
  private click=(event:Event):void=>{
    const button=event.target instanceof Element?event.target.closest<HTMLElement>('button'):null;if(!button||this.applying)return;
    if(button.hasAttribute('data-source-toggle')){this.draft.native.enabled=!this.draft.native.enabled;this.paint();this.show(this.page);}
    if(button.hasAttribute('data-source-discard')){this.draft.native.pending={};this.status='Unapplied source changes discarded.';this.paint();}
    if(button.dataset.sourceSelect){this.draft.native.selected=button.dataset.sourceSelect;this.status='';this.paint();}
    const item=this.item();
    if(button.hasAttribute('data-source-apply')&&item?.paragraph){
      const values=this.values();if(!values)return;
      const {paragraph}=item,base=this.saved({...item}),size=Math.round(paragraph.size*10)/10,keep=this.draft.history.current.source?.edits.find(edit=>edit.id===item.id);
      if(!values.text.trim()){this.status='Enter some text, or use “Remove this text”.';this.paint();return;}
      if(!(values.size>=3&&values.size<=200)){this.status='Choose a size from 3 to 200 points.';this.paint();return;}
      if(!keep&&JSON.stringify(values)===JSON.stringify(base)){this.status='Nothing was changed.';this.paint();return;}
      void this.apply(item,[{id:item.id,kind:'paragraph',text:values.text,font:values.font,...(values.size!==size?{size:values.size}:{}),...(values.color!==paragraph.color?{color:values.color}:{}),...(values.align!==paragraph.align?{align:values.align}:{}),...(values.push?{}:{push:false})}]);
    }
    if(button.hasAttribute('data-source-remove')&&item)void this.apply(item,item.ids.map(id=>({id,kind:'remove' as const})));
  };
  private values():SourceValues|null{
    const field=<T extends HTMLElement>(name:string)=>this.panel.querySelector<T>(`[name=${name}]`),text=field<HTMLTextAreaElement>('nativeText');if(!text)return null;
    return {text:text.value.replace(/\r\n?/g,'\n').replace(/\t/g,' '),font:field<HTMLSelectElement>('nativeFont')!.value==='similar'?'similar':'original',size:field<HTMLInputElement>('nativeSize')!.valueAsNumber,color:field<HTMLInputElement>('nativeColor')!.value,align:field<HTMLSelectElement>('nativeAlign')!.value as SourceValues['align'],push:field<HTMLInputElement>('nativePush')!.checked};
  }
  private input=():void=>{
    const item=this.item(),value=this.values();if(!item||!value)return;
    if(JSON.stringify(value)===JSON.stringify(this.saved(item)))delete this.draft.native.pending[item.id];else this.draft.native.pending[item.id]=value;
    const discard=this.panel.querySelector('[data-source-discard]');if(!this.hasPending)discard?.remove();
    else if(!discard){const button=document.createElement('button');button.type='button';button.dataset.sourceDiscard='';button.textContent='Discard unapplied source changes';this.panel.append(button);}
  };
  private change=(event:Event):void=>{
    this.input();const input=event.target;
    if(!(input instanceof HTMLInputElement)||!input.hasAttribute('data-source-image'))return;
    const file=input.files?.[0],item=this.item();input.value='';if(!file||!item)return;
    if(!['image/png','image/jpeg'].includes(file.type)||file.size>10*1024*1024){this.status='Choose a PNG or JPEG up to 10 MB.';this.paint();return;}
    const reader=new FileReader();reader.onload=()=>{if(!this.destroyed&&typeof reader.result==='string')void this.apply(item,[{id:item.id,kind:'image',data:reader.result}]);};reader.onerror=()=>{this.status='The replacement image could not be read.';this.paint();};reader.readAsDataURL(file);
  };
  private async apply(item:Item,edits:NativeEditPlan['edits']):Promise<void>{
    const inspection=this.inspections.get(this.page);if(this.applying||!inspection)return;
    const snapshot=JSON.stringify(this.draft.history.current),previous=this.draft.history.current.source;
    const plan:NativeEditPlan={fingerprint:inspection.fingerprint,edits:[...(previous?.edits??[]).filter(e=>!item.ids.includes(e.id)),...edits]};
    this.applying=true;this.status='Applying the change…';this.paint();const generation=++this.generation;this.operation?.cancel();
    try{
      const buffer=await this.file.arrayBuffer();if(this.destroyed||generation!==this.generation)return;
      this.operation=runWorkerOperation('native-edit-preview',[{name:this.file.name,type:'application/pdf',buffer}],{source:plan,hideEditableHighlights:this.hideEditableHighlights},()=>{});
      const result=await this.operation.result;if(this.destroyed||generation!==this.generation)return;
      if(snapshot!==JSON.stringify(this.draft.history.current))throw Error('The edit history changed while validating. Apply your source change again.');
      const layout=JSON.parse(String(result.info?.nativeLayout??'{"paragraphs":{},"moved":{},"substituted":[],"crowded":[]}')) as NativeLayoutChange;plan.layout=layout;
      const place=(id:string,from:NativeLayoutChange|undefined,rect:NativeObject['rect'])=>from?.moved[id]??rect,areas=inspection.objects.flatMap((object):MovedArea[]=>{const before=place(object.id,previous?.layout,object.rect),after=place(object.id,layout,object.rect);return Math.abs(before.x-after.x)+Math.abs(before.y-after.y)>.05?[{from:before,dx:after.x-before.x,dy:after.y-before.y}]:[];});
      this.commit(plan,result.outputs[0]!.buffer,{page:this.page,areas});delete this.draft.native.pending[item.id];
      const fonts=[...new Set(layout.substituted.map(name=>editFontNames[name.split('-')[0]!]))],fresh=layout.substituted.length>(previous?.layout?.substituted.length??0);
      this.status='Source change applied.'+(fresh?' Some letters are missing in the original font, so this text uses a font that matches '+fonts.join(' and ')+'.':'')+(layout.crowded.includes(item.id)?' The text now reaches the edge of its box or the content below it. Shorten it or choose a smaller size.':' Review the updated page.');
    }catch(e){if(!this.destroyed&&generation===this.generation)this.status=e instanceof Error?e.message:'The source change could not be applied.';}
    finally{if(!this.destroyed&&generation===this.generation){this.operation=null;this.applying=false;this.paint();}}
  }
  dispose():void{if(this.destroyed)return;this.input();this.destroyed=true;++this.generation;this.operation?.cancel();this.canvas.removeEventListener('docflow-page-rendered',this.rendered);this.panel.remove();this.overlay.remove();}
}
