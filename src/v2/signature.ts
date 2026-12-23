import {loadEditorFont} from './editorText';
import {checkText} from '../pdf/directEdit';

/** Typed marks use pinned glyph paths; the PNG is the actual placed appearance. */
export async function typedSignature(value:string):Promise<string>{
  const text=value.trim();if(!text)throw Error('Enter your name or draw a signature.');if(text.length>150)throw Error('Use a signature name of at most 150 characters.');
  const font=await loadEditorFont();
  try{checkText(text);for(const char of text)if(!font.hasGlyphForCodePoint(char.codePointAt(0)!))throw Error('Unsupported glyph.');}
  catch{throw Error('This typed signature uses unsupported characters or shaping. Draw your signature instead.');}
  const canvas=document.createElement('canvas');canvas.width=720;canvas.height=210;
  try{
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Signature rendering is unavailable.');
    const run=font.layout(text),advance=run.positions.reduce((sum,p)=>sum+p.xAdvance,0),height=font.ascent-font.descent;
    const scale=Math.min(120/font.unitsPerEm,672/Math.max(1,advance),162/Math.max(1,height));
    let x=(720-advance*scale)/2;const baseline=(210-height*scale)/2+font.ascent*scale;ctx.fillStyle='#203047';
    run.glyphs.forEach((glyph,i)=>{const position=run.positions[i]!;ctx.save();ctx.translate(x+position.xOffset*scale,baseline-position.yOffset*scale);ctx.scale(scale,-scale);ctx.fill(new Path2D(glyph.path.toSVG()));ctx.restore();x+=position.xAdvance*scale;});
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let visible=false;for(let i=3;i<pixels.length;i+=4)if(pixels[i]){visible=true;break;}
    if(!visible)throw Error('Enter a visible name or draw your signature.');
    return canvas.toDataURL('image/png');
  }finally{canvas.width=canvas.height=1;}
}
/** Turns a photo of ink on light paper into a clean mark with a see-through background. */
export async function pictureSignature(file:File):Promise<string>{
  if(!['image/png','image/jpeg'].includes(file.type)||file.size>20*1024*1024)throw Error('Choose a PNG or JPEG smaller than 20 MB.');
  const bitmap=await createImageBitmap(file),scale=Math.min(1,1400/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas'),output=document.createElement('canvas');
  try{
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw Error('This picture could not be read.');
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const {width,height}=canvas,image=context.getImageData(0,0,width,height),pixels=image.data,grey=new Uint8Array(width*height);
    let transparent=0;
    for(let i=0;i<grey.length;i++){const at=i*4,alpha=pixels[at+3]!;if(alpha<20)transparent++;grey[i]=alpha<20?255:Math.round(pixels[at]!*.3+pixels[at+1]!*.59+pixels[at+2]!*.11);}
    let left=width,top=height,right=-1,bottom=-1;
    // Shadows make paper uneven, so every spot is compared with the paper around it.
    const cell=Math.max(12,Math.round(Math.max(width,height)/28)),columns=Math.ceil(width/cell),rows=Math.ceil(height/cell),paper=new Float32Array(columns*rows);
    for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
      const values:number[]=[];
      for(let y=Math.max(0,(row-1)*cell);y<Math.min(height,(row+2)*cell);y+=3)for(let x=Math.max(0,(column-1)*cell);x<Math.min(width,(column+2)*cell);x+=3)values.push(grey[y*width+x]!);
      values.sort((a,b)=>a-b);paper[row*columns+column]=Math.max(40,values[Math.floor(values.length*.8)]??255);
    }
    const keepAlpha=transparent>grey.length*.2;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=y*width+x,at=i*4,ratio=grey[i]!/paper[Math.floor(y/cell)*columns+Math.floor(x/cell)]!,strength=keepAlpha?pixels[at+3]!/255:Math.max(0,Math.min(1,(.8-ratio)/.22));
      pixels[at+3]=Math.round(strength*255);
      if(strength>.35){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
    }
    if(right-left<8||bottom-top<4)throw Error('No signature was found in this picture. Use dark ink on light paper.');
    context.putImageData(image,0,0);const pad=6;left=Math.max(0,left-pad);top=Math.max(0,top-pad);right=Math.min(width-1,right+pad);bottom=Math.min(height-1,bottom+pad);
    output.width=right-left+1;output.height=bottom-top+1;output.getContext('2d')!.drawImage(canvas,-left,-top);
    return output.toDataURL('image/png');
  }finally{bitmap.close();canvas.width=canvas.height=output.width=output.height=1;}
}
