import {displaySize,isStroke,type EditObject,type PageFrame,type Rect} from '../pdf/editModel';
import {arrowHead,fillShapes,smoothPath,stampFontSize} from '../pdf/markup';

type Point=[number,number];
export const textMarks=['native-highlight','underline','strikeout'] as const;
export const isTextMark=(kind:string):boolean=>(textMarks as readonly string[]).includes(kind);
/** Shapes that are drawn by dragging from one corner to the other. */
export const isDragShape=(kind:string):boolean=>['line','arrow','ellipse','outline','rectangle'].includes(kind);
/** These stay ready for the next mark until the person finishes. */
export const isStickyTool=(kind:string):boolean=>isTextMark(kind)||['ink','check','cross','dot'].includes(kind);
export const markNames:Record<string,string>={text:'Text',rectangle:'Filled box',highlight:'Highlight region','native-highlight':'Highlight',underline:'Underline',strikeout:'Strike out',ink:'Drawing',line:'Line',arrow:'Arrow',ellipse:'Oval',outline:'Rectangle',stamp:'Stamp',check:'Checkmark',cross:'Cross',dot:'Dot',comment:'Note',image:'Image',signature:'Signature'};
export const stampWords=['Approved','Not approved','Draft','Final','Confidential','For review','Paid','Received'] as const;
export const stampColour=(text:string):string=>/^(approved|final|paid|received)$/i.test(text)?'#23805a':/^(not approved|confidential)$/i.test(text)?'#c5362f':'#2866c8';

/** A box around absolute points that fits the page, with the points expressed as fractions of it. */
export function boxAround(points:readonly Point[],frame:PageFrame,minimum=8):{rect:Rect;fraction:(p:Point)=>Point}{
  const size=displaySize(frame),xs=points.map(p=>Math.max(0,Math.min(size.width,p[0]))),ys=points.map(p=>Math.max(0,Math.min(size.height,p[1])));
  let x=Math.min(...xs),y=Math.min(...ys),width=Math.max(...xs)-x,height=Math.max(...ys)-y;
  if(width<minimum){x-=(minimum-width)/2;width=minimum;}
  if(height<minimum){y-=(minimum-height)/2;height=minimum;}
  x=Math.max(0,Math.min(x,size.width-width));y=Math.max(0,Math.min(y,size.height-height));
  const share=(value:number)=>Math.round(Math.max(0,Math.min(1,value))*1e5)/1e5;
  return {rect:{x,y,width,height},fraction:p=>[share((p[0]-x)/width),share((p[1]-y)/height)]};
}
export function lineParts(lines:readonly Rect[],frame:PageFrame):Rect&{parts:number[][]}{
  const {rect,fraction}=boxAround(lines.flatMap(line=>[[line.x,line.y],[line.x+line.width,line.y+line.height]] as Point[]),frame);
  return {...rect,parts:lines.map(line=>{const a=fraction([line.x,line.y]),b=fraction([line.x+line.width,line.y+line.height]);return [...a,Math.max(.0001,b[0]-a[0]),Math.max(.0001,b[1]-a[1])];})};
}
/** Drops points that add no visible detail, so long drawings stay small. */
export function thin(points:readonly Point[],gap:number):Point[]{
  const kept:Point[]=[];
  for(const point of points){const last=kept[kept.length-1];if(!last||Math.hypot(point[0]-last[0],point[1]-last[1])>=gap)kept.push(point);}
  const end=points[points.length-1];if(end&&kept[kept.length-1]!==end)kept.push(end);
  return kept;
}
const svgNode=(name:string,values:Record<string,string|number>)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,value] of Object.entries(values))node.setAttribute(key,String(value));return node;};
const f=(value:number)=>Math.round(value*100)/100;
const svgPath={move:(p:Point)=>`M${f(p[0])} ${f(p[1])}`,line:(p:Point)=>`L${f(p[0])} ${f(p[1])}`,curve:(a:Point,b:Point,c:Point)=>`C${[...a,...b,...c].map(f).join(' ')}`};
export const inkPath=(points:readonly Point[]):string=>smoothPath(points,svgPath);
let stampRuler:CanvasRenderingContext2D|null=null;
/** Paints a comment, drawing or form mark the same way it is written into the PDF. */
export function paintMark(host:HTMLElement,obj:EditObject):boolean{
  const w=obj.width,h=obj.height,parts=obj.parts??[],stroke=isStroke(obj.kind);
  const svg=svgNode('svg',{viewBox:`0 0 ${w} ${h}`,preserveAspectRatio:'none','aria-hidden':'true'}),paths:[string,Record<string,string|number>][]=[];
  const line={fill:'none',stroke:obj.color,'stroke-width':obj.size,'stroke-linecap':'round','stroke-linejoin':'round',opacity:obj.opacity??1};
  const points=(part:readonly number[]):Point[]=>{const list:Point[]=[];for(let i=0;i<part.length;i+=2)list.push([part[i]!*w,part[i+1]!*h]);return list;};
  if(isTextMark(obj.kind)){
    if(!parts.length)return false;
    for(const [x,y,pw,ph] of parts as [number,number,number,number][]){
      if(obj.kind==='native-highlight')paths.push([`M${f(x*w)} ${f(y*h)}h${f(pw*w)}v${f(ph*h)}h${f(-pw*w)}z`,{fill:obj.color,opacity:obj.opacity??.4}]);
      else{const level=y*h+ph*h*(obj.kind==='underline'?.93:.56);paths.push([`M${f(x*w)} ${f(level)}h${f(pw*w)}`,{...line,'stroke-width':Math.max(.7,Math.min(3,ph*h*.07)),'stroke-linecap':'butt'}]);}
    }
  }else if(obj.kind==='ink')for(const part of parts)paths.push([inkPath(points(part)),line]);
  else if(obj.kind==='line'||obj.kind==='arrow'){
    const [from,to]=points(parts[0]??[0,1,1,0]) as [Point,Point];let path=svgPath.move(from)+svgPath.line(to);
    if(obj.kind==='arrow'){const [a,b]=arrowHead(from,to,obj.size);path+=svgPath.move(a)+svgPath.line(to)+svgPath.line(b);}
    paths.push([path,line]);
  }else if(obj.kind==='check'||obj.kind==='cross')paths.push([fillShapes[obj.kind].map(part=>points(part).map((p,i)=>i?svgPath.line(p):svgPath.move(p)).join('')).join(''),{...line,'stroke-width':Math.max(1,Math.min(w,h)*.12)}]);
  else if(obj.kind==='ellipse')svg.append(svgNode('ellipse',{cx:w/2,cy:h/2,rx:Math.max(.5,(w-obj.size)/2),ry:Math.max(.5,(h-obj.size)/2),...line}));
  else if(obj.kind==='outline')svg.append(svgNode('rect',{x:obj.size/2,y:obj.size/2,width:Math.max(.5,w-obj.size),height:Math.max(.5,h-obj.size),...line,'stroke-linejoin':'miter'}));
  else if(obj.kind==='dot')svg.append(svgNode('circle',{cx:w/2,cy:h/2,r:Math.min(w,h)*.36,fill:obj.color}));
  else if(obj.kind==='stamp'){
    const text=(obj.text??'').trim().toUpperCase().slice(0,60),border=Math.max(1.2,h*.055);
    stampRuler??=document.createElement('canvas').getContext('2d');if(stampRuler)stampRuler.font='bold 100px Helvetica, Arial, sans-serif';
    const unit=(stampRuler?.measureText(text).width??text.length*70)/100,size=stampFontSize(w,h,unit);
    svg.append(svgNode('rect',{x:border/2,y:border/2,width:w-border,height:h-border,rx:h*.16,fill:obj.color,'fill-opacity':.1,stroke:obj.color,'stroke-width':border}));
    const label=svgNode('text',{x:w/2,y:h/2+size*.36,'text-anchor':'middle','font-family':'Helvetica, Arial, sans-serif','font-weight':700,'font-size':size,fill:obj.color});label.textContent=text;svg.append(label);
  }else return false;
  for(const [d,values] of paths){
    svg.append(svgNode('path',{d,...values}));
    // Thin lines get a wide invisible edge, so a finger can select them.
    if(values.fill==='none')svg.append(svgNode('path',{d,class:'df2-mark-reach',fill:'none',stroke:'transparent','stroke-width':Math.max(16,obj.size*2)}));
  }
  if(stroke&&(obj.kind==='ellipse'||obj.kind==='outline'))svg.append(svgNode('rect',{class:'df2-mark-reach',x:0,y:0,width:w,height:h,fill:'none',stroke:'transparent','stroke-width':16}));
  host.append(svg);return true;
}
