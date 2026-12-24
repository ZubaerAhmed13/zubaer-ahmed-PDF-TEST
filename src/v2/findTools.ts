import {tools} from '../tools/registry';
import type {V2Tool} from './catalog';

/** Everyday words, in English and German, that the tool names and descriptions do not contain. */
const everyday:Record<string,string>={
  compress:'compress smaller shrink reduce size filesize email attachment optimise optimize komprimieren verkleinern kleiner',
  merge:'merge combine join together one append zusammenfügen verbinden',
  split:'split separate divide cut teilen trennen',
  'remove-pages':'delete remove erase drop pages seiten löschen entfernen',
  'extract-pages':'extract save copy keep pages seiten extrahieren',
  organize:'organise organize reorder order rearrange sort move duplicate pages seiten ordnen sortieren',
  rotate:'rotate turn sideways upside orientation drehen',
  'edit-pdf':'edit change text write type replace correct typo highlight add image picture bearbeiten ändern',
  annotate:'comment note highlight mark annotate underline strikethrough draw pen stamp arrow markup kommentieren markieren',
  'sign-visual':'fill sign signature autograph initials checkmark tick cross date unterschreiben unterschrift signieren',
  forms:'form fill fillable fields checkbox dropdown create formular ausfüllen',
  watermark:'watermark stamp logo draft confidential wasserzeichen',
  'page-numbers':'number numbering page numbers footer seitenzahlen',
  crop:'crop trim margins cut zuschneiden',
  'redact-secure':'redact black out hide censor remove confidential private schwärzen',
  'repair-pdf':'repair fix broken damaged corrupt open reparieren',
  'protect-pdf':'protect password lock encrypt secure schützen passwort verschlüsseln',
  'unlock-pdf':'unlock remove password decrypt open entsperren passwort',
  'images-to-pdf':'create make new erstellen photo photos picture pictures image images jpg jpeg png camera scan receipt convert bilder foto',
  'pdf-to-images':'convert picture pictures image images jpg jpeg png export bilder',
  'extract-images':'pull save photos pictures images bilder extrahieren',
  ocr:'scan scanned scanner recognise recognize read searchable copy text texterkennung',
  compare:'compare difference differences changes versions vergleichen',
  'text-search':'find search copy extract text suchen',
  metadata:'information details properties author info',
  'metadata-edit':'properties title author metadata change remove eigenschaften',
  preview:'view read open reader show ansehen öffnen',
  workflow:'automate repeat steps several tools recipe',
  batch:'many multiple several files bulk mehrere',
  'office-pdf':'word docx doc excel xlsx xls powerpoint pptx ppt office odt ods odp rtf convert create document spreadsheet slides umwandeln',
  'office-to-pdf':'word docx excel xlsx powerpoint pptx office convert'
};
const words=(text:string)=>text.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
/** Names used before December 2026 still find the same tools. */
const formerNames:Record<string,string>={merge:'merge pdf','images-to-pdf':'images to pdf','pdf-to-images':'pdf to images',annotate:'annotate pdf','sign-visual':'visual signature','redact-secure':'permanent redaction'};
const nameWords=(tool:V2Tool)=>words(tool.name+' '+(formerNames[tool.id]??''));
const ignored=new Set('a an and can do document file files for from how i in into is it make me my of on or pdf pdfs please the this to want with you ein eine der die das und für mein meine'.split(' '));
const keywords=new Map(tools.map(tool=>[tool.id,words(tool.keywords.join(' '))]));

const wantsOffice=(query:string)=>words(query).some(word=>/^(word|docx?|excel|xlsx?|powerpoint|pptx?|office)$/.test(word));

const officeToPdf=(query:string)=>/(word|docx?|excel|xlsx?|powerpoint|pptx?|office)\W+(to|in|as|zu|nach|into)\W+(a\W+)?pdf/i.test(query);
const pdfToOffice=(query:string)=>/pdf\W+(to|in|as|zu|nach|into)\W+(a\W+)?(word|docx?|excel|xlsx?|powerpoint|pptx?|office)/i.test(query)||/export/i.test(query);
/** Ranks tools by how many typed words they match at the start of a word: names first, then everyday words, then descriptions. */
export function findTools(list:readonly V2Tool[],query:string):V2Tool[]{
  // Export PDF writes Word, Excel and PowerPoint files; the Office tool works in the other direction.
  if(wantsOffice(query)){const to=list.filter(tool=>tool.id==='office-pdf'||tool.id==='office-to-pdf'),from=list.filter(tool=>tool.id==='pdf-to-images');return officeToPdf(query)?to:pdfToOffice(query)?from:[...to,...from];}
  const typed=words(query),terms=typed.filter(word=>!ignored.has(word));
  if(!terms.length)return typed.length&&!typed.some(word=>word.startsWith('pdf'))?list.filter(tool=>typed.every(word=>nameWords(tool).some(item=>item.startsWith(word)))):[...list];
  const scored=list.map((tool,index)=>{
    const name=nameWords(tool),common=[...words(everyday[tool.id]??''),...(keywords.get(tool.id)??[]),tool.category],text=words(tool.description);
    const points=terms.map(term=>{const starts=(item:string)=>item.startsWith(term);return name.some(starts)?6:common.includes(term)?4:common.some(starts)?3:text.some(starts)?1:0;});
    return {tool,index,hits:points.filter(Boolean).length,score:points.reduce<number>((sum,value)=>sum+value,0)};
  }).filter(item=>item.hits>0);
  const best=Math.max(0,...scored.map(item=>item.hits));
  // A tool named after every typed word is what the person means; keyword matches are only a fallback.
  const named=scored.filter(item=>terms.every(term=>nameWords(item.tool).some(word=>word.startsWith(term))));
  return (named.length?named:scored.filter(item=>item.hits===best)).sort((a,b)=>b.score-a.score||a.index-b.index).map(item=>item.tool);
}
export const noToolMessage='No tool matches that. Try a word like merge, sign or smaller.';
