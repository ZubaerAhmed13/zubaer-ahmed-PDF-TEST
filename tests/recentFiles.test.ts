import {describe,expect,it} from 'vitest';
import {RecentFiles} from '../src/v2/recentFiles';
const file=(name:string,size=10)=>new File([new Uint8Array(size)],name,{type:'application/pdf',lastModified:1});
describe('session list of recent documents',()=>{
  it('lists the newest first and does not repeat the same document',()=>{const recents=new RecentFiles(),a=file('a.pdf');recents.add(a);recents.add(file('b.pdf'));recents.add(file('a.pdf'));expect(recents.list.map(item=>item.file.name)).toEqual(['a.pdf','b.pdf']);});
  it('keeps one entry for a result when it is renamed or shown again',()=>{const recents=new RecentFiles(),buffer=new ArrayBuffer(8);recents.addResult(buffer,'edited.pdf','application/pdf');recents.addResult(buffer,'final.pdf','application/pdf');expect(recents.list).toHaveLength(1);expect(recents.list[0]!.file.name).toBe('final.pdf');});
  it('limits how many created files stay in memory but always keeps the latest',()=>{const recents=new RecentFiles();for(let i=0;i<3;i++)recents.addResult(new ArrayBuffer(60*1024*1024),i+'.pdf','application/pdf');expect(recents.list.map(item=>item.file.name)).toEqual(['2.pdf','1.pdf']);for(let i=0;i<30;i++)recents.add(file('x'+i));expect(recents.list).toHaveLength(20);});
  it('forgets a removed source',()=>{const recents=new RecentFiles(),a=file('secret.pdf');recents.add(a);recents.remove(a);expect(recents.has(a)).toBe(false);});
});
