/** Files and settings from a page about a tool. They stay in this browser and are deleted as soon as they are read. */
const store='docflow-page-handoff';
export interface PageHandoff{tool:string;options:Record<string,string|boolean>;files:File[];lost:boolean}
interface Kept{name:string;type:string;at:number;bytes:ArrayBuffer}
const remove=():Promise<void>=>new Promise(resolve=>{const request=indexedDB.deleteDatabase(store);request.onsuccess=request.onerror=request.onblocked=()=>resolve();});
const read=():Promise<Kept[]>=>new Promise((resolve,reject)=>{
  const opening=indexedDB.open(store,1);opening.onupgradeneeded=()=>{opening.result.createObjectStore('files');};opening.onerror=()=>reject(opening.error);
  opening.onsuccess=()=>{const base=opening.result,request=base.transaction('files').objectStore('files').getAll() as IDBRequest<Kept[]>;request.onsuccess=()=>{base.close();resolve(request.result);};request.onerror=()=>{base.close();reject(request.error);};};
});
/** Files that never arrived, for example because the tab was closed in that second, do not stay in the browser. */
async function clearOld():Promise<void>{
  if(!(await indexedDB.databases?.())?.some(item=>item.name===store))return;
  const kept=await read();if(!kept.length||Date.now()-kept[0]!.at>120_000)await remove();
}
export async function takePageHandoff():Promise<PageHandoff|null>{
  try{
    const text=sessionStorage.getItem(store);if(!text){await clearOld();return null;}sessionStorage.removeItem(store);
    const note=JSON.parse(text) as {tool:string;options:Record<string,string|boolean>;at:number;count:number};if(typeof note.tool!=='string'||Date.now()-note.at>120_000){await remove();return null;}
    if(!note.count)return {tool:note.tool,options:note.options,files:[],lost:false};
    let files:File[]=[];try{files=(await read()).map(item=>new File([item.bytes],item.name,{type:item.type}));}catch(error){console.warn('The files could not be passed on.',String(error));}
    await remove();return {tool:note.tool,options:note.options,files,lost:files.length<note.count};
  }catch{return null;}
}
