import {openLocalPdf} from '../pdf/pdfjsPolicy';

/** Why a file could not be used, in plain words, and the tool that helps. */
export interface FileTrouble{title:string;text:string;tool?:'unlock-pdf'|'repair-pdf';action?:string;file:File}
const typical=/PASSWORD|INVALID_PDF|PasswordException|InvalidPDFException|FormatError|MissingPDFException|UnknownErrorException/;
export const mayBeTheFile=(error:unknown):boolean=>error instanceof Error&&(typical.test(error.name)||/encrypted|password given|could not be parsed|not a valid pdf|invalid pdf structure|pdf file is empty|malformed|could not be (read|opened|searched)|root reference/i.test(error.message));

async function look(file:File):Promise<FileTrouble|null>{
  const name=`“${file.name}”`;
  if(!file.size)return{title:'This file is empty',text:`${name} has no content. The download or copy was probably interrupted. Please get the file again.`,file};
  const head=new TextDecoder('latin1').decode(await file.slice(0,1024).arrayBuffer());
  if(!head.includes('%PDF-')&&!/\d+\s+\d+\s+obj/.test(head))return{title:'This is not a PDF',text:`${name} ends in .pdf, but it contains something else. Please check where the file comes from.`,file};
  let open:ReturnType<typeof openLocalPdf>|undefined;
  try{
    open=openLocalPdf(await file.arrayBuffer());const doc=await open.promise;
    const limited=(await doc.getPermissions())!==null;await doc.destroy();
    return limited?{title:'Changes are locked',text:`${name} can be read without a password, but its owner has locked changes. With the owner’s password you can remove that lock.`,tool:'unlock-pdf',action:'Remove the lock',file}:null;
  }catch(error){
    void open?.destroy();if(error instanceof Error&&error.name==='PasswordException')return{title:'This PDF has a password',text:`${name} can only be used with its password. Unlock it first, then use this tool again.`,tool:'unlock-pdf',action:'Unlock this PDF',file};
    return{title:'This PDF is damaged',text:`${name} cannot be read correctly. DocFlow can try to rebuild it.`,tool:'repair-pdf',action:'Repair this PDF',file};
  }
}
/** Looks at the chosen files after a tool has failed. Returns nothing when the files are fine, or when this tool itself is the one that helps: then its own message says more. */
export async function findTrouble(files:readonly File[],tool:string):Promise<FileTrouble|null>{
  for(const file of files){if(file.type!=='application/pdf'&&!/\.pdf$/i.test(file.name))continue;const trouble=await look(file).catch(()=>null);if(trouble)return trouble.tool===tool?null:trouble;}
  return null;
}
/** A notice above the bottom bar that stays until it is closed or another page opens. */
export function showTrouble(host:HTMLElement,trouble:FileTrouble,run:(tool:string,file:File)=>void):void{
  host.querySelector('[data-trouble]')?.remove();
  const box=document.createElement('section'),title=document.createElement('b'),text=document.createElement('p'),buttons=document.createElement('div');box.className='df2-trouble';box.dataset.trouble='';box.setAttribute('role','alert');title.textContent=trouble.title;text.textContent=trouble.text;buttons.className='df2-trouble-actions';
  if(trouble.tool&&trouble.action){const {tool,file}=trouble,go=document.createElement('button');go.type='button';go.className='df2-btn df2-btn-main';go.dataset.troubleAction=tool;go.textContent=trouble.action;go.addEventListener('click',()=>{box.remove();run(tool,file);});buttons.append(go);}
  const close=document.createElement('button');close.type='button';close.className='df2-btn df2-btn-outline';close.textContent='Close';close.addEventListener('click',()=>box.remove());buttons.append(close);box.append(title,text,buttons);host.append(box);
}
