import type {PDFDocumentProxy,RenderTask} from 'pdfjs-dist';
import type {PreviewController} from '../pdf/render';
import {fitRaster} from '../pdf/resourceBudget';

const MAX_DRAWN=7;
/** Continuous reading: every page has a place in the scroll, and only pages near the screen are drawn. */
export class PhonePages{
  private host=document.createElement('div');
  private pages:HTMLElement[]=[];
  private near=new Set<number>();
  private drawn=new Map<number,number>();
  private tasks=new Map<number,RenderTask>();
  private observer:IntersectionObserver;
  private disposed=false;
  private drawing=false;
  private generation=0;
  private current:number;
  private frame=0;
  private readonly document:PDFDocumentProxy;
  constructor(private stage:HTMLElement,controller:PreviewController,page:number,private zoom:number,private onPage:(page:number)=>void,private onFirst:(canvas:HTMLCanvasElement)=>void=()=>{},private dress:(page:number,sheet:HTMLElement)=>void=()=>{},private fit:'width'|'page'='width'){
    this.document=controller.document;this.current=page;
    this.host.className='ph-pages';this.host.setAttribute('role','group');this.host.setAttribute('aria-label','Document pages');
    for(let number=1;number<=controller.pageCount;number++){
      const sheet=document.createElement('div');sheet.className='ph-page';sheet.dataset.phPage=String(number);
      this.pages.push(sheet);this.host.append(sheet);
    }
    stage.append(this.host);this.size();
    this.observer=new IntersectionObserver(entries=>{
      for(const entry of entries){const number=Number((entry.target as HTMLElement).dataset.phPage);if(entry.isIntersecting)this.near.add(number);else this.near.delete(number);}
      void this.draw();
    },{root:stage,rootMargin:'700px 0px'});
    this.pages.forEach(node=>this.observer.observe(node));
    stage.addEventListener('scroll',this.scrolled,{passive:true});
    void this.document.getPage(1).then(first=>{
      if(this.disposed)return;const view=first.getViewport({scale:1});this.ratio=view.height/view.width;this.host.style.setProperty('--ph-ratio',String(this.ratio));this.size();
      if(page>1)this.go(page,false);
    });
  }
  private ratio=1.4142;
  /** Page width before zooming: the whole screen on phones, a comfortable reading width on large screens. */
  private get base():number{
    const wide=this.stage.clientWidth>740,style=getComputedStyle(this.stage),room=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight),width=wide?Math.min(this.stage.clientWidth-Math.max(32,room),1100):this.stage.clientWidth-(room>40?room:0);
    return Math.max(120,this.fit==='page'?Math.min(width,(this.stage.clientHeight-24)/this.ratio):width);
  }
  private size():void{this.host.style.setProperty('--ph-width',Math.round(this.base*this.zoom)+'px');}
  /** Applies a changed zoom or fit. Returns false when nothing changed. */
  adjust(zoom:number,fit:'width'|'page'):boolean{if(zoom===this.zoom&&fit===this.fit)return false;this.fit=fit;this.setZoom(zoom);return true;}
  private scrolled=():void=>{
    if(this.frame)return;
    this.frame=requestAnimationFrame(()=>{
      this.frame=0;if(this.disposed)return;
      const middle=this.stage.getBoundingClientRect().top+this.stage.clientHeight*.4;
      let low=0,high=this.pages.length-1;
      while(low<high){const at=(low+high)>>1;if(this.pages[at]!.getBoundingClientRect().bottom<middle)low=at+1;else high=at;}
      if(low+1!==this.current){this.current=low+1;this.onPage(this.current);}
    });
  };
  go(page:number,smooth=true,share=0):void{
    const sheet=this.pages[Math.max(1,Math.min(page,this.pages.length))-1];if(!sheet)return;
    const top=this.stage.scrollTop+sheet.getBoundingClientRect().top-this.stage.getBoundingClientRect().top-8+(share?Math.max(0,share*sheet.clientHeight-this.stage.clientHeight*.35):0);
    this.stage.scrollTo({top,behavior:smooth&&Math.abs(top-this.stage.scrollTop)<this.stage.clientHeight*4&&!matchMedia('(prefers-reduced-motion:reduce)').matches?'smooth':'auto'});
  }
  setZoom(zoom:number):void{
    const x=(this.stage.scrollLeft+this.stage.clientWidth/2)/Math.max(1,this.stage.scrollWidth),y=(this.stage.scrollTop+this.stage.clientHeight/2)/Math.max(1,this.stage.scrollHeight);
    this.zoom=zoom;++this.generation;this.size();
    this.stage.scrollTo({left:x*this.stage.scrollWidth-this.stage.clientWidth/2,top:y*this.stage.scrollHeight-this.stage.clientHeight/2});
    void this.draw();
  }
  private async draw():Promise<void>{
    if(this.drawing||this.disposed)return;this.drawing=true;
    try{
      for(;;){
        const generation=this.generation;
        const next=[...this.near].filter(page=>this.drawn.get(page)!==generation).sort((a,b)=>Math.abs(a-this.current)-Math.abs(b-this.current))[0];
        if(next===undefined||this.disposed)break;
        for(const page of [...this.drawn.keys()])if(!this.near.has(page)&&this.drawn.size>=MAX_DRAWN){this.pages[page-1]!.replaceChildren();this.drawn.delete(page);}
        const page=await this.document.getPage(next);if(this.disposed)break;
        const base=page.getViewport({scale:1}),sheet=this.pages[next-1]!;
        sheet.style.setProperty('--ph-ratio',String(base.height/base.width));
        const scale=this.base*this.zoom/base.width*Math.min(devicePixelRatio||1,2),size=fitRaster(base.width,base.height,scale,4_000_000,3000);
        const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Page '+next);
        const context=canvas.getContext('2d',{alpha:false});if(!context){page.cleanup();break;}
        const task=page.render({canvasContext:context,viewport:page.getViewport({scale:size.scale})});this.tasks.set(next,task);
        try{await task.promise;if(this.disposed)break;sheet.replaceChildren(canvas);this.drawn.set(next,generation);this.dress(next,sheet);if(next===1)this.onFirst(canvas);}
        catch(error){if(!(error instanceof Error)||error.name!=='RenderingCancelledException')this.drawn.set(next,generation);}
        finally{this.tasks.delete(next);page.cleanup();}
      }
    }catch{/* A closed document stops drawing. */}
    finally{this.drawing=false;}
  }
  dispose():void{
    this.disposed=true;this.observer.disconnect();cancelAnimationFrame(this.frame);this.stage.removeEventListener('scroll',this.scrolled);
    this.tasks.forEach(task=>task.cancel());this.host.querySelectorAll('canvas').forEach(canvas=>{canvas.width=canvas.height=1;});this.host.remove();
  }
}
/** Two-finger zoom for the document area. The page scales live and is redrawn sharply on release. */
export function mountPinch(stage:HTMLElement,options:{content:()=>HTMLElement|null;zoom:()=>number;apply:(zoom:number)=>void;swipe?:(direction:1|-1)=>void}):()=>void{
  let distance=0,ratio=1,startX=0,startY=0,startTime=0,single=false,content:HTMLElement|null=null;
  const gap=(event:TouchEvent)=>Math.hypot(event.touches[0]!.clientX-event.touches[1]!.clientX,event.touches[0]!.clientY-event.touches[1]!.clientY);
  const start=(event:TouchEvent)=>{
    single=event.touches.length===1&&event.target instanceof Element&&!event.target.closest('button,input,select,textarea,[data-redact-layer],.df2-redact-layer,.df2-builder-overlay');
    if(single){startX=event.touches[0]!.clientX;startY=event.touches[0]!.clientY;startTime=event.timeStamp;}
    if(event.touches.length===2){distance=gap(event);ratio=1;content=options.content();if(content){const box=content.getBoundingClientRect();content.style.transformOrigin=`${(event.touches[0]!.clientX+event.touches[1]!.clientX)/2-box.left}px ${(event.touches[0]!.clientY+event.touches[1]!.clientY)/2-box.top}px`;}}
  };
  const move=(event:TouchEvent)=>{
    if(event.touches.length!==2||!distance)return;event.preventDefault();
    const zoom=options.zoom();ratio=Math.max(.6/zoom,Math.min(4/zoom,gap(event)/distance));if(content)content.style.transform=`scale(${ratio})`;
  };
  const end=(event:TouchEvent)=>{
    if(distance&&event.touches.length<2){distance=0;if(content){content.style.transform='';content.style.transformOrigin='';}content=null;if(Math.abs(ratio-1)>.03)options.apply(Math.round(Math.max(.6,Math.min(4,options.zoom()*ratio))*100)/100);return;}
    const touch=event.changedTouches[0];
    if(single&&touch&&options.swipe&&stage.scrollWidth<=stage.clientWidth+4&&event.timeStamp-startTime<600){
      const x=touch.clientX-startX,y=touch.clientY-startY;if(Math.abs(x)>60&&Math.abs(x)>Math.abs(y)*2)options.swipe(x<0?1:-1);
    }
  };
  stage.addEventListener('touchstart',start,{passive:true});stage.addEventListener('touchmove',move,{passive:false});stage.addEventListener('touchend',end);stage.addEventListener('touchcancel',end);
  return()=>{stage.removeEventListener('touchstart',start);stage.removeEventListener('touchmove',move);stage.removeEventListener('touchend',end);stage.removeEventListener('touchcancel',end);};
}
