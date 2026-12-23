import {describe,expect,it} from 'vitest';
import {v2Tools} from '../src/v2/catalog';
import {findTools,noToolMessage} from '../src/v2/findTools';

const ids=(query:string)=>findTools(v2Tools,query).map(tool=>tool.id);
describe('plain-language tool search',()=>{
  it.each([
    ['make pdf smaller','compress'],['reduce size','compress'],['compress','compress'],['fillable','forms'],['black out','redact-secure'],['sign','sign-visual'],['how to combine two files','merge'],
    ['delete a page','remove-pages'],['photo','images-to-pdf'],['fix broken pdf','repair-pdf'],['turn sideways','rotate'],['change text','edit-pdf'],['scanned','ocr'],['unterschreiben','sign-visual'],['verkleinern','compress'],['MERGE','merge']
  ])('finds the right tool first for "%s"',(query,expected)=>expect(ids(query)[0]).toBe(expected));
  it('shows only the named tool when a tool name matches',()=>{expect(ids('rotate')).toEqual(['rotate']);expect(ids('merge')).toEqual(['merge']);});
  it('offers both password tools while the word is still being typed',()=>expect(ids('passw')).toEqual(expect.arrayContaining(['protect-pdf','unlock-pdf'])));
  it('shows every tool for an empty or generic search and nothing for nonsense',()=>{
    expect(ids('')).toHaveLength(v2Tools.length);expect(ids('pdf')).toHaveLength(v2Tools.length);expect(ids('zzzz')).toEqual([]);
  });
  it('says plainly that Office conversion is unavailable instead of matching password tools',()=>{
    expect(ids('word')).toEqual(['pdf-to-images']);expect(ids('pdf to excel')).toEqual(['pdf-to-images']);expect(ids('word to pdf')).toEqual([]);expect(noToolMessage('word')).toContain('not available yet');expect(noToolMessage('zzzz')).toContain('No tool matches');
  });
  it('gives every tool a specific main action',()=>expect(v2Tools.filter(tool=>tool.action==='Create file'||tool.action.startsWith('Run ')&&!['workflow','batch'].includes(tool.id))).toEqual([]));
});
