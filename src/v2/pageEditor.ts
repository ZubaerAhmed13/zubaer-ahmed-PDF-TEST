import { constrain, displaySize, EditHistory, emptyPlan, isFillMark, isMarkup, isStroke, MAX_EDIT_OBJECTS, type EditObject, type EditPlan, type PageFrame, type Rect } from '../pdf/editModel';
import type { OperationResult } from '../pdf/types';
import type { EditorDraft } from './draft';
import {loadEditorFont,paintEditorText} from './editorText';
import type {Font} from '@pdf-lib/fontkit';
import {boxAround,isDragShape,isStickyTool,isTextMark,lineParts,markNames,paintMark,stampColour,thin} from './editorMarks';
import {markedLines,wordAt,type Word} from './pageWords';
import {V2NativeEditor} from './nativeEditor';
import type {NativeEditPlan} from '../pdf/nativeModel';
import type {MovedArea} from '../pdf/moveAnnotations';
import type {CommentState,CommentThread,ThreadChange} from '../pdf/commentThreads';
import {commentAuthor,type CommentItem} from './commentPanel';

type Kind=EditObject['kind'];
const kinds:[Kind,string][]=[
  ['text','Text'],['comment','Sticky note'],['native-highlight','Highlight'],['underline','Underline'],['strikeout','Strike out'],['ink','Draw'],
  ['line','Line'],['arrow','Arrow'],['ellipse','Oval'],['outline','Rectangle'],['rectangle','Filled box'],['highlight','Highlight region'],['stamp','Stamp']
];
/** The colour and thickness last chosen for each tool are used again for the next mark. */
const styles=new Map<string,{color?:string;size?:number;width?:number;height?:number}>();
const uid=():string=>'v2-'+crypto.randomUUID();
const escaping=(s:string):string=>s.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
/** Height divided by width, read from the PNG header, so drawn and typed signatures keep their shape. */
function pngRatio(data='',fallback=210/720):number{
  try{const bytes=Uint8Array.from(atob(data.slice(data.indexOf(',')+1,data.indexOf(',')+33)),char=>char.charCodeAt(0)),view=new DataView(bytes.buffer),ratio=view.getUint32(20)/view.getUint32(16);if(ratio>0&&Number.isFinite(ratio))return ratio;}
  catch{/* Fall back to the standard signature shape. */}
  return fallback;
}
export class V2PageEditor {
  private plan:EditPlan;
  private history:EditorDraft['history'];
  private frames:PageFrame[]=[];
  private selected:string|null=null;
  private page=1;
  private drag:{pointerId:number;id:string;startX:number;startY:number;original:EditObject;moved:boolean}|null=null;
  private destroyed=false;
  private overlay:HTMLElement;
  /** Highlights are tinted here, below the controls, so the text stays dark as in the saved file. */
  private tints=document.createElement('div');
  private panel:HTMLElement;
  private status:HTMLElement;
  private onPageRender:()=>void;
  private fileInput:HTMLInputElement|null=null;
  private preserved=0;
  private font:Font|null=null;
  private native:V2NativeEditor|null=null;
  private resize:{pointerId:number;corner:string;startX:number;startY:number;original:EditObject}|null=null;
  private placing:{kind:Kind;data?:string;text?:string}|null=null;
  /** The gesture in progress while a drawing or marking tool is active. */
  private gesture:{pointerId:number;points:[number,number][];anchor:number;lines:Rect[]}|null=null;
  /** Strokes made one after another belong to one drawing, as with a pen on paper. */
  private inkId:string|null=null;
  private pageWords:Word[]=[];
  /** Supplies the words of a page so that marks follow the text. */
  words:(page:number)=>Promise<Word[]>=async()=>[];
  /** The phone toolbar mirrors the selection, history and placement state. */
  onState:()=>void=()=>{};
  private constructor(private readonly paper:HTMLElement,private readonly canvas:HTMLCanvasElement,
    private readonly host:HTMLElement,private readonly draft:EditorDraft,private readonly mode:'edit'|'signature'){
    this.history=draft.history;this.plan=this.history.current;this.selected=draft.selected;
    this.overlay=document.createElement('div');this.overlay.className='df2-editor-overlay';
    this.overlay.setAttribute('role','group');this.overlay.setAttribute('aria-label','Editable additions to this PDF page');this.tints.className='df2-editor-tints';this.tints.setAttribute('aria-hidden','true');this.paper.append(this.tints,this.overlay);
    this.panel=document.createElement('section');this.panel.className='df2-editor-panel';
    this.panel.setAttribute('aria-label','Edit PDF tools and properties');
    this.status=document.createElement('div');this.status.className='df2-editor-status';
    this.status.setAttribute('role','status');this.status.setAttribute('aria-live','polite');
    this.host.append(this.panel);
    this.onPageRender=()=>this.paint();
    this.canvas.addEventListener('docflow-page-rendered',this.onPageRender);
    this.overlay.addEventListener('pointerdown',this.pointerDown);
    this.overlay.addEventListener('pointermove',this.pointerMove);
    this.overlay.addEventListener('pointerup',this.pointerUp);
    this.overlay.addEventListener('pointercancel',this.pointerCancel);
    this.overlay.addEventListener('keydown',this.keyDown);
    this.panel.addEventListener('click',this.onClick);
    this.panel.addEventListener('change',this.onChange);
    this.panel.addEventListener('input',this.onInput);
  }
  static async mount(paper:HTMLElement,canvas:HTMLCanvasElement,host:HTMLElement,file:File,draft:EditorDraft,mode:'edit'|'signature',inspection:OperationResult):Promise<V2PageEditor>{
    const font=await loadEditorFont();
    if(!draft.initialized){
      const plan=emptyPlan();
      if(mode==='edit'){
        const annotations=JSON.parse(String(inspection.info?.comments??'[]')) as EditObject[];
        plan.objects=annotations.filter(object=>object.kind==='native-highlight'||object.kind==='comment'||isMarkup(object.kind));
      }
      draft.history=new EditHistory(plan);
      draft.initialized=true;
    }
    const editor=new V2PageEditor(paper,canvas,host,draft,mode);
    try{
      editor.frames=JSON.parse(String(inspection.info?.frames??'[]')) as PageFrame[];
      editor.threads=mode==='edit'?JSON.parse(String(inspection.info?.threads??'[]')) as CommentThread[]:[];
      editor.preserved=mode==='edit'?Number(inspection.info?.preservedHighlights??0):0;
      editor.font=font;
      if(mode==='edit')editor.native=new V2NativeEditor(paper,canvas,host,file,draft,(source,preview,moves)=>editor.commitSource(source,preview,moves),inspection.outputs.length>0);
      editor.paintPanel();
      editor.paint();
      return editor;
    }catch(e){editor.dispose();throw e;}
  }
  get currentPlan():EditPlan{return structuredClone(this.plan);}
  prepareExport():EditPlan{this.flushProperties();const plan=this.currentPlan,author=commentAuthor();return author?{...plan,author}:plan;}
  /** Comments of the file and of this session in page order. */
  commentList():CommentItem[]{
    const gone=new Set(this.plan.removedComments),current=new Map(this.plan.objects.filter(o=>o.originalId).map(o=>[o.originalId!,o])),author=commentAuthor()||'DocFlow';
    const added=(id:string)=>this.plan.threads?.[id],answers=(id:string)=>(added(id)?.replies??[]).map(reply=>({...reply,fresh:true}));
    const known=this.threads.filter(thread=>!gone.has(thread.id)).map(thread=>{const object=current.get(thread.id),state=added(thread.id)?.state;return {...thread,text:object?.text??thread.text,state:state??thread.state,stateBy:state?author:thread.stateBy,replies:[...thread.replies.map(reply=>({...reply,fresh:false})),...answers(thread.id)],selected:!!object&&object.id===this.selected};});
    const fresh=this.plan.objects.filter(o=>!o.originalId&&(o.kind==='comment'||o.kind==='native-highlight'||isMarkup(o.kind))).map(o=>({id:o.id,page:o.page,type:markNames[o.kind]??'Note',author,text:o.text==='Add your note'?'':o.text??'',date:'',state:added(o.id)?.state??'None' as const,stateBy:added(o.id)?.state?author:'',replies:answers(o.id),selected:o.id===this.selected}));
    return [...known,...fresh].sort((a,b)=>a.page-b.page);
  }
  pageOfComment(id:string):number{return (this.plan.objects.find(o=>o.id===id||o.originalId===id)??this.threads.find(thread=>thread.id===id))?.page??this.page;}
  /** Selects a comment on the page that is shown. */
  openComment(id:string):void{const object=this.plan.objects.find(o=>o.id===id||o.originalId===id);if(!object||object.page!==this.page)return;this.selected=object.id;this.paint();this.paintPanel();}
  private changeThread(id:string,change:(thread:ThreadChange)=>void):void{
    const threads={...this.plan.threads},thread={...threads[id],replies:[...(threads[id]?.replies??[])]};change(thread);
    if(thread.replies.length||thread.state)threads[id]=thread;else delete threads[id];
    if(Object.keys(threads).length)this.plan.threads=threads;else delete this.plan.threads;this.commit();
  }
  replyTo(id:string,text:string):void{this.changeThread(id,thread=>{thread.replies.push({id:uid(),author:commentAuthor()||'DocFlow',text,date:new Date().toISOString()});});}
  removeReply(id:string,reply:string):void{this.changeThread(id,thread=>{thread.replies=thread.replies.filter(item=>item.id!==reply);});}
  setCommentState(id:string,state:CommentState):void{this.changeThread(id,thread=>{const before=this.threads.find(item=>item.id===id)?.state??'None';if(state===before)delete thread.state;else thread.state=state;});}
  private threads:CommentThread[]=[];
  get containsText():boolean{return this.plan.objects.some(o=>o.kind==='text');}
  get nativeBusy():boolean{return this.native?.busy??false;}
  get hasPendingSource():boolean{return this.native?.hasPending??false;}
  placeSignature(data:string,width=220):void{if(!this.destroyed){this.signatureWidth=width;this.add('signature',data);}}
  private signatureWidth=220;
  get selection():EditObject|undefined{const object=this.selectedObject();return object&&{...object};}
  get canUndo():boolean{return this.history.canUndo;}
  get canRedo():boolean{return this.history.canRedo;}
  get changed():boolean{return this.history.canUndo||this.hasPendingSource;}
  get placement():Kind|null{return this.placing?.kind??null;}
  get sourceSelection():boolean{return this.native?.enabled??false;}
  setSourceSelection(on:boolean):void{this.native?.setEnabled(on);this.onState();}
  /** The next tap or drag on the page creates the object there. */
  beginPlacement(kind:Kind|null,content:{data?:string;text?:string}={}):void{
    this.placing=kind?{kind,...content}:null;this.gesture=null;this.inkId=null;
    this.overlay.toggleAttribute('data-placing',kind!==null);if(kind)this.overlay.dataset.placingKind=isTextMark(kind)?'text':isDragShape(kind)||kind==='ink'?'draw':'tap';
    if(kind)this.selected=null;
    if(kind&&isTextMark(kind))void this.loadWords();
    this.paint();this.paintPanel();
  }
  private async loadWords():Promise<void>{
    const page=this.page;this.pageWords=[];
    try{const words=await this.words(page);if(!this.destroyed&&page===this.page)this.pageWords=words;}catch{/* Without readable text, dragging marks an area instead. */}
  }
  addNow(kind:Kind,content:{data?:string;text?:string}={}):void{this.add(kind,content.data,undefined,content.text);}
  /** Marks that were made on selected text before the editor opened. */
  addMarks(marks:readonly {kind:Kind;page:number;lines:Rect[]}[]):void{
    for(const {kind,page,lines} of marks){const frame=this.frames[page-1];if(frame&&lines.length&&this.plan.objects.length<MAX_EDIT_OBJECTS)this.plan.objects.push(this.marked(kind,page,lines,frame));}
    this.commit();
  }
  private marked(kind:Kind,page:number,lines:readonly Rect[],frame:PageFrame):EditObject{
    return {id:uid(),page,kind,...lineParts(lines,frame),size:14,color:this.colorDefault(kind),text:'',...(kind==='native-highlight'?{opacity:.5}:{})};
  }
  /** Colour and thickness of the active tool, shown before anything is drawn. */
  get toolStyle():{kind:Kind;color:string;size:number}|null{const kind=this.placing?.kind;return kind&&(isStickyTool(kind)||isDragShape(kind))?{kind,color:this.colorDefault(kind),size:this.sizeDefault(kind)}:null;}
  setToolStyle(changes:{color?:string;size?:number}):void{const kind=this.placing?.kind;if(!kind)return;styles.set(kind,{...styles.get(kind),...changes});this.onState();}
  deselect():void{if(this.selected===null)return;this.selected=null;this.paint();this.paintPanel();}
  deleteSelected():void{this.remove();}
  duplicateSelected():void{
    const object=this.selectedObject();if(!object||this.plan.objects.length>=MAX_EDIT_OBJECTS)return;
    this.duplicate();
  }
  undo():void{this.step(this.history.undo());}
  redo():void{this.step(this.history.redo());}
  private step(plan:EditPlan):void{this.plan=plan;this.selected=null;this.paint();this.paintPanel();this.native?.refresh();this.paper.dispatchEvent(new CustomEvent('df2-draft-change',{bubbles:true}));}
  /** Live changes from a slider or keyboard are painted at once and stored as one undo step when final. */
  update(changes:{text?:string;color?:string;size?:number},final:boolean):void{
    const obj=this.selectedObject(),frame=this.frame();if(!obj||!frame)return;
    if(changes.text!==undefined)obj.text=changes.text;
    if(changes.color!==undefined)obj.color=changes.color;
    if(changes.size!==undefined)obj.size=isStroke(obj.kind)?Math.max(.5,Math.min(24,changes.size)):Math.max(7,Math.min(60,changes.size));
    if(changes.color!==undefined||changes.size!==undefined)this.remember(obj);
    this.paint();
    // Grow the text box so that larger or longer text still fits.
    for(let step=0;obj.kind==='text'&&step<60&&this.overlay.querySelector(`[data-edit-id="${obj.id}"][data-text-overflow=true]`);step++){
      const grown=constrain({...obj,width:step%3===0?obj.width+obj.size*2:obj.width,height:obj.height+obj.size*.6},frame,true);
      if(grown.width===obj.width&&grown.height===obj.height)break;
      Object.assign(obj,grown);this.paint();
    }
    this.paintProperties();
    if(final)this.commit();
  }
  private commitSource(source:NativeEditPlan,preview:ArrayBuffer,moves:{page:number;areas:MovedArea[]}):void{
    const candidate=this.history.current;candidate.source=source;
    // Marks on text, and comments that were already in the document, stay with the words they belong to.
    for(const object of candidate.objects)if(object.page===moves.page&&(object.originalId||isTextMark(object.kind))){
      let best:MovedArea|undefined,most=0;
      for(const area of moves.areas){const width=Math.min(object.x+object.width,area.from.x+area.from.width)-Math.max(object.x,area.from.x),height=Math.min(object.y+object.height,area.from.y+area.from.height)-Math.max(object.y,area.from.y);if(width>0&&height>0&&width*height>most){most=width*height;best=area;}}
      if(best){object.x+=best.dx;object.y+=best.dy;}
    }
    // Accept the complete plan before changing the plan used by export.
    this.history.commit(candidate);this.plan=this.history.current;this.commit(preview);
  }
  private frame():PageFrame|undefined{return this.frames[this.page-1];}
  show(page:number):void {const next=Math.max(1,Math.min(page,this.frames.length)),moved=next!==this.page;if(moved){this.flushProperties();this.selected=null;this.inkId=null;this.gesture=null;}this.page=next;if(moved&&this.placing&&isTextMark(this.placing.kind))void this.loadWords();this.paint();this.paintPanel();this.native?.show(next);}
  private commit(preview?:ArrayBuffer):void{
    if(this.history.commit(this.plan)){
      this.plan=this.history.current;
      this.status.textContent='Unsaved changes · '+this.plan.objects.length+' additions';
    }
    this.paint();this.paintPanel();
    this.native?.refresh();this.paper.dispatchEvent(new CustomEvent('df2-draft-change',{bubbles:true,detail:{preview}}));
  }
  private remember(obj:EditObject):void{styles.set(obj.kind,{color:obj.color,size:obj.size,...(isFillMark(obj.kind)?{width:obj.width,height:obj.height}:{})});}
  private sizeDefault(kind:Kind):number{return isStroke(kind)?styles.get(kind)?.size??(kind==='ink'?3:2):kind==='text'?styles.get(kind)?.size??(this.mode==='signature'?12:18):14;}
  private colorDefault(kind:Kind):string{const chosen=styles.get(kind)?.color;if(chosen)return chosen;if(kind==='underline')return '#23805a';if(kind==='strikeout'||kind==='ink'||isStroke(kind))return '#c5362f';if(isFillMark(kind)||kind==='text'&&this.mode==='signature')return '#17223d'; return kind==='highlight'?'#f2d55c':kind==='native-highlight'?'#ffd352':kind==='comment'?'#db8b38':'#5c50c8';}
  private add(kind:Kind,data?:string,at?:{x:number;y:number},text?:string):void{
    const frame=this.frame();if(!frame)return;
    if(this.plan.objects.length>=MAX_EDIT_OBJECTS){this.status.textContent='Maximum 1,000 objects per document.';return;}
    const size=displaySize(frame);
    const mark=isFillMark(kind),chosen=styles.get(kind),stampWidth=Math.min(260,Math.max(110,(text??'').length*15+34));
    const width=mark?chosen?.width??20:Math.min(size.width*(kind==='stamp'?.7:.46),kind==='comment'?28:kind==='stamp'?stampWidth:isMarkup(kind)?150:kind==='text'&&text?text.length*this.sizeDefault(kind)*.62+12:kind==='signature'?this.signatureWidth:220),
      height=mark?chosen?.height??20:kind==='text'?text?Math.ceil(this.sizeDefault(kind)*1.45):54:kind==='comment'?28:kind==='stamp'?44:kind==='signature'||kind==='image'?width*pngRatio(data,kind==='image'?120/220:210/720):isTextMark(kind)?20:76;
    const obj:EditObject={
      id:uid(),page:this.page,kind,x:at?mark||kind==='stamp'?at.x-width/2:Math.round(at.x):Math.round(size.width*.16),y:at?mark?at.y-height/2:Math.round(at.y-height/2):Math.round(size.height*.2),
      width:Math.min(width,size.width),height:Math.min(height,size.height),
      size:this.sizeDefault(kind),color:kind==='stamp'?stampColour(text??''):this.colorDefault(kind),
      ...(kind==='text'?{text:text??'Your text'}:{}),
      ...(kind==='stamp'?{text:text??'Approved'}:{}),
      ...(isTextMark(kind)?{parts:[[0,0,1,1]]}:kind==='line'||kind==='arrow'?{parts:[[0,1,1,0]]}:kind==='ink'?{parts:[[0,.6,.2,.1,.4,.9,.6,.1,.8,.9,1,.3]]}:{}),
      ...(kind==='comment'?{text:'Add your note'}:{}),
      ...(isTextMark(kind)?{text:''}:{}),...(kind==='native-highlight'?{opacity:.5}:{}),
      ...(data?{data}:{})
    };
    Object.assign(obj,constrain(obj,frame,!mark));
    this.plan.objects.push(obj);this.selected=this.placing&&isStickyTool(kind)?null:obj.id;this.commit();
    // The sample text is selected, so that typing replaces it.
    const field=this.panel.querySelector<HTMLTextAreaElement>('[name=editorText]');field?.focus();if(field&&['Add your note','Your text'].includes(field.value))field.select();
  }
  private selectedObject():EditObject|undefined{return this.plan.objects.find(o=>o.id===this.selected);}
  private relativePoint(event:PointerEvent):{x:number;y:number}|null{
    const frame=this.frame();if(!frame)return null;
    const box=this.overlay.getBoundingClientRect(),size=displaySize(frame);
    if(!box.width||!box.height)return null;
    return {x:(event.clientX-box.left)/box.width*size.width,y:(event.clientY-box.top)/box.height*size.height};
  }
  private pointerDown=(event:PointerEvent):void=>{
    if(event.button===0&&this.placing){
      const point=this.relativePoint(event),{kind,data,text}=this.placing;event.preventDefault();
      // A second finger means zooming, so the started line is dropped.
      if(this.gesture){this.gesture=null;this.paintGesture();return;}
      if(!point||!event.isPrimary)return;
      if(isTextMark(kind)||isDragShape(kind)||kind==='ink'){
        this.gesture={pointerId:event.pointerId,points:[[point.x,point.y]],anchor:isTextMark(kind)?wordAt(this.pageWords,point.x,point.y):-1,lines:[]};
        this.overlay.setPointerCapture(event.pointerId);this.extendGesture(event);return;
      }
      if(isStickyTool(kind)){this.add(kind,data,point,text);return;}
      this.beginPlacement(null);this.add(kind,data,point,text);return;
    }
    const corner=event.target instanceof Element?event.target.closest<HTMLElement>('[data-resize]')?.dataset.resize:undefined;
    if(corner&&event.button===0){
      const object=this.selectedObject(),point=this.relativePoint(event);if(!object||!point)return;
      this.resize={pointerId:event.pointerId,corner,startX:point.x,startY:point.y,original:{...object}};
      this.overlay.setPointerCapture(event.pointerId);event.preventDefault();return;
    }
    const target=event.target instanceof Element?event.target.closest<HTMLElement>('[data-edit-id]'):null;
    if(!target||event.button!==0)return;
    const obj=this.plan.objects.find(o=>o.id===target.dataset.editId);const p=this.relativePoint(event);
    if(!obj||!p)return;
    this.selected=obj.id;this.drag={pointerId:event.pointerId,id:obj.id,startX:p.x,startY:p.y,original:{...obj},moved:false};
    this.overlay.setPointerCapture(event.pointerId);this.paint();this.paintPanel();
    event.preventDefault();
  };
  private extendGesture(event:PointerEvent):void{
    const gesture=this.gesture,kind=this.placing?.kind;if(!gesture||!kind)return;
    for(const step of event.getCoalescedEvents?.().length?event.getCoalescedEvents():[event]){const point=this.relativePoint(step);if(point)gesture.points.push([point.x,point.y]);}
    if(isTextMark(kind)){
      const [x,y]=gesture.points[gesture.points.length-1]!,[startX,startY]=gesture.points[0]!;
      if(gesture.anchor>=0){const word=wordAt(this.pageWords,x,y,Infinity);gesture.lines=markedLines(this.pageWords,gesture.anchor,word);}
      else gesture.lines=[{x:Math.min(x,startX),y:Math.min(y,startY),width:Math.abs(x-startX),height:Math.abs(y-startY)}];
    }
    this.paintGesture();
  }
  /** The object that the current drag would create. */
  private drawn():EditObject|null{
    const gesture=this.gesture,kind=this.placing?.kind,frame=this.frame();if(!gesture||!kind||!frame)return null;
    const base={id:'draft',page:this.page,kind,color:this.colorDefault(kind),size:this.sizeDefault(kind)},first=gesture.points[0]!,last=gesture.points[gesture.points.length-1]!;
    if(isTextMark(kind)){
      const lines=gesture.lines.filter(line=>line.width>=3&&line.height>=3);if(!lines.length)return null;
      return {...this.marked(kind,this.page,lines,frame),id:'draft'};
    }
    const scale=displaySize(frame).width/Math.max(1,this.overlay.getBoundingClientRect().width);
    if(kind==='ink'){
      const points=thin(gesture.points,1.2*scale),{rect,fraction}=boxAround(points,frame);
      return {...base,...rect,parts:[(points.length<2?[points[0]!,points[0]!]:points).flatMap(fraction)]};
    }
    if(Math.hypot(last[0]-first[0],last[1]-first[1])<6*scale)return null;
    const {rect,fraction}=boxAround([first,last],frame,kind==='line'||kind==='arrow'?8:12);
    return {...base,...rect,...(kind==='line'||kind==='arrow'?{parts:[[...fraction(first),...fraction(last)]]}:{})};
  }
  private paintGesture():void{
    this.overlay.querySelector('[data-edit-draft]')?.remove();this.tints.querySelector('[data-edit-draft]')?.remove();
    const object=this.drawn(),frame=this.frame();if(!object||!frame)return;
    if(object.kind==='native-highlight'){this.tint(object,frame).dataset.editDraft='';return;}
    const el=document.createElement('span');el.dataset.editDraft='';el.className='df2-edit-object df2-edit-mark df2-edit-'+object.kind;el.setAttribute('aria-hidden','true');this.placeElement(el,object,frame);
    if(!paintMark(el,object))el.style.setProperty('--obj-ink',object.color);
    this.overlay.append(el);
  }
  private finishGesture():void{
    const object=this.drawn(),kind=this.placing?.kind,frame=this.frame(),gesture=this.gesture;this.gesture=null;
    this.overlay.querySelector('[data-edit-draft]')?.remove();this.tints.querySelector('[data-edit-draft]')?.remove();
    if(!kind||!frame||!gesture)return;
    if(!object){
      // A tap instead of a drag still puts a shape of the usual size there.
      if(isDragShape(kind)){const [x,y]=gesture.points[0]!;this.beginPlacement(null);this.add(kind,undefined,{x,y});}
      return;
    }
    if(this.plan.objects.length>=MAX_EDIT_OBJECTS){this.status.textContent='Maximum 1,000 objects per document.';return;}
    object.id=uid();
    const pen=kind==='ink'?this.plan.objects.find(o=>o.id===this.inkId):undefined;
    if(pen&&pen.color===object.color&&pen.size===object.size&&pen.page===object.page){
      const absolute=(o:EditObject)=>(o.parts??[]).map(part=>{const points:[number,number][]=[];for(let i=0;i<part.length;i+=2)points.push([o.x+part[i]!*o.width,o.y+part[i+1]!*o.height]);return points;});
      const strokes=[...absolute(pen),...absolute(object)],{rect,fraction}=boxAround(strokes.flat(),frame);
      Object.assign(pen,rect,{parts:strokes.map(points=>points.flatMap(fraction))});
    }else{this.plan.objects.push(object);if(kind==='ink')this.inkId=object.id;}
    if(isStickyTool(kind)){this.commit();return;}
    this.placing=null;this.overlay.removeAttribute('data-placing');this.selected=object.id;this.commit();
  }
  private tint(obj:EditObject,frame:PageFrame):HTMLElement{const node=document.createElement('span');this.placeElement(node,obj,frame);paintMark(node,obj);this.tints.append(node);return node;}
  private placeElement(el:HTMLElement,obj:Rect,frame:PageFrame):void{
    const size=displaySize(frame);
    el.style.left=(obj.x/size.width*100)+'%';el.style.top=(obj.y/size.height*100)+'%';el.style.width=(obj.width/size.width*100)+'%';el.style.height=(obj.height/size.height*100)+'%';
  }
  private pointerMove=(event:PointerEvent):void=>{
    if(this.gesture){if(this.gesture.pointerId===event.pointerId)this.extendGesture(event);return;}
    const resize=this.resize;
    if(resize&&resize.pointerId===event.pointerId){
      const object=this.selectedObject(),point=this.relativePoint(event),frame=this.frame();if(!object||!point||!frame)return;
      const {original,corner}=resize,west=corner.includes('w'),north=corner.includes('n'),keep=object.kind==='signature'||object.kind==='image'||isFillMark(object.kind);
      const width=Math.max(12,original.width+(west?-1:1)*(point.x-resize.startX));let height=Math.max(10,original.height+(north?-1:1)*(point.y-resize.startY));
      if(keep){const ratio=original.height/original.width;height=width*ratio;}
      Object.assign(object,constrain({...original,width,height,x:west?original.x+original.width-width:original.x,y:north?original.y+original.height-height:original.y},frame,true));
      this.paint();this.paintProperties();return;
    }
    const drag=this.drag;if(!drag||drag.pointerId!==event.pointerId)return;
    const obj=this.plan.objects.find(o=>o.id===drag.id),p=this.relativePoint(event),frame=this.frame();
    if(!obj||!p||!frame||isTextMark(obj.kind)&&obj.parts)return;
    const x=p.x-drag.startX,y=p.y-drag.startY;
    if(!drag.moved&&Math.hypot(x,y)<2)return;
    drag.moved=true;
    const rect=constrain({...drag.original,x:drag.original.x+x,y:drag.original.y+y},frame,true);
    Object.assign(obj,rect);this.paint();this.paintProperties();
  };
  private pointerUp=(event:PointerEvent):void=>{
    if(this.gesture?.pointerId===event.pointerId){if(this.overlay.hasPointerCapture(event.pointerId))this.overlay.releasePointerCapture(event.pointerId);this.finishGesture();return;}
    if(this.resize?.pointerId===event.pointerId){const resized=this.selectedObject();if(resized&&isFillMark(resized.kind))this.remember(resized);this.resize=null;if(this.overlay.hasPointerCapture(event.pointerId))this.overlay.releasePointerCapture(event.pointerId);this.commit();return;}
    if(!this.drag||this.drag.pointerId!==event.pointerId)return;
    const moved=this.drag.moved;this.drag=null;
    if(this.overlay.hasPointerCapture(event.pointerId))this.overlay.releasePointerCapture(event.pointerId);
    if(moved)this.commit();
  };
  private pointerCancel=(event:PointerEvent):void=>{
    if(this.gesture?.pointerId===event.pointerId){this.gesture=null;this.paintGesture();return;}
    if(this.resize?.pointerId===event.pointerId){const object=this.selectedObject();if(object)Object.assign(object,this.resize.original);this.resize=null;this.paint();return;}
    const drag=this.drag;if(!drag||drag.pointerId!==event.pointerId)return;
    const obj=this.plan.objects.find(o=>o.id===drag.id);
    if(obj)Object.assign(obj,drag.original);
    this.drag=null;this.paint();
  };
  private keyDown=(event:KeyboardEvent):void=>{
    const obj=this.selectedObject(),frame=this.frame();
    if(event.key==='Escape'&&this.placing){event.preventDefault();this.beginPlacement(null);return;}
    if(!obj||!frame||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;
    if(event.key==='Delete'||event.key==='Backspace'){
      event.preventDefault();this.remove();return;
    }
    const d=event.shiftKey?10:1;
    const movements:Record<string,[number,number]>={ArrowUp:[0,-d],ArrowDown:[0,d],ArrowLeft:[-d,0],ArrowRight:[d,0]};
    const delta=movements[event.key];
    if(!delta)return;
    event.preventDefault();
    Object.assign(obj,constrain({...obj,x:obj.x+delta[0],y:obj.y+delta[1]},frame));
    this.commit();
    this.overlay.querySelector<HTMLElement>('[data-edit-id="'+obj.id+'"]')?.focus();
  };
  private remove():void{
    const object=this.selectedObject();if(!object)return;
    if(object.originalId)this.plan.removedComments.push(object.originalId);
    this.plan.objects=this.plan.objects.filter(o=>o.id!==object.id);
    this.selected=null;this.commit();
  }
  private duplicate():void{
    const object=this.selectedObject(),frame=this.frame();if(!object||!frame)return;
    if(this.plan.objects.length>=MAX_EDIT_OBJECTS){this.status.textContent='Maximum 1,000 objects per document.';return;}
    const duplicate={...object,id:uid(),...constrain({...object,x:object.x+12,y:object.y+12},frame)};
    delete duplicate.originalId;
    this.plan.objects.push(duplicate);this.selected=duplicate.id;this.commit();
    this.panel.querySelector<HTMLElement>('[data-editor-duplicate]')?.focus();
  }
  private paint():void{
    if(this.destroyed)return;
    const frame=this.frame();
    if(!frame)return;
    const size=displaySize(frame);
    const bounds=this.canvas.getBoundingClientRect();
    const w=bounds.width||this.canvas.width,h=bounds.height||this.canvas.height;
    if(!w||!h)return;
    const origin=this.paper.getBoundingClientRect();
    Object.assign(this.overlay.style,{left:bounds.x-origin.x+'px',top:bounds.y-origin.y+'px',right:'auto',bottom:'auto',width:w+'px',height:h+'px'});
    this.tints.style.cssText=this.overlay.style.cssText;
    this.overlay.replaceChildren();this.tints.replaceChildren();
    for(const obj of this.plan.objects.filter(o=>o.page===this.page)){
      const el=document.createElement('button');
      el.type='button';el.className='df2-edit-object df2-edit-'+obj.kind;
      el.dataset.editId=obj.id;
      el.setAttribute('aria-label',(isMarkup(obj.kind)||isFillMark(obj.kind)?markNames[obj.kind]:obj.kind)+' on page '+this.page+': '+(obj.text||'visual object'));
      el.setAttribute('aria-pressed',String(this.selected===obj.id));
      this.placeElement(el,obj,frame);
      el.style.setProperty('--obj-ink',obj.color);
      if(obj.kind==='native-highlight')el.style.setProperty('--obj-tint',`${(obj.opacity??.28)*100}%`);
      if(paintMark(el,obj)){el.classList.add('df2-edit-mark');if(obj.kind==='native-highlight')this.tint(obj,frame);}
      else if(obj.kind==='image'||obj.kind==='signature'){
        const image=document.createElement('img');image.src=obj.data??'';image.alt='Added image';
        image.draggable=false;el.append(image);
      } else if(obj.kind==='text'&&this.font){
        el.style.fontFamily='DocFlowEditor';el.style.fontSize=(obj.size*w/size.width)+'px';
        paintEditorText(el,obj,this.font);
      }
      else if(obj.kind==='comment')el.textContent='▣';
      this.overlay.append(el);
    }
    const chosen=this.selectedObject();
    if(chosen&&chosen.page===this.page&&chosen.kind!=='comment'&&!(isTextMark(chosen.kind)&&chosen.parts)){
      const handles=document.createElement('span');handles.className='df2-edit-handles';handles.setAttribute('aria-hidden','true');
      Object.assign(handles.style,{left:(chosen.x/size.width*100)+'%',top:(chosen.y/size.height*100)+'%',width:(chosen.width/size.width*100)+'%',height:(chosen.height/size.height*100)+'%'});
      for(const corner of ['nw','ne','sw','se']){const handle=document.createElement('i');handle.dataset.resize=corner;handles.append(handle);}
      this.overlay.append(handles);
    }
    if(this.gesture)this.paintGesture();
  }
  /** The object whose fields the panel shows. */
  private shown:string|null=null;
  private paintPanel():void{
    if(this.destroyed)return;
    // The page can finish drawing while someone is typing here, so the cursor goes back to where it was.
    const active=document.activeElement,field=(active instanceof HTMLTextAreaElement||active instanceof HTMLInputElement)&&active.name&&active.closest('[data-editor-properties]')&&this.panel.contains(active)&&this.shown===this.selected?active:null;
    const typing=field&&{name:field.name,value:field.value,start:field instanceof HTMLTextAreaElement?field.selectionStart:0,end:field instanceof HTMLTextAreaElement?field.selectionEnd:0};
    // Leaving the field first stores its text; browsers disagree on what happens when a focused field is removed.
    field?.blur();
    const tools=kinds.map(([kind,label])=>`<button type="button" data-editor-add="${kind}" ${this.placing?.kind===kind?'aria-pressed="true"':''}>${escaping(label)}</button>`).join('');
    const list=this.plan.objects.filter(o=>o.page===this.page).map(o=>
      `<button type="button" data-editor-select="${o.id}" aria-pressed="${o.id===this.selected}">${escaping(markNames[o.kind]??o.kind)} · ${escaping((o.text||'Object').slice(0,28))}</button>`).join('');
    this.panel.innerHTML=`<div class="df2-editor-heading"><strong>${this.mode==='signature'?'Signature placement':'Add content and annotations'}</strong><p>${this.mode==='signature'?'Place a typed mark or drawing above, then move and size it on the page.':'Place new items on top of the page.'}</p></div>
      ${this.mode==='signature'?'':`<div class="df2-editor-add">${tools}<label class="df2-editor-image">Add image<input type="file" data-editor-image accept="image/png,image/jpeg"></label></div>`}
      <div class="df2-editor-history"><button data-editor-undo ${this.history.canUndo?'':'disabled'}>↶ Undo</button>
      <button data-editor-redo ${this.history.canRedo?'':'disabled'}>↷ Redo</button></div>
      <div class="df2-editor-objects"><strong>Page ${this.page} objects</strong>${list||'<p>Choose a tool above to add your first object.</p>'}</div>
      <div class="df2-editor-properties" data-editor-properties></div>
      <div class="df2-editor-note">Drag objects to move them, or use the X/Y fields and keyboard arrow keys for precision.</div>
      ${this.preserved>0?`<p class="df2-editor-note">${this.preserved} existing highlight${this.preserved===1?' is':'s are'} kept unchanged. Multi-region, locked and unsupported highlights are preserved.</p>`:''}`;
    this.panel.append(this.status);
    this.fileInput=this.panel.querySelector<HTMLInputElement>('[data-editor-image]');
    this.paintProperties();this.shown=this.selected;
    const again=typing?this.panel.querySelector<HTMLInputElement|HTMLTextAreaElement>(`[data-editor-properties] [name="${typing.name}"]`):null;
    if(typing&&again){if(again.type!=='color')again.value=typing.value;again.focus({preventScroll:true});if(again instanceof HTMLTextAreaElement)again.setSelectionRange(typing.start,typing.end);}
    if(this.overlay.querySelector('[data-text-overflow=true]'))this.status.textContent='Text exceeds its box or uses unsupported characters. Enlarge the box, reduce its size or change the text before exporting.';
    this.onState();
  }
  private paintProperties():void{
    const host=this.panel.querySelector<HTMLElement>('[data-editor-properties]');if(!host)return;
    const obj=this.selectedObject();
    if(!obj){host.replaceChildren();return;}
    const text=obj.kind==='text'||obj.kind==='comment'||obj.kind==='native-highlight'||isMarkup(obj.kind);
    const input=(name:string,label:string,value:number)=>`<label>${label}<input name="${name}" type="number" step="0.5" min="0" value="${value}"></label>`;
    host.innerHTML=`<strong>Object properties</strong>
      ${text?`<label>Content<textarea name="editorText" rows="3">${escaping(obj.text??'')}</textarea></label>`:''}
      <div class="df2-editor-grid">${input('x','X (points)',obj.x)}${input('y','Y (points)',obj.y)}
      ${input('width','Width',obj.width)}${input('height','Height',obj.height)}
      ${obj.kind==='text'||obj.kind==='comment'?input('size','Font size',obj.size):isStroke(obj.kind)?input('size','Line width',obj.size):''}
      ${obj.kind==='signature'?'':`<label>Colour<input type="color" name="color" value="${obj.color}"></label>`}</div>
      ${obj.kind==='native-highlight'?'<button type="button" data-editor-duplicate>Duplicate selected object</button>':''}
      <button class="df2-editor-remove" type="button" data-editor-remove>Remove selected object</button>`;
  }
  private onClick=(event:MouseEvent):void=>{
    const node=event.target instanceof Element?event.target.closest<HTMLElement>('button'):null;
    if(!node)return;
    const kind=node.dataset.editorAdd as Kind|undefined;
    if(kind){
      if(this.placing?.kind===kind){this.beginPlacement(null);return;}
      // Drawing and marking happen on the page; a keyboard press adds a ready-made item instead.
      if(event.detail>0&&(isTextMark(kind)||kind==='ink'||isMarkup(kind)&&kind!=='stamp')){this.beginPlacement(kind);this.status.textContent=isTextMark(kind)?'Drag across the text to mark it.':'Drag on the page to draw. Press Escape to stop.';return;}
      if(this.placing)this.beginPlacement(null);
      this.add(kind);return;
    }
    if(node.hasAttribute('data-editor-undo')){this.undo();return;}
    if(node.hasAttribute('data-editor-redo')){this.redo();return;}
    if(node.hasAttribute('data-editor-remove')){this.remove();return;}
    if(node.hasAttribute('data-editor-duplicate')){this.duplicate();return;}
    if(node.dataset.editorSelect){this.selected=node.dataset.editorSelect;this.paint();this.paintPanel();return;}
  };
  /** Text is kept with every letter; it becomes one undo step when the field is left. */
  private onInput=(event:Event):void=>{const target=event.target;if(target instanceof HTMLTextAreaElement&&target.name==='editorText'&&this.applyProperty(target))this.paint();};
  private onChange=(event:Event):void=>{
    const target=event.target;
    if(target instanceof HTMLInputElement&&target.hasAttribute('data-editor-image')){
      const file=target.files?.[0];target.value='';
      if(!file)return;
      if(!['image/png','image/jpeg'].includes(file.type)||file.size>10*1024*1024){
        this.status.textContent='Choose a PNG or JPEG smaller than 10 MB.';return;
      }
      const reader=new FileReader();
      reader.onload=()=>{if(!this.destroyed&&typeof reader.result==='string')this.add('image',reader.result as string);};
      reader.onerror=()=>{this.status.textContent='Unable to read image.';};
      reader.readAsDataURL(file);return;
    }
    if(!(target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement))return;
    if(this.applyProperty(target))this.commit();
  };
  private applyProperty(target:HTMLInputElement|HTMLTextAreaElement):boolean{
    if(!this.panel.contains(target)||!target.name)return false;
    const obj=this.selectedObject(),frame=this.frame();if(!obj||!frame)return false;
    const key=target.name;
    if(key==='editorText')obj.text=target.value;
    else if(key==='color')obj.color=target.value;
    else if(['x','y','width','height','size'].includes(key)){
      const n=Number(target.value);
      if(!Number.isFinite(n))return false;
      if(key==='size')obj.size=isStroke(obj.kind)?Math.max(.5,Math.min(24,n)):Math.max(7,Math.min(60,n));
      else Object.assign(obj,constrain({...obj,[key]:n},frame));
    }else return false;
    return true;
  }
  private flushProperties():void{
    // Route changes and keyboard exports can happen before a focused input blurs.
    this.panel.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('[data-editor-properties] input,[data-editor-properties] textarea').forEach(input=>this.applyProperty(input));
    if(JSON.stringify(this.plan)!==JSON.stringify(this.history.current))this.commit();
  }
  dispose():void{
    if(this.destroyed)return;
    this.flushProperties();
    this.draft.selected=this.selected;this.destroyed=true;
    this.native?.dispose();this.native=null;
    this.canvas.removeEventListener('docflow-page-rendered',this.onPageRender);
    this.overlay.removeEventListener('pointerdown',this.pointerDown);
    this.overlay.removeEventListener('pointermove',this.pointerMove);
    this.overlay.removeEventListener('pointerup',this.pointerUp);
    this.overlay.removeEventListener('pointercancel',this.pointerCancel);
    this.overlay.removeEventListener('keydown',this.keyDown);
    this.panel.removeEventListener('click',this.onClick);
    this.panel.removeEventListener('change',this.onChange);
    this.panel.removeEventListener('input',this.onInput);
    this.overlay.remove();this.tints.remove();this.panel.remove();
  }
}
