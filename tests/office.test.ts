import JSZip from 'jszip';
import {readFile} from 'node:fs/promises';
import {describe,expect,it} from 'vitest';
import {fontNeeds,knownFont,readBinaryFonts} from '../src/pdf/officeFonts';
import {fontVariant} from '../src/pdf/fontVariant';
import {fontFamilyOf,officeDefaults,pdfSettings} from '../src/pdf/officeEngine';
import {extensionOf,isOffice,isPicture} from '../src/pdf/officeFormats';
import {acceptChanges,fitSheet,hasEmptyPages,keepFieldText,prepareOffice,wordReplacements} from '../src/pdf/officePrepare';
import {v2Tools,takesOffice} from '../src/v2/catalog';

const field=(code:string,text:string)=>`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${text}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const sheet=(inner:string)=>`<worksheet xmlns="x">${inner}</worksheet>`;
describe('Office files',()=>{
  it('knows which files are Office files or pictures',()=>{
    expect(extensionOf('A.B.DOCX')).toBe('docx');expect(isOffice({name:'old.XLS'})).toBe(true);expect(isOffice({name:'x.pdf'})).toBe(false);expect(isPicture({name:'a.JPG'})).toBe(true);expect(isPicture({name:'a',type:'image/png'})).toBe(true);
  });
  it('lets every tool that works with PDFs open Office files, except those that need the original PDF',()=>{
    const accepts=(id:string)=>v2Tools.find(tool=>tool.id===id)!.accepts;
    for(const id of ['merge','organize','edit-pdf','pdf-to-images','images-to-pdf','sign-visual'])expect(accepts(id)).toContain('.docx');
    for(const id of ['unlock-pdf','repair-pdf'])expect(accepts(id)).not.toContain('.docx');
    expect(takesOffice('merge')).toBe(true);expect(takesOffice('repair-pdf')).toBe(false);
  });
  it('writes bookmarks and tags, and adds only what was chosen',()=>{
    const read=(options=officeDefaults)=>JSON.parse(pdfSettings(options)) as Record<string,{value:string}>;
    expect(read().ExportBookmarks!.value).toBe('true');expect(read().UseTaggedPDF!.value).toBe('true');expect(read().IsSkipEmptyPages!.value).toBe('true');expect((JSON.parse(pdfSettings(officeDefaults,true)) as Record<string,{value:string}>).IsSkipEmptyPages!.value).toBe('false');expect(read().ExportNotes!.value).toBe('false');expect(read().SelectPdfVersion).toBeUndefined();
    expect(read({...officeDefaults,archive:true,comments:true}).SelectPdfVersion!.value).toBe('2');expect(read({...officeDefaults,comments:true}).ExportNotes!.value).toBe('true');
  });
});
describe('fonts of Office files',()=>{
  it('loads fonts with the same widths, fonts for the letters used, and reports the rest',()=>{
    const needs=fontNeeds(['Garamond','Calibri','Zebra Sans Pro','+mn-lt'],'ব');
    expect(needs.files).toContain('DocFlowFitGaramond-Regular.ttf');expect(needs.files).toContain('NotoSansBengali-Regular.ttf');expect(needs.missing).toEqual(['Zebra Sans Pro']);
    expect(fontNeeds(['Garamond','Zebra Sans Pro'],'',['garamond','Zebra Sans Pro'])).toEqual({files:[],asian:[],missing:[]});
  });
  it('loads Asian fonts only when the text has such letters',()=>{
    expect(fontNeeds(['Malgun Gothic'],'').asian).toEqual([]);expect(fontNeeds(['Malgun Gothic'],'한')).toMatchObject({asian:['malgun'],files:['NanumGothic.ttf']});expect(knownFont('MS Gothic')).toBe(true);
  });
  it('finds font names in the older formats',()=>{
    const text='xxVerdanaxx',bytes=new Uint8Array(text.length*2);[...text].forEach((char,i)=>{bytes[i*2]=char.charCodeAt(0);});
    expect([...readBinaryFonts(bytes).names]).toEqual(['Verdana']);
  });
  it('copies a font with a new name and line height',async()=>{
    const source=new Uint8Array(await readFile('public/office-fonts/DocFlowFitGaramond-Regular.ttf')),copy=fontVariant(source,'DocFlow Test',{ascent:.9,descent:.3});
    expect(fontFamilyOf(copy.buffer as ArrayBuffer)).toBe('DocFlow Test');expect(fontFamilyOf(source.slice().buffer)).toBe('DocFlow Fit Garamond');expect(fontFamilyOf(new ArrayBuffer(8))).toBeNull();
    const view=new DataView(copy.buffer);let sum=0;for(let i=0;i<copy.length;i+=4)sum=(sum+view.getUint32(i))>>>0;expect(sum).toBe(0xb1b0afba);
  });
});
describe('preparing Office files',()=>{
  it('uses the replacement that Word stored for a font, or one of the same kind',()=>{
    const table='<w:font w:name="Alpha"><w:altName w:val="Nothing;Georgia"/></w:font><w:font w:name="Beta"><w:family w:val="swiss"/></w:font><w:font w:name="Gamma"><w:pitch w:val="fixed"/></w:font><w:font w:name="Arial"><w:family w:val="swiss"/></w:font><w:font w:name="Signs"><w:charset w:val="02"/></w:font>';
    expect([...wordReplacements(table,knownFont)]).toEqual([['Alpha','Georgia'],['Beta','Arial'],['Gamma','Courier New']]);
  });
  it('keeps the stored text of fields that would change, and leaves page numbers alone',()=>{
    const kept=keepFieldText(field('DOCPROPERTY Client','Rahman Ltd'));expect(kept).toContain('Rahman Ltd');expect(kept).not.toContain('fldChar');
    expect(keepFieldText(field('PAGE','3'))).toBe(field('PAGE','3'));
    const nested=keepFieldText(field('IF '+'</w:instrText></w:r>'+field('DOCPROPERTY A','hidden')+'<w:r><w:instrText> = 1 yes no','yes'));expect(nested).toContain('yes');expect(nested).not.toContain('hidden');
    expect(keepFieldText('<w:fldSimple w:instr=" AUTHOR "><w:r><w:t>Zubaer</w:t></w:r></w:fldSimple>')).toBe('<w:r><w:t>Zubaer</w:t></w:r>');
  });
  it('keeps empty pages only where Word prints them',()=>{
    const part=(inner:string)=>`<w:sectPr>${inner}</w:sectPr>`,odd='<w:type w:val="oddPage"/>',restart='<w:pgNumType w:start="1"/>';
    expect(hasEmptyPages('<w:evenAndOddHeaders/>','')).toBe(true);expect(hasEmptyPages('<w:evenAndOddHeaders w:val="0"/>',part('')+part(restart))).toBe(false);
    expect(hasEmptyPages('',part('')+part(odd))).toBe(true);expect(hasEmptyPages('',part(odd)+part(restart))).toBe(false);expect(hasEmptyPages('',part('')+part(odd+restart))).toBe(false);
  });
  it('fits sheets on pages in the order the format demands',()=>{
    expect(fitSheet(sheet('<sheetData/><pageMargins left="1"/><drawing r:id="a"/>'),'width')).toBe(sheet('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetData/><pageMargins left="1"/><pageSetup fitToWidth="1" fitToHeight="0"/><drawing r:id="a"/>'));
    const changed=fitSheet(sheet('<sheetPr><tabColor rgb="1"/></sheetPr><sheetData/><pageSetup orientation="landscape" scale="80"/><rowBreaks count="1"><brk id="4"/></rowBreaks><colBreaks count="1"><brk id="2"/></colBreaks>'),'page');
    expect(changed).toBe(sheet('<sheetPr><tabColor rgb="1"/><pageSetUpPr fitToPage="1"/></sheetPr><sheetData/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="1"/>'));
  });
  it('leaves a file untouched when nothing needs to change, and names its fonts',async()=>{
    const data=new Uint8Array(await readFile('tests/fixtures/office/sample.xlsx')).buffer,same=await prepareOffice(await JSZip.loadAsync(data),data);
    expect(same.data).toBe(data);expect(same.names).toContain('Calibri');
    const fitted=await prepareOffice(await JSZip.loadAsync(data),data,{fit:'width'});expect(await (await JSZip.loadAsync(fitted.data)).file('xl/worksheets/sheet1.xml')!.async('string')).toContain('fitToHeight="0"');
  });
});
describe('accepting tracked changes',()=>{
  const p=(inner:string,layout='')=>`<w:p>${layout}${inner}</w:p>`,run=(text:string)=>`<w:r><w:t>${text}</w:t></w:r>`,by='w:id="1" w:author="A"',gone=`<w:del ${by}><w:r><w:delText>gone</w:delText></w:r></w:del>`,mark=`<w:pPr><w:rPr><w:del ${by}/></w:rPr></w:pPr>`,style='<w:pPr><w:pStyle w:val="Title"/></w:pPr>';
  it('drops deleted and moved text and keeps the new text',()=>{
    expect(acceptChanges(p(run('a')+gone+`<w:ins ${by}>${run('b')}</w:ins>`))).toBe(p(run('a')+run('b')));
    expect(acceptChanges(p(`<w:moveFrom ${by}>${run('x')}</w:moveFrom><w:moveTo ${by}>${run('y')}</w:moveTo>`))).toBe(p(run('y')));
    expect(acceptChanges(p(run('a'),`<w:pPr><w:jc w:val="left"/><w:pPrChange ${by}><w:pPr><w:jc w:val="right"/></w:pPr></w:pPrChange></w:pPr>`))).toBe(p(run('a'),'<w:pPr><w:jc w:val="left"/></w:pPr>'));
  });
  it('joins paragraphs whose mark was deleted, and removes deleted rows',()=>{
    expect(acceptChanges(p(gone,mark)+p(run('next'),style))).toBe(p(run('next'),style));
    expect(acceptChanges(p(run('first '),mark)+p(run('next'),style))).toBe(p(run('first ')+run('next'),style));
    const row=(inner:string,layout='')=>`<w:tr>${layout}<w:tc>${inner}</w:tc></w:tr>`;
    expect(acceptChanges(`<w:tbl>${row(p(run('a')),`<w:trPr><w:del ${by}/></w:trPr>`)}${row(p(run('b')))}</w:tbl>`)).toBe(`<w:tbl>${row(p(run('b')))}</w:tbl>`);
  });
  it('leaves a document without changes alone',()=>{const xml=p(run('a'));expect(acceptChanges(xml)).toBe(xml);});
});
