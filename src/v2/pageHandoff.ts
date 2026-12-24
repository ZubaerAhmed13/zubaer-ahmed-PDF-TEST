/** Files and settings from a page about a tool. They stay in this browser and are deleted as soon as they are read. */
const store='docflow-page-handoff';
export interface PageHandoff{tool:string;options:Record<string,string|boolean>;files:File[];lost:boolean}
/** Files that never arrived, for example because the tab was closed in that second, do not stay in the browser. */
async function clearOld():Promise<void>{
  if(!await caches.has(store))return;const cache=await caches.open(store),first=(await cache.keys())[0],at=first?Number((await cache.match(first))?.headers.get('x-docflow-at')):0;
  if(!(Date.now()-at<120_000))await caches.delete(store);
}
export async function takePageHandoff():Promise<PageHandoff|null>{
  try{
    const text=sessionStorage.getItem(store);if(!text){await clearOld();return null;}sessionStorage.removeItem(store);
    const note=JSON.parse(text) as {tool:string;options:Record<string,string|boolean>;at:number;names:{name:string;type:string}[];lost?:boolean};if(typeof note.tool!=='string'||Date.now()-note.at>120_000){await caches.delete(store);return null;}
    const files:File[]=[];
    if(note.names.length){const cache=await caches.open(store);for(const [index,{name,type}] of note.names.entries()){const found=await cache.match(new URL('page-handoff/'+index,document.baseURI).href);if(found)files.push(new File([await found.blob()],name,{type}));}await caches.delete(store);}
    return {tool:note.tool,options:note.options,files,lost:note.lost===true||files.length<note.names.length};
  }catch{return null;}
}
