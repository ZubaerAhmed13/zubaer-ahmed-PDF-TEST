import {describe,expect,it} from 'vitest';
import {deflateSync} from 'node:zlib';
import {PDFDict,PDFDocument,PDFName,PDFRawStream,type PDFRef} from 'pdf-lib';
import {decodePixels,greyProfileMatchesRgb,imageCandidates,looksLikePhoto,packPlainStreams,rawJpeg} from '../src/pdf/imageStreams';

/** Repeatable noise that deflate cannot shrink below the 1 KB minimum. */
const noise=(index:number)=>{const value=Math.sin(index*12.9898+Math.floor(index/7)*78.233)*43758.5453;return Math.floor((value-Math.floor(value))*256);};
const jpeg=new Uint8Array(2000);jpeg.set([0xff,0xd8,0xff,0xda]);
async function build(){
  const doc=await PDFDocument.create();
  const add=(dict:Record<string,unknown>,data:Uint8Array=jpeg)=>doc.context.register(PDFRawStream.of(doc.context.obj({Type:'XObject',Subtype:'Image',Width:40,Height:30,BitsPerComponent:8,...dict} as never) as unknown as PDFDict,data));
  return {doc,add,found:()=>imageCandidates(doc).map(image=>image.ref)};
}
/** Minimal ICC profile holding one grey tone curve with a plain gamma value. */
function greyProfile(gamma:number){const bytes=new Uint8Array(160),view=new DataView(bytes.buffer);view.setUint32(128,1);view.setUint32(132,0x6b545243);view.setUint32(136,144);view.setUint32(140,14);view.setUint32(144,0x63757276);view.setUint32(152,1);view.setUint16(156,Math.round(gamma*256));return bytes;}

describe('PDF image selection for compression',()=>{
  it('accepts RGB, grey and colour-profile images and keeps an RGB profile attached',async()=>{
    const {doc,add,found}=await build(),profile=doc.context.register(PDFRawStream.of(doc.context.obj({N:3}) as unknown as PDFDict,new Uint8Array(10)));
    const refs=[add({Filter:'DCTDecode',ColorSpace:'DeviceRGB'}),add({Filter:['DCTDecode'],ColorSpace:'DeviceGray'}),add({Filter:'DCTDecode',ColorSpace:['ICCBased',profile]})];
    expect(found()).toEqual(refs);expect(imageCandidates(doc)[2]!.color.output.toString()).toContain('ICCBased');expect(imageCandidates(doc)[1]!.color.output.toString()).toBe('/DeviceRGB');
  });
  it('leaves masks, stencils, colour keys, CMYK, indexed and inverted images alone',async()=>{
    const {doc,add,found}=await build(),mask=add({Filter:'DCTDecode',ColorSpace:'DeviceGray'});
    const photo=add({Filter:'DCTDecode',ColorSpace:'DeviceRGB',SMask:mask});
    add({Filter:'DCTDecode',ColorSpace:'DeviceCMYK'});add({Filter:'DCTDecode',ColorSpace:'DeviceRGB',Mask:[0,1,0,1,0,1]});add({Filter:'DCTDecode',ColorSpace:'DeviceRGB',Decode:[1,0,1,0,1,0]});
    add({Filter:'FlateDecode',ColorSpace:['Indexed','DeviceRGB',1,'x']});add({Filter:'DCTDecode',ColorSpace:'DeviceRGB',BitsPerComponent:16});add({Filter:'CCITTFaxDecode',ColorSpace:'DeviceGray'});add({Filter:['ASCII85Decode','DCTDecode'],ColorSpace:'DeviceRGB'});
    const stencil=add({Filter:'FlateDecode',ColorSpace:'DeviceGray'});(doc.context.lookup(stencil) as PDFRawStream).dict.set(PDFName.of('ImageMask'),doc.context.obj(true));
    const matte=add({Filter:'FlateDecode',ColorSpace:'DeviceGray',Matte:[0,0,0]});add({Filter:'DCTDecode',ColorSpace:'DeviceRGB',SMask:matte});
    expect(found()).toEqual([photo]);
  });
  it('converts grey profiles only when their tone curve matches',()=>{
    expect(greyProfileMatchesRgb(greyProfile(2.2))).toBe(true);expect(greyProfileMatchesRgb(greyProfile(1))).toBe(false);expect(greyProfileMatchesRgb(greyProfile(2.9))).toBe(false);expect(greyProfileMatchesRgb(new Uint8Array(20))).toBe(false);
  });
  it.each([0,1,2,3,4])('reverses PNG predictor %i exactly',async type=>{
    const {doc,add}=await build(),row=120,pixels=Uint8Array.from({length:row*30},(_,index)=>noise(index)),coded=new Uint8Array((row+1)*30);
    for(let y=0;y<30;y++){coded[y*(row+1)]=type;for(let x=0;x<row;x++){const at=y*row+x,left=x>=3?pixels[at-3]!:0,up=y?pixels[at-row]!:0,corner=x>=3&&y?pixels[at-row-3]!:0;
      const p=left+up-corner,near=[left,up,corner].reduce((best,value)=>Math.abs(p-value)<Math.abs(p-best)?value:best);coded[y*(row+1)+1+x]=pixels[at]!-[0,left,up,left+up>>1,near][type]!;}}
    add({Filter:'FlateDecode',ColorSpace:'DeviceRGB',DecodeParms:{Predictor:15,Colors:3,Columns:40}},new Uint8Array(deflateSync(coded)));
    const [image]=imageCandidates(doc);expect(image?.kind).toBe('pixels');expect(Buffer.from(decodePixels(doc,image!)!).equals(Buffer.from(pixels))).toBe(true);
  });
  it('refuses incomplete pixels and mismatched predictor settings',async()=>{
    const {doc,add}=await build(),short=Uint8Array.from({length:3000},(_,index)=>noise(index));
    add({Filter:'FlateDecode',ColorSpace:'DeviceRGB'},new Uint8Array(deflateSync(short)));add({ColorSpace:'DeviceRGB',DecodeParms:{Predictor:15,Colors:1,Columns:40}},new Uint8Array(4000));
    expect(imageCandidates(doc)).toHaveLength(2);for(const image of imageCandidates(doc))expect(decodePixels(doc,image)).toBeNull();
  });
  it('tells photographs from flat artwork',()=>{
    const flat=new Uint8Array(100*100*3).fill(255),photo=Uint8Array.from({length:100*100*3},(_,index)=>(index*7919+index%251)&255);
    expect(looksLikePhoto(flat,100,100,3)).toBe(false);expect(looksLikePhoto(photo,100,100,3)).toBe(true);
  });
  it('drops EXIF rotation and embedded profiles but keeps the rest of a JPEG',()=>{
    const source=Uint8Array.from([0xff,0xd8,0xff,0xe1,0,4,1,2,0xff,0xe2,0,3,9,0xff,0xee,0,4,7,7,0xff,0xda,0,2,5,6]);
    expect([...rawJpeg(source)]).toEqual([0xff,0xd8,0xff,0xee,0,4,7,7,0xff,0xda,0,2,5,6]);
  });
  it('packs plain streams without changing their content and leaves metadata readable',async()=>{
    const {doc}=await build(),text=new TextEncoder().encode('BT /F1 12 Tf (Hello) Tj ET\n'.repeat(80)),plain=(dict:Record<string,unknown>):PDFRef=>doc.context.register(PDFRawStream.of(doc.context.obj(dict as never) as unknown as PDFDict,text));
    const page=plain({}),metadata=plain({Type:'Metadata',Subtype:'XML'});expect(packPlainStreams(doc)).toBe(1);
    const packed=doc.context.lookup(page) as PDFRawStream;expect(packed.getContents().length).toBeLessThan(text.length/4);
    const {decodePDFRawStream}=await import('pdf-lib');expect([...decodePDFRawStream(packed).decode()]).toEqual([...text]);expect((doc.context.lookup(metadata) as PDFRawStream).getContents()).toBe(text);
  });
});
