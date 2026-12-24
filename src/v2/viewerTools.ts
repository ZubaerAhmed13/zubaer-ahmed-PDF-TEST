import {TextLayer} from 'pdfjs-dist';
import type {PDFDocumentProxy,PDFPageProxy} from 'pdfjs-dist';
import type {EditObject,Rect} from '../pdf/editModel';
import {fitRaster} from '../pdf/resourceBudget';
import {icon} from './icons';
import {steadySelection} from './reader';
import {pageRuns,runOffsets,type TextRun} from './pageWords';

export type TextMark={kind:EditObject['kind'];page:number;lines:Rect[]};
export type Bookmark={title:string;level:number;page:number|null;url?:string};
export type ViewerComment={page:number;type:string;author:string;text:string;date:string;state?:string;reply?:boolean};
type Hit={page:number;rects:Rect[]};
/** Compares letters without case or accents and keeps one output character for each input character. */
export const plainLetters=(text:string):string=>[...text].map(char=>{const base=char.normalize('NFD')[0]!.toLowerCase();return base.length===char.length?base:char;}).join('');
/** All text of a page as one line, with a way back to the run and character that each letter came from. */
export function searchable(runs:readonly Pick<TextRun,'text'|'end'>[]):{text:string;from:[number,number][]}{
  let text='';const from:[number,number][]=[];
  const space=(run:number,at:number)=>{if(text&&!text.endsWith(' ')){text+=' ';from.push([run,at]);}};
  runs.forEach((run,index)=>{
    const letters=plainLetters(run.text);
    for(let i=0;i<letters.length;i++){const char=letters[i]!;if(/\s/.test(char))space(index,i);else if(char!=='\u00ad'){text+=char;from.push([index,i]);}}
    if(run.end){
      // A word divided at the end of a line is found as one word.
      if(/\p{L}-$/u.test(text)&&/^\p{Ll}/u.test(runs[index+1]?.text??'')){text=text.slice(0,-1);from.pop();}
      else space(index,Math.max(0,letters.length-1));
    }
  });
  return {text,from};
}
export function findIn(runs:readonly TextRun[],query:string):Rect[][]{
  const needle=plainLetters(query).replace(/\s+/g,' ').trim(),{text,from}=searchable(runs),hits:Rect[][]=[];if(!needle)return hits;
  for(let at=text.indexOf(needle);at>=0;at=text.indexOf(needle,at+needle.length)){
    const spans=new Map<number,[number,number]>();
    for(const [run,char] of from.slice(at,at+needle.length)){const span=spans.get(run);if(span){span[0]=Math.min(span[0],char);span[1]=Math.max(span[1],char);}else spans.set(run,[char,char]);}
    hits.push([...spans].map(([index,[first,last]])=>{const run=runs[index]!,offsets=runOffsets(run.text),start=offsets[first]!,end=offsets[last+1]!;return {x:run.x+start*run.width,y:run.y,width:Math.max(1,(end-start)*run.width),height:run.height};}));
    if(hits.length>=5000)break;
  }
  return hits;
}
const pdfDate=(value:unknown):string=>{const parts=/^D:(\d{4})(\d{2})?(\d{2})?/.exec(String(value??''));return parts?new Date(Number(parts[1]),Number(parts[2]??1)-1,Number(parts[3]??1)).toLocaleDateString():'';};
const commentNames:Record<string,string>={Text:'Note',Highlight:'Highlight',Underline:'Underline',StrikeOut:'Strike out',Squiggly:'Squiggly line',Ink:'Drawing',Line:'Line',Square:'Rectangle',Circle:'Oval',Polygon:'Polygon',PolyLine:'Line',Stamp:'Stamp',FreeText:'Text',Caret:'Inserted text',FileAttachment:'Attached file'};

/** Search, links, selectable text, bookmarks, comments, night mode and printing for the open document. */
export class ViewerTools{
  private runs=new Map<number,TextRun[]>();
  private sizes=new Map<number,{width:number;height:number}>();
  private hits:Hit[]=[];private current=-1;private query='';private search=0;
  private sheets=new Map<number,HTMLElement>();
  private layers=new Map<number,{layer:TextLayer;node:HTMLElement;steady?:()=>void}>();
  private disposed=false;private printing=false;private frame=0;
  readonly bar=document.createElement('form');
  private readonly choices=document.createElement('div');
  constructor(private readonly document_:PDFDocumentProxy,private readonly stage:HTMLElement,host:HTMLElement,private readonly on:{go:(page:number,rect?:Rect)=>void;mark:(marks:TextMark[])=>void;note:(message:string)=>void;recognise:()=>void}){
    this.bar.className='df2-find';this.bar.hidden=true;this.bar.setAttribute('role','search');
    this.bar.innerHTML=`<input type="search" name="find" aria-label="Find in this document" placeholder="Find in this document" autocomplete="off" enterkeyhint="search"><span role="status" data-find-count></span>
      <button type="button" class="ph-icon" data-find="previous" aria-label="Previous match" disabled>${icon('up')}</button><button type="submit" class="ph-icon" aria-label="Next match" disabled>${icon('down')}</button><button type="button" class="ph-icon" data-find="close" aria-label="Close search">${icon('close')}</button>`;
    host.prepend(this.bar);
    this.choices.className='df2-selection';this.choices.hidden=true;this.choices.setAttribute('role','toolbar');this.choices.setAttribute('aria-label','Selected text');
    this.choices.innerHTML=([['copy','copy','Copy'],['native-highlight','highlight','Highlight'],['underline','underline','Underline'],['strikeout','strike','Strike out']] as const).map(([action,name,label])=>`<button type="button" data-selected="${action}">${icon(name)}<span>${label}</span></button>`).join('');
    host.append(this.choices);
    let wait=0;const field=this.field;
    field.addEventListener('input',()=>{clearTimeout(wait);wait=window.setTimeout(()=>void this.find(field.value),220);});
    this.bar.addEventListener('submit',event=>{event.preventDefault();event.stopPropagation();if(field.value!==this.query)void this.find(field.value);else this.step(1);});
    this.bar.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close();}else if(event.key==='Enter'&&event.shiftKey){event.preventDefault();this.step(-1);}});
    this.bar.addEventListener('click',event=>{const action=event.target instanceof Element?event.target.closest<HTMLElement>('[data-find]')?.dataset.find:undefined;if(action==='close')this.close();if(action==='previous')this.step(-1);});
    // Pressing a choice must not clear the selection it acts on.
    this.choices.addEventListener('pointerdown',event=>event.preventDefault());
    this.choices.addEventListener('click',event=>{const action=event.target instanceof Element?event.target.closest<HTMLElement>('[data-selected]')?.dataset.selected:undefined;if(action)void this.use(action);});
    document.addEventListener('selectionchange',this.selected);
    this.stage.addEventListener('scroll',this.selected,{passive:true});
  }
  private get field():HTMLInputElement{return this.bar.querySelector('input')!;}
  // ---- Text, links and matches on a drawn page ----
  /** Adds the text, links and matches to a page that was just drawn. */
  async dress(number:number,sheet:HTMLElement,withText=true):Promise<void>{
    const page=await this.document_.getPage(number);if(this.disposed||!sheet.isConnected)return;
    const base=page.getViewport({scale:1}),width=sheet.getBoundingClientRect().width;if(!width)return;
    this.sizes.set(number,{width:base.width,height:base.height});this.sheets.set(number,sheet);
    this.undress(number);
    if(withText){
      const node=document.createElement('div'),viewport=page.getViewport({scale:width/base.width});node.className='df2-reader-text';node.dataset.pageText=String(number);
      node.style.setProperty('--scale-factor',String(viewport.scale));
      const layer=new TextLayer({textContentSource:page.streamTextContent(),container:node,viewport});this.layers.set(number,{layer,node});sheet.append(node);
      void layer.render().then(()=>{const known=this.layers.get(number);if(known?.node===node)known.steady=steadySelection(node);}).catch(()=>{});
    }
    this.paintHits(number);
    void this.addLinks(page,number,sheet);
  }
  undress(number:number):void{const known=this.layers.get(number);if(known){known.layer.cancel();known.steady?.();known.node.remove();this.layers.delete(number);}}
  private async addLinks(page:PDFPageProxy,number:number,sheet:HTMLElement):Promise<void>{
    const viewport=page.getViewport({scale:1});let items:{subtype?:string;url?:string;dest?:unknown;rect:number[]}[];
    try{items=await page.getAnnotations() as typeof items;}catch{return;}
    if(this.disposed||this.sheets.get(number)!==sheet)return;
    sheet.querySelectorAll('[data-page-link]').forEach(node=>node.remove());
    for(const item of items){
      if(item.subtype!=='Link'||!item.url&&!item.dest)continue;
      const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(item.rect) as [number,number,number,number];
      let node:HTMLElement;
      if(item.url&&/^(https?:|mailto:|tel:)/i.test(item.url)){const link=document.createElement('a');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';link.title=item.url;link.setAttribute('aria-label','Open '+item.url+' in a new tab');node=link;}
      else if(item.dest){const button=document.createElement('button'),target=item.dest;button.type='button';button.setAttribute('aria-label','Go to the linked page');button.addEventListener('click',()=>void this.pageOf(target).then(found=>{if(found)this.on.go(found);}));node=button;}
      else continue;
      node.dataset.pageLink='';node.className='df2-page-link';this.place(node,{x:Math.min(x1,x2),y:Math.min(y1,y2),width:Math.abs(x2-x1),height:Math.abs(y2-y1)},number);sheet.append(node);
    }
  }
  private place(node:HTMLElement,rect:Rect,page:number):void{
    const size=this.sizes.get(page)!;Object.assign(node.style,{left:rect.x/size.width*100+'%',top:rect.y/size.height*100+'%',width:rect.width/size.width*100+'%',height:rect.height/size.height*100+'%'});
  }
  private async pageOf(dest:unknown):Promise<number|null>{
    try{
      const list=typeof dest==='string'?await this.document_.getDestination(dest):dest;if(!Array.isArray(list))return null;
      const target=list[0] as unknown;
      if(typeof target==='number')return target+1;
      return await this.document_.getPageIndex(target as Parameters<PDFDocumentProxy['getPageIndex']>[0])+1;
    }catch{return null;}
  }
  // ---- Search ----
  open():void{this.bar.hidden=false;this.field.focus();this.field.select();}
  close():void{this.bar.hidden=true;++this.search;this.hits=[];this.current=-1;this.query='';this.field.value='';this.count('');this.sheets.forEach((_,page)=>this.paintHits(page));this.stage.focus({preventScroll:true});}
  private count(text:string):void{this.bar.querySelector('[data-find-count]')!.textContent=text;this.bar.querySelectorAll<HTMLButtonElement>('[data-find=previous],[type=submit]').forEach(button=>{button.disabled=!this.hits.length;});}
  async find(query:string):Promise<void>{
    const search=++this.search;this.query=query;this.hits=[];this.current=-1;this.sheets.forEach((_,page)=>this.paintHits(page));
    if(!query.trim()){this.count('');return;}
    this.count('Searching…');let text=0;const pages=this.document_.numPages;
    for(let number=1;number<=pages;number++){
      let runs=this.runs.get(number);
      if(!runs){const page=await this.document_.getPage(number);runs=await pageRuns(page);const view=page.getViewport({scale:1});this.sizes.set(number,{width:view.width,height:view.height});this.runs.set(number,runs);}
      if(this.disposed||search!==this.search)return;
      text+=runs.length;
      const found=findIn(runs,query);
      if(found.length){this.hits.push(...found.map(rects=>({page:number,rects})));this.paintHits(number);if(this.current<0)this.step(1);else this.report(number<pages);}
      if(this.hits.length>=5000)break;
    }
    if(this.hits.length){this.report(false);return;}
    this.count(text?'No matches':'No readable text');
    if(!text)this.on.recognise();
  }
  private report(more:boolean):void{this.count(this.current+1+' of '+this.hits.length+(more?'+':''));}
  step(direction:1|-1):void{
    if(!this.hits.length)return;
    const before=this.hits[this.current]?.page;this.current=(this.current+direction+this.hits.length)%this.hits.length;const hit=this.hits[this.current]!;
    this.report(false);if(before!==undefined&&before!==hit.page)this.paintHits(before);this.paintHits(hit.page);this.on.go(hit.page,hit.rects[0]);
  }
  private paintHits(page:number):void{
    const sheet=this.sheets.get(page);if(!sheet?.isConnected||!this.sizes.has(page))return;
    sheet.querySelectorAll('[data-find-hit]').forEach(node=>node.remove());
    this.hits.forEach((hit,index)=>{if(hit.page===page)for(const rect of hit.rects){const node=document.createElement('span');node.dataset.findHit=index===this.current?'current':'';node.className='df2-find-hit';this.place(node,rect,page);sheet.append(node);}});
  }
  /** Position of a match as a share of its page, for scrolling it into view. */
  share(page:number,rect:Rect):number{const size=this.sizes.get(page);return size?rect.y/size.height:0;}
  // ---- Selected text ----
  private selected=():void=>{if(this.frame)return;this.frame=requestAnimationFrame(()=>{this.frame=0;if(!this.disposed)this.offer();});};
  private range():Range|null{const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.rangeCount||!selection.toString().trim())return null;const range=selection.getRangeAt(0),node=range.commonAncestorContainer;return this.stage.contains(node)&&(node instanceof Element?node:node.parentElement)?.closest('.df2-page-stage')?range:null;}
  private offer():void{
    const range=this.range(),box=range?.getBoundingClientRect();this.choices.hidden=!range||!box?.width;if(this.choices.hidden||!box)return;
    const host=this.choices.parentElement!.getBoundingClientRect(),own=this.choices.getBoundingClientRect();
    // Touch devices show their own menu above the text, so this one stays below it.
    const below=matchMedia('(pointer:coarse)').matches,top=below?Math.min(host.height-own.height-14,box.bottom-host.top+30):box.top-host.top-own.height-10;
    this.choices.style.left=Math.max(8,Math.min(host.width-own.width-8,box.left-host.left+box.width/2-own.width/2))+'px';
    this.choices.style.top=Math.max(8,top<8?Math.min(host.height-own.height-14,box.bottom-host.top+12):top)+'px';
  }
  /** Selected text as page rectangles, joined into whole lines. */
  marks(kind:EditObject['kind']):TextMark[]{
    const range=this.range(),marks:TextMark[]=[];if(!range)return marks;
    const rects=[...range.getClientRects()].filter(rect=>rect.width>1&&rect.height>2);
    for(const [page,sheet] of [...this.sheets].sort((a,b)=>a[0]-b[0])){
      const area=sheet.getBoundingClientRect(),size=this.sizes.get(page);if(!sheet.isConnected||!size||!area.width)continue;
      const lines:Rect[]=[],scale=size.width/area.width;
      for(const rect of rects){
        if(rect.top+rect.height/2<area.top||rect.top+rect.height/2>area.bottom||rect.right<area.left||rect.left>area.right)continue;
        const line={x:(rect.left-area.left)*scale,y:(rect.top-area.top)*scale,width:rect.width*scale,height:rect.height*scale},known=lines.find(item=>Math.abs(item.y+item.height/2-line.y-line.height/2)<Math.min(item.height,line.height)*.5&&line.x-item.x-item.width<line.height*2.5&&item.x-line.x-line.width<line.height*2.5);
        if(!known){lines.push(line);continue;}
        const right=Math.max(known.x+known.width,line.x+line.width),bottom=Math.max(known.y+known.height,line.y+line.height);known.x=Math.min(known.x,line.x);known.y=Math.min(known.y,line.y);known.width=right-known.x;known.height=bottom-known.y;
      }
      if(lines.length)marks.push({kind,page,lines});
    }
    return marks;
  }
  private async use(action:string):Promise<void>{
    if(action==='copy'){
      const text=window.getSelection()?.toString()??'';
      try{await navigator.clipboard.writeText(text);this.on.note('Copied.');}catch{this.on.note('Copying was blocked. Use your device’s own Copy command.');}
      window.getSelection()?.removeAllRanges();return;
    }
    const marks=this.marks(action as EditObject['kind']);window.getSelection()?.removeAllRanges();if(marks.length)this.on.mark(marks);
  }
  // ---- Bookmarks and comments ----
  async bookmarks():Promise<Bookmark[]>{
    const list:Bookmark[]=[];type Node={title:string;dest:unknown;url?:string|null;items:Node[]};
    const add=async(nodes:Node[],level:number):Promise<void>=>{for(const node of nodes){if(list.length>=2000||this.disposed)return;list.push({title:node.title.trim()||'Untitled',level,page:node.dest?await this.pageOf(node.dest):null,...(node.url?{url:node.url}:{})});if(level<6)await add(node.items??[],level+1);}};
    const outline=await this.document_.getOutline() as Node[]|null;if(outline)await add(outline,0);
    return list;
  }
  async comments():Promise<ViewerComment[]>{
    const list:ViewerComment[]=[];
    for(let page=1;page<=this.document_.numPages&&list.length<1000;page++){
      if(this.disposed)break;
      const items=await(await this.document_.getPage(page)).getAnnotations() as {id:string;inReplyTo?:string;replyType?:string;stateModel?:string|null;state?:string|null;subtype?:string;hasPopup?:boolean;contentsObj?:{str?:string};titleObj?:{str?:string};modificationDate?:string}[];
      // Answers follow their comment; states are shown with it.
      const known=new Map(items.map(item=>[item.id,item])),root=(item:typeof items[number]):string=>{let at=item;for(let i=0;i<50&&at.inReplyTo&&at.replyType!=='Group';i++){const next=known.get(at.inReplyTo);if(!next)break;at=next;}return at.id;};
      const entry=(item:typeof items[number],type:string):ViewerComment=>({page,type,author:item.titleObj?.str?.trim()??'',text:item.contentsObj?.str?.trim()??'',date:pdfDate(item.modificationDate)});
      for(const item of items){
        const type=commentNames[item.subtype??''];if(!type||root(item)!==item.id)continue;
        const answers=items.filter(other=>other!==item&&commentNames[other.subtype??'']&&root(other)===item.id),state=answers.filter(other=>other.stateModel==='Review'&&other.state&&other.state!=='None').at(-1)?.state;
        list.push({...entry(item,type),...(state?{state}:{})},...answers.filter(other=>!other.stateModel).map(other=>({...entry(other,'Reply'),reply:true})));
      }
    }
    return list;
  }
  // ---- Printing ----
  /** Draws every page for the printer. The caller opens the print window, which some browsers allow only from a tap. */
  async preparePrint(progress:(page:number,pages:number)=>void):Promise<{print:()=>void;cancel:()=>void}|null>{
    if(this.printing)return null;const pages=this.document_.numPages;
    if(pages>300)throw Error('Printing from here supports up to 300 pages. Save the PDF and print it with your system’s PDF app.');
    this.printing=true;document.querySelector('.df2-print')?.remove();
    const sheet=document.createElement('div'),links:string[]=[];sheet.className='df2-print';
    const clean=()=>{sheet.remove();links.forEach(url=>URL.revokeObjectURL(url));};
    try{
      for(let number=1;number<=pages;number++){
        if(this.disposed){clean();return null;}
        progress(number,pages);const page=await this.document_.getPage(number),base=page.getViewport({scale:1}),size=fitRaster(base.width,base.height,pages>60?1.8:2.5,7_000_000,4000),canvas=document.createElement('canvas');
        canvas.width=size.width;canvas.height=size.height;
        try{
          await page.render({canvasContext:canvas.getContext('2d',{alpha:false})!,viewport:page.getViewport({scale:size.scale}),intent:'print'}).promise;
          const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('A page could not be prepared for printing.')),'image/jpeg',.92)),url=URL.createObjectURL(blob);links.push(url);
          const image=document.createElement('img');image.src=url;image.alt='Page '+number;sheet.append(image);await image.decode().catch(()=>{});
        }finally{canvas.width=canvas.height=1;page.cleanup();}
      }
      document.body.append(sheet);
      return {print:()=>{window.addEventListener('afterprint',()=>setTimeout(clean,500),{once:true});window.print();},cancel:clean};
    }catch(error){clean();throw error;}
    finally{this.printing=false;}
  }
  dispose():void{
    this.disposed=true;++this.search;cancelAnimationFrame(this.frame);document.removeEventListener('selectionchange',this.selected);this.stage.removeEventListener('scroll',this.selected);
    [...this.layers.keys()].forEach(page=>this.undress(page));this.bar.remove();this.choices.remove();
  }
}
