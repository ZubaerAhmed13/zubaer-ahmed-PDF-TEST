import {expect,it} from 'vitest';
import {plainLetters,searchable} from '../src/v2/viewerTools';
const run=(text:string,end=false)=>({text,end});
it('finds words across runs, accents, case and line endings',()=>{
  expect(plainLetters('Größe ÉTÉ')).toBe('große ete');
  const text=(...runs:ReturnType<typeof run>[])=>searchable(runs).text;
  expect(text(run('Hel'),run('lo '),run(' World'))).toBe('hello world');
  expect(text(run('first line',true),run('second'))).toBe('first line second');
  expect(text(run('insu-',true),run('lation'))).toBe('insulation');
  // A real hyphen before a capital letter or number stays.
  expect(text(run('Baden-',true),run('Baden'))).toBe('baden- baden');
  const {text:joined,from}=searchable([run('ab',true),run('cd')]);expect(joined.length).toBe(from.length);expect(from[joined.indexOf('d')]).toEqual([1,1]);
});
