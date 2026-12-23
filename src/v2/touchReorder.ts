/**
 * Finger reordering for lists and grids. HTML drag and drop does not work reliably on phones,
 * so this uses pointer events: a handle starts at once, a whole card starts after a long press.
 */
export function mountTouchReorder(list:HTMLElement,options:{item:string;handle?:string;delay?:number;move:(from:number,to:number)=>void;enabled?:()=>boolean}):()=>void{
  const items=()=>[...list.querySelectorAll<HTMLElement>(options.item)];
  let pointer=-1,source:HTMLElement|null=null,ghost:HTMLElement|null=null,target:HTMLElement|null=null,after=false;
  let startX=0,startY=0,timer=0,scrollFrame=0,lastX=0,lastY=0,justDragged=false;
  const scroller=()=>{let node:HTMLElement|null=list;while(node&&node!==document.body){const style=getComputedStyle(node);if(/auto|scroll/.test(style.overflowY)&&node.scrollHeight>node.clientHeight)return node;node=node.parentElement;}return null;};
  const mark=(item:HTMLElement|null,isAfter=false)=>{
    target?.removeAttribute('data-drop');target=item===source?null:item;after=isAfter;
    target?.setAttribute('data-drop',isAfter?'after':'before');
  };
  const place=()=>{
    if(!ghost)return;
    ghost.style.transform=`translate(${lastX-startX}px,${lastY-startY}px) scale(1.04)`;
    const hit=document.elementFromPoint(lastX,lastY)?.closest<HTMLElement>(options.item)??null;
    if(hit&&list.contains(hit)){
      const box=hit.getBoundingClientRect(),siblings=items(),grid=siblings.length>1&&Math.abs(siblings[0]!.getBoundingClientRect().top-siblings[1]!.getBoundingClientRect().top)<4;
      mark(hit,grid?lastX>box.left+box.width/2:lastY>box.top+box.height/2);
    }
  };
  const autoScroll=()=>{
    const host=scroller();if(!ghost||!host)return;
    const box=host.getBoundingClientRect(),edge=64,delta=lastY<box.top+edge?-9:lastY>box.bottom-edge?9:0;
    if(delta){host.scrollTop+=delta;place();}
    scrollFrame=requestAnimationFrame(autoScroll);
  };
  const begin=()=>{
    if(!source)return;
    const box=source.getBoundingClientRect();
    ghost=source.cloneNode(true) as HTMLElement;ghost.setAttribute('aria-hidden','true');ghost.classList.add('df2-drag-ghost');
    // Cloned canvases are empty, so copy their pixels.
    const copies=ghost.querySelectorAll('canvas');source.querySelectorAll('canvas').forEach((canvas,index)=>{const copy=copies[index];if(copy)copy.getContext('2d')?.drawImage(canvas,0,0);});
    Object.assign(ghost.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
    (list.parentElement??document.body).append(ghost);source.setAttribute('data-dragging','');
    navigator.vibrate?.(12);place();scrollFrame=requestAnimationFrame(autoScroll);
  };
  const end=(commit:boolean)=>{
    clearTimeout(timer);cancelAnimationFrame(scrollFrame);
    const from=source?items().indexOf(source):-1,drop=target?items().indexOf(target):-1,dragged=ghost!==null,isAfter=after;
    ghost?.remove();ghost=null;source?.removeAttribute('data-dragging');mark(null);source=null;pointer=-1;
    if(dragged){justDragged=true;setTimeout(()=>{justDragged=false;},60);}
    if(!commit||!dragged||from<0||drop<0)return;
    let to=drop+(isAfter?1:0);if(to>from)to--;
    if(to!==from)options.move(from,to);
  };
  const down=(event:PointerEvent)=>{
    if(pointer!==-1||event.button!==0||options.enabled?.()===false||!(event.target instanceof Element))return;
    if(options.handle&&!event.target.closest(options.handle))return;
    if(!options.handle&&event.pointerType==='mouse')return;
    source=event.target.closest<HTMLElement>(options.item);if(!source||!list.contains(source)){source=null;return;}
    pointer=event.pointerId;startX=lastX=event.clientX;startY=lastY=event.clientY;
    if(options.handle){event.preventDefault();begin();}else timer=window.setTimeout(begin,options.delay??320);
  };
  const move=(event:PointerEvent)=>{
    if(event.pointerId!==pointer)return;
    lastX=event.clientX;lastY=event.clientY;
    if(ghost)place();else if(Math.hypot(lastX-startX,lastY-startY)>9)end(false);
  };
  const up=(event:PointerEvent)=>{if(event.pointerId===pointer)end(true);};
  const cancel=(event:PointerEvent)=>{if(event.pointerId===pointer)end(false);};
  const touch=(event:TouchEvent)=>{if(ghost)event.preventDefault();};
  const menu=(event:Event)=>{if(source)event.preventDefault();};
  const click=(event:Event)=>{if(justDragged){event.preventDefault();event.stopPropagation();}};
  list.addEventListener('pointerdown',down);window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',cancel);
  list.addEventListener('touchmove',touch,{passive:false});list.addEventListener('contextmenu',menu);list.addEventListener('click',click,true);
  return()=>{
    end(false);list.removeEventListener('pointerdown',down);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancel);
    list.removeEventListener('touchmove',touch);list.removeEventListener('contextmenu',menu);list.removeEventListener('click',click,true);
  };
}
