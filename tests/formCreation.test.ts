import {describe,expect,it} from 'vitest';
import {PDFDict,PDFDocument,PDFName,PDFNumber,PDFString,degrees} from 'pdf-lib';
import {createFormFields} from '../src/pdf/formCreation';
import type {InputFile} from '../src/pdf/types';

const input=async(doc:PDFDocument):Promise<InputFile>=>{const bytes=await doc.save({useObjectStreams:false});return {name:'source.pdf',type:'application/pdf',buffer:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer};};
const run=async(file:InputFile,fields:unknown)=>createFormFields([file],{fieldDefinitions:JSON.stringify(fields)},()=>{});
const text=(over={})=>({type:'text',name:'Customer',page:1,left:10,top:10,width:30,height:6,required:false,...over});
async function sample(){const doc=await PDFDocument.create();doc.addPage([600,800]);doc.addPage([500,700]);return input(doc);}

describe('form field creation',()=>{
  it('writes named, typed and editable widgets on the requested pages',async()=>{
    const result=await run(await sample(),[text({required:true,multiline:true}),{type:'checkbox',name:'Approved',page:2,left:12,top:30,width:5,height:5},{type:'dropdown',name:'Country',page:2,left:20,top:40,width:32,height:8,choices:['DE','BE','NL']}]);
    const doc=await PDFDocument.load(result.outputs[0]!.buffer),form=doc.getForm();
    expect(doc.getPageCount()).toBe(2);expect(form.getFields().map(field=>field.getName())).toEqual(['Customer','Approved','Country']);
    expect(form.getTextField('Customer').isRequired()).toBe(true);expect(form.getTextField('Customer').isMultiline()).toBe(true);
    expect(form.getCheckBox('Approved').isChecked()).toBe(false);expect(form.getCheckBox('Approved').isRequired()).toBe(false);
    expect(form.getDropdown('Country').getOptions()).toEqual(['DE','BE','NL']);
    expect(doc.getPages().map(page=>page.node.Annots()?.size()??0)).toEqual([1,2]);
    expect(form.getTextField('Customer').acroField.dict.has(PDFName.of('TU'))).toBe(true);
    form.getTextField('Customer').setText('Works');form.getCheckBox('Approved').check();form.getDropdown('Country').select('BE');await doc.save();
  });
  it.each([
    [0,{x:90,y:520,width:120,height:30}],[90,{x:90,y:150,width:24,height:150}],
    [180,{x:290,y:150,width:120,height:30}],[270,{x:386,y:400,width:24,height:150}]
  ])('places the field where it is displayed on a cropped page rotated %i degrees',async(angle,expected)=>{
    // CropBox 400×500 at 50,100: 10/10/30/6 percent of the displayed page.
    const doc=await PDFDocument.create(),page=doc.addPage([600,800]);page.setCropBox(50,100,400,500);page.setRotation(degrees(angle));
    const saved=await PDFDocument.load((await run(await input(doc),[text()])).outputs[0]!.buffer);
    const widget=saved.getForm().getTextField('Customer').acroField.getWidgets()[0]!,rect=widget.getRectangle();
    for(const key of ['x','y','width','height'] as const)expect(rect[key]).toBeCloseTo(expected[key],2);
    expect(widget.getAppearanceCharacteristics()?.getRotation()??0).toBe(angle);
    expect(saved.getForm().getTextField('Customer').acroField.getDefaultAppearance()+' '+(widget.getDefaultAppearance()??'')).toMatch(/ 12 Tf/);
  });
  it('keeps an existing field and its value, and rejects a name already in the PDF',async()=>{
    const doc=await PDFDocument.create(),page=doc.addPage([600,800]),field=doc.getForm().createTextField('Existing');field.setText('Keep me');field.addToPage(page,{x:40,y:700,width:200,height:24});
    doc.getForm().createTextField('Group.Child').addToPage(page,{x:40,y:600,width:200,height:24});const file=await input(doc);
    const saved=(await PDFDocument.load((await run(file,[text()])).outputs[0]!.buffer)).getForm();
    expect(saved.getTextField('Existing').getText()).toBe('Keep me');expect(saved.getFields()).toHaveLength(3);
    await expect(run(file,[text({name:'Existing'})])).rejects.toThrow(/already has a field/);
    await expect(run(file,[text({name:'Group'})])).rejects.toThrow(/already has a field/);
  });
  it('rejects invalid definitions without producing a document',async()=>{
    const file=await sample();
    await expect(run(file,[])).rejects.toThrow(/at least one/);
    await expect(run(file,Array.from({length:301},(_,index)=>text({name:'F'+index})))).rejects.toThrow(/up to 300/);
    await expect(run(file,[text(),text()])).rejects.toThrow(/unique/);
    await expect(run(file,[text({name:'a.b'})])).rejects.toThrow(/without dots/);
    await expect(run(file,[text({left:90})])).rejects.toThrow(/fit entirely/);
    await expect(run(file,[text({page:3})])).rejects.toThrow(/does not exist/);
    await expect(run(file,[text({width:1})])).rejects.toThrow(/too small/);
    await expect(run(file,[{...text(),type:'dropdown',choices:['A','A']}])).rejects.toThrow(/more than once/);
    await expect(run(file,[{...text(),type:'dropdown',choices:[]}])).rejects.toThrow(/1–25 choices/);
  });
  it('refuses XFA and certificate-signed sources',async()=>{
    const xfa=await PDFDocument.create();xfa.addPage();xfa.catalog.set(PDFName.of('AcroForm'),xfa.context.obj({Fields:[],XFA:xfa.context.obj([])}));
    await expect(run(await input(xfa),[text()])).rejects.toThrow(/XFA/);
    const signed=await PDFDocument.create();signed.addPage();const signature=PDFDict.withContext(signed.context);
    signature.set(PDFName.of('ByteRange'),signed.context.obj([0,1,2,3].map(value=>PDFNumber.of(value))));signature.set(PDFName.of('Contents'),PDFString.of('x'));
    signed.catalog.set(PDFName.of('TestSignature'),signed.context.register(signature));
    await expect(run(await input(signed),[text()])).rejects.toThrow(/certificate signature/);
  });
  it('adds radio groups, lists, dates and signature fields',async()=>{
    const at=(top:number,over={})=>({page:1,left:10,top,width:20,height:5,required:false,...over}),result=await run(await sample(),[at(5,{type:'radio',name:'Size',choice:'Small',width:4}),at(12,{type:'radio',name:'Size',choice:'Large',width:4}),at(20,{type:'list',name:'Extras',choices:['Cheese','Olives']}),at(30,{type:'date',name:'Birthday'}),at(40,{type:'signature',name:'Signature'})]);
    const doc=await PDFDocument.load(result.outputs[0]!.buffer),form=doc.getForm();expect(form.getRadioGroup('Size').getOptions()).toEqual(['Small','Large']);form.getRadioGroup('Size').select('Large');expect(form.getOptionList('Extras').getOptions()).toEqual(['Cheese','Olives']);
    expect(form.getTextField('Birthday').acroField.dict.lookup(PDFName.of('AA'),PDFDict).toString()).toContain('AFDate_FormatEx');expect(form.getSignature('Signature').acroField.dict.lookup(PDFName.of('FT'))).toBe(PDFName.of('Sig'));expect(doc.getPage(0).node.Annots()!.size()).toBe(5);await doc.save();
    await expect(run(await sample(),[at(5,{type:'radio',name:'Size',choice:'Small'}),at(12,{type:'radio',name:'Size',choice:'Small'})])).rejects.toThrow(/more than once/);await expect(run(await sample(),[at(5,{type:'radio',name:'Size',choice:''})])).rejects.toThrow(/needs an answer/);
  });
});
