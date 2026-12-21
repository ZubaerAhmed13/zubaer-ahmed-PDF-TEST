import {PDFArray,PDFDict,PDFDocument,PDFName,PDFNumber,PDFRawStream,PDFRef,decodePDFRawStream,type PDFObject} from 'pdf-lib';

const name=(value:string)=>PDFName.of(value);
export type ColorModel={channels:1|3;/** Colour space to write with a three-channel JPEG. */output:PDFObject};
export type ImageCandidate={ref:PDFRef;stream:PDFRawStream;width:number;height:number;kind:'jpeg'|'pixels';color:ColorModel};

const is=(value:PDFObject|undefined,...expected:string[])=>value instanceof PDFName&&expected.some(item=>value===name(item));
const number=(value:PDFObject|undefined,fallback:number)=>value instanceof PDFNumber?value.asNumber():fallback;

/** Removes metadata that browsers apply when decoding a JPEG but PDF viewers ignore: EXIF rotation and embedded colour profiles. */
export function rawJpeg(source:Uint8Array):Uint8Array{
  const keep:Uint8Array[]=[source.subarray(0,2)];let at=2;
  while(at+4<=source.length&&source[at]===0xff){
    const marker=source[at+1]!;if(marker===0xda)break;
    if(marker===0xff){at++;continue;}
    const end=at+2+(source[at+2]!<<8|source[at+3]!);if(end>source.length)return source;
    if(marker!==0xe1&&marker!==0xe2)keep.push(source.subarray(at,end));
    at=end;
  }
  keep.push(source.subarray(at));
  const output=new Uint8Array(keep.reduce((sum,part)=>sum+part.length,0));let offset=0;
  for(const part of keep){output.set(part,offset);offset+=part.length;}
  return output;
}
const srgb=(value:number)=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
/** A grey profile can be written as RGB only when its tone curve matches the one viewers use for RGB. */
export function greyProfileMatchesRgb(profile:Uint8Array):boolean{
  const view=new DataView(profile.buffer,profile.byteOffset,profile.byteLength);
  try{
    const count=view.getUint32(128);
    for(let index=0;index<Math.min(count,100);index++){
      const entry=132+index*12;if(view.getUint32(entry)!==0x6b545243)continue; // kTRC
      const at=view.getUint32(entry+4),type=view.getUint32(at);let curve:(value:number)=>number;
      if(type===0x63757276){ // curv
        const points=view.getUint32(at+8);
        if(points===0)curve=value=>value;
        else if(points===1){const gamma=view.getUint16(at+12)/256;curve=value=>value**gamma;}
        else curve=value=>view.getUint16(at+12+Math.round(value*(points-1))*2)/65535;
      }else if(type===0x70617261){ // para
        const gamma=view.getInt32(at+12)/65536;curve=value=>value**gamma;
        if(view.getUint16(at+8)>=3){const [a,b,c,d]=[16,20,24,28].map(offset=>view.getInt32(at+offset)/65536) as [number,number,number,number];curve=value=>value>=d?(a*value+b)**gamma:c*value;}
      }else return false;
      return [.25,.5,.75].every(value=>Math.abs(curve(value)-srgb(value))<.035);
    }
  }catch{/* A truncated profile is not safe to replace. */}
  return false;
}
function colorModel(doc:PDFDocument,value:PDFObject|undefined):ColorModel|null{
  const space=doc.context.lookup(value);
  if(is(space,'DeviceRGB'))return {channels:3,output:name('DeviceRGB')};
  if(is(space,'DeviceGray'))return {channels:1,output:name('DeviceRGB')};
  if(!(space instanceof PDFArray)||space.size()<2)return null;
  const family=space.lookup(0);
  // Samples keep their meaning because the original colour space stays attached.
  if(is(family,'CalRGB'))return {channels:3,output:value!};
  if(!is(family,'ICCBased'))return null;
  const profile=space.lookup(1);if(!(profile instanceof PDFRawStream))return null;
  const channels=number(profile.dict.lookup(name('N')),0);
  if(channels===3)return {channels,output:value!};
  if(channels!==1)return null;
  try{return greyProfileMatchesRgb(decodePDFRawStream(profile).decode())?{channels,output:name('DeviceRGB')}:null;}catch{return null;}
}
function plainDecode(value:PDFObject|undefined):boolean{
  return value===undefined||value instanceof PDFArray&&value.asArray().every((item,index)=>number(item,-1)===index%2);
}
/** Finds images whose samples can be replaced without changing masks, stencils or unusual colour handling. */
export function imageCandidates(doc:PDFDocument):ImageCandidate[]{
  const images:ImageCandidate[]=[],masks=new Set<string>(),objects=doc.context.enumerateIndirectObjects();
  for(const [,object] of objects)if(object instanceof PDFRawStream)for(const key of ['SMask','Mask']){const mask=object.dict.get(name(key));if(mask instanceof PDFRef)masks.add(mask.toString());}
  for(const [ref,object] of objects){
    if(!(object instanceof PDFRawStream)||masks.has(ref.toString()))continue;
    const dict=object.dict,get=(key:string)=>doc.context.lookup(dict.get(name(key)));
    if(!is(get('Subtype'),'Image')||is(get('ImageMask'),'true')||get('ImageMask')?.toString()==='true')continue;
    if(get('Mask') instanceof PDFArray||get('Alternates')||!plainDecode(get('Decode')))continue;
    const soft=get('SMask');if(soft instanceof PDFRawStream&&soft.dict.has(name('Matte')))continue;
    const width=number(get('Width'),0),height=number(get('Height'),0);
    if(number(get('BitsPerComponent'),8)!==8||!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2)continue;
    const filter=get('Filter'),filters=filter instanceof PDFArray?filter.asArray().map(item=>doc.context.lookup(item)):filter?[filter]:[];
    const bytes=object.getContents();if(filters.length>1||bytes.length<1024)continue;
    const jpeg=is(filters[0],'DCTDecode','DCT');
    if(!jpeg&&filters.length&&!is(filters[0],'FlateDecode','Fl'))continue;
    if(jpeg&&(get('DecodeParms')||bytes[0]!==0xff||bytes[1]!==0xd8))continue;
    const color=colorModel(doc,dict.get(name('ColorSpace')));
    if(color)images.push({ref,stream:object,width,height,kind:jpeg?'jpeg':'pixels',color});
  }
  return images;
}

/** Decodes 8-bit samples, reversing the PNG and TIFF predictors used in PDF files. Returns null for anything unexpected. */
export function decodePixels(doc:PDFDocument,image:ImageCandidate):Uint8Array|null{
  const {stream,width,height,color}=image,row=width*color.channels,size=row*height;
  let data:Uint8Array;
  try{data=stream.dict.has(name('Filter'))?decodePDFRawStream(stream).decode():stream.getContents();}catch{return null;}
  let parms=doc.context.lookup(stream.dict.get(name('DecodeParms')));if(parms instanceof PDFArray)parms=parms.size()?parms.lookup(0):undefined;
  const read=(key:string,fallback:number)=>parms instanceof PDFDict?number(parms.lookup(name(key)),fallback):fallback,predictor=read('Predictor',1);
  if(predictor===1)return data.length>=size?data.subarray(0,size):null;
  if(read('Columns',1)!==width||read('Colors',1)!==color.channels||read('BitsPerComponent',8)!==8)return null;
  const step=color.channels,output=new Uint8Array(size);
  if(predictor===2){
    if(data.length<size)return null;output.set(data.subarray(0,size));
    for(let y=0;y<height;y++)for(let x=step;x<row;x++){const at=y*row+x;output[at]=output[at]!+output[at-step]!;}
    return output;
  }
  if(predictor<10||data.length<(row+1)*height)return null;
  for(let y=0;y<height;y++){
    const type=data[y*(row+1)]!,from=y*(row+1)+1,to=y*row;if(type>4)return null;
    for(let x=0;x<row;x++){
      const left=x>=step?output[to+x-step]!:0,up=y?output[to+x-row]!:0,corner=x>=step&&y?output[to+x-row-step]!:0;let guess=0;
      if(type===1)guess=left;else if(type===2)guess=up;else if(type===3)guess=left+up>>1;
      else if(type===4){const p=left+up-corner,a=Math.abs(p-left),b=Math.abs(p-up),c=Math.abs(p-corner);guess=a<=b&&a<=c?left:b<=c?up:corner;}
      output[to+x]=data[from+x]!+guess;
    }
  }
  return output;
}
/** Flat artwork, screenshots and clean text blur as JPEG and usually grow, so only photo-like images qualify. */
export function looksLikePhoto(pixels:Uint8Array,width:number,height:number,channels:1|3):boolean{
  let same=0,total=0;const rows=Math.max(1,Math.floor(height/200));
  for(let y=0;y<height;y+=rows)for(let x=1;x<width;x++){
    const at=(y*width+x)*channels;let equal=true;for(let c=0;c<channels;c++)if(pixels[at+c]!==pixels[at+c-channels]){equal=false;break;}
    if(equal)same++;total++;
  }
  return total>0&&same/total<.5;
}
export function rgbaPixels(pixels:Uint8Array,channels:1|3):Uint8ClampedArray<ArrayBuffer>{
  const count=pixels.length/channels,output=new Uint8ClampedArray(count*4);
  for(let index=0;index<count;index++){const from=index*channels,to=index*4;output[to]=pixels[from]!;output[to+1]=pixels[from+(channels===3?1:0)]!;output[to+2]=pixels[from+(channels===3?2:0)]!;output[to+3]=255;}
  return output;
}
/** Losslessly packs streams that were saved without any compression. */
export function packPlainStreams(doc:PDFDocument):number{
  let packed=0;
  for(const [ref,object] of doc.context.enumerateIndirectObjects()){
    if(!(object instanceof PDFRawStream)||object.dict.has(name('Filter'))||object.dict.has(name('F'))||is(object.dict.lookup(name('Type')),'Metadata'))continue;
    const bytes=object.getContents();if(bytes.length<512)continue;
    const smaller=doc.context.flateStream(bytes);if(smaller.getContents().length>bytes.length*.95)continue;
    const dict=object.dict.clone(doc.context);dict.delete(name('Length'));dict.delete(name('DecodeParms'));dict.set(name('Filter'),name('FlateDecode'));
    doc.context.assign(ref,PDFRawStream.of(dict,smaller.getContents()));packed++;
  }
  return packed;
}
