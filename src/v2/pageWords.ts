import {Util} from 'pdfjs-dist';
import type {PDFPageProxy} from 'pdfjs-dist';
import type {Rect} from '../pdf/editModel';

/** One word in points of the visible, rotated page with a top-left origin, as the editor uses. */
export type Word=Rect&{text:string;line:number};
let ruler:CanvasRenderingContext2D|null=null;
/** Share of the text run's width before each character, measured with a common font because embedded widths are not exposed. */
export function runOffsets(text:string):number[]{
  ruler??=document.createElement('canvas').getContext('2d');
  if(ruler)ruler.font='100px Arial, Helvetica, sans-serif';
  const measure=(value:string)=>ruler?.measureText(value).width||value.length,total=Math.max(.001,measure(text)),offsets=[0];
  for(let i=1;i<text.length;i++)offsets.push(measure(text.slice(0,i))/total);
  offsets.push(1);return offsets;
}
export type TextRun=Rect&{text:string;end:boolean};
/** Upright text runs in reading order of the document. Slanted text is left out because it has no upright box. */
export async function pageRuns(page:PDFPageProxy):Promise<TextRun[]>{
  const viewport=page.getViewport({scale:1}),content=await page.getTextContent(),runs:TextRun[]=[];
  for(const item of content.items){
    if(!('str' in item))continue;
    const matrix=Util.transform(viewport.transform,item.transform) as number[],height=Math.hypot(matrix[2]!,matrix[3]!);
    if(!item.str){if(item.hasEOL&&runs.length)runs[runs.length-1]!.end=true;continue;}
    if(height<.5||Math.abs(matrix[1]!)>height*.02||matrix[0]!<=0)continue;
    const style=content.styles[item.fontName],up=style?.ascent&&style.ascent>.4&&style.ascent<1.3?style.ascent:.88,down=style?.descent&&style.descent<0&&style.descent>-.6?-style.descent:.22;
    runs.push({text:item.str,x:matrix[4]!,y:matrix[5]!-up*height,width:item.width,height:(up+down)*height,end:item.hasEOL});
  }
  return runs;
}
export async function pageWords(page:PDFPageProxy):Promise<Word[]>{
  const words:Word[]=[];let line=0,last:Rect|null=null;
  for(const run of await pageRuns(page)){
    if(!run.text.trim())continue;
    if(last&&(Math.abs(run.y+run.height-last.y-last.height)>Math.min(run.height,last.height)*.5||run.x<last.x-2||run.x-last.x-last.width>Math.max(run.height,last.height)*2.5))line++;
    const offsets=runOffsets(run.text);
    for(const match of run.text.matchAll(/\S+/gu)){
      const from=offsets[match.index]!,to=offsets[match.index+match[0].length]!;
      words.push({text:match[0],line,x:run.x+from*run.width,y:run.y,width:Math.max(1,(to-from)*run.width),height:run.height});
    }
    last=run;
  }
  return words;
}
const distance=(word:Rect,x:number,y:number)=>{const dx=Math.max(word.x-x,0,x-word.x-word.width),dy=Math.max(word.y-y,0,y-word.y-word.height);return Math.hypot(dx,dy*2.5);};
/** The word under or closest to a point, within reach of a fingertip. */
export function wordAt(words:readonly Word[],x:number,y:number,reach=24):number{
  let best=-1,least=reach;
  words.forEach((word,index)=>{const gap=distance(word,x,y);if(gap<least){least=gap;best=index;}});
  return best;
}
/** One rectangle for each line between two words, in either direction. */
export function markedLines(words:readonly Word[],from:number,to:number):Rect[]{
  const lines=new Map<number,Rect>();
  for(const word of words.slice(Math.min(from,to),Math.max(from,to)+1)){
    const known=lines.get(word.line);
    if(!known){lines.set(word.line,{x:word.x,y:word.y,width:word.width,height:word.height});continue;}
    const right=Math.max(known.x+known.width,word.x+word.width),bottom=Math.max(known.y+known.height,word.y+word.height);
    known.x=Math.min(known.x,word.x);known.y=Math.min(known.y,word.y);known.width=right-known.x;known.height=bottom-known.y;
  }
  return [...lines.values()];
}
