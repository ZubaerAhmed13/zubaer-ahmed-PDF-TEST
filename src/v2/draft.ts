import {EditHistory} from '../pdf/editModel';

/** Unapplied changes to a paragraph of the document. */
export interface SourceValues { text:string;font:'original'|'similar';size:number;color:string;align:'left'|'center'|'right'|'justify';push:boolean }
/** Session state outlives disposable editor/organiser DOM. Never store passwords. */
export interface EditorDraft { history: EditHistory; initialized: boolean; selected: string | null; native: {enabled:boolean;selected:string|null;pending:Record<string,SourceValues>}; }
export const createEditorDraft=():EditorDraft=>({history:new EditHistory(),initialized:false,selected:null,native:{enabled:false,selected:null,pending:{}}});
/** One output page: which source page it shows and how many quarter turns were added. Page 0 is blank; `file` counts inserted PDFs from 1. */
export interface OrganizerPage { page:number; turns:number; file?:number; }
export interface OrganizerDraft { order:OrganizerPage[]; history:OrganizerPage[][]; future:OrganizerPage[][]; inserted:File[]; }
export const createOrganizerDraft=():OrganizerDraft=>({order:[],history:[],future:[],inserted:[]});
export function safeOptionValues(form:HTMLFormElement):Record<string,string|boolean>{
  const values:Record<string,string|boolean>={};
  for(const el of form.elements){
    if(!(el instanceof HTMLInputElement||el instanceof HTMLSelectElement||el instanceof HTMLTextAreaElement)||!el.name||el.hasAttribute('data-private-option'))continue;
    if(el instanceof HTMLInputElement&&['password','file'].includes(el.type))continue;
    values[el.name]=el instanceof HTMLInputElement&&el.type==='checkbox'?el.checked:el.value;
  }
  return values;
}
export function restoreOptions(form:HTMLFormElement,values:Record<string,string|boolean>):void{
  for(const el of form.elements){
    if(!(el instanceof HTMLInputElement||el instanceof HTMLSelectElement||el instanceof HTMLTextAreaElement))continue;
    if(el.hasAttribute('data-private-option'))continue;
    const value=values[el.name];if(value===undefined)continue;
    if(el instanceof HTMLInputElement&&['password','file'].includes(el.type))continue;
    if(el instanceof HTMLInputElement&&el.type==='checkbox')el.checked=value===true;
    else el.value=String(value);
  }
}
