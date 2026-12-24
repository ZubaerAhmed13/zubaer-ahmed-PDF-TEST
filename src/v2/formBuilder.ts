import {renderedPage} from '../pdf/render';
import {MAX_NEW_FIELDS,newFieldTypes,validateNewFields,type NewFieldType,type NewFormField} from '../pdf/formFieldDefinitions';

export type BuilderField=NewFormField&{id:number};
export type FormBuilderDraft={fields:BuilderField[];nextId:number;selected:number|null};
export const createFormBuilderDraft=():FormBuilderDraft=>({fields:[],nextId:1,selected:null});

const labels:Record<NewFieldType,string>={text:'Text field',checkbox:'Checkbox',radio:'Radio button',dropdown:'Dropdown',list:'List',date:'Date',signature:'Signature'};
// Points on the displayed page, so a checkbox stays square on any paper size.
const defaults:Record<NewFieldType,[number,number]>={text:[200,24],checkbox:[18,18],radio:[18,18],dropdown:[160,24],list:[160,60],date:[110,24],signature:[200,48]};
const MIN_POINTS=8;
const round=(value:number)=>Math.round(value*10)/10;
const clamp=(value:number,min:number,max:number)=>Math.min(Math.max(value,min),Math.max(min,max));
type Geometry='left'|'top'|'width'|'height';
type Drag={id:number;pointer:number;mode:'move'|'resize';x:number;y:number;start:Pick<NewFormField,Geometry>;box:HTMLElement};

/** Authors new AcroForm fields on the page. Dragging always has keyboard and number-input equivalents. */
export class V2FormBuilder{
  private overlay=document.createElement('div');
  private status=document.createElement('p');
  private list=document.createElement('div');
  private actions=document.createElement('div');
  private find_=document.createElement('button');
  private note='';
  private drag:Drag|null=null;
  private page=0;
  private points={width:595,height:842};
  private active=false;
  constructor(private host:HTMLElement,private canvas:HTMLCanvasElement,paper:HTMLElement,private draft:FormBuilderDraft,
    private pageCount:number,private takenNames:()=>readonly string[],private changed:()=>void,private jump:(page:number)=>Promise<void>,private busy:()=>boolean,private detect?:()=>Promise<NewFormField[]>){
    const intro=document.createElement('p');intro.textContent='Let DocFlow find the lines, boxes and table cells of a printed form, or add fields yourself. Drag a field into place, use the arrow keys, or type an exact position.';
    this.actions.className='df2-builder-add';this.actions.setAttribute('role','group');this.actions.setAttribute('aria-label','Add a form field');
    for(const type of newFieldTypes){const button=document.createElement('button');button.type='button';button.textContent='+ '+labels[type];button.dataset.addField=type;button.addEventListener('click',()=>this.add(type));this.actions.append(button);}
    this.find_.type='button';this.find_.dataset.detectFields='';this.find_.className='df2-builder-find';this.find_.textContent='Find fields automatically';this.find_.hidden=!detect;this.find_.addEventListener('click',()=>void this.detectAll());
    this.status.dataset.builderStatus='';this.status.setAttribute('role','status');this.status.setAttribute('aria-live','polite');
    this.list.dataset.builderList='';host.className='df2-form-builder';host.replaceChildren(intro,this.find_,this.actions,this.status,this.list);
    this.overlay.className='df2-builder-overlay';this.overlay.setAttribute('role','group');this.overlay.setAttribute('aria-label','New form fields on this page');this.overlay.hidden=true;paper.append(this.overlay);
    this.overlay.addEventListener('pointerdown',this.down);this.overlay.addEventListener('pointermove',this.move);this.overlay.addEventListener('pointerup',this.end);this.overlay.addEventListener('pointercancel',this.end);
    canvas.addEventListener('docflow-page-rendered',this.rendered);
    // Enter in a field editor must not start the export.
    host.addEventListener('keydown',this.keepEnter);
  }
  setActive(active:boolean):void{this.active=active;this.host.hidden=!active;if(active){this.paintList();this.rendered();}else this.clearPage();}
  clearPage():void{this.drag=null;this.overlay.hidden=true;this.overlay.replaceChildren();}
  /** Returns validated definitions, or throws a message the user can act on. */
  exportFields():string{
    const fields=validateNewFields(this.draft.fields.map(field=>({...field,choices:field.choices?.filter(choice=>choice.trim())})),this.pageCount);
    const taken=new Set(this.takenNames()),clash=fields.find(field=>taken.has(field.name));
    if(clash)throw Error('This PDF already has a field named "'+clash.name+'". Choose another name.');
    return JSON.stringify(fields);
  }
  private keepEnter=(event:KeyboardEvent):void=>{if(event.key==='Enter'&&event.target instanceof HTMLInputElement)event.preventDefault();};
  private find(id:number|null):BuilderField|undefined{return this.draft.fields.find(field=>field.id===id);}
  private min(axis:'width'|'height'):number{return Math.min(100,Math.ceil(MIN_POINTS/this.points[axis]*1000)/10);}
  private rendered=():void=>{
    if(!this.active)return;const detail=renderedPage(this.canvas);if(!detail)return;
    this.page=detail.pageNumber;const natural=detail.page.getViewport({scale:1});this.points={width:natural.width,height:natural.height};
    const bounds=this.canvas.getBoundingClientRect(),origin=this.overlay.parentElement!.getBoundingClientRect();
    Object.assign(this.overlay.style,{left:bounds.x-origin.x+'px',top:bounds.y-origin.y+'px',width:bounds.width+'px',height:bounds.height+'px'});
    // A percentage that suits a large page can be too small on this one.
    for(const field of this.draft.fields)if(field.page===this.page){
      field.width=Math.max(field.width,this.min('width'));field.height=Math.max(field.height,this.min('height'));
      field.left=round(clamp(field.left,0,100-field.width));field.top=round(clamp(field.top,0,100-field.height));
    }
    this.overlay.hidden=false;this.paintOverlay();
  };
  private add(type:NewFieldType):void{
    if(this.busy()||this.draft.fields.length>=MAX_NEW_FIELDS)return;
    if(!this.page){this.status.textContent='Wait for the page preview to finish loading.';return;}
    const taken=new Set([...this.takenNames(),...this.draft.fields.map(field=>field.name.trim())]);
    let number=1;while(taken.has(labels[type]+' '+number))number++;
    const width=round(Math.min(80,defaults[type][0]/this.points.width*100)),height=round(Math.min(50,defaults[type][1]/this.points.height*100));
    const below=this.draft.fields.filter(field=>field.page===this.page).reduce((bottom,field)=>Math.max(bottom,field.top+field.height+1.5),10);
    const field:BuilderField={id:this.draft.nextId++,type,name:labels[type]+' '+number,page:this.page,left:10,top:round(below+height<=100?below:10),width,height,required:false,...(type==='dropdown'||type==='list'?{choices:['Option 1','Option 2']}:{}),...(type==='radio'?{choice:'Answer 1'}:{})};
    // A new radio button joins the group that is selected.
    const chosen=this.find(this.draft.selected);if(type==='radio'&&chosen?.type==='radio'&&chosen.page===this.page){const group=this.draft.fields.filter(other=>other.type==='radio'&&other.name===chosen.name);let next=group.length+1;while(group.some(other=>other.choice==='Answer '+next))next++;Object.assign(field,{name:chosen.name,choice:'Answer '+next,width:chosen.width,height:chosen.height,left:chosen.left,top:round(clamp(chosen.top+chosen.height+1.5,0,100-chosen.height))});}
    this.draft.fields.push(field);this.draft.selected=field.id;this.changed();this.paintList();this.paintOverlay();
    const input=this.list.querySelector<HTMLInputElement>('details[open] [data-builder-name]');input?.focus();input?.select();
  }
  private async detectAll():Promise<void>{
    if(this.busy()||this.find_.disabled||!this.detect)return;this.find_.disabled=true;this.status.textContent='Looking for fields…';
    try{
      const found=await this.detect(),names=new Set([...this.takenNames(),...this.draft.fields.map(field=>field.name)]);if(!this.host.isConnected)return;
      // Places that already have a new field are left alone, so the button can be used again.
      const fresh=found.filter(field=>!this.draft.fields.some(other=>other.page===field.page&&Math.min(other.left+other.width,field.left+field.width)-Math.max(other.left,field.left)>.3&&Math.min(other.top+other.height,field.top+field.height)-Math.max(other.top,field.top)>.2)).slice(0,MAX_NEW_FIELDS-this.draft.fields.length);
      for(const field of fresh){let name=field.name;for(let i=2;names.has(name);i++)name=`${field.name.slice(0,74)} ${i}`;names.add(name);this.draft.fields.push({...field,name,id:this.draft.nextId++});}
      this.note=fresh.length?`Found ${fresh.length} ${fresh.length===1?'place':'places'} to fill in. Check them and remove what you do not need.`:found.length?'All places that were found already have a field.':'No lines or boxes to fill in were found. Scans have none: add the fields yourself.';
      if(fresh.length){this.draft.selected=null;this.changed();}this.paintList();this.paintOverlay();if(fresh.length&&fresh.every(field=>field.page!==this.page))void this.jump(fresh[0]!.page);
    }catch(error){this.note=error instanceof Error?error.message:'The form could not be read.';this.paintList();}finally{this.find_.disabled=false;}
  }
  private remove(id:number):void{
    if(this.busy())return;const index=this.draft.fields.findIndex(field=>field.id===id);if(index<0)return;
    this.draft.fields.splice(index,1);if(this.draft.selected===id)this.draft.selected=null;
    this.changed();this.paintList();this.paintOverlay();
    (this.list.querySelectorAll<HTMLElement>('summary')[Math.min(index,this.draft.fields.length-1)]??this.actions.querySelector('button'))?.focus();
  }
  private select(id:number):void{
    this.draft.selected=id;
    for(const card of this.list.querySelectorAll<HTMLDetailsElement>('details'))card.open=card.dataset.field===String(id);
    for(const box of this.overlay.querySelectorAll<HTMLElement>('[data-field]'))box.setAttribute('aria-pressed',String(box.dataset.field===String(id)));
  }
  private place(field:BuilderField,next:Pick<NewFormField,Geometry>,resize:boolean):void{
    if(resize){field.width=round(clamp(next.width,this.min('width'),100-field.left));field.height=round(clamp(next.height,this.min('height'),100-field.top));}
    else{field.left=round(clamp(next.left,0,100-field.width));field.top=round(clamp(next.top,0,100-field.height));}
    this.changed();this.sync(field);
  }
  private sync(field:BuilderField):void{
    const box=this.overlay.querySelector<HTMLElement>(`[data-field="${field.id}"]`);
    if(box){Object.assign(box.style,{left:field.left+'%',top:field.top+'%',width:field.width+'%',height:field.height+'%'});box.setAttribute('aria-label',this.describe(field));const text=box.querySelector('span');if(text)text.textContent=field.name;}
    const card=this.list.querySelector<HTMLElement>(`details[data-field="${field.id}"]`);if(!card)return;
    card.querySelector('summary')!.textContent=this.summary(field);
    for(const key of ['left','top','width','height'] as const){const input=card.querySelector<HTMLInputElement>(`[data-builder-${key}]`);if(input&&input!==document.activeElement)input.value=String(field[key]);}
  }
  private summary(field:BuilderField):string{return (field.name.trim()||'Unnamed')+(field.type==='radio'?': '+(field.choice||'…'):'')+' · '+labels[field.type]+' · Page '+field.page+(field.required?' · Required':'');}
  private describe(field:BuilderField):string{return (field.name.trim()||'Unnamed')+', '+labels[field.type].toLowerCase()+'. Arrow keys move it, Shift with arrow keys resizes it, Delete removes it.';}
  private paintOverlay():void{
    if(!this.active||!this.page)return;
    const focused=document.activeElement instanceof HTMLElement&&this.overlay.contains(document.activeElement)?document.activeElement.dataset.field:undefined;
    this.overlay.replaceChildren(...this.draft.fields.filter(field=>field.page===this.page).map(field=>{
      const box=document.createElement('button');box.type='button';box.className='df2-builder-box';box.dataset.field=String(field.id);box.dataset.type=field.type;box.setAttribute('aria-pressed',String(field.id===this.draft.selected));
      const text=document.createElement('span'),handle=document.createElement('i');handle.dataset.resize='';handle.setAttribute('aria-hidden','true');box.append(text,handle);
      box.addEventListener('click',()=>this.select(field.id));box.addEventListener('keydown',event=>this.key(event,field));return box;
    }));
    for(const field of this.draft.fields)if(field.page===this.page)this.sync(field);
    if(focused)this.overlay.querySelector<HTMLElement>(`[data-field="${focused}"]`)?.focus({preventScroll:true});
  }
  private key(event:KeyboardEvent,field:BuilderField):void{
    if(this.busy()||event.ctrlKey||event.metaKey||event.altKey)return;
    if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();this.remove(field.id);return;}
    const step=({ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]} as Record<string,[number,number]>)[event.key];if(!step)return;
    event.preventDefault();this.select(field.id);const [x,y]=step;
    if(event.shiftKey)this.place(field,{...field,width:field.width+x*.5,height:field.height+y*.5},true);
    else this.place(field,{...field,left:field.left+x*.5,top:field.top+y*.5},false);
  }
  private down=(event:PointerEvent):void=>{
    const target=event.target instanceof Element?event.target:null,box=target?.closest<HTMLElement>('.df2-builder-box');
    if(!box||this.drag||this.busy()||event.button!==0)return;const field=this.find(Number(box.dataset.field));if(!field)return;
    this.select(field.id);const {left,top,width,height}=field;
    this.drag={id:field.id,pointer:event.pointerId,mode:target!.closest('[data-resize]')?'resize':'move',x:event.clientX,y:event.clientY,start:{left,top,width,height},box};box.setPointerCapture(event.pointerId);
  };
  private move=(event:PointerEvent):void=>{
    const drag=this.drag;if(!drag||drag.pointer!==event.pointerId)return;const field=this.find(drag.id);if(!field)return;
    const bounds=this.canvas.getBoundingClientRect(),x=(event.clientX-drag.x)/bounds.width*100,y=(event.clientY-drag.y)/bounds.height*100,{start}=drag;
    // A click that wobbles by a pixel or two is a selection, not a move.
    if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<3&&field.left===start.left&&field.top===start.top&&field.width===start.width&&field.height===start.height)return;
    this.place(field,{left:start.left+x,top:start.top+y,width:start.width+x,height:start.height+y},drag.mode==='resize');
  };
  private end=(event:PointerEvent):void=>{
    const drag=this.drag;if(!drag||drag.pointer!==event.pointerId)return;this.drag=null;
    if(drag.box.hasPointerCapture(event.pointerId))drag.box.releasePointerCapture(event.pointerId);
    if(event.type==='pointercancel'){const field=this.find(drag.id);if(field){Object.assign(field,drag.start);this.sync(field);}}
  };
  private control(label:string,input:HTMLInputElement|HTMLTextAreaElement):HTMLLabelElement{const node=document.createElement('label');node.className='df2-control';node.append(label,input);return node;}
  private number(field:BuilderField,key:Geometry|'page',label:string,min:number,max:number):HTMLLabelElement{
    const input=document.createElement('input');input.type='number';input.min=String(min);input.max=String(max);input.step=key==='page'?'1':'0.1';input.value=String(field[key]);input.setAttribute('data-builder-'+key,'');
    input.addEventListener('input',()=>{if(this.busy()||input.value==='')return;field[key]=Number(input.value);this.changed();if(key==='page')this.paintOverlay();this.sync(field);});
    // Rejected values stay visible until the field is left, then return to a valid one.
    input.addEventListener('change',()=>{
      const value=Number(input.value);
      if(key==='page'){field.page=clamp(Math.round(value)||1,1,this.pageCount);input.value=String(field.page);this.sync(field);if(field.page!==this.page)void this.jump(field.page);else this.paintOverlay();return;}
      const size=key==='width'||key==='height';field[key]=value;
      if(size){field[key]=round(clamp(value,this.min(key),100));const edge=key==='width'?'left':'top';field[edge]=round(clamp(field[edge],0,100-field[key]));}
      this.place(field,field,false);input.value=String(field[key]);
    });
    return this.control(label,input);
  }
  private paintList():void{
    const count=this.draft.fields.length;
    this.status.textContent=(this.note?this.note+' ':'')+(count?count+(count===1?' new field':' new fields')+' · up to '+MAX_NEW_FIELDS+' per run':this.note?'':'No new fields yet.');this.note='';
    for(const button of this.actions.querySelectorAll('button'))button.disabled=count>=MAX_NEW_FIELDS;
    this.list.replaceChildren(...this.draft.fields.map(field=>{
      const body=document.createElement('div'),card=document.createElement('details');body.className='df2-builder-fields';card.dataset.field=String(field.id);card.open=field.id===this.draft.selected;
      const summary=document.createElement('summary');summary.textContent=this.summary(field);
      summary.addEventListener('click',event=>{event.preventDefault();if(card.open){card.open=false;this.draft.selected=null;this.paintOverlay();return;}this.select(field.id);if(field.page!==this.page)void this.jump(field.page);});
      const name=document.createElement('input');name.type='text';name.maxLength=80;name.autocomplete='off';name.value=field.name;name.dataset.builderName='';
      name.addEventListener('input',()=>{field.name=name.value;this.changed();this.sync(field);});
      const grid=document.createElement('div');grid.className='df2-builder-grid';
      grid.append(this.number(field,'left','From left (%)',0,100),this.number(field,'top','From top (%)',0,100),this.number(field,'width','Width (%)',1,100),this.number(field,'height','Height (%)',1,100));
      card.append(summary,body);body.append(this.control('Field name',name),this.number(field,'page','Page',1,this.pageCount),grid);
      if(field.type==='radio'){const answer=document.createElement('input');answer.type='text';answer.maxLength=60;answer.autocomplete='off';answer.value=field.choice??'';answer.dataset.builderChoice='';answer.addEventListener('input',()=>{field.choice=answer.value;this.changed();this.sync(field);});body.append(this.control('Answer of this button',answer));const hint=document.createElement('p');hint.textContent='Buttons with the same field name belong together: only one of them can be chosen.';body.append(hint);}
      if(field.type==='dropdown'||field.type==='list'){const choices=document.createElement('textarea');choices.rows=3;choices.value=(field.choices??[]).join('\n');choices.addEventListener('input',()=>{field.choices=choices.value.split(/\r?\n/).map(choice=>choice.trim());this.changed();});body.append(this.control('Choices, one per line',choices));}
      const check=(label:string,value:boolean,set:(on:boolean)=>void)=>{const node=document.createElement('label'),input=document.createElement('input');node.className='df2-check';input.type='checkbox';input.checked=value;input.addEventListener('change',()=>{set(input.checked);this.changed();this.sync(field);});node.append(input,label);body.append(node);};
      if(field.type==='text')check('Allow several lines',field.multiline===true,on=>{field.multiline=on;});
      check('Required',field.required,on=>{field.required=on;});
      const remove=document.createElement('button');remove.type='button';remove.textContent='Remove field';remove.addEventListener('click',()=>this.remove(field.id));body.append(remove);return card;
    }));
  }
  dispose():void{this.drag=null;this.active=false;this.canvas.removeEventListener('docflow-page-rendered',this.rendered);this.host.removeEventListener('keydown',this.keepEnter);this.overlay.remove();this.host.replaceChildren();}
}
