export type RecentFile={id:number;file:File;at:Date;result:boolean;/** Small first-page picture, kept in memory with the entry. */thumb?:string};
const MAX_ITEMS=20,MAX_RESULT_BYTES=120*1024*1024;
/**
 * Documents opened or created in this tab. They stay in memory only: nothing is written to
 * browser storage, and closing the tab forgets them.
 */
export class RecentFiles{
  private items:RecentFile[]=[];
  private results=new WeakMap<ArrayBuffer,RecentFile>();
  private next=1;
  get list():readonly RecentFile[]{return this.items;}
  find(id:number):RecentFile|undefined{return this.items.find(item=>item.id===id);}
  has(file:File):boolean{return this.items.some(item=>item.file===file);}
  add(file:File,result=false):RecentFile{
    const known=this.items.find(item=>item.file===file||(!result&&!item.result&&item.file.name===file.name&&item.file.size===file.size&&item.file.lastModified===file.lastModified));
    const item:RecentFile=known?{...known,file,at:new Date()}:{id:this.next++,file,at:new Date(),result};
    this.items=[item,...this.items.filter(other=>other!==known)].slice(0,MAX_ITEMS);
    let kept=0;this.items=this.items.filter((entry,index)=>{if(!entry.result)return true;kept+=entry.file.size;return index===0||kept<=MAX_RESULT_BYTES;});
    return item;
  }
  addResult(buffer:ArrayBuffer,name:string,type:string):RecentFile{
    const known=this.results.get(buffer),current=known&&this.find(known.id);
    if(current&&current.file.name===name)return current;
    const file=new File([buffer],name,{type});
    if(current){current.file=file;return current;}
    const item=this.add(file,true);this.results.set(buffer,item);return item;
  }
  remove(file:File):void{this.items=this.items.filter(item=>item.file!==file);}
  removeId(id:number):void{this.items=this.items.filter(item=>item.id!==id);}
  clear():void{this.items=[];}
}
