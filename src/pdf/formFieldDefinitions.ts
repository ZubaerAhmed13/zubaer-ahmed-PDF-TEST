import {PdfOperationError} from './errors';

export type NewFieldType='text'|'checkbox'|'dropdown'|'radio'|'list'|'date'|'signature';
export const newFieldTypes:readonly NewFieldType[]=['text','checkbox','radio','dropdown','list','date','signature'];
/** Geometry is a percentage of the page as displayed, after CropBox and /Rotate. */
export interface NewFormField{
  type:NewFieldType;name:string;page:number;
  left:number;top:number;width:number;height:number;
  required:boolean;multiline?:boolean;choices?:string[];
  /** Radio buttons with the same name belong together; each one has its own answer. */
  choice?:string;
}
export const MAX_NEW_FIELDS=300;
const invalid=(message:string)=>new PdfOperationError('INVALID_FORM_VALUES',message);

export function validateNewFields(input:unknown,pageCount?:number):NewFormField[]{
  if(!Array.isArray(input)||!input.length)throw invalid('Add at least one form field first.');
  if(input.length>MAX_NEW_FIELDS)throw invalid('Add up to '+MAX_NEW_FIELDS+' form fields per run.');
  const names=new Map<string,Set<string>|null>();
  return input.map((value:unknown,index):NewFormField=>{
    if(!value||typeof value!=='object'||Array.isArray(value))throw invalid('Field '+(index+1)+' is not a valid field definition.');
    const field=value as Partial<NewFormField>;
    if(!field.type||!newFieldTypes.includes(field.type))throw invalid('Field '+(index+1)+' has an unsupported type.');
    const name=typeof field.name==='string'?field.name.trim():'';
    // A dot separates parent and child names in AcroForm.
    if(!name||name.length>80||/[.\p{Cc}]/u.test(name))throw invalid('Field '+(index+1)+' needs a name of 1–80 characters without dots.');
    const answers=names.get(name),choice=typeof field.choice==='string'?field.choice.trim():'';
    if(names.has(name)&&!(field.type==='radio'&&answers))throw invalid('Field names must be unique. "'+name+'" is used more than once.');
    if(field.type==='radio'){
      if(!choice||choice.length>60||/\p{Cc}/u.test(choice))throw invalid('Each radio button of "'+name+'" needs an answer of 1–60 characters.');
      if(answers?.has(choice))throw invalid('"'+name+'" has the answer "'+choice+'" more than once.');
      names.set(name,(answers??new Set<string>()).add(choice));
    }else names.set(name,null);
    const {page,left,top,width,height}=field;
    if(typeof page!=='number'||!Number.isInteger(page)||page<1||(pageCount!==undefined&&page>pageCount))throw invalid('"'+name+'" is on a page that does not exist.');
    if(![left,top,width,height].every(part=>typeof part==='number'&&Number.isFinite(part)))throw invalid('"'+name+'" needs a position and size.');
    // One decimal of percentage rounding must not reject a field flush with an edge.
    if(left!<0||top!<0||width!<=0||height!<=0||left!+width!>100.0001||top!+height!>100.0001)throw invalid('"'+name+'" must fit entirely on its page.');
    let choices:string[]|undefined;
    if(field.type==='dropdown'||field.type==='list'){
      choices=Array.isArray(field.choices)?field.choices.map(choice=>typeof choice==='string'?choice.trim():''):[];
      if(!choices.length||choices.length>25||choices.some(choice=>!choice||choice.length>60))throw invalid('"'+name+'" needs 1–25 choices of up to 60 characters.');
      if(new Set(choices).size!==choices.length)throw invalid('"'+name+'" has the same choice more than once.');
    }
    return {type:field.type,name,page,left:left!,top:top!,width:width!,height:height!,required:field.required===true,
      ...(field.type==='text'&&field.multiline===true?{multiline:true}:{}),...(choices?{choices}:{}),...(field.type==='radio'?{choice}:{})};
  });
}

export interface PageBox{x:number;y:number;width:number;height:number}
/** Maps a displayed percentage rectangle back to unrotated PDF user space. */
export function displayedRectToPdf(box:PageBox,rotation:number,field:Pick<NewFormField,'left'|'top'|'width'|'height'>):PageBox{
  const turn=((rotation%360)+360)%360,sideways=turn===90||turn===270;
  const pageWidth=sideways?box.height:box.width,pageHeight=sideways?box.width:box.height;
  const u=pageWidth*field.left/100,v=pageHeight*field.top/100,w=pageWidth*field.width/100,h=pageHeight*field.height/100;
  if(turn===90)return {x:box.x+v,y:box.y+u,width:h,height:w};
  if(turn===180)return {x:box.x+box.width-u-w,y:box.y+v,width:w,height:h};
  if(turn===270)return {x:box.x+box.width-v-h,y:box.y+box.height-u-w,width:h,height:w};
  return {x:box.x+u,y:box.y+box.height-v-h,width:w,height:h};
}
