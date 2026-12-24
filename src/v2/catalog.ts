import { tools, toolCategories } from '../tools/registry';
import type { WorkerOperation } from '../pdf/types';
import {serverProcessingAvailable} from './serverProcessing';
import {officeAccept} from '../pdf/officeFormats';
import {pictureAccept} from '../pdf/pictures';

export type V2Tool = {
  id: string; name: string; category: string; description: string; icon: string;
  action: string; multiple: boolean; accepts: string; operation: WorkerOperation | null;
  readiness: 'active' | 'rebuilding'; featured: boolean;
};
const nativeOperations: Partial<Record<string, WorkerOperation>> = {
  merge: 'merge', split: 'split', organize: 'organize', compress: 'optimize', 'edit-pdf': 'direct-edit', 'remove-pages': 'remove-pages',
  'extract-pages':'extract-pages', rotate:'rotate', 'page-numbers':'page-numbers',
  watermark:'watermark', crop:'crop', 'metadata-edit':'metadata-edit',
  annotate:'direct-edit', metadata:'metadata', 'images-to-pdf':'images-to-pdf',
  forms:'forms-fill','sign-visual':'direct-edit'
};
const symbols: Record<string,string> = {
  merge:'⇄', split:'⌁', 'remove-pages':'−', 'extract-pages':'▤',
  organize:'▦', rotate:'↻', compress:'⇩', 'edit-pdf':'✎',
  'page-numbers':'№',watermark:'◇',crop:'⌗',annotate:'✎',
  'images-to-pdf':'▧', 'pdf-to-images':'▣', forms:'☑',ocr:'◈',
  metadata:'ⓘ','metadata-edit':'⌘',compare:'◫'
};
const preferred: Record<string,string> = {
  organize:'Organize pages','images-to-pdf':'Create PDF','pdf-to-images':'Export PDF',merge:'Combine files',split:'Split PDF', 'remove-pages':'Remove pages',
  'extract-pages':'Extract pages',rotate:'Rotate PDF',
  'page-numbers':'Page numbers',watermark:'Watermark',compress:'Compress PDF',
  forms:'PDF forms',annotate:'Comment','sign-visual':'Fill & Sign','redact-secure':'Redact PDF'
};
/** The main button says what the person gets. */
const actions:Record<string,string>={
  merge:'Combine files',split:'Split PDF',organize:'Save pages','remove-pages':'Remove pages','extract-pages':'Extract pages',rotate:'Rotate pages',crop:'Crop PDF',
  compress:'Compress PDF','edit-pdf':'Save edited PDF',annotate:'Save comments','page-numbers':'Add page numbers',watermark:'Add watermark','metadata-edit':'Save properties',
  'sign-visual':'Create signed copy',forms:'Save filled PDF','redact-secure':'Apply redactions','images-to-pdf':'Create PDF','pdf-to-images':'Export PDF','extract-images':'Extract images',
  ocr:'Recognise text',compare:'Compare PDFs','text-search':'Find and extract text',preview:'Download original',metadata:'Show information',
  'protect-pdf':'Protect PDF','unlock-pdf':'Unlock PDF','repair-pdf':'Repair PDF',workflow:'Run workflow',batch:'Run batch'
};
const descriptions:Record<string,string>={
  compress:'Make a PDF smaller by compressing its photos and scans. Text and drawings stay sharp.',
  annotate:'Highlight, underline or strike out text, draw, add notes, shapes and stamps. Other PDF apps can read the comments.',
  'sign-visual':'Fill in a paper-style form with text, checkmarks and the date, and sign it with your drawn, typed or photographed signature.',
  organize:'Reorder, rotate, duplicate or delete pages, and undo changes before saving a new PDF.',
  merge:'Combine PDFs, pictures and Word, Excel or PowerPoint files into one PDF, in the order you choose.',
  watermark:'Add text or a PNG or JPEG logo to PDF pages with size, position and opacity controls.',
  'images-to-pdf':'Turn photos (also HEIC from iPhones), scans, and Word, Excel or PowerPoint files into a PDF. Everything stays on this device.',
  'pdf-to-images':'Turn a PDF into an editable Word, Excel or PowerPoint file, or export pages as images or text. Everything stays on this device.',
  'extract-images':'Save the pictures that are inside a PDF, one by one or together in a ZIP file.',
  forms:'Fill in a form, or turn a printed form into one that people can fill in: DocFlow finds the lines and boxes for you.',
  'redact-secure':'Remove private text, pictures and drawings from a PDF for good. The rest stays sharp and selectable.',
  preview:'Read PDF pages, select text, navigate with thumbnails or a page number, and download your unchanged original.',
  'edit-pdf':'Change the text and pictures of a PDF, or add text, shapes, highlights and notes. Your original stays as it is.',
  split:'Take out page ranges or single pages, or cut a long PDF into parts.',
  'remove-pages':'Delete the pages you do not need. All other pages stay exactly as they are.',
  'extract-pages':'Save some pages of a PDF as a new PDF, in the same quality.',
  rotate:'Turn all pages, or only some of them, and save them that way.',
  crop:'Cut the edges of the pages. Cropping hides the edges, it does not delete what is there: use Redact for private content.',
  'page-numbers':'Put page numbers on all pages or some of them, where you want them.',
  'metadata-edit':'Change or remove the title, author, subject and keywords that are stored in a PDF.',
  metadata:'See the title, author, dates, program and page count that are stored in a PDF.',
  'text-search':'Find words in a PDF, and save all of its text as a file. Use OCR first for scans.',
  compare:'See what changed between two versions of a PDF: new, deleted and changed words, and moved pages.',
  'protect-pdf':'Lock a PDF with a password. It is encrypted on this device, and the password is not saved.',
  'unlock-pdf':'Remove the password from a PDF. You need to know the password.',
  'repair-pdf':'Rebuild a damaged PDF that does not open. Content that is missing from the file cannot be brought back.',
  workflow:'Put several steps in a row, save them, and run them on up to 20 PDFs.',
  batch:'Do the same step with up to 20 PDFs at once and save them one by one or as a ZIP file.',
  ocr:'Make scans and photos of text searchable, in 38 languages. The page keeps its look, and you also get the text as a file.'
};
export const groups = [
  {id:'all',label:'All tools'}, ...toolCategories.map(c=>({id:c.id,label:c.label}))
];
/** The five main jobs come first in the header, on the home page, in the catalogue and in search. */
export const mainTools=['organize','images-to-pdf','edit-pdf','pdf-to-images','merge'];
/** These tools need the original PDF bytes. All others convert an Office file first. */
export const takesOffice=(id:string):boolean=>!['unlock-pdf','repair-pdf','workflow','batch','office-to-pdf','images-to-pdf','office-pdf'].includes(id);
const rank=(id:string)=>{const at=mainTools.indexOf(id);return at<0?mainTools.length:at;};
export const v2Tools: V2Tool[] = [...tools].sort((a,b)=>rank(a.id)-rank(b.id)).map(t=>({
  id:t.id, name:preferred[t.id] ?? t.name, category:t.category,
  description:descriptions[t.id]??t.description, icon:symbols[t.id]??t.icon, action:actions[t.id]??'Create file',
  multiple:t.multipleFiles, accepts:t.id==='images-to-pdf'?pictureAccept+','+officeAccept:takesOffice(t.id)?'.pdf,application/pdf,'+officeAccept+','+pictureAccept:'.pdf,application/pdf',
  operation:nativeOperations[t.id]??null,
  readiness:nativeOperations[t.id] || ['ocr','workflow','batch','redact-secure','preview','pdf-to-images','extract-images','text-search','compare','protect-pdf','unlock-pdf','repair-pdf'].includes(t.id) ? 'active':'rebuilding',
  featured:mainTools.includes(t.id)
}));
v2Tools.splice(mainTools.length,0,{id:'office-pdf',name:'Word, Excel & PowerPoint to PDF',category:'convert',description:'Turn Word, Excel, PowerPoint and OpenDocument files into PDFs on this device. Bookmarks, links and page layout are kept.',icon:'▤',action:'Create PDF',multiple:true,accepts:officeAccept+','+pictureAccept,operation:null,readiness:'active',featured:false});
if(serverProcessingAvailable())v2Tools.push({id:'office-to-pdf',name:'Office to PDF',category:'convert',description:'Convert DOCX, PowerPoint or Excel files in a temporary server worker. Sign-in and explicit upload consent required.',icon:'▤',action:'Convert to PDF',multiple:false,accepts:'.docx,.pptx,.xlsx',operation:null,readiness:'active',featured:false});
export const activeTools=v2Tools.filter(t=>t.readiness==='active');
export const getTool=(id:string): V2Tool|undefined=>v2Tools.find(t=>t.id===id);
export const categoryLabel=(id:string):string=>groups.find(g=>g.id===id)?.label??'Tools';
