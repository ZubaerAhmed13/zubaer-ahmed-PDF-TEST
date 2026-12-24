/** The properties of a PDF as a readable list, in the order in which people look for them. */
const esc=(value:string)=>value.replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[char]!);
const size=(bytes:number)=>bytes<1024?bytes+' bytes':bytes<1048576?(bytes/1024).toFixed(1)+' KB':(bytes/1048576).toFixed(1)+' MB';
const date=(value:string)=>{const time=new Date(value);return value&&!Number.isNaN(time.getTime())?new Intl.DateTimeFormat(undefined,{dateStyle:'long',timeStyle:'short'}).format(time):'';};
export function documentProperties(name:string,info:Record<string,unknown>):string{
  const text=(key:string)=>typeof info[key]==='string'?String(info[key]).trim():'',list=(key:string)=>text(key).split('\n').filter(Boolean);
  const rows:[string,string|string[]][]=[['File',name],['Title',text('title')],['Author',text('author')],['Subject',text('subject')],['Keywords',text('keywords')],['Created',date(text('creationDate'))],['Changed',date(text('modificationDate'))],['Made with',text('creator')],['PDF written by',text('producer')],
    ['PDF version',text('version')],['File size',typeof info.fileSize==='number'?size(info.fileSize):''],['Pages',String(info.pageCount??'')],['Page size',list('pageSizes')],['Fonts',list('fonts')]];
  return `<dl class="df2-properties">${rows.map(([label,value])=>`<div><dt>${label}</dt><dd${value.length?'':' data-empty'}>${Array.isArray(value)?value.map(esc).join('<br>')||'None':esc(value)||'Not given'}</dd></div>`).join('')}</dl>`;
}
