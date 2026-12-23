import {TextLayer} from 'pdfjs-dist';
import {renderedPage} from '../pdf/render';

/** Browsers jump to far-away text when a drag leaves the letters. A blank area that follows the moving end of the selection prevents that. */
export function steadySelection(layer:HTMLElement):()=>void{
  const end=document.createElement('div');end.className='df2-text-end';layer.append(end);
  let previous:Range|null=null;
  const start=()=>{layer.toggleAttribute('data-selecting',true);if(end.parentElement!==layer||end.nextSibling)layer.append(end);};
  const stop=()=>{if(!layer.hasAttribute('data-selecting'))return;layer.removeAttribute('data-selecting');layer.append(end);end.style.width=end.style.height='';previous=null;};
  const change=()=>{
    const selection=document.getSelection();if(!layer.hasAttribute('data-selecting')||!selection?.rangeCount)return;
    const range=selection.getRangeAt(0);if(!range.intersectsNode(layer)||getComputedStyle(end).getPropertyValue('-moz-user-select')==='none')return;
    const fromStart=previous!==null&&(range.compareBoundaryPoints(Range.END_TO_END,previous)===0||range.compareBoundaryPoints(Range.START_TO_END,previous)===0);
    let anchor:Node|null=fromStart?range.startContainer:range.endContainer;if(anchor.nodeType===Node.TEXT_NODE)anchor=anchor.parentNode;
    if(anchor instanceof HTMLElement&&anchor!==layer&&anchor!==end&&layer.contains(anchor)){end.style.width=layer.clientWidth+'px';end.style.height=layer.clientHeight+'px';anchor.parentElement!.insertBefore(end,fromStart?anchor:anchor.nextSibling);}
    previous=range.cloneRange();
  };
  // A fast drag past the end of a line still includes its last letters.
  const overshoot=(event:PointerEvent)=>{
    const selection=document.getSelection(),node=selection?.focusNode;if(event.target!==end||!layer.hasAttribute('data-selecting')||!selection?.rangeCount||!node||node.nodeType!==Node.TEXT_NODE)return;
    const box=node.parentElement!.getBoundingClientRect();if(event.clientY<box.top||event.clientY>box.bottom)return;
    const at=event.clientX>box.right?node.textContent!.length:event.clientX<box.left?0:-1;if(at>=0&&at!==selection.focusOffset)selection.extend(node,at);
  };
  layer.addEventListener('pointermove',overshoot);layer.addEventListener('pointerdown',start);document.addEventListener('pointerup',stop);document.addEventListener('pointercancel',stop);document.addEventListener('selectionchange',change);
  return()=>{layer.removeEventListener('pointermove',overshoot);layer.removeEventListener('pointerdown',start);document.removeEventListener('pointerup',stop);document.removeEventListener('pointercancel',stop);document.removeEventListener('selectionchange',change);end.remove();};
}
/** Text selection uses the bounded canvas renderer's exact page and viewport. */
export class V2Reader {
  private layer=document.createElement('div');
  private text:TextLayer|null=null;
  private steady:(()=>void)|null=null;
  private generation=0;
  private disposed=false;
  constructor(private canvas:HTMLCanvasElement,paper:HTMLElement,private status:HTMLElement){
    this.layer.className='df2-reader-text';this.layer.dataset.readerLayer='';this.layer.setAttribute('role','group');this.layer.setAttribute('aria-label','Selectable PDF page text');paper.append(this.layer);
    canvas.addEventListener('docflow-page-rendered',this.rendered);void this.render();
  }
  private rendered=():void=>{void this.render();};
  clear():void{++this.generation;this.text?.cancel();this.text=null;this.steady?.();this.steady=null;this.layer.replaceChildren();this.layer.hidden=true;}
  private async render():Promise<void>{
    if(this.disposed)return;
    this.clear();const generation=this.generation,detail=renderedPage(this.canvas);if(!detail)return;
    this.status.textContent='Preparing text selection…';
    try{
      this.layer.style.setProperty('--scale-factor',String(detail.viewport.scale));
      const text=new TextLayer({textContentSource:detail.page.streamTextContent(),container:this.layer,viewport:detail.viewport});this.text=text;
      await text.render();if(this.disposed||generation!==this.generation)return;
      this.layer.hidden=false;this.steady=steadySelection(this.layer);
      this.status.textContent=text.textContentItemsStr.some(s=>s.trim())?'Select text directly on the page. Your original PDF is unchanged.':'This page has no selectable text. OCR is needed to recognise text in a scan.';
    }catch(error){if(!this.disposed&&generation===this.generation)this.status.textContent=error instanceof Error?'Text selection unavailable: '+error.message:'Text selection is unavailable on this page.';}
  }
  dispose():void{if(this.disposed)return;this.disposed=true;this.clear();this.canvas.removeEventListener('docflow-page-rendered',this.rendered);this.layer.remove();}
}
