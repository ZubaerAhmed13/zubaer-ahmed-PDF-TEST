import {PDFDict,PDFDocument,PDFHexString,PDFName,degrees,type PDFPage} from 'pdf-lib';
import {inspectDocument} from './documentInspection';
import {PdfOperationError} from './errors';
import {displayedRectToPdf,validateNewFields,type PageBox} from './formFieldDefinitions';
import type {InputFile,OperationProgress,OperationResult} from './types';

/** Viewers display the part of the CropBox that lies inside the MediaBox. */
function visibleBox(page:PDFPage):PageBox{
  const media=page.getMediaBox(),crop=page.getCropBox();
  const x=Math.max(media.x,crop.x),y=Math.max(media.y,crop.y);
  const width=Math.min(media.x+media.width,crop.x+crop.width)-x,height=Math.min(media.y+media.height,crop.y+crop.height)-y;
  return width>0&&height>0?{x,y,width,height}:media;
}

/** Adds real AcroForm widgets. Source pages and existing fields stay as they are. */
export async function createFormFields(files:InputFile[],options:Record<string,unknown>,emit:(progress:OperationProgress)=>void):Promise<OperationResult>{
  const file=files[0];
  if(!file)throw new PdfOperationError('INPUT_REQUIRED','Choose a PDF to add fields to.');
  let definitions:unknown;
  try{definitions=JSON.parse(typeof options.fieldDefinitions==='string'?options.fieldDefinitions:'[]');}
  catch{throw new PdfOperationError('INVALID_FORM_VALUES','Form field definitions must be valid JSON.');}
  validateNewFields(definitions);
  const inspection=await inspectDocument(file.buffer);
  if(inspection.signed||inspection.certified)throw new PdfOperationError('UNSUPPORTED_FORM','This PDF has a certificate signature. Adding fields would invalidate it.');
  const doc=await PDFDocument.load(file.buffer,{updateMetadata:false}),pages=doc.getPages();
  const fields=validateNewFields(definitions,pages.length);
  // Read the catalog first: pdf-lib removes XFA as soon as getForm() is called.
  const acroForm=doc.context.lookup(doc.catalog.get(PDFName.of('AcroForm')));
  if(acroForm instanceof PDFDict&&acroForm.has(PDFName.of('XFA')))throw new PdfOperationError('UNSUPPORTED_FORM','This PDF uses XFA forms, which are not currently editable in DocFlow.');
  const form=doc.getForm(),font=form.getDefaultFont();
  const existing=form.getFields().map(field=>field.getName());
  fields.forEach((definition,index)=>{
    const {name}=definition;
    if(existing.some(other=>other===name||other.startsWith(name+'.')))throw new PdfOperationError('INVALID_FORM_VALUES','This PDF already has a field named "'+name+'". Choose another name.');
    const page=pages[definition.page-1]!,rotation=page.getRotation().angle;
    const rect=displayedRectToPdf(visibleBox(page),rotation,definition);
    if(rect.width<11.99||rect.height<11.99)throw new PdfOperationError('INVALID_FORM_VALUES','"'+name+'" is too small. Make it at least 12 points wide and high.');
    // pdf-lib expects the displayed size here and swaps it for sideways pages.
    const turn=((rotation%360)+360)%360,sideways=turn===90||turn===270;
    const width=sideways?rect.height:rect.width,height=sideways?rect.width:rect.height;
    const placement={x:rect.x,y:rect.y,width,height,rotate:degrees(turn)};
    let field;
    if(definition.type==='text'){
      field=form.createTextField(name);if(definition.multiline)field.enableMultiline();field.addToPage(page,placement);
    }else if(definition.type==='checkbox'){
      field=form.createCheckBox(name);field.addToPage(page,placement);
    }else{
      field=form.createDropdown(name);field.setOptions(definition.choices!);field.addToPage(page,placement);
    }
    if(definition.required)field.enableRequired();
    // The tooltip is the name that screen readers announce.
    field.acroField.dict.set(PDFName.of('TU'),PDFHexString.fromText(name));
    // addToPage offsets the box by border and rotation; restore the exact area.
    field.acroField.getWidgets()[0]!.setRectangle(rect);
    // Without a fixed size pdf-lib fills the whole box height with the text.
    if('check' in field)field.updateAppearances();
    else{field.setFontSize(Math.min(12,Math.floor(height*.65)));field.updateAppearances(font);}
    emit({stage:'processing',completed:index+1,total:fields.length,percent:Math.round((index+1)*85/fields.length),message:'Added field '+(index+1)+' of '+fields.length});
  });
  // Appearances of new fields are already written; existing ones stay untouched.
  const bytes=await doc.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
  emit({stage:'writing',completed:fields.length,total:fields.length,percent:100,message:'Form fields saved'});
  return {
    outputs:[{name:'form-with-fields.pdf',type:'application/pdf',buffer:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer}],
    info:{fieldsCreated:fields.length,pageCount:pages.length}
  };
}
