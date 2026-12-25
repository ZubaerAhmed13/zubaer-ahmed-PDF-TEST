import { runWorkerOperation } from '../pdf/workerClient';
import type { OperationResult, OutputFile, WorkerOperation } from '../pdf/types';
import { createPreview, pdfToImages, type PreviewController } from '../pdf/render';
import { activeTools, getTool,takesOffice, groups, mainTools, v2Tools, type V2Tool } from './catalog';
import {isOffice,isPicture,officeAccept} from '../pdf/officeFormats';
import {isAnyPicture,isRarePicture,pictureAccept,pictureNames,readablePictures} from '../pdf/pictures';
import {icon,toolIcon} from './icons';
import { mountPageOrganizer, type PageOrganizer } from './pageOrganizer';
import { V2ImagePreview } from './imagePreview';
import { mountPdfThumbnailRail, type ThumbnailRail } from './thumbnailRail';
import { V2PageEditor } from './pageEditor';
import {V2CommentPanel} from './commentPanel';
import {guideFor,guideLinks} from './guides';
import {documentProperties} from './documentProperties';
import { extractAndSearchText } from '../pdf/textExtraction';
import { comparePdfs } from '../pdf/pdfComparison';
import { runQpdfOperation } from '../pdf/qpdfWorkerClient';
import { verifyRepairedPdf } from '../pdf/repairVerification';
import {findTrouble,mayBeTheFile,showTrouble} from './fileTrouble';
import { mountReview, type ReviewData } from './reviewResults';
import {createEditorDraft,createOrganizerDraft,safeOptionValues,restoreOptions} from './draft';
import {mountToolSearch} from './toolSearch';
import {compressionPresets,compressionSettings,compressionSummary} from './compression';
import type {NativeEditPlan} from '../pdf/nativeModel';
import type {RunningOperation} from '../pdf/workerClient';
import {validateInputBudget} from '../pdf/resourceBudget';
import {extractEmbeddedImages} from '../pdf/embeddedImages';
import {V2Reader} from './reader';
import {V2Redaction,createRedactionDraft} from './redaction';
import type {NewFormField} from '../pdf/formFieldDefinitions';
import type {RedactionRect} from '../pdf/secureRasterRedaction';
import {redactPdf,REDACTION_MAX_BYTES,REDACTION_MAX_PAGES} from '../pdf/secureRasterRedaction';
import {mountSignaturePad} from '../app/signaturePad';
import {pageWords} from './pageWords';
import {stampWords} from './editorMarks';
import {pictureSignature,typedSignature} from './signature';
import {V2PipelineEditor,createPipelineDraft} from './pipelineEditor';
import {createPipeline,runPipeline,validatePipelineFiles,pipelineSummary,type PipelineReport} from './pipeline';
import {mountPipelineReport} from './pipelineReview';
import {V2FormFiller,createFormDraft} from './forms';
import {V2FormBuilder} from './formBuilder';
import {findTools,noToolMessage} from './findTools';
import {scanOptions} from '../pdf/scanProcessing';
import {V2ServerProcessing,serverProcessingAvailable} from './serverProcessing';
import {likelyLanguage,ocrLanguages} from '../pdf/ocrLanguages';
import {prepareServerInput,serverSettings} from './serverTools';
import {configureWorkProtection} from '../app/workProtection';
import {openOfflineDialog} from './offlineDialog';
import {WorkspaceHistory,type RevisionDirection} from './workspaceHistory';
import {getFavorites,isFavorite,replaceFavorites,subscribeFavorites,toggleFavorite} from '../app/favoriteStore';
import {sanitizeCloudTools} from '../app/cloudSync';
import {openPreferencesDialog} from './preferencesDialog';
import {mountScanReview,type PhotoCorrections} from '../tools/scanReview';
import {parseRequiredPageSelection,parseSplitRanges} from '../pdf/pageRanges';
import {outputFilename,safeResultFilenames} from '../app/outputFilename';
import {addFileSharing} from '../app/fileShare';
import {mountExportPdfReview} from './pdfReview';
import {RecentFiles} from './recentFiles';
import {fileSize,isEditor,mountObjectControls,opensSettings,phoneBar,phoneHome,phoneLayout,phoneTab,phoneTitle,recentRows,savesFromTop,tabsMarkup,viewerButtons,workBarActions,workToolbar} from './phoneApp';
import {askChanges,desktopHome,DESKTOP_QUERY,documentTabs,dragToolbar,infoPanel,isDesktop,openKeys,quickToolbar,readPanel,setRecentGrid,setToolPanel,sideBar,toolList,toolPanelOpen,writePanel,type SidePanel} from './desktopShell';
import {askPage,clearToast,isPhone,openSheet,PHONE_QUERY,pickFiles,toast,type SheetItem} from './phoneSheet';
import type {OfficeFormat} from '../pdf/officeExport';
import {ViewerTools,type TextMark} from './viewerTools';
import {PhonePages,mountPinch} from './phonePages';
import {mountTouchReorder} from './touchReorder';
import type {OrganizerAction} from './pageOrganizer';
import type {EditObject} from '../pdf/editModel';

const esc=(value:string):string=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const bytes=(value:number):string=>value<1024?value+' B':value<1048576?(value/1024).toFixed(1)+' KB':(value/1048576).toFixed(1)+' MB';
const base='#/tools/';
const recentToolsKey='docflow.recent-tools.v1';
const preferenceToolIds=new Set(activeTools.map(tool=>tool.id));
function readRecentTools():string[] {
  try {
    const recentTools:unknown=JSON.parse(localStorage.getItem(recentToolsKey)??'[]');
    return sanitizeCloudTools({recent_tools:recentTools},preferenceToolIds).recent_tools;
  } catch { return []; }
}
type Stage='upload'|'work'|'result';
type Route={id:string|null;stage:Stage};
type ResultHandoff={result:OperationResult;toolId:string;file:File};
type WorkspaceRevision={id:string;stage:'work'|'result';size:number;state:{
  files:File[];result:OperationResult|null;review:ReviewData|null;
  optionValues:Record<string,string|boolean>;
  editorDraft:ReturnType<typeof createEditorDraft>;organizerDraft:ReturnType<typeof createOrganizerDraft>;
  redactionDraft:ReturnType<typeof createRedactionDraft>;formDraft:ReturnType<typeof createFormDraft>;
  signatureInk:string;watermarkImage:File|null;photoCorrections:PhotoCorrections;
  pipelineDraft:ReturnType<typeof createPipelineDraft>;pipelineKind:string|null;pipelineReport:PipelineReport|null;
  selected:Set<number>;currentPage:number;activeFile:number;zoom:number;fitMode:'width'|'page';
}};
/** An open document. While another one is in front, its whole workspace waits here, with unsaved changes. */
type Tab={id:number;name:string;tool:string;dirty:boolean;parked:WorkspaceRevision|null;revisions:WorkspaceHistory<WorkspaceRevision>};
type WorkspaceTransition={kind:'tab';tab:Tab}|{kind:'open';toolId:string;files:File[]}|{kind:'handoff';handoff:ResultHandoff}|{kind:'revision';direction:RevisionDirection;revision:WorkspaceRevision};
const clearsHistory=(id:string):boolean=>id==='redact-secure'||id==='protect-pdf';
const visualPageTools=new Set(['split','remove-pages','extract-pages']);
const route=():Route=>{
  const match=location.hash.match(/^#\/tools\/([a-z0-9-]+)(?:\/(work|result))?$/);
  return match?{id:match[1]??null,stage:(match[2]??'upload') as Stage}:{id:null,stage:'upload'};
};
const field=(name:string,title:string,value:string,kind:'text'|'number'|'textarea'='text')=>kind==='textarea'
  ?`<label class="df2-control"><span>${title}</span><textarea name="${name}" rows="3">${esc(value)}</textarea></label>`
  :`<label class="df2-control"><span>${title}</span><input type="${kind}" name="${name}" value="${esc(value)}"></label>`;
const select=(name:string,title:string,values:[string,string][])=>`<label class="df2-control"><span>${title}</span><select name="${name}">${values.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label>`;
function toolOptions(id:string):string{
  switch(id){
    case 'ocr':return (serverProcessingAvailable()?select('processingMode','Processing location',[['device','On this device'],['server','Temporary server processing']]):'')+select('language','Language of the text',languageChoices())+select('language2','Second language (optional)',[['','None'],...languageChoices()])+`<fieldset data-ocr-local data-processing-local class="df2-ocr-local"><legend>On-device recognition</legend>`+field('pages','Pages (blank means all)','')+`<label class="df2-check"><input name="skipExistingText" type="checkbox" checked> Skip pages with existing selectable text</label><details><summary>Recognition preview and corrections</summary>${select('rotation','Recognition rotation',[['0','No rotation'],['90','90° clockwise'],['180','180°'],['270','270° clockwise']])}${field('deskew','Deskew angle (−15° to 15°)','0','number')}${select('cleanup','Recognition cleanup',[['original','Original appearance'],['grayscale','Grayscale'],['contrast','Higher contrast'],['binary','Black and white']])}${field('previewPage','Preview page','1','number')}<button type="button" class="df2-btn df2-btn-outline" data-ocr-preview>Review recognition preview</button><p data-ocr-preview-status role="status" aria-live="polite"></p><div data-ocr-preview-pair></div></details><p class="df2-organize-warning">The text is read on this device, nothing is uploaded. Up to 150 MB and 1,000 pages at a time. The scan keeps its look; the corrections above only help the reading. Mistakes can happen, so check important names and numbers. Digital signatures in the file become invalid.</p></fieldset><div data-ocr-server data-processing-server hidden></div>`;
    case 'office-pdf':return '<div data-office-several>'+select('output','Several files',[['one','One PDF in this order'],['each','A separate PDF for each file']])+'</div><div data-office-sheets>'+select('fit','Excel sheets',[['file','Pages as set in the file'],['width','All columns on one page'],['page','Every sheet on one page']])+'</div><div data-office-word>'+select('changes','Tracked changes in Word',[['show','Show the changes'],['final','Show the final text']])+'</div>'
      +'<label class="df2-check"><input type="checkbox" name="comments"> Keep comments as PDF notes</label><label class="df2-check" data-office-slides><input type="checkbox" name="notes"> Add pages with speaker notes</label><label class="df2-check"><input type="checkbox" name="archive"> Archive format (PDF/A)</label><details><summary>Fonts</summary><div data-office-fonts></div></details>';
    case 'office-to-pdf':return '<div data-processing-server></div>';
    case 'workflow':case 'batch':return '<div data-pipeline-editor></div>';
    case 'sign-visual':return `<p class="df2-organize-warning">This adds a visible signature mark. It is not a digital certificate or a cryptographic signature. PDFs containing existing certificate signatures are not supported by this tool.</p><div data-signature-pad-host></div><button type="button" class="df2-btn df2-btn-outline" data-signature-place>Place drawing</button><label class="df2-control">Typed signature<input name="signatureText" maxlength="150" autocomplete="off" placeholder="Your name"></label><button type="button" class="df2-btn df2-btn-outline" data-signature-type>Place typed signature</button>`;
    case 'redact-secure':return select('redactionMethod','How to remove',[['text','Keep the text · only the marked parts are removed'],['pictures','Pages as pictures · nothing of the original file stays']])
      +`<fieldset class="df2-redact-options" data-redact-text><legend>Look of the boxes</legend><label class="df2-control">Colour<select name="redactColor"><option value="#000000">Black</option><option value="#ffffff">White</option><option value="#808080">Grey</option><option value="#c5362f">Red</option></select></label><label class="df2-control">Text on the box (optional)<input name="redactLabel" maxlength="40" autocomplete="off" placeholder="For example: Redacted"></label><label class="df2-check"><input type="checkbox" name="redactSanitize" checked> Also remove hidden information: properties, attached files and scripts</label></fieldset>`
      +`<fieldset class="df2-redact-options" data-redact-pictures hidden disabled><legend>Pages as pictures</legend>${select('redactionDpi','Picture quality',[['115.2','Standard · 115 DPI'],['150','Higher detail · 150 DPI'],['200','Higher detail · 200 DPI'],['300','Highest detail · 300 DPI']])}<p class="df2-organize-warning">Every page becomes a picture, also pages without marks. Text can no longer be selected, and links, forms and attachments are gone. Up to 100 pages.</p><label class="df2-check"><input type="checkbox" name="confirmRasterization"> I understand that every page becomes a picture.</label></fieldset>`;
    case 'preview':return `<label class="df2-control">Page number<input type="number" name="readerPage" min="1" step="1" value="1"></label><button type="button" class="df2-btn df2-btn-outline" data-reader-go>Go to page</button><p data-reader-status role="status" aria-live="polite">Preparing text selection…</p><p>Read, zoom and select existing PDF text. Downloading keeps the original bytes. Scanned pages need OCR for selectable text.</p><div class="df2-viewer-side" data-viewer-side></div>`;
    case 'extract-images':return `<p class="df2-organize-warning">Pictures are saved as PNG files in their full size. Drawings made of lines are not pictures and are left out. Up to 1,000 pictures and 150 MB.</p>`;
    case 'protect-pdf': return `<label class="df2-control"><span>New PDF password</span><input type="password" name="securityPassword" autocomplete="new-password" minlength="8" maxlength="127"></label><label class="df2-control"><span>Confirm password</span><input type="password" name="confirmPassword" autocomplete="new-password" minlength="8" maxlength="127"></label><details class="df2-permissions"><summary>Limit printing, copying and editing</summary><label class="df2-check"><input type="checkbox" name="restrict"> Limit what people can do with this PDF</label><fieldset data-permissions hidden disabled><label class="df2-control"><span>Permissions password</span><input type="password" name="permissionsPassword" autocomplete="new-password" minlength="8" maxlength="127"></label><label class="df2-control"><span>Printing</span><select name="allowPrint"><option value="none">Not allowed</option><option value="low">Low quality only</option><option value="full">Allowed</option></select></label><label class="df2-control"><span>Changes</span><select name="allowEdit"><option value="none">Not allowed</option><option value="form">Filling in forms and signing</option><option value="annotate">Commenting and filling in forms</option><option value="all">Allowed</option></select></label><label class="df2-check"><input type="checkbox" name="allowCopy"> Allow copying text and pictures</label><p>This password removes the limits. Leave the password for opening empty if everyone may read the PDF. PDF programs respect these limits, but they are not as strong as a password for opening.</p></fieldset></details><p class="df2-organize-warning">Uses AES-256, the strongest encryption for PDFs. Nobody can open the file without the password, and DocFlow cannot bring back a forgotten one.</p>`;
    case 'unlock-pdf': return `<label class="df2-control"><span>PDF password</span><input type="password" name="securityPassword" autocomplete="current-password" maxlength="127" required></label><p class="df2-organize-warning">Only unlock PDFs that you are allowed to open. DocFlow does not break passwords.</p>`;
    case 'repair-pdf': return `<p class="df2-organize-warning">Works when the structure of the file is broken. Text, pictures and pages that are missing from the file cannot be brought back.</p>`;
    case 'text-search': return field('query','Search phrase (optional)','')+`<p class="df2-organize-warning">Find text that is already selectable in the PDF and export plain text and Markdown. Scanned pages require OCR. The PDF itself is not modified.</p>`;
    case 'compare': return select('mode','Comparison',[['both','Text + visual'],['text','Text only'],['visual','Visual only']])+select('maxPages','Pages to check',[['500','All pages'],['20','First 20 pages'],['50','First 50 pages'],['100','First 100 pages']])+`<p class="df2-organize-warning">Add exactly two PDFs: first the old version, then the new one. Moved, new and missing pages are found too. Very small visual changes can be missed.</p>`;
    case 'pdf-to-images': return select('format','Format',[['docx','Word document (.docx)'],['xlsx','Excel workbook (.xlsx)'],['pptx','PowerPoint presentation (.pptx)'],['png','PNG image · lossless'],['jpeg','JPG image · smaller'],['text','Text · TXT and Markdown']])+'<p class="df2-organize-warning" data-export-office></p><div data-export-word>'+select('wordLayout','Layout',[['auto','Best match for every page'],['exact','Exact · everything keeps its place'],['flow','Flowing text · easiest to rewrite']])+'</div><div class="df2-export-images" data-export-images>'+select('scale','Image resolution',[['1','Standard · 1×'],['1.5','High · 1.5×'],['2','Very high · 2×']])+select('imageOutput','Save as',[['zip','One ZIP file'],['files','Separate images (up to 30)']])+'</div><div class="df2-export-images" data-export-pages>'
      +`<label class="df2-control">Pages to export<input name="pages" aria-describedby="df2-image-export-pages" placeholder="All pages"></label>
      <p id="df2-image-export-pages" class="df2-organize-warning">Select thumbnails or enter page ranges like 2, 4-6. A blank field exports every page. Selecting a thumbnail starts a page list.</p></div><p class="df2-organize-warning" data-export-text hidden>Exports the selectable text of the whole PDF. Scanned pages need OCR first.</p>`;
    case 'organize': return `<p class="df2-organize-warning">Arrange page cards in the document area. Reordering preserves page contents. Duplicated pages may increase file size.</p>`;
    case 'compress': return (serverProcessingAvailable()?select('processingMode','Processing location',[['device','On this device'],['server','Temporary server processing']]):'')+'<fieldset data-processing-local class="df2-ocr-local"><legend>On-device compression</legend>'+select('compressionPreset','Image compression',[['balanced','Balanced quality'],['quality','Higher image quality'],['small','Smaller images'],['custom','Custom settings']])+`<details class="df2-compression-details"><summary>Advanced compression</summary><label class="df2-control">JPEG image quality (%)<input name="jpegQuality" type="number" min="50" max="95" step="1" value="79"></label><label class="df2-control">Maximum image dimension (px)<input name="maxImagePixels" type="number" min="900" max="5000" step="1" value="2200"></label><p>Images above this pixel size are downsampled. This is a pixel limit, not DPI. Smaller images and lower quality can reduce detail.</p></details><p class="df2-organize-warning">Compresses photos and scans. Text and drawings stay sharp. A PDF that is mostly text, or already compressed, may not get much smaller.</p></fieldset><div data-processing-server hidden></div>`;
    case 'split':return select('mode','Split method',[['selected','Selected pages'],['ranges','Page ranges'],['individual','Individual pages'],['every','Every N pages']])+field('pages','Pages to extract','')+field('ranges','Separate ranges (semicolon)','1-2;3-4')+field('every','Pages in each part','5','number')+select('splitOutput','Output format',[['zip','ZIP archive'],['pdfs','Separate PDFs']]);
    case 'remove-pages':return field('pages','Pages to remove','');
    case 'extract-pages':return field('pages','Pages to extract','');
    case 'rotate':return select('target','Rotate',[['all','All pages'],['odd','Odd pages'],['even','Even pages'],['selected','Selected pages']])+select('degrees','Rotation',[['90','90° clockwise'],['180','180°'],['270','270° clockwise']])+field('pages','Selected pages (when needed)','');
    case 'page-numbers':return field('pages','Pages (blank means all)','')+field('start','Start at','1','number')+select('format','Format',[['page-total','Page 1 of N'],['page','Page 1'],['number','1'],['fraction','1 / N'],['bates','Bates number · 000001']])+select('position','Position',[['bottom-center','Bottom center'],['bottom-left','Bottom left'],['bottom-right','Bottom right'],['top-left','Top left'],['top-center','Top center'],['top-right','Top right']])+field('fontSize','Size (points)','11','number')+field('margin','Distance from the edge','24','number')+`<fieldset class="df2-bates" data-bates hidden disabled><legend>Bates numbering</legend>${field('prefix','Text before the number','')}${field('suffix','Text after the number','')}${field('digits','Number of digits','6','number')}</fieldset>`;
    case 'watermark':return select('watermarkMode','Watermark type',[['text','Text watermark'],['image','Image watermark']])
      +`<label class="df2-control">Opacity (0.05–1)<input name="opacity" type="number" min="0.05" max="1" step="any" value="0.18"></label>
      <fieldset data-watermark-settings="text"><legend>Text settings</legend>${field('text','Watermark text','CONFIDENTIAL')}${field('rotation','Angle','-35','number')}${field('fontSize','Font size','42','number')}</fieldset>
      <fieldset data-watermark-settings="image" hidden><legend>Image settings</legend>
      <label class="df2-control">Watermark image<input type="file" data-watermark-image accept=".png,.jpg,.jpeg,image/png,image/jpeg" aria-describedby="df2-watermark-image-status"></label>
      <p id="df2-watermark-image-status" class="df2-organize-warning" role="status"></p>
      <label class="df2-control">Image width (% of page)<input name="imageWidthPercent" type="number" min="5" max="90" value="25"></label>
      ${select('imagePosition','Image position',[['center','Center'],['top-left','Top left'],['top','Top center'],['top-right','Top right'],['left','Middle left'],['right','Middle right'],['bottom-left','Bottom left'],['bottom','Bottom center'],['bottom-right','Bottom right']])}
      <label class="df2-control">Edge margin (pt)<input name="imageMargin" type="number" min="0" max="240" value="24"></label>
      <label class="df2-control">Image angle<input name="imageRotation" type="number" min="-180" max="180" value="0"></label></fieldset>`;
    case 'crop':return field('pages','Pages (blank means all)','')+field('left','Left margin','24','number')+field('right','Right margin','24','number')+field('top','Top margin','24','number')+field('bottom','Bottom margin','24','number');
    case 'metadata-edit':return select('action','Change',[['edit','Update specified properties'],['clear','Clear standard properties']])+field('title','Title','')+field('author','Author','')+field('subject','Subject','')+field('keywords','Keywords','');
    case 'images-to-pdf':return select('pageSize','Page size',[['a4','A4'],['letter','US Letter'],['original','Original']])
      +select('orientation','Orientation',[['auto','Auto'],['portrait','Portrait'],['landscape','Landscape']])+field('margin','Margin (pt)','24','number')
      +'<label class="df2-check"><input type="checkbox" name="upscale"> Enlarge small images to fit the page</label><div class="df2-scan-review" data-scan-review></div>';
    case 'forms':return select('formTask','Form task',[['fill','Fill existing fields'],['create','Add new fields']])+`<div data-form-builder hidden></div><div data-form-host></div><div data-form-fill-options><label class="df2-check"><input type="checkbox" name="flatten"> Flatten the filled fields</label><p class="df2-form-note">Flattening turns the answers into normal page content, so nobody can change them in the form. Digital signatures in the file become invalid.</p></div><p data-form-create-note hidden>New fields stay editable in the exported PDF, and existing fields keep their values. PDFs with a certificate signature or XFA form cannot be changed here.</p>`;
    default:return '';
  }
}
function readOptions(form:HTMLFormElement):Record<string,unknown>{
  const result:Record<string,unknown>={};
  for(const [key,value] of new FormData(form).entries())result[key]=value;
  form.querySelectorAll<HTMLInputElement>('input[type=number]').forEach(input=>{if(input.value)result[input.name]=Number(input.value)});
  form.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input=>{result[input.name]=input.checked});
  return result;
}
function range(pages:Iterable<number>):string{
  const nums=[...new Set(pages)].sort((a,b)=>a-b);if(!nums.length)return '';
  const parts:string[]=[];let start=nums[0]!,last=start;
  for(const p of nums.slice(1)){if(p===last+1)last=p;else{parts.push(start===last?String(start):start+'-'+last);start=last=p;}}
  parts.push(start===last?String(start):start+'-'+last);
  return parts.join(',');
}
function validateToolFiles(tool:V2Tool,files:readonly File[]):void{
  validateInputBudget(files.map(file=>file.size));
  if(tool.id==='office-to-pdf')files.forEach(file=>prepareServerInput(file,serverSettings('office-to-pdf',{})));
  if(['workflow','batch'].includes(tool.id))validatePipelineFiles(files);
  if(tool.id==='redact-secure'&&files.some(file=>file.size>REDACTION_MAX_BYTES))throw Error('Permanent redaction supports a maximum input file size of 150 MB.');
  if(tool.id==='ocr'&&files.some(file=>file.size>150*1024*1024))throw Error('Text recognition supports files up to 150 MB.');
}
/** The language of the browser comes first. */
const languageChoices=():[string,string][]=>{const likely=likelyLanguage(navigator.language);return (Object.entries(ocrLanguages) as [string,string][]).sort(([a],[b])=>Number(b===likely)-Number(a===likely));};
/** What the person should still look at after a redaction. */
function redactionNotes(info:NonNullable<OperationResult['info']>):string{
  const notes:string[]=[],left=JSON.parse(String(info.leftover??'[]')) as {text:string;pages:number[]}[],pages=(list:number[])=>`page${list.length===1?'':'s'} ${list.slice(0,6).join(', ')}${list.length>6?' and more':''}`;
  if(left.length)notes.push('The same words are still in other places: '+left.slice(0,4).map(item=>`“${item.text.length>40?item.text.slice(0,40)+'…':item.text}” on ${pages(item.pages)}`).join('; ')+(left.length>4?`; and ${left.length-4} more`:'')+'. Go back and use “Mark every match” if they should go too.');
  if(info.picturePages)notes.push(`${String(info.picturePages).includes(',')?'Pages':'Page'} ${info.picturePages} became a picture, because a drawing there could not be separated from the marked area.`);
  return notes.join(' ');
}
async function validateHandoffFile(tool:V2Tool,file:File,signal:AbortSignal):Promise<void>{
  validateToolFiles(tool,[file]);
  if(await file.slice(0,5).text()!=='%PDF-')throw Error('The selected result does not contain a valid PDF header.');
  // Unlock and Repair are meant to handle files the regular preview cannot open.
  if(tool.id==='unlock-pdf'||tool.id==='repair-pdf')return;
  const buffer=await file.arrayBuffer();
  signal.throwIfAborted();
  const inspection=runWorkerOperation('document-inspect',[{name:file.name,type:file.type,buffer}],{},()=>{});
  signal.addEventListener('abort',inspection.cancel,{once:true});
  try{
    if(typeof (await inspection.result).info?.inspection!=='string')throw Error('The PDF could not be inspected.');
  }finally{signal.removeEventListener('abort',inspection.cancel);}
}
class DocFlowV2 {
  private files:File[]=[];
  private result:OperationResult|null=null;
  private links:string[]=[];
  private selected=new Set<number>();
  private selectionAnchor:number|null=null;
  private preview:PreviewController|null=null;
  private organizer:PageOrganizer|null=null;
  private imagePreview:V2ImagePreview|null=null;
  private scanReview:ReturnType<typeof mountScanReview>|null=null;
  private photoCorrections:PhotoCorrections=new Map();
  private thumbnailRail:ThumbnailRail|null=null;
  private editor:V2PageEditor|null=null;
  private comments:V2CommentPanel|null=null;
  private reader:V2Reader|null=null;
  private redaction:V2Redaction|null=null;
  private redactionDraft=createRedactionDraft();
  private signaturePad:ReturnType<typeof mountSignaturePad>|null=null;
  private signatureInk='';
  private watermarkImage:File|null=null;
  private signatureGeneration=0;
  private ocrPreviewGeneration=0;
  private serverProcessing:V2ServerProcessing|null=null;
  private serverResultReady=false;
  private remoteNavigation:Promise<boolean>|null=null;
  private pipelineDraft=createPipelineDraft(false);
  private pipelineKind:string|null=null;
  private pipelineEditor:V2PipelineEditor|null=null;
  private pipelineReport:PipelineReport|null=null;
  private pipelineZipGeneration=0;
  private formFiller:V2FormFiller|null=null;
  private formBuilder:V2FormBuilder|null=null;
  private formDraft=createFormDraft();
  private editorInspection:RunningOperation|null=null;
  private editorCanvasSource:ArrayBuffer|null=null;
  private nativePreviewSource:ArrayBuffer|null=null;
  private nativePreviewKey='null';
  private nativeGeneration=0;
  private nativeOperation:RunningOperation|null=null;
  private nativePreviewBusy=false;
  private review:ReviewData|null=null;
  private disposeReview:(()=>void)|null=null;
  private processingGeneration=0;
  private handoffCheck:AbortController|null=null;
  private revisions=new WorkspaceHistory<WorkspaceRevision>();
  private tabs:Tab[]=[];
  private activeTab=0;
  private lastTab=0;
  private pendingTool:EditObject['kind']|null=null;
  private renderId=0;
  private pageNavigationGeneration=0;
  private currentPage=1;
  private zoom=1;
  private fitMode:'width'|'page'='width';
  private activeFile=0;
  private editorDraft=createEditorDraft();
  private organizerDraft=createOrganizerDraft();
  private optionValues:Record<string,string|boolean>={};
  private lastRouteHash=location.hash||'#/';
  private navigationGeneration=0;
  private busy=false;
  private cancel:()=>void=()=>{};
  private filter='all';
  private search='';
  private recentTools=readRecentTools();
  private tool:V2Tool|null=null;
  private stage:Stage='upload';
  private readonly recents=new RecentFiles();
  /** The document that Back returns to from a tool opened in the phone viewer. */
  private viewerFile:File|null=null;
  private resultSaved=false;
  private freshWork=false;
  private phonePages:PhonePages|null=null;
  private phoneCleanup:(()=>void)[]=[];
  private stageWidth=0;
  private pressedPage=false;
  private extracting=false;
  /** Previews of PDFs whose pages were inserted while organizing. */
  private insertedPreviews:PreviewController[]=[];
  /** Text marked in the viewer, added as soon as the editor is ready. */
  private pendingMarks:TextMark[]=[];
  private viewer:ViewerTools|null=null;
  /** The page to continue on when a tool opens the document that is being read. */
  private nextPage=1;
  /** The signature and initials of this visit. They are never stored. */
  private readonly ownMarks:Partial<Record<'signature'|'initials',string>>={};
  private signing:'signature'|'initials'='signature';

  constructor(private readonly root:HTMLDivElement){
    configureWorkProtection(()=>({busy:this.busy||this.nativePreviewBusy||this.editor?.nativeBusy===true||this.serverProcessing?.held===true||this.handoffCheck!==null,hasWork:this.hasWork()||this.tabs.some(tab=>tab.parked)}),()=>{this.tabs=[];this.activeTab=0;++this.processingGeneration;this.cancel();this.serverProcessing?.dispose();this.serverProcessing=null;this.files=[];this.recents.clear();this.viewerFile=null;this.revisions.clear();this.resetDraft();void this.freePreview();});
    window.addEventListener('hashchange',()=>void this.navigate());
    // A click can land on the page after placing, moving or resizing an item, so remember where the press began.
    this.root.addEventListener('pointerdown',event=>{this.pressedPage=event.target instanceof Element&&event.target.matches('[data-page-canvas],.df2-canvas-paper,.df2-page-stage');},true);
    this.root.addEventListener('click',event=>void this.click(event));
    this.root.addEventListener('input',event=>{this.onInput(event);this.invalidateOcrPreview(event);});
    this.root.addEventListener('change',event=>{this.invalidateResult();this.invalidateOcrPreview(event);});
    this.root.addEventListener('df2-draft-change',event=>{this.invalidateResult();if(isEditor(this.tool?.id)&&this.stage==='work')void this.syncNativePreview((event as CustomEvent<{preview?:ArrayBuffer}>).detail?.preview);if(this.root.querySelector('[data-options-pane][data-sheet=source].opened'))this.closeOptions();});
    subscribeFavorites(()=>this.updateQuickAccess());
    window.addEventListener('storage',event=>{
      if(event.key!==recentToolsKey)return;
      this.recentTools=readRecentTools();
      this.updateQuickAccess();
    });
    window.addEventListener('beforeunload',event=>{if(this.hasWork()||this.tabs.some(tab=>tab.dirty)){event.preventDefault();event.returnValue='';}});
    window.addEventListener('keydown',event=>{
      if(isDesktop()&&this.desktopKey(event))return;
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
        event.preventDefault();
        this.openSearch();
      }
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='f'&&this.viewer){event.preventDefault();this.viewer.open();}
      if(event.key==='Escape')this.closeOptions();
    });
    // Turning the phone or crossing the phone width lays the open document out again.
    matchMedia(PHONE_QUERY).addEventListener('change',()=>{if(this.stage==='work'&&this.files.length&&!this.busy&&!this.serverProcessing?.held){this.captureOptions();this.workspace();}});
    matchMedia(DESKTOP_QUERY).addEventListener('change',()=>{if(!this.tool)this.home();else if(isPhone())return;else if(this.stage==='work'&&this.files.length&&!this.busy&&!this.serverProcessing?.held){this.captureOptions();this.workspace();}});
    // Documents can be dropped anywhere on the window, not only on the upload area.
    window.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();this.root.querySelector('[data-dt-drop]')?.toggleAttribute('data-over',true);}});
    window.addEventListener('dragleave',event=>{if(!event.relatedTarget)this.root.querySelector('[data-dt-drop]')?.removeAttribute('data-over');});
    window.addEventListener('drop',event=>{
      if(event.defaultPrevented||!event.dataTransfer?.files.length)return;event.preventDefault();this.root.querySelector('[data-dt-drop]')?.removeAttribute('data-over');
      if(!this.busy&&(!this.tool||this.stage==='work'&&this.tool.id==='preview'))void this.openAny([...event.dataTransfer.files]);
    });
    // iPhone keyboards cover the page instead of resizing it, so the work area follows the visible part.
    const viewport=window.visualViewport,follow=()=>{
      const work=this.root.querySelector<HTMLElement>('.df2-work');if(!work||!viewport)return;
      const covered=isPhone()&&viewport.scale<1.01&&window.innerHeight-viewport.height>80;
      work.style.height=covered?viewport.height+'px':'';work.style.top=covered?viewport.offsetTop+'px':'';work.style.bottom=covered?'auto':'';
      work.toggleAttribute('data-keyboard',covered);
    };
    viewport?.addEventListener('resize',follow);viewport?.addEventListener('scroll',follow);
    let resized=0;
    window.addEventListener('resize',()=>{clearTimeout(resized);resized=window.setTimeout(()=>{
      const width=this.root.querySelector<HTMLElement>('.df2-page-stage')?.clientWidth??0;
      if(!isPhone()&&!this.phonePages||this.stage!=='work'||!this.preview||!width||Math.abs(width-this.stageWidth)<4)return;
      this.stageWidth=width;if(this.phonePages)this.phonePages.setZoom(this.zoom);else void this.showPage(this.currentPage);
    },180);});
    void this.navigate().then(()=>this.resumeOffice()).then(()=>this.resumePage());
  }
  /** Takes over the files and settings that were chosen on the page about a tool. */
  private async resumePage():Promise<void>{
    const {takePageHandoff}=await import('./pageHandoff'),handoff=await takePageHandoff();if(!handoff||this.tool?.id!==handoff.tool||this.files.length)return;
    this.pageOptions={tool:handoff.tool,values:handoff.options};if(handoff.lost){toast('This browser could not pass the file on. Please choose it again here.');return;}
    if(handoff.files.length)await this.receive(handoff.files);
  }
  private pageOptions:{tool:string;values:Record<string,string|boolean>}|null=null;
  /** Continues with the files that were chosen before the page reloaded for the converter. */
  private async resumeOffice():Promise<void>{
    const {officeReloadDone,stoppedWhileConverting,takeOfficeHandoff}=await import('./officeHandoff');
    if(stoppedWhileConverting())toast('The page was reloaded during the conversion. If that happened by itself, this device has too little free memory. Close other tabs and try again, or use a computer.');
    const handoff=await takeOfficeHandoff();if(!handoff)return;
    officeReloadDone();if(!globalThis.crossOriginIsolated){toast('This browser cannot convert Office files. Use a current version of Chrome, Edge, Firefox or Safari.');return;}
    if(handoff.tool==='office-pdf'){await this.openFiles('office-pdf',handoff.files);return;}
    history.replaceState(null,'',base+handoff.tool);await this.navigate();if(this.tool?.id===handoff.tool)await this.receive(handoff.files);
  }
  private officeFonts:string[]=[];
  private header():string {
    return `<a class="df2-skip" href="#df2-main">Skip to content</a>
      <header class="df2-header">
        <div class="df2-header-inside">${isDesktop()?`<button type="button" class="dt-menu" data-dt-menu aria-haspopup="dialog">${icon('menu')}<span>Menu</span></button>`:''}
          <a class="df2-brand" href="#/" aria-label="DocFlow home">
            <span class="df2-brand-logo" aria-hidden="true"><i></i><b></b><em></em></span>
            <span>docflow<span class="df2-brand-period">.</span></span>
          </a>
          ${isDesktop()?documentTabs(this.tabs,this.activeTab)+`<button type="button" class="dt-create" data-ph-create aria-haspopup="dialog">${icon('plus')}<span>Create</span></button>`:''}
          <nav class="df2-nav" aria-label="Main navigation">
            <a href="${isDesktop()?'#/all-tools':'#/'}" ${isDesktop()&&(this.tool?.id==='preview'||!this.tool&&phoneTab()==='tools')?'aria-current="page"':''}><span>All tools</span></a>${mainTools.map(id=>`<a href="${base+id}" ${this.tool?.id===id?'aria-current="page"':''}>${esc(getTool(id)!.name)}</a>`).join('')}
          </nav>
          <span class="df2-version">VERSION 2.0</span>
          <button class="df2-iconbutton" data-open-offline aria-label="Offline and storage" title="Offline &amp; storage">${icon('offline')}</button>
          <button class="df2-iconbutton" data-open-search aria-label="Search PDF tools" title="Search PDF tools">${icon('search')}</button>
        </div>
      </header>`;
  }
  private card(tool:V2Tool):string {
    const active=tool.readiness==='active';
    const favorite=isFavorite(tool.id);
    return `<article class="df2-toolcard ${active?'':'df2-coming'}" data-tool-category="${esc(tool.category)}">
      <a href="${active?base+tool.id:'#/'}" data-card-tool="${tool.id}" aria-label="${esc(tool.name)}${active?'':', rebuilding'}">
        <span class="df2-toolicon" aria-hidden="true">${toolIcon(tool.id)}</span>
        <span class="df2-toolname">${esc(tool.name)}</span>
        <span class="df2-tooldesc">${esc(tool.description)}</span>
        <span class="df2-cardfoot">${active?'<span>Start tool <span aria-hidden="true">↗</span></span>':'<span>Being rebuilt</span>'}</span>
      </a>${active?`<button type="button" class="df2-favorite" data-favorite="${tool.id}" aria-label="Favorite ${esc(tool.name)}" aria-pressed="${favorite}"><span aria-hidden="true">${favorite?'★':'☆'}</span></button>`:''}
    </article>`;
  }
  private quickAccess():string {
    const groups=[['Favorites',[...getFavorites()]],['Recent tools',this.recentTools]] as const;
    return groups.map(([label,ids])=>{
      const links=ids.filter(id=>preferenceToolIds.has(id)).map(id=>`<a href="${base+id}">${esc(getTool(id)!.name)}</a>`);
      return links.length?`<nav aria-label="${label}"><${this.heading}>${label}</${this.heading}><div class="df2-quick-tools">${links.join('')}</div></nav>`:'';
    }).join('');
  }
  private updateQuickAccess():void {
    const quickAccess=this.root.querySelector<HTMLElement>('[data-quick-access]');
    if(!quickAccess)return;
    quickAccess.innerHTML=this.quickAccess();
    this.root.querySelectorAll<HTMLButtonElement>('[data-favorite]').forEach(button=>{
      const favorite=isFavorite(button.dataset.favorite!);
      button.setAttribute('aria-pressed',String(favorite));
      button.firstElementChild!.textContent=favorite?'★':'☆';
    });
  }
  private setRecentTools(recentTools:string[]):void {
    this.recentTools=recentTools;
    try { localStorage.setItem(recentToolsKey,JSON.stringify(recentTools)); } catch { /* Keep preferences in memory when storage is denied. */ }
  }
  /** The page of all tools starts its own outline; on the start page the tools belong to a section. */
  private get heading():string{return isDesktop()&&phoneTab()==='tools'?'h2':'h3';}
  /** The full list is easier to read under headings; search results stay in order of relevance. */
  private cards(tools:readonly V2Tool[]):string{
    if(!isDesktop()||this.search.trim()||this.filter!=='all')return tools.map(tool=>this.card(tool)).join('');
    const main=tools.filter(tool=>mainTools.includes(tool.id)),rest=tools.filter(tool=>!mainTools.includes(tool.id)),part=(title:string,list:readonly V2Tool[])=>list.length?`<${this.heading} class="dt-group">${esc(title)}</${this.heading}>`+list.map(tool=>this.card(tool)).join(''):'';
    return part('Main tools',main)+groups.filter(group=>group.id!=='all').map(group=>part(group.label,rest.filter(tool=>tool.category===group.id))).join('');
  }
  private matchingTools(){return findTools(v2Tools.filter(tool=>this.filter==='all'||this.filter===tool.category),this.search);}
  private home():void {
    const matches=this.matchingTools();
    const tab=phoneTab();
    const desktop=isDesktop();
    this.root.innerHTML=this.header()+`<main id="df2-main" class="df2-home" data-tab="${tab}">${desktop?desktopHome(this.recents.list,tab==='tools',[...getFavorites()].filter(id=>preferenceToolIds.has(id))):''}${desktop?'':phoneHome(this.recents.list,tab)}
      <section class="df2-hero"><div class="df2-hero-copy">
        <div class="df2-overline"><span class="df2-pulse"></span> THE PDF WORKSPACE, REIMAGINED</div>
        <h1>Every document.<br><em>Handled beautifully.</em></h1>
        <p>Bring everything together, make precise changes, and finish with confidence. The simplest path from file to finished.</p>
        <div class="df2-hero-actions">
          <a class="df2-btn df2-btn-main" href="#/tools/organize">Organize pages <span aria-hidden="true">↗</span></a>
          <a class="df2-btn df2-btn-outline" href="#df2-catalog">Explore tools <span aria-hidden="true">↓</span></a>
        </div><div class="df2-quick-tools" aria-label="Popular PDF tools">${v2Tools.filter(t=>t.featured).map(t=>`<a href="${base+t.id}">${esc(t.name)}</a>`).join('')}</div>
      </div><div class="df2-hero-visual" aria-hidden="true">
        <div class="df2-sheet df2-sheet-back"><div class="df2-sheet-lines"></div></div>
        <div class="df2-sheet df2-sheet-front"><span class="df2-sheet-tag">YOUR DOCUMENT</span><div class="df2-sheet-heading"></div>
          <div class="df2-sheet-line short"></div><div class="df2-sheet-line"></div><div class="df2-sheet-line"></div><div class="df2-sheet-line medium"></div>
          <div class="df2-sheet-graph"><i></i><i></i><i></i><i></i><i></i></div>
          <div class="df2-sheet-line medium"></div><div class="df2-sheet-line short"></div>
        </div><div class="df2-floating df2-floating-one">✓ &nbsp;Ready to export</div>
        <div class="df2-floating df2-floating-two"><b>⇄</b> &nbsp;Combine files</div>
      </div></section>
      <section class="df2-browse" id="df2-catalog" aria-labelledby="df2-browse-title">${desktop&&tab==='tools'?'<div class="dt-tools-head"><h1>All tools</h1><a class="dt-pill" href="#/">Close</a></div>':''}
        <div class="df2-section-intro"><div><p class="df2-overline">YOUR TOOLKIT</p><h2 id="df2-browse-title"><span class="df2-wide-only">What do you need to do?</span><span class="ph-only">Tools</span></h2></div><button type="button" class="df2-btn df2-btn-outline" data-open-cloud>Cloud sync</button></div>
        <div class="df2-searchbox"><span aria-hidden="true">${icon('search')}</span><input type="search" data-tool-search value="${esc(this.search)}" placeholder="Search tools — merge, sign, compress, convert…" aria-label="Search PDF tools"><span class="df2-search-hint">${/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl'} K</span></div>
        <div class="df2-quick-access" data-quick-access>${this.quickAccess()}</div>
        <div class="df2-filters" role="group" aria-label="Tool categories">${groups.map(group=>`<button type="button" data-category="${group.id}" aria-pressed="${String(this.filter===group.id)}">${esc(group.label)}</button>`).join('')}</div>
        <div class="df2-catalog-status" aria-live="polite">${matches.length} ${matches.length===1?'tool':'tools'}</div>
        <div class="df2-toolgrid">${this.cards(matches)}</div>
        <p class="df2-empty" data-no-tools ${matches.length?'hidden':''}>${esc(noToolMessage)}</p>
      </section>
      <section class="df2-principles"><span>01 <b>Choose a tool</b></span><i></i><span>02 <b>Work with your document</b></span><i></i><span>03 <b>Download the result</b></span></section>
    </main><footer class="df2-footer"><nav class="df2-guides" aria-label="How the tools work"><b>How it works</b>${guideLinks()}</nav><span>docflow. &nbsp; Precision made simple.</span><span>Version 2.0${serverProcessingAvailable()?'':' · Your PDFs are processed on this device'}</span></footer>${tabsMarkup(tab)}`;
    const input=this.root.querySelector<HTMLInputElement>('[data-tool-search]');
    input?.setSelectionRange(this.search.length,this.search.length);
  }
  private hasWork():boolean {
    return this.files.length>0||this.result!==null||Boolean(this.revisions.peek('previous')||this.revisions.peek('next'));
  }
  /** On phones, leaving a document that was only read must not raise a warning: it stays under Recent. */
  private get nothingToLose():boolean {
    return isPhone()&&this.untouched;
  }
  /** Nothing would be lost by closing: the document was only read, or its result is already kept under Recent. */
  private get untouched():boolean {
    if(this.stage==='result'&&this.result)return this.resultSaved||this.result.outputs.every(output=>output.type==='application/pdf');
    return this.files.length<2&&this.files.every(file=>this.recents.has(file))&&!this.editor?.changed&&!this.editorDraft.history.canUndo&&!Object.keys(this.editorDraft.native.pending).length
      &&!this.organizerDraft.history.length&&!this.redactionDraft.marks.length&&!this.formDraft.modified.size&&!this.formDraft.builder.fields.length&&!(this.signaturePad?.getData()||this.signatureInk)&&!this.photoCorrections.size;
  }
  private async openFiles(toolId:string,files:File[],replace=false):Promise<void> {
    const tool=getTool(toolId);if(!tool||!files.length)return;
    try{validateToolFiles(tool,files);}catch(error){toast(error instanceof Error?error.message:'These files cannot be opened here.');return;}
    if(this.busy||this.serverProcessing?.held){toast('Finish or cancel the current operation first.');return;}
    const waiting=files.length===1?this.tabs.find(tab=>tab.parked&&tab.tool===toolId&&tab.parked.state.files.length===1&&tab.parked.state.files[0]===files[0]):undefined;if(waiting){await this.showTab(waiting.id);return;}
    const hash=base+toolId+'/work',same=this.stage==='work'&&files.length===1&&this.files.length===1&&files[0]===this.files[0];
    this.nextPage=same?this.currentPage:1;if(!isEditor(toolId))this.pendingMarks=[];
    if(replace||location.hash===hash)history.replaceState(null,'',hash);else history.pushState(null,'',hash);
    await this.navigate({kind:'open',toolId,files});
  }
  private async navigate(transition?:WorkspaceTransition):Promise<void> {
    this.handoffCheck?.abort();
    this.handoffCheck=null;
    const requestedHash=location.hash;
    const next=route();
    const navigation=++this.navigationGeneration;
    const handoff=transition?.kind==='handoff'?transition.handoff:undefined;
    const carried=handoff&&this.stage==='result'&&handoff.result===this.result
      &&handoff.toolId===next.id&&next.stage==='work'?handoff.file:null;
    const restoring=transition?.kind==='revision'&&transition.revision.id===next.id
      &&transition.revision.stage===next.stage&&this.revisions.peek(transition.direction)===transition.revision?transition:null;
    let tab=transition?.kind==='tab'&&transition.tab.parked?.id===next.id&&transition.tab.parked.stage===next.stage?transition.tab:null;
    // The browser's Back button returns to a document that waits in its tab.
    if(!transition&&isDesktop()&&next.id&&next.stage!=='upload'&&(next.id!==this.tool?.id||!this.files.length))tab=[...this.tabs].reverse().find(item=>item.parked?.id===next.id&&item.parked.stage===next.stage)??null;
    let opened=transition?.kind==='open'&&transition.toolId===next.id&&next.stage==='work'?transition.files:null;
    // The phone's own Back button returns from a tool to the document it was opened from.
    if(!transition&&next.id==='preview'&&next.stage==='work'&&this.tool?.id!=='preview'&&this.viewerFile)opened=[this.viewerFile];
    if(transition&&!carried&&!restoring&&!opened&&!tab){history.replaceState(null,'',this.lastRouteHash);return;}
    // On a computer the document stays open in its tab, so nothing is lost by going somewhere else.
    const sameDocument=opened?.length===1&&this.files.length===1&&opened[0]===this.files[0],park=isDesktop()&&!carried&&!restoring&&!sameDocument&&(opened!==null||tab!==null||next.id!==(this.tool?.id??null))&&this.hasWork()&&!this.serverProcessing;
    if(!park&&!carried&&!restoring&&!(isDesktop()&&sameDocument&&this.untouched)&&(opened||next.id!==(this.tool?.id??null))&&this.hasWork()&&!this.nothingToLose&&!(this.tool?.id==='preview'&&this.stage==='work'&&opened?.length===1&&opened[0]===this.files[0])&&!window.confirm('Leave this document? Your current files, edits and revisions will be discarded.')){
      history.replaceState(null,'',this.lastRouteHash);return;
    }
    if(this.serverProcessing?.held&&!this.serverResultReady){
      history.replaceState(null,'',this.lastRouteHash);
      const stopped=await(this.remoteNavigation??=(this.serverProcessing.stopForNavigation().finally(()=>{this.remoteNavigation=null;})));
      if(navigation!==this.navigationGeneration)return;
      if(!stopped){this.message('Server status is uncertain. Use Check server status or retry cancellation before leaving.');return;}
      history.replaceState(null,'',requestedHash);
    }
    if(this.serverProcessing){this.serverProcessing.dispose();this.serverProcessing=null;this.setServerProcessing(false);}
    this.serverResultReady=false;
    ++this.nativeGeneration;this.nativeOperation?.cancel();this.nativeOperation=null;this.nativePreviewBusy=false;
    this.captureOptions();
    if(this.busy){
      // Route changes cancel processing. A generation token prevents stale
      // asynchronous results from returning the user to the previous tool.
      this.processingGeneration++;
      this.cancel();this.busy=false;
    }
    const changedTool=next.id!==(this.tool?.id??null);
    if(park)this.parkTab();
    this.organizer?.dispose();this.organizer=null;this.imagePreview?.dispose();this.imagePreview=null;
    this.scanReview?.dispose();this.scanReview=null;
    this.thumbnailRail?.dispose();this.thumbnailRail=null;this.comments?.dispose();this.comments=null;this.editor?.dispose();this.editor=null;
    this.pipelineEditor?.dispose();this.pipelineEditor=null;
    // Validated handoffs and revision switches commit together with their route.
    // The old viewer stops synchronously, and its worker can finish closing afterward.
    const release=this.freePreview();
    if(!transition)await release;
    if(navigation!==this.navigationGeneration||location.hash!==requestedHash)return;
    this.disposeReview?.();this.disposeReview=null;
    if(restoring){
      const restored=this.revisions.move(restoring.direction,this.snapshotWorkspace())!;
      this.resetDraft();
      Object.assign(this,restored.state);
    }else if(tab?.parked){
      this.resetDraft();Object.assign(this,tab.parked.state);this.revisions=tab.revisions;tab.parked=null;this.activeTab=tab.id;
    }else if(changedTool||opened){
      if(carried&&!clearsHistory(this.tool!.id))this.revisions.remember(this.snapshotWorkspace());
      else this.revisions.clear();
      this.files=carried?[carried]:opened?[...opened]:[];
      this.resetDraft();
      if(opened)this.currentPage=this.nextPage;this.nextPage=1;
      this.files.forEach(file=>{if(!this.recents.has(file))this.recents.add(file);});
      this.freshWork=true;
      if(next.id==='preview')this.viewerFile=this.files[0]??null;
      else if(!next.id)this.viewerFile=null;
    }
    this.tool=next.id?getTool(next.id)??null:null;
    this.stage=next.stage;
    if(!this.files.length&&!this.result&&this.activeTab){this.tabs=this.tabs.filter(item=>item.id!==this.activeTab);this.activeTab=0;}
    if(!this.tool){this.lastRouteHash=location.hash||'#/';this.home();if(isPhone())window.scrollTo(0,0);return;}
    if(this.tool.readiness!=='active'){this.lastRouteHash=location.hash||'#/';this.unavailable();return;}
    if(changedTool)this.setRecentTools([this.tool.id,...this.recentTools.filter(id=>id!==this.tool!.id)].slice(0,6));
    if(this.stage==='result'&&!this.result)this.stage=this.files.length?'work':'upload';
    if(this.stage==='work'&&!this.files.length)this.stage='upload';
    const canonical=base+this.tool.id+(this.stage==='upload'?'':'/'+this.stage);
    if(location.hash!==canonical)history.replaceState(null,'',canonical);
    this.lastRouteHash=canonical;
    if(this.stage==='upload')this.upload();
    else if(this.stage==='work')this.workspace();
    else this.results();
    if(carried||restoring||tab)window.scrollTo(0,0);
    const heading=[...this.root.querySelectorAll<HTMLElement>('h1')].find(node=>node.getClientRects().length);if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  }
  // ---- Tabs ----
  private parkTab():void{
    this.keepTab();const tab=this.tabs.find(item=>item.id===this.activeTab);if(!tab)return;
    tab.dirty=!this.untouched;tab.parked=this.snapshotWorkspace();tab.revisions=this.revisions;this.revisions=new WorkspaceHistory<WorkspaceRevision>();this.activeTab=0;
  }
  /** Gives the document in front its tab, and keeps the name up to date. */
  private keepTab():void{
    if(!isDesktop()||!this.tool)return;
    let tab=this.tabs.find(item=>item.id===this.activeTab);
    if(!tab){tab={id:++this.lastTab,name:'',tool:'',dirty:false,parked:null,revisions:this.revisions};this.tabs.push(tab);this.activeTab=tab.id;}
    const file=this.files[0],result=this.stage==='result'?this.result?.outputs[0]?.name:undefined;
    tab.name=result??(this.files.length>1?`${file?.name??this.tool.name} + ${this.files.length-1}`:file?.name??this.tool.name);tab.tool=this.tool.id;tab.dirty=false;
  }
  private async showTab(id:number):Promise<void>{
    const tab=this.tabs.find(item=>item.id===id);if(!tab?.parked)return;
    if(this.busy||this.serverProcessing?.held){toast('Finish or cancel the current operation first.');return;}
    history.pushState(null,'',base+tab.parked.id+'/'+tab.parked.stage);await this.navigate({kind:'tab',tab});
  }
  private async closeTab(id:number):Promise<void>{
    const at=this.tabs.findIndex(item=>item.id===id),tab=this.tabs[at];if(!tab)return;
    if(id!==this.activeTab){if(tab.dirty&&!window.confirm('Close '+tab.name+'? Its unsaved changes will be lost.'))return;this.tabs.splice(at,1);this.root.querySelector(`[data-dt-close="${id}"]`)?.closest('.dt-tab')?.remove();return;}
    if(this.busy||this.serverProcessing?.held){toast('Finish or cancel the current operation first.');return;}
    if(!this.untouched&&!window.confirm('Close '+tab.name+'? Its unsaved changes will be lost.'))return;
    this.files=[];this.result=null;this.revisions.clear();this.resetDraft();this.tabs.splice(at,1);this.activeTab=0;
    const next=this.tabs[at]??this.tabs[at-1];if(next)await this.showTab(next.id);else if(location.hash==='#/'||!location.hash)await this.navigate();else location.hash='#/';
  }
  /** Opens the document in front with another tool. Changes can be applied first. */
  private async switchTool(id:string):Promise<void>{
    const tool=getTool(id);if(!tool)return;
    if(this.busy||this.serverProcessing?.held||this.nativePreviewBusy){toast('Finish or cancel the current operation first.');return;}
    const fits=tool.accepts.split(',').includes('application/pdf'),output=():File|null=>{const [first,...more]=this.result?.outputs??[];return first&&!more.length&&first.type==='application/pdf'?new File([first.buffer],first.name,{type:first.type}):null;};
    const carry=async():Promise<boolean>=>{
      const result=this.result,file=output();if(!result||!file||clearsHistory(this.tool!.id)&&!['preview','unlock-pdf'].includes(id))return false;
      history.pushState(null,'',base+id+'/work');await this.navigate({kind:'handoff',handoff:{result,toolId:id,file}});return true;
    };
    if(fits&&this.stage==='result'&&await carry())return;
    const file=this.files.length===1&&this.stage==='work'&&/\.pdf$/i.test(this.files[0]!.name)?this.files[0]!:null;
    if(!fits||!file){location.hash=base+id;return;}
    if(id===this.tool!.id)return;
    if(!this.untouched){
      const answer=await askChanges(tool.name);if(!answer)return;
      if(answer==='keep'){await this.execute();for(let i=0;i<150&&this.result&&(this.stage as Stage)!=='result';i++)await new Promise(resolve=>{setTimeout(resolve,20);});if((this.stage as Stage)==='result')await carry();return;}
      this.resetDraft();
    }
    await this.openFiles(id,[file]);
  }
  private captureOptions():void{
    if(this.signaturePad)this.signatureInk=this.signaturePad.getData();
    const form=this.root.querySelector<HTMLFormElement>('[data-options]');
    if(form){this.optionValues={...this.optionValues,...safeOptionValues(form)};this.optionValues._advancedOpen=form.querySelector<HTMLDetailsElement>('details')?.open??false;}
  }
  private snapshotWorkspace():WorkspaceRevision {
    const {files,result,review,optionValues,editorDraft,organizerDraft,redactionDraft,formDraft,signatureInk,
      watermarkImage,photoCorrections,pipelineDraft,pipelineKind,pipelineReport,selected,currentPage,activeFile,zoom,fitMode}=this;
    const payloads=new Set<Blob|ArrayBuffer>(files);
    if(watermarkImage)payloads.add(watermarkImage);
    result?.outputs.forEach(output=>payloads.add(output.buffer));
    pipelineReport?.items.forEach(item=>{if(item.output)payloads.add(item.output.buffer);});
    if(review?.kind==='pdf')payloads.add(review.buffer);
    if(review?.kind==='images')review.images.forEach(image=>payloads.add(image.blob));
    if(review?.kind==='compare'){
      const {comparison}=review;
      payloads.add(comparison.report);payloads.add(comparison.htmlReport);
      for(const item of comparison.previews)if(item){payloads.add(item.left);payloads.add(item.right);payloads.add(item.overlay);}
    }
    const size=[...payloads].reduce((sum,part)=>sum+(part instanceof ArrayBuffer?part.byteLength:part.size),0)
      +signatureInk.length*2+editorDraft.history.retainedImageBytes;
    return {id:this.tool!.id,stage:this.stage==='result'?'result':'work',size,state:{files,result,review,
      optionValues,editorDraft,organizerDraft,redactionDraft,formDraft,signatureInk,watermarkImage,photoCorrections,pipelineDraft,pipelineKind,pipelineReport,
      selected:new Set(selected),currentPage,activeFile,zoom,fitMode}};
  }
  private revisionControls():string {
    const previous=this.revisions.peek('previous'),next=this.revisions.peek('next');
    if(!previous&&!next&&!this.revisions.limited)return '';
    return `<nav class="df2-revisions" aria-label="Revision history">
      <button type="button" class="df2-btn df2-btn-outline" data-revision="previous" ${previous?'':'disabled'}>← Previous revision</button>
      <button type="button" class="df2-btn df2-btn-outline" data-revision="next" ${next?'':'disabled'}>Next revision →</button>
      ${this.revisions.limited?'<p>Some revisions exceeded this tab’s history limit.</p>':''}
    </nav>`;
  }
  private async openRevision(direction:RevisionDirection):Promise<void> {
    const revision=this.revisions.peek(direction);
    if(!revision||location.hash!==this.lastRouteHash)return;
    if(this.busy||this.handoffCheck||this.nativePreviewBusy||this.editor?.nativeBusy||this.serverProcessing?.held){
      this.message('Finish or cancel the current operation before switching revisions.');return;
    }
    history.pushState(null,'',base+revision.id+'/'+revision.stage);
    await this.navigate({kind:'revision',direction,revision});
  }
  private resetDraft():void{
    this.handoffCheck?.abort();
    this.handoffCheck=null;
    // The outgoing form belongs to the discarded document. A following route
    // transition must not capture it back into the new session.
    this.root.querySelector('[data-options]')?.removeAttribute('data-options');
    this.editorDraft=createEditorDraft();this.organizerDraft=createOrganizerDraft();this.optionValues={};
    this.redactionDraft=createRedactionDraft();
    this.formDraft=createFormDraft();
    this.watermarkImage=null;
    this.photoCorrections=new Map();
    this.pipelineDraft=createPipelineDraft(false);this.pipelineKind=null;this.pipelineReport=null;
    ++this.signatureGeneration;this.signaturePad?.dispose();this.signaturePad=null;this.signatureInk='';
    ++this.nativeGeneration;this.nativeOperation?.cancel();this.nativeOperation=null;this.nativePreviewSource=null;this.nativePreviewKey='null';this.nativePreviewBusy=false;
    this.selected.clear();this.currentPage=1;this.activeFile=0;this.zoom=1;this.fitMode='width';this.result=null;this.review=null;
    this.disposeReview?.();this.disposeReview=null;this.freeLinks();
  }
  private invalidateResult():void{if(this.stage==='work'){this.result=null;this.review=null;this.freeLinks();}}
  private openSearch():void{mountToolSearch(id=>{if(id!==this.tool?.id)location.hash=base+id;});}
  private closeOptions():void{
    const panel=this.root.querySelector<HTMLElement>('[data-options-pane]');
    if(!panel?.classList.contains('opened'))return;
    panel.classList.remove('opened');panel.removeAttribute('data-sheet');this.root.querySelector<HTMLButtonElement>('[data-mobile-options]')?.setAttribute('aria-expanded','false');
    [...this.root.querySelectorAll<HTMLButtonElement>('[data-mobile-options],[data-ph-do=menu]')].find(button=>button.getClientRects().length)?.focus({preventScroll:true});
  }
  private crumbs():string {
    return `<div class="df2-crumbs"><a href="#/">All tools</a><span aria-hidden="true">›</span><span>${esc(this.tool?.name??'')}</span></div>`;
  }
  private progress():string {
    const number=this.stage==='upload'?1:this.stage==='work'?2:3;
    return `<nav class="df2-progress" aria-label="Tool progress"><span class="${number===1?'active':''}">1 <b>Upload</b></span><i></i><span class="${number===2?'active':''}">2 <b>Work</b></span><i></i><span class="${number===3?'active':''}">3 <b>Download</b></span></nav>`;
  }
  private upload():void {
    const tool=this.tool!;
    this.root.innerHTML=this.header()+`<main id="df2-main" class="df2-tool-route">${phoneBar(tool.name,'')}
      <div class="df2-route-top">${this.crumbs()}${this.progress()}</div>
      <div class="df2-upload-stage">
        <div class="df2-upload-content"><span class="df2-toolicon df2-toolicon-large" aria-hidden="true">${toolIcon(tool.id)}</span>
          <p class="df2-overline">LET'S GET STARTED</p><h1>${esc(tool.name)}</h1><p>${esc(tool.description)}</p>
          <div class="df2-dropbox" data-dropbox>
            <span class="df2-upload-symbol" aria-hidden="true">↥</span>
            <strong>Drag ${tool.multiple?'your files':'a file'} here</strong><span>or choose from your device</span>
            <label class="df2-btn df2-btn-main">Choose ${tool.multiple?'files':'a file'}<input type="file" data-file-input accept="${tool.accepts}" ${tool.multiple?'multiple':''}></label>
            ${tool.id==='images-to-pdf'?'<label class="df2-btn df2-btn-outline">Take a photo<input type="file" data-photo-upload accept="image/jpeg,image/png" capture="environment"></label>':''}
            <small>${tool.id==='office-pdf'?'Word, Excel, PowerPoint, OpenDocument or pictures · 100 MB for each file':tool.id==='images-to-pdf'?pictureNames+', and Word, Excel or PowerPoint':tool.id==='merge'?'PDF, pictures, Word, Excel or PowerPoint':tool.id==='ocr'?'PDF or pictures of text':tool.id==='office-to-pdf'?'DOCX, PPTX or XLSX · 25 MB · 100 output pages':'PDF documents'} · ${tool.id==='office-to-pdf'?'Server processing requires sign-in and upload consent':tool.id==='redact-secure'?'150 MB maximum':['workflow','batch'].includes(tool.id)?'20 PDFs · 50 MB each · 150 MB total':'150 MB per file · 250 MB total'}</small>
          </div><p class="df2-upload-note" role="status" aria-live="polite">Your original files will not be overwritten. You can review the result before downloading.</p>
          ${guideFor(tool.id)}
          ${this.uploadRecents()}
        </div></div>
    </main>`;
    this.bindDrop();
  }
  private uploadRecents():string {
    const images=this.tool!.id==='images-to-pdf';if(this.tool!.id==='office-pdf')return '';
    const items=this.recents.list.filter(item=>images?item.file.type.startsWith('image/'):/\.pdf$/i.test(item.file.name));
    return items.length&&this.tool!.id!=='office-to-pdf'?`<section class="ph-only ph-upload-recents" aria-labelledby="ph-upload-recents"><h2 id="ph-upload-recents">Recent</h2><ul class="ph-files">${recentRows(items,false)}</ul></section>`:'';
  }
  private unavailable():void {
    const tool=this.tool!;
    this.root.innerHTML=this.header()+`<main id="df2-main" class="df2-unavailable">${this.crumbs()}<div class="df2-message">
      <span class="df2-toolicon df2-toolicon-large">${toolIcon(tool.id)}</span>
      <h1>${esc(tool.name)}</h1><p>We're rebuilding this tool as part of DocFlow 2.0. It is not yet connected to a verified processing experience.</p>
      <a href="#/" class="df2-btn df2-btn-main">Explore working tools ↗</a>
    </div></main>`;
  }
  private bindDrop():void {
    const drop=this.root.querySelector<HTMLElement>('[data-dropbox]');
    const input=this.root.querySelector<HTMLInputElement>('[data-file-input]');
    input?.addEventListener('change',()=>{if(input.files)void this.receive([...input.files]);});
    const camera=this.root.querySelector<HTMLInputElement>('[data-photo-upload]');
    camera?.addEventListener('change',()=>{if(camera.files?.length)void this.receive([...camera.files]);});
    if(!drop)return;
    drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('dragging');});
    drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));
    drop.addEventListener('drop',event=>{event.preventDefault();drop.classList.remove('dragging');if(event.dataTransfer?.files)void this.receive([...event.dataTransfer.files]);});
  }
  private async receive(files:File[]):Promise<void> {
    const tool=this.tool;if(!tool)return;
    if(files.some(isAnyPicture)&&(files.some(isRarePicture)||takesOffice(tool.id))&&(['images-to-pdf','office-pdf'].includes(tool.id)||takesOffice(tool.id))){
      if(this.busy){this.message('Cancel or finish this processing attempt before changing files.');return;}
      const say=(text:string)=>{const note=this.root.querySelector<HTMLElement>('.df2-upload-note');if(note)note.textContent=text;else this.message(text);};
      try{
        const ready:File[]=[];
        for(const file of files){
          const pictures=await readablePictures([file],say);if(!takesOffice(tool.id)||!isAnyPicture(file)){ready.push(...pictures);continue;}
          // Tools for PDFs get a document with one page for each picture.
          const input=await Promise.all(pictures.map(async picture=>({name:picture.name,type:picture.type,buffer:await picture.arrayBuffer()})));
          const pages=await runWorkerOperation('images-to-pdf',input,{pageSize:'a4',orientation:'auto',margin:0,upscale:true},()=>{}).result;
          ready.push(new File([pages.outputs[0]!.buffer],file.name.replace(/\.[^.]+$/,'')+'.pdf',{type:'application/pdf'}));
        }
        files=ready;
      }catch(error){say(error instanceof Error?error.message:'This picture could not be read.');return;}
      if(this.tool!==tool)return;
      say('');
    }
    // Office files become PDFs first. Create PDF hands them to the Office tool, where they can be arranged with pictures.
    if((tool.id==='images-to-pdf'||tool.id==='office-pdf')&&files.some(isOffice)&&files.every(file=>isOffice(file)||isPicture(file))||takesOffice(tool.id)&&files.some(isOffice)&&files.every(file=>isOffice(file)||/\.pdf$/i.test(file.name)||file.type==='application/pdf')){
      if(this.busy){this.message('Cancel or finish this processing attempt before changing files.');return;}
      const target=takesOffice(tool.id)?tool.id:'office-pdf',say=(text:string)=>{const note=this.root.querySelector<HTMLElement>('.df2-upload-note');if(note)note.textContent=text;else this.message(text);};
      const large=files.find(file=>isOffice(file)&&file.size>100*1048576);if(large){say(large.name+' is larger than 100 MB. Split it into smaller documents.');return;}
      const {prepareOfficePage,convertWithDialog,missingText}=await import('./officeTools');
      if(this.tool!==tool)return;
      const state=await prepareOfficePage(target,target===tool.id||tool.id==='images-to-pdf'?[...this.files,...files]:files);
      if(state!=='ready'){say(state==='reloading'?'Preparing the converter…':state);return;}
      if(target==='office-pdf'){if(tool.id!=='office-pdf'){const all=[...this.files,...files];this.files=[];this.result=null;await this.openFiles('office-pdf',all);return;}}
      else{
        try{const converted=await convertWithDialog(files);if(!converted||this.tool!==tool)return;files=converted.files;if(converted.missing.length)toast(missingText(converted.missing));}
        catch(error){say(error instanceof Error?error.message:'This file could not be converted.');return;}
      }
    }
    const good=files.filter(file=>tool.id==='office-pdf'?isOffice(file)||isPicture(file):tool.id==='office-to-pdf'?/\.(docx|pptx|xlsx)$/i.test(file.name):tool.id==='images-to-pdf'?(/image\/(png|jpeg)/.test(file.type)||/\.(png|jpe?g)$/i.test(file.name)):(file.type==='application/pdf'||/\.pdf$/i.test(file.name)));
    if(good.length!==files.length||!good.length){const el=this.root.querySelector<HTMLElement>('.df2-upload-note'),message='Choose supported '+(tool.id==='office-pdf'?'Word, Excel, PowerPoint, OpenDocument or picture':tool.id==='office-to-pdf'?'DOCX/PPTX/XLSX':tool.id==='images-to-pdf'?'picture ('+pictureNames+')':'PDF')+' files only.';if(el)el.textContent=message;else this.message(message);return;}
    if(this.busy||this.serverProcessing?.held){this.message('Cancel or finish this processing attempt before changing files.');return;}
    const candidate=tool.multiple?[...this.files,...good]:good.slice(0,1);
    try{validateToolFiles(tool,candidate);}
    catch(error){
      const note=this.root.querySelector<HTMLElement>('.df2-upload-note');
      const message=error instanceof Error?error.message:'These files exceed the input limit.';
      if(note)note.textContent=message;else this.message(message);
      this.root.querySelectorAll<HTMLInputElement>('[data-file-input],[data-add-file]').forEach(input=>{input.value='';});
      return;
    }
    this.captureOptions();
    if(this.files.length&&!tool.multiple){
      if(!window.confirm('Replace this document? Your current edits and revisions will be discarded.'))return;
      this.revisions.clear();this.resetDraft();
    }
    this.files=candidate;good.forEach(file=>this.recents.add(file));this.freshWork=true;
    if(tool.id==='preview')this.viewerFile=candidate[0]??null;
    this.pipelineReport=null;
    this.selected.clear();if(!tool.multiple)this.currentPage=1;this.result=null;this.review=null;this.disposeReview?.();this.disposeReview=null;
    // One hash-route transition owns the mount; never mount the viewer twice.
    const next=base+tool.id+'/work';
    if(location.hash!==next)location.hash=next;
    else await this.navigate();
  }
  private workspace():void {
    const tool=this.tool!;this.keepTab();
    this.organizer?.dispose();this.organizer=null;
    this.imagePreview?.dispose();this.imagePreview=null;
    this.scanReview?.dispose();this.scanReview=null;
    this.thumbnailRail?.dispose();this.thumbnailRail=null;
    this.comments?.dispose();this.comments=null;this.editor?.dispose();this.editor=null;
    this.pipelineEditor?.dispose();this.pipelineEditor=null;
    this.releasePhone();
    this.root.innerHTML=this.header()+`<main id="df2-main" class="df2-work ${tool.id==='organize'?'df2-organizing':''}" data-tool="${tool.id}" data-layout="${phoneLayout(tool.id)}" ${savesFromTop(tool.id)?'data-top-save':''}>${phoneBar(tool.id==='preview'?this.files[0]!.name:phoneTitle(tool.id,tool.name),tool.id==='preview'?'':this.files.length===1?this.files[0]!.name:this.files.length+' files',workBarActions(tool.id))}<h1 class="df2-sr-only">${esc(tool.name)} workspace</h1>
      <div class="df2-worktop">${this.crumbs()}<div class="df2-work-actions"><button class="df2-subtle" data-change-files>＋ Add files</button><button class="df2-subtle" data-reset>Start over</button></div></div>
      ${this.revisionControls()}
      <div class="df2-workflow">
        <aside class="df2-rail" aria-label="Document pages and files"><div class="df2-pane-title"><strong>${tool.multiple?'Documents':'Pages'}</strong><span>${this.files.length} ${this.files.length===1?'file':'files'}</span></div>
          ${visualPageTools.has(tool.id)?`<div class="df2-page-selection" role="group" aria-label="Page selection" hidden>
            <button type="button" class="df2-subtle" data-select-all-pages aria-label="Select all pages">Select all</button>
            <button type="button" class="df2-subtle" data-clear-pages aria-label="Clear page selection">Clear</button>
            <span data-page-selection-count role="status"></span></div>`:''}
          <div class="df2-rail-list">${this.files.map((file,i)=>`<article class="df2-file" data-file-index="${i}"><span class="df2-file-badge" ${tool.id==='office-pdf'?'data-long':''}>${tool.id==='office-to-pdf'||tool.id==='office-pdf'?esc(file.name.split('.').pop()!.toUpperCase().slice(0,4)):'PDF'}</span><div><b title="${esc(file.name)}">${esc(file.name)}</b><small>${bytes(file.size)}</small></div>
          ${['merge','workflow','batch'].includes(tool.id)?`<button type="button" class="df2-subtle df2-file-preview" data-preview-file="${i}" aria-label="Preview ${esc(file.name)}${tool.id==='merge'?', document '+(i+1):''}" aria-pressed="${this.activeFile===i}">Preview</button>`:''}
          ${tool.multiple?`<div class="df2-file-actions">${tool.id==='merge'&&this.files.length>1?'<span data-merge-drag-handle draggable="true" aria-hidden="true" title="Drag to reorder">⠿</span>':''}<button data-move-up="${i}" aria-label="Move ${esc(file.name)} up" ${i===0?'disabled':''}>↑</button><button data-move-down="${i}" aria-label="Move ${esc(file.name)} down" ${i===this.files.length-1?'disabled':''}>↓</button><button data-remove-file="${i}" aria-label="Remove ${esc(file.name)}"><span class="df2-wide-only" aria-hidden="true">×</span><span class="ph-only">${icon('minus')}</span></button></div><button type="button" class="ph-row" data-ph-file="${i}" aria-label="Actions for ${esc(file.name)}, file ${i+1}"></button><span class="ph-grip" data-ph-grip aria-hidden="true">${icon('grip')}</span>`:''}</article>`).join('')}
          <div class="df2-page-thumbs" role="group" aria-label="Page thumbnails"></div></div>
        </aside>
        <section class="df2-canvas-pane" aria-label="Document preview">
          <div class="df2-canvas-toolbar"><span class="df2-doc-name" title="${esc(this.files[this.activeFile]?.name??this.files[0]?.name??'')}">${esc(this.files[this.activeFile]?.name??this.files[0]?.name??'')}</span>
            ${tool.id==='preview'?viewerButtons():''}<div class="df2-zoom"><button data-page-prev aria-label="Previous page">‹</button><span data-page-label>Page 1</span><button data-page-next aria-label="Next page">›</button><span class="df2-zoom-sep"></span><button data-fit aria-label="Fit page or width" title="Switch between fit width and fit page">Fit</button><button data-zoom-out aria-label="Zoom out">−</button><span data-zoom-label>${Math.round(this.zoom*100)}%</span><button data-zoom-in aria-label="Zoom in">+</button></div></div>
          <div class="df2-page-stage" tabindex="0" aria-label="Scrollable document">${tool.id==='organize'?'<button class="df2-subtle" data-show-grid hidden>← Back to pages</button><div class="df2-page-plan-mount" data-organizer-host></div>':''}<div class="df2-canvas-paper"><canvas data-page-canvas aria-label="PDF page preview" role="img"></canvas></div>
            <p data-render-status role="status" aria-live="polite">Preparing document preview…</p>${isEditor(tool.id)?'<p data-native-preview-status role="status" aria-live="polite"></p>':''}</div>
        </section>
        <aside class="df2-inspector" id="df2-options" data-options-pane aria-label="Tool settings"><div class="df2-pane-title"><strong>${esc(tool.name)}</strong><button type="button" class="df2-close-options" data-close-options aria-label="Close options">×</button></div>
          <p class="df2-inspector-caption">${esc(tool.description)}</p>
          <form data-options>${toolOptions(tool.id)}</form>
          <div class="df2-inspector-help"><b>Original preserved</b><p>We create a new result. Review it before sharing or distributing.</p></div>
        </aside>
      </div>
      <div class="df2-work-bottom"><div class="ph-props" data-ph-props role="group" aria-label="Selected item" hidden></div><div class="df2-run-status" role="status" data-run-status data-idle>Ready to process · ${this.files.length} ${this.files.length===1?'file':'files'}</div>
        <button class="df2-btn df2-btn-outline" data-cancel-processing aria-label="Cancel processing" hidden>Cancel</button>
        ${workToolbar(tool.id)}${tool.multiple?'<button type="button" class="df2-btn df2-btn-outline ph-add" data-change-files>Add files</button>':''}
        <button class="df2-btn df2-btn-outline df2-mobile-options" aria-controls="df2-options" aria-expanded="false" data-mobile-options>Options</button>
        <button class="df2-btn df2-btn-main" data-run ${isEditor(tool.id)||tool.id==='sign-visual'?'disabled':''}><span class="df2-run-label">${esc(tool.action)}</span> <span class="df2-run-short" aria-hidden="true">Save</span><span class="df2-run-arrow" aria-hidden="true">↗</span></button></div>
    <input hidden type="file" data-add-file accept="${tool.accepts}" ${tool.multiple?'multiple':''}>
    </main>`;
    if(this.pageOptions?.tool===tool.id){this.optionValues={...this.pageOptions.values,...this.optionValues};this.pageOptions=null;}
    const form=this.root.querySelector<HTMLFormElement>('[data-options]');if(form)restoreOptions(form,this.optionValues);
    if(tool.id==='redact-secure')this.updateRedactionMethod();
    if(tool.id==='forms')this.updateFormTask();
    if(['ocr','compress','office-to-pdf'].includes(tool.id))this.updateProcessingMode();
    if(tool.id==='watermark'&&form)this.mountWatermarkSettings(form);
    const scanHost=form?.querySelector<HTMLElement>('[data-scan-review]');
    if(scanHost)this.scanReview=mountScanReview(scanHost,()=>this.files,files=>void this.receive(files),{
      corrections:this.photoCorrections,onCorrection:()=>this.invalidateResult()
    });
    form?.addEventListener('submit',event=>{event.preventDefault();void this.execute();});
    const pipelineHost=this.root.querySelector<HTMLElement>('[data-pipeline-editor]');
    if(pipelineHost){if(this.pipelineKind!==tool.id){this.pipelineDraft=createPipelineDraft(tool.id==='batch');this.pipelineKind=tool.id;}this.pipelineEditor=new V2PipelineEditor(pipelineHost,this.pipelineDraft,tool.id==='batch',()=>this.invalidateResult());const report=document.createElement('section');report.dataset.pipelineLive='';report.setAttribute('aria-label','File queue status');this.root.querySelector('.df2-page-stage')?.append(report);this.paintPipelineReport();}
    const details=form?.querySelector<HTMLDetailsElement>('details');if(details)details.open=this.optionValues._advancedOpen===true;
    const add=this.root.querySelector<HTMLInputElement>('[data-add-file]');
    add?.addEventListener('change',()=>{if(add.files){void this.receive([...add.files]);}});
    this.root.querySelector<HTMLInputElement>('[name=readerPage]')?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void this.jumpReaderPage();}});
    if(tool.id==='merge'&&this.files.length>1)this.mountMergeDrag();
    if(tool.id==='pdf-to-images')this.updateExportFormat();
    if(tool.id==='office-pdf')this.updateOfficeOptions();
    if(tool.id==='protect-pdf'||tool.id==='page-numbers')this.syncOptionGroups();
    this.mountPhoneWork();
    if(isDesktop())this.mountDesktopWork();
    void this.loadPreview();
  }
  private mountMergeDrag():void{
    const list=this.root.querySelector<HTMLElement>('.df2-rail-list')!;
    let source:HTMLElement|null=null;
    let destination:HTMLElement|null=null;
    const card=(target:EventTarget|null)=>target instanceof Element?target.closest<HTMLElement>('[data-file-index]'):null;
    const mark=(row:HTMLElement|null)=>{
      destination?.removeAttribute('data-merge-drop-target');
      destination=row===source?null:row;
      destination?.setAttribute('data-merge-drop-target','');
    };
    const clear=()=>{
      mark(null);
      source?.removeAttribute('data-merge-dragging');
      source=null;
    };
    list.addEventListener('dragstart',event=>{
      if(this.busy||!(event.target instanceof Element)||!event.target.closest('[data-merge-drag-handle]')||!event.dataTransfer)return;
      source=card(event.target);
      if(!source)return;
      source.setAttribute('data-merge-dragging','');
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('text/plain',source.dataset.fileIndex!);
    });
    list.addEventListener('dragover',event=>{
      const row=card(event.target);
      if(!source||!row||!event.dataTransfer||this.busy)return;
      event.preventDefault();
      event.dataTransfer.dropEffect=row===source?'none':'move';
      if(row!==destination)mark(row);
    });
    list.addEventListener('dragleave',event=>{
      if(!(event.relatedTarget instanceof Node)||!list.contains(event.relatedTarget))mark(null);
    });
    list.addEventListener('dragend',clear);
    list.addEventListener('drop',event=>{
      const row=card(event.target);
      if(!source||!row||this.busy)return;
      event.preventDefault();
      const from=Number(source.dataset.fileIndex),to=Number(row.dataset.fileIndex);
      clear();
      this.moveFile(from,to);
    });
  }
  private moveFile(from:number,to:number):void{
    if(!this.files[from]||!this.files[to]||from===to)return;
    this.captureOptions();this.invalidateResult();
    this.pipelineReport=null;
    const [file]=this.files.splice(from,1);
    this.files.splice(to,0,file!);
    if(this.activeFile===from)this.activeFile=to;
    else if(from<this.activeFile&&to>=this.activeFile)this.activeFile--;
    else if(from>this.activeFile&&to<=this.activeFile)this.activeFile++;
    this.workspace();
  }
  private mountWatermarkSettings(form:HTMLFormElement):void {
    const mode=form.querySelector<HTMLSelectElement>('[name=watermarkMode]')!;
    const image=form.querySelector<HTMLInputElement>('[data-watermark-image]')!;
    const status=form.querySelector<HTMLElement>('#df2-watermark-image-status')!;
    const showMode=()=>{
      for(const settings of form.querySelectorAll<HTMLFieldSetElement>('[data-watermark-settings]')){
        settings.hidden=settings.disabled=settings.dataset.watermarkSettings!==mode.value;
      }
    };
    const showImage=()=>{status.textContent=this.watermarkImage?'Selected: '+this.watermarkImage.name:'Choose a PNG or JPEG image.';};
    mode.addEventListener('change',showMode);
    image.addEventListener('change',()=>{
      const file=image.files?.[0];
      image.value='';
      if(!file)return;
      try{
        if(!['image/png','image/jpeg'].includes(file.type)&&!/\.(png|jpe?g)$/i.test(file.name))throw Error('Choose a PNG or JPEG watermark image.');
        validateInputBudget([this.files[0]!.size,file.size]);
        this.watermarkImage=file;
        showImage();
      }catch(error){
        status.textContent=(error instanceof Error?error.message:'Invalid image.')+(this.watermarkImage?' Still selected: '+this.watermarkImage.name:'');
      }
    });
    showMode();
    showImage();
  }
  private async loadPreview():Promise<void> {
    const generation=++this.renderId;
    await this.freePreview(false);
    if(generation!==this.renderId)return;
    const file=this.files[this.activeFile]??this.files[0],canvas=this.root.querySelector<HTMLCanvasElement>('[data-page-canvas]'),
      status=this.root.querySelector<HTMLElement>('[data-render-status]');
    if(!file||!canvas||!status)return;
    if(this.tool?.id==='office-to-pdf'||this.tool?.id==='office-pdf'){const local=this.tool.id==='office-pdf';canvas.hidden=true;const paper=this.root.querySelector<HTMLElement>('.df2-canvas-paper'),zoom=this.root.querySelector<HTMLElement>('.df2-zoom');if(paper)paper.hidden=true;if(zoom)zoom.hidden=true;status.textContent=local?'The preview appears after the PDF is created. Your files stay on this device.':'Office preview is available after conversion. Your file stays on this device until you sign in, accept the upload notice and run conversion.';return;}
    if(this.tool?.id==='images-to-pdf'){
      const rail=this.root.querySelector<HTMLElement>('.df2-page-thumbs');
      if(rail){
        this.imagePreview=new V2ImagePreview(this.files,canvas,status,rail);
        await this.imagePreview.mount();
        if(generation!==this.renderId)return;
        const label=this.root.querySelector<HTMLElement>('[data-page-label]');
        if(label)label.textContent='Image 1 / '+this.files.length;
      }
      return;
    }
    try {
      const toolId=this.tool?.id;
      const original=await file.arrayBuffer();
      if(generation!==this.renderId)return;
      let inspection:OperationResult|undefined;
      if(isEditor(toolId)||toolId==='sign-visual'){
        this.message('Inspecting editable PDF page geometry…',true);
        const operation=runWorkerOperation('direct-edit-inspect',
          [{name:file.name,type:file.type||'application/pdf',buffer:original.slice(0)}],{limitHighlights:true},()=>{});
        this.editorInspection=operation;
        try{inspection=await operation.result;}
        finally{if(this.editorInspection===operation)this.editorInspection=null;}
        if(generation!==this.renderId)return;
        if(toolId==='sign-visual'&&inspection.info?.hasSignatures)throw Error('This PDF contains an existing certificate signature. Use a certificate-aware editor to preserve its validity.');
        this.editorCanvasSource=isEditor(toolId)?inspection.outputs[0]?.buffer??null:null;
        const source=this.editorDraft.history.current.source,key=JSON.stringify(source??null);
        if(isEditor(toolId)&&key!==this.nativePreviewKey){
          const result=source?.edits.length?await this.nativeBytes(source):null;
          if(generation!==this.renderId)return;
          this.nativePreviewSource=result;this.nativePreviewKey=key;
        }
      }
      const cached=isEditor(toolId)?(this.nativePreviewSource??this.editorCanvasSource):null;
      const source=cached?.slice(0)??original;
      const controller=await createPreview(source,canvas,status);
      if(generation!==this.renderId){await controller.destroy();return;}
      this.preview=controller;
      const continuous=this.tool?.id==='preview'&&this.phoneView==='continuous',stage=this.root.querySelector<HTMLElement>('.df2-page-stage');
      this.stageWidth=stage?.clientWidth??0;
      if(this.tool?.id==='preview'&&stage)this.mountViewer(controller,stage,file);
      if(continuous&&stage){
        this.root.querySelector('.df2-work')?.classList.add('ph-continuous');
        const mark=(page:number)=>{this.currentPage=page;const field=this.root.querySelector<HTMLInputElement>('[name=readerPage]');if(field&&document.activeElement!==field)field.value=String(page);const label=this.root.querySelector<HTMLElement>('[data-page-label]');if(label)label.textContent='Page '+page+' / '+controller.pageCount;};
        this.phonePages=new PhonePages(stage,controller,this.currentPage,this.zoom,mark,drawn=>this.rememberThumb(file,drawn),(page,sheet)=>{void this.viewer?.dress(page,sheet);},this.fitMode);
        mark(this.currentPage);status.textContent=controller.pageCount+(controller.pageCount===1?' page':' pages');
        const field=this.root.querySelector<HTMLInputElement>('[name=readerPage]'),note=this.root.querySelector<HTMLElement>('[data-reader-status]');if(field)field.max=String(controller.pageCount);
        const readable=(await(await controller.document.getPage(this.currentPage)).getTextContent()).items.some(item=>'str' in item&&item.str.trim());if(generation!==this.renderId)return;
        if(note)note.textContent=readable?'Select text on the page to copy or mark it.':'This page has no selectable text. OCR is needed to recognise text in a scan.';
        const rail=this.root.querySelector<HTMLElement>('.df2-page-thumbs');if(rail&&!isPhone())this.thumbnailRail=mountPdfThumbnailRail(rail,controller);
        return;
      }
      await this.showPage(this.currentPage);
      if(generation!==this.renderId)return;
      if(this.currentPage===1)this.rememberThumb(file,canvas);
      if(this.tool?.id==='preview'){
        const paper=this.root.querySelector<HTMLElement>('.df2-canvas-paper'),readerStatus=this.root.querySelector<HTMLElement>('[data-reader-status]');
        const input=this.root.querySelector<HTMLInputElement>('[name=readerPage]');if(input){input.max=String(controller.pageCount);input.value=String(this.currentPage);}
        if(paper&&readerStatus){
          this.reader=new V2Reader(canvas,paper,readerStatus);
          const layer=document.createElement('div');layer.className='df2-viewer-layer';paper.append(layer);
          const dress=()=>{const box=canvas.getBoundingClientRect(),origin=paper.getBoundingClientRect();layer.replaceChildren();Object.assign(layer.style,{left:box.x-origin.x+'px',top:box.y-origin.y+'px',width:box.width+'px',height:box.height+'px'});void this.viewer?.dress(this.currentPage,layer,false);};
          canvas.addEventListener('docflow-page-rendered',dress);dress();
        }
      }
      if(this.tool?.id==='redact-secure'){
        const paper=this.root.querySelector<HTMLElement>('.df2-canvas-paper'),panel=this.root.querySelector<HTMLElement>('.df2-inspector');
        if(paper&&panel)this.redaction=new V2Redaction(canvas,paper,panel,controller.pageCount,this.redactionDraft,()=>this.invalidateResult(),page=>{void this.showPage(page);},()=>this.busy,async search=>{
          const found=await runWorkerOperation('redact-find',[{name:file.name,type:file.type,buffer:await file.arrayBuffer()}],{...search},()=>{}).result;return JSON.parse(String(found.info?.marks??'[]')) as RedactionRect[];
        });
      }
      if(this.tool?.id==='forms'){
        const host=this.root.querySelector<HTMLElement>('[data-form-host]'),paper=this.root.querySelector<HTMLElement>('.df2-canvas-paper');
        if(host&&paper){this.formFiller=new V2FormFiller(host,canvas,paper,this.formDraft,()=>this.invalidateResult(),page=>this.showPage(page),()=>{const button=this.root.querySelector<HTMLElement>('[data-mobile-options]');if(button?.getClientRects().length){this.root.querySelector('[data-options-pane]')?.classList.add('opened');button.setAttribute('aria-expanded','true');}});
          const filler=this.formFiller,builderHost=this.root.querySelector<HTMLElement>('[data-form-builder]');
          if(builderHost)this.formBuilder=new V2FormBuilder(builderHost,canvas,paper,this.formDraft.builder,controller.pageCount,()=>filler.fieldNames,()=>this.invalidateResult(),page=>this.showPage(page),()=>this.busy,async()=>JSON.parse(String((await runWorkerOperation('forms-detect',[{name:file.name,type:file.type,buffer:await file.arrayBuffer()}],{},()=>{}).result).info?.fields??'[]')) as NewFormField[]);
          this.updateFormTask();await filler.load(file);if(generation!==this.renderId)return;}
      }
      if(inspection&&(isEditor(toolId)||toolId==='sign-visual')){
        const paper=this.root.querySelector<HTMLElement>('.df2-canvas-paper');
        const panel=this.root.querySelector<HTMLElement>('.df2-inspector');
        if(paper&&panel){
          const editor=await V2PageEditor.mount(paper,canvas,panel,file,this.editorDraft,toolId==='sign-visual'?'signature':'edit',inspection);
          if(generation!==this.renderId){editor.dispose();return;}
          this.editor=editor;
          editor.words=async page=>{const document=this.preview?.document;return document?pageWords(await document.getPage(page)):[];};
          this.editor.show(this.currentPage);
          const marks=this.pendingMarks;this.pendingMarks=[];if(marks.length)editor.addMarks(marks);
          this.message(toolId==='sign-visual'?'Draw or type a mark, place it on the page, and review the signed copy.':'Ready to edit supported source content or add text, images and PDF annotations',true);
          const run=this.root.querySelector<HTMLButtonElement>('[data-run]');if(run)run.disabled=false;
          if(isEditor(toolId))this.comments=new V2CommentPanel(panel,{list:()=>editor.commentList(),open:id=>{const page=editor.pageOfComment(id);if(isPhone())this.closeOptions();void (page===this.currentPage?Promise.resolve():this.showPage(page)).then(()=>{if(editor===this.editor)editor.openComment(id);});},
            reply:(id,text)=>editor.replyTo(id,text),removeReply:(id,reply)=>editor.removeReply(id,reply),state:(id,state)=>editor.setCommentState(id,state)},toolId==='annotate'?panel.querySelector('.df2-editor-panel'):null);
          this.mountPhoneEditor(editor);
          if(toolId==='sign-visual'){const host=this.root.querySelector<HTMLElement>('[data-signature-pad-host]');if(host)this.signaturePad=mountSignaturePad(host,this.signatureInk,320);}
          const nativeStatus=this.root.querySelector<HTMLElement>('[data-native-preview-status]');if(nativeStatus&&this.editorDraft.history.current.source?.edits.length){nativeStatus.textContent='Source changes previewed';nativeStatus.toggleAttribute('data-done',true);}
        }
      }
      if(this.tool?.id==='organize'){
        for(const [index,file] of this.organizerDraft.inserted.entries())if(!this.insertedPreviews[index]){const opened=await this.openInserted(file);if(generation!==this.renderId){await opened.destroy();return;}this.insertedPreviews[index]=opened;}
        const host=this.root.querySelector<HTMLElement>('[data-organizer-host]');
        if(host)this.organizer=mountPageOrganizer(host,controller.pageCount,page=>{this.root.querySelector('.df2-work')?.classList.add('df2-page-preview');this.root.querySelector<HTMLButtonElement>('[data-show-grid]')!.hidden=false;void this.showPage(page);},this.organizerDraft,controller,{active:isPhone,changed:()=>this.syncPhoneOrganizer(),source:file=>this.insertedPreviews[file-1]});
      }
      const host=this.root.querySelector<HTMLElement>('.df2-page-thumbs');
      if(host && generation===this.renderId){
        this.thumbnailRail=mountPdfThumbnailRail(host,controller);
        if(this.tool?.id==='pdf-to-images'||visualPageTools.has(this.tool?.id??''))this.syncPageSelection();
        else this.paintSelectedThumbnails();
        const selection=this.root.querySelector<HTMLElement>('.df2-page-selection');if(selection)selection.hidden=false;
      }
    }catch(error){if(generation===this.renderId){const locked=error instanceof Error&&error.name==='PasswordException',message=locked?this.tool?.id==='unlock-pdf'?'This PDF is locked. Enter its password and choose Unlock PDF.':'This PDF has a password. Unlock it first with the tool Unlock PDF.':error instanceof Error?error.message:'Preview unavailable';status.textContent=message;canvas.hidden=locked;if(this.tool&&!['unlock-pdf','repair-pdf','protect-pdf'].includes(this.tool.id))void this.explain(error);if(isEditor(this.tool?.id)||this.tool?.id==='sign-visual'){this.message(message);this.root.querySelectorAll<HTMLButtonElement>('[data-signature-place],[data-signature-type],[data-run]').forEach(button=>{button.disabled=true;});}}}
  }
  private async nativeBytes(source:NativeEditPlan):Promise<ArrayBuffer>{
    const file=this.files[0];if(!file)throw Error('Choose a PDF first.');
    this.nativeOperation=runWorkerOperation('native-edit-preview',[{name:file.name,type:'application/pdf',buffer:await file.arrayBuffer()}],{source,hideEditableHighlights:this.editorCanvasSource!==null},()=>{});
    return (await this.nativeOperation.result).outputs[0]!.buffer;
  }
  private async syncNativePreview(provided?:ArrayBuffer):Promise<void>{
    const source=this.editorDraft.history.current.source,key=JSON.stringify(source??null);
    if(key===this.nativePreviewKey)return;
    const generation=++this.nativeGeneration,render=this.renderId,file=this.files[0];
    this.nativeOperation?.cancel();this.nativeOperation=null;this.nativePreviewBusy=true;
    const state=this.root.querySelector<HTMLElement>('[data-native-preview-status]');if(state){state.textContent='Preparing source preview…';state.removeAttribute('data-done');}
    try{
      const bytes=provided??(source?.edits.length?await this.nativeBytes(source):this.editorCanvasSource??await file!.arrayBuffer());
      if(generation!==this.nativeGeneration||render!==this.renderId||key!==JSON.stringify(this.editorDraft.history.current.source??null))return;
      this.nativePreviewSource=source?.edits.length?bytes.slice(0):null;this.nativePreviewKey=key;
      const canvas=this.root.querySelector<HTMLCanvasElement>('[data-page-canvas]'),status=this.root.querySelector<HTMLElement>('[data-render-status]');if(!canvas||!status)return;
      this.thumbnailRail?.dispose();this.thumbnailRail=null;
      await this.freePreview(false);if(generation!==this.nativeGeneration||render!==this.renderId)return;
      const controller=await createPreview(bytes.slice(0),canvas,status);
      if(generation!==this.nativeGeneration||render!==this.renderId){await controller.destroy();return;}
      this.preview=controller;await this.showPage(this.currentPage);
      if(generation!==this.nativeGeneration||render!==this.renderId)return;
      const host=this.root.querySelector<HTMLElement>('.df2-page-thumbs');if(host)this.thumbnailRail=mountPdfThumbnailRail(host,controller);
      if(state){state.textContent='Source changes previewed';state.toggleAttribute('data-done',true);}
    }catch(e){if(generation===this.nativeGeneration){if(state)state.textContent=e instanceof Error?e.message:'Source preview failed.';this.nativePreviewKey='';}}
    finally{if(generation===this.nativeGeneration){this.nativeOperation=null;this.nativePreviewBusy=false;}}
  }
  private async showPage(page:number):Promise<void> {
    const controller=this.preview;if(!controller)return;
    if(this.phonePages){
      const zoom=this.root.querySelector<HTMLElement>('[data-zoom-label]');if(zoom)zoom.textContent=Math.round(this.zoom*100)+'%';
      if(!this.phonePages.adjust(this.zoom,this.fitMode))this.phonePages.go(page);return;
    }
    const request=++this.pageNavigationGeneration;
    const selectedPage=Math.max(1,Math.min(page,controller.pageCount));
    const requestedZoom=this.zoom,requestedFit=this.fitMode;
    this.reader?.clear();
    this.formFiller?.clearPage();this.formBuilder?.clearPage();
    this.redaction?.clearPage();
    // Items added while the next page is still being drawn belong to that page.
    if(selectedPage!==this.currentPage)this.editor?.show(selectedPage);
    this.currentPage=selectedPage;
    const pageInput=this.root.querySelector<HTMLInputElement>('[name=readerPage]');if(pageInput)pageInput.value=String(selectedPage);
    const label=this.root.querySelector<HTMLElement>('[data-page-label]');
    if(label)label.textContent='Page '+selectedPage+' / '+controller.pageCount;
    const zoom=this.root.querySelector<HTMLElement>('[data-zoom-label]');if(zoom)zoom.textContent=Math.round(requestedZoom*100)+'%';
    const pdfPage=await controller.document.getPage(selectedPage);
    // A later page/zoom request may already be in flight. Never size the
    // latest page using an earlier page's geometry or repaint a stale overlay.
    if(controller!==this.preview||request!==this.pageNavigationGeneration)return;
    const pageSize=pdfPage.getViewport({scale:1});
    const stage=this.root.querySelector<HTMLElement>('.df2-page-stage');
    const style=stage?getComputedStyle(stage):null,sides=style?parseFloat(style.paddingLeft)+parseFloat(style.paddingRight):0;
    const width=Math.max(100,(stage?.clientWidth??700)-Math.max(isPhone()?16:32,sides)),height=Math.max(100,(stage?.clientHeight??800)-32);
    const fit=requestedFit==='page'?Math.min(width/pageSize.width,height/pageSize.height):width/pageSize.width;
    await controller.render(selectedPage,Math.max(.1,Math.min(4,fit*requestedZoom)));
    if(controller!==this.preview||request!==this.pageNavigationGeneration)return;
    this.editor?.show(selectedPage);
  }
  private async freePreview(invalidate=true):Promise<void> {
    ++this.pageNavigationGeneration;
    ++this.ocrPreviewGeneration;
    this.formFiller?.dispose();this.formFiller=null;
    this.formBuilder?.dispose();this.formBuilder=null;
    this.editorInspection?.cancel();this.editorInspection=null;
    if(invalidate){++this.renderId;this.editorCanvasSource=null;}
    this.phonePages?.dispose();this.phonePages=null;
    this.viewer?.dispose();this.viewer=null;
    this.reader?.dispose();this.reader=null;
    this.redaction?.dispose();this.redaction=null;
    ++this.signatureGeneration;this.signaturePad?.dispose();this.signaturePad=null;
    this.insertedPreviews.splice(0).forEach(opened=>void opened.destroy().catch(()=>{}));
    const current=this.preview;this.preview=null;
    if(current)await current.destroy().catch(()=>{});
  }
  private freeLinks():void{this.links.forEach(url=>URL.revokeObjectURL(url));this.links=[];}
  private results():void {
    const tool=this.tool!,value=this.result;
    if(!value){this.workspace();return;}
    this.keepTab();
    // The original file may carry a hostile or misleading filename even when
    // no user-initiated rename occurs. Sanitize before downloads, sharing,
    // archive creation and handoff use the exported name.
    const names=safeResultFilenames(value.outputs);
    value.outputs.forEach((output,index)=>{output.name=names[index]!;});
    value.outputs.forEach(output=>{if(output.type==='application/pdf'&&output.buffer.byteLength)this.recents.addResult(output.buffer,output.name,output.type);});
    this.resultSaved=false;this.releasePhone();
    this.disposeReview?.();this.disposeReview=null;
    this.freeLinks();
    const outputBlobs=value.outputs.map(output=>new Blob([output.buffer],{type:output.type}));
    const downloads=value.outputs.map((output,index)=>{
      const url=URL.createObjectURL(outputBlobs[index]!);this.links.push(url);
      return `<div class="df2-result-file"><a class="df2-output" data-result-output="${index}" href="${url}" download="${esc(output.name)}"><span class="df2-output-icon">↓</span><span><b>${esc(output.name)}</b><small>${bytes(output.buffer.byteLength)} · Ready to download</small></span><strong>Download <span class="df2-wide-only">→</span></strong></a></div>`;
    }).join('');
    const pdfs=value.outputs.filter(output=>output.type==='application/pdf'&&output.buffer.byteLength>0);
    const exportPreview=!this.review&&tool.id!=='protect-pdf'&&pdfs.length?`<details class="df2-result-handoff df2-export-preview" data-export-pdf-review>
      <summary>Preview exported PDF</summary>
      ${pdfs.length>1?select('previewPdf','PDF to preview',pdfs.map((pdf,index)=>[String(index),esc(pdf.name)])):''}
      <section data-export-pdf-canvas></section>
    </details>`:'';
    const rename=value.outputs.length?`<details class="df2-result-handoff">
      <summary>Rename downloads</summary>
      <form data-result-rename>
        ${value.outputs.length>1?select('output','File to rename',value.outputs.map((output,index)=>[String(index),esc(output.name)])):''}
        <label class="df2-control">Output filename<input name="filename" maxlength="110" required autocomplete="off" value="${esc(value.outputs[0]!.name)}"></label>
        <button type="submit" class="df2-btn df2-btn-outline">Save filename</button>
        <p role="status"></p>
      </form>
    </details>`:'';
    const destinations=activeTools.filter(candidate=>candidate.id!==tool.id
      &&candidate.accepts.split(',').includes('application/pdf')
      &&(tool.id!=='protect-pdf'||candidate.id==='unlock-pdf'));
    const handoff=pdfs.length&&destinations.length?`<details class="df2-result-handoff" ${pdfs.length===1?'data-one-pdf':''}>
      <summary>Use PDF in another tool</summary>
      <form data-result-handoff>
        ${pdfs.length>1?`<label class="df2-control">PDF result<select name="pdf" required><option value="">Choose a PDF</option>${pdfs.map((file,index)=>`<option value="${index}">${esc(file.name)}</option>`).join('')}</select></label>`:''}
        <label class="df2-control">Next tool<select name="tool" required><option value="">Choose a tool</option>${destinations.map(candidate=>`<option value="${candidate.id}">${esc(candidate.name)}</option>`).join('')}</select></label>
        <p id="df2-handoff-note">${clearsHistory(tool.id)?'Open the selected PDF on this device. This clears earlier workspaces from revision history.':'Open the selected PDF on this device. Previous revision can reopen the result while it remains in this tab’s history.'} Download any results you want to keep.</p>
        <button class="df2-btn df2-btn-outline" type="submit" aria-describedby="df2-handoff-note">Open selected PDF</button>
        <p data-handoff-status role="status"></p>
      </form>
    </details>`:'';
    const compression=tool.id==='compress'?compressionSummary(value.info):null;
    const compressionMarkup=compression?`<section class="df2-compression-summary" data-compression-summary aria-label="Compression results"><strong>${compression.savedBytes>0?compression.percent+'% smaller':'No size reduction'}</strong><p>Original ${bytes(compression.input)} → Result ${bytes(compression.output)}</p><p>${value.info?.provider?'Review image detail and page appearance in the exported PDF.':(compression.recompressed?compression.recompressed+(compression.recompressed===1?' image':' images')+' compressed. ':'')+'Text and drawings are unchanged.'}</p>${compression.savedBytes?'':'<p>This document may already be optimised or use unsupported image encodings. Your original is available below.</p>'}</section>`:'';
    // What was found comes first; the reports to download come after it.
    const findings=tool.id==='compare'||tool.id==='text-search';
    const warning=value.info?.warning?`<p class="df2-review-warning" role="status">${tool.id==='repair-pdf'?(Number(value.info.expectedPages)>Number(value.info.recoveredPages)?`The file was badly damaged. DocFlow saved ${Number(value.info.recoveredPages)} of ${Number(value.info.expectedPages)} pages. The rest is missing from the file.`:'The file was damaged. DocFlow rebuilt its structure. Please look through all pages, because lost content cannot be brought back.'):esc(String(value.info.warning))}</p>`:'';
    this.root.innerHTML=this.header()+`<main id="df2-main" class="df2-result">${phoneBar(tool.name,'')}${this.crumbs()}${this.progress()}
      <div class="df2-result-card"><span class="df2-result-check ${this.review?.kind==='pipeline'?'df2-result-queue':''}" aria-hidden="true">${this.review?.kind==='pipeline'?'≡':'✓'}</span><p class="df2-overline">${this.review?.kind==='pipeline'?'QUEUE FINISHED':'DOCUMENT READY'}</p>
        <h1>${this.review?.kind==='pipeline'?'Your queue results.':this.review?.kind==='images'?'Your images are ready.':this.review?.kind==='pdf'?'Your PDF is ready.':this.review?'Your analysis is ready.':tool.id==='metadata'?'About this PDF':'Your document is ready.'}</h1><p>${this.review?.kind==='pipeline'?'Check each file status and review the completed PDFs. Return to editing to retry failed or cancelled files with their original settings.':this.review?.kind==='images'?'Review each extracted image below. Download a PNG or the complete ZIP archive.':this.review?.kind==='pdf'?'Review the actual exported PDF below before downloading and sharing.':this.review?'Review the findings below and download the detailed reports.': 'Your original file has not been overwritten.'}</p>
        ${warning}${compressionMarkup}
        ${findings?'<div data-v2-review-container></div>':''}
        <div class="df2-downloads">${downloads||(tool.id==='metadata'&&value.info?documentProperties(this.files[0]?.name??'',value.info):'<p>There is no file to download here.</p>')}</div>
        ${this.review?.kind==='pipeline'&&value.outputs.length?'<button type="button" class="df2-btn df2-btn-outline" data-pipeline-zip>Prepare ZIP of completed PDFs</button><p data-pipeline-zip-status role="status"></p>':''}
        ${this.phoneNext(pdfs,destinations)}
        <div class="df2-result-actions"><button class="df2-btn df2-btn-outline" data-return-edit>Return to editing</button><button class="df2-btn df2-btn-outline" data-again>Start another file</button><a class="df2-btn df2-btn-subtle" href="#/">See all tools →</a></div>
        ${this.revisionControls()}
        ${rename}
        ${handoff}
        ${exportPreview}
        ${this.review&&!findings?'<div data-v2-review-container></div>':''}
        ${value.info&&this.review?.kind!=='pipeline'?`<details class="df2-result-info"><summary>Processing details</summary><pre>${esc(JSON.stringify(value.info,null,2))}</pre></details>`:''}
      </div></main>`;
    if(tool.id!=='protect-pdf')this.root.querySelectorAll<HTMLAnchorElement>('[data-result-output]').forEach((link,index)=>addFileSharing(link,outputBlobs[index]!));
    const handoffForm=this.root.querySelector<HTMLFormElement>('[data-result-handoff]');
    this.root.querySelectorAll<HTMLButtonElement>('[data-ph-next]').forEach(button=>button.addEventListener('click',()=>{
      const destination=destinations.find(candidate=>candidate.id===button.dataset.phNext),output=pdfs[Number(button.dataset.phOutput??0)];
      if(!destination||!output||!handoffForm)return;
      this.viewerFile=this.recents.addResult(output.buffer,output.name,output.type).file;
      void this.openResultInTool(handoffForm,{result:value,toolId:destination.id,file:this.viewerFile},destination);
    }));
    handoffForm?.addEventListener('submit',event=>{
      event.preventDefault();
      const selection=new FormData(handoffForm);
      const destination=destinations.find(candidate=>candidate.id===selection.get('tool'));
      const index=selection.get('pdf');
      const fileIndex=typeof index==='string'&&/^\d+$/.test(index)?Number(index):-1;
      const output=pdfs[pdfs.length===1?0:fileIndex];
      if(destination&&output){
        const file=new File([output.buffer],output.name,{type:output.type});
        void this.openResultInTool(handoffForm,{result:value,toolId:destination.id,file},destination);
      }
    });
    this.mountResultRename(value,pdfs);
    if(compression&&!compression.savedBytes&&this.files[0]){
      const source=document.createElement('a');const url=URL.createObjectURL(this.files[0]);this.links.push(url);
      source.href=url;source.download=this.files[0].name;source.className='df2-btn df2-btn-outline';source.textContent='Download original';
      this.root.querySelector('.df2-downloads')?.append(source);
    }
    if(this.review){
      const host=this.root.querySelector<HTMLElement>('[data-v2-review-container]');
      if(host)this.disposeReview=mountReview(host,this.review);
    }else {
      const panel=this.root.querySelector<HTMLDetailsElement>('[data-export-pdf-review]');
      if(panel)this.disposeReview=mountExportPdfReview(panel,pdfs);
    }
  }
  /** Phone results continue in the document or in another tool with one tap. */
  private phoneNext(pdfs:OutputFile[],destinations:V2Tool[]):string {
    if(!pdfs.length||!destinations.some(tool=>tool.id==='preview'))return '';
    const next=['edit-pdf','annotate','organize','sign-visual','merge','compress','protect-pdf'].map(id=>destinations.find(tool=>tool.id===id)).filter(tool=>tool!==undefined).slice(0,5);
    return `<section class="ph-only ph-next" aria-label="Next steps">${pdfs.map((pdf,index)=>`<button type="button" class="ph-pill" data-ph-next="preview" data-ph-output="${index}">${icon('eye')}<span>Open ${pdfs.length>1?esc(pdf.name):'document'}</span></button>`).slice(0,12).join('')}
      ${pdfs.length===1?`<h2>Keep working</h2><ul class="ph-rows">${next.map(tool=>`<li><button type="button" data-ph-next="${tool.id}">${toolIcon(tool.id)}<span><b>${esc(tool.name)}</b></span>${icon('chevron')}</button></li>`).join('')}</ul>`:''}</section>`;
  }
  private mountResultRename(result:OperationResult,pdfs:OutputFile[]):void{
    const form=this.root.querySelector<HTMLFormElement>('[data-result-rename]');
    if(!form)return;
    const picker=form.querySelector<HTMLSelectElement>('[name=output]');
    const input=form.querySelector<HTMLInputElement>('[name=filename]')!;
    const status=form.querySelector<HTMLElement>('[role=status]')!;
    picker?.addEventListener('change',()=>{
      input.value=result.outputs[picker.selectedIndex]!.name;
      status.textContent='';
    });
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(this.handoffCheck||this.result!==result)return;
      const index=picker?.selectedIndex??0;
      const output=result.outputs[index];
      if(!output)return;
      const name=outputFilename(input.value,output.name);
      if(result.outputs.some(other=>other!==output&&other.name.toLowerCase()===name.toLowerCase())){
        status.textContent='Another download already uses that filename.';
        return;
      }
      if(name!==output.name){
        output.name=name;if(output.type==='application/pdf')this.recents.addResult(output.buffer,name,output.type);
        const link=this.root.querySelector<HTMLAnchorElement>(`[data-result-output="${index}"]`)!;
        link.download=name;
        link.querySelector('b')!.textContent=name;
        link.dispatchEvent(new Event('docflow-output-renamed'));
        if(picker)picker.options[index]!.text=name;
        const pdfIndex=pdfs.indexOf(output);
        const handoff=this.root.querySelector<HTMLOptionElement>(`[data-result-handoff] [name=pdf] option[value="${pdfIndex}"]`);
        if(handoff)handoff.text=name;
        const exportPanel=this.root.querySelector<HTMLElement>('[data-export-pdf-review]');
        if(exportPanel&&pdfIndex>=0){
          const exportPicker=exportPanel.querySelector<HTMLSelectElement>('select');
          if(exportPicker)exportPicker.options[pdfIndex]!.text=name;
          const title=exportPanel.querySelector('h2');
          if(title&&(exportPicker?.selectedIndex??0)===pdfIndex)title.textContent=name;
        }
        const preview=this.root.querySelector<HTMLSelectElement>('[data-pipeline-preview-select]');
        if(preview){
          preview.options[index]!.text=name;
          const title=this.root.querySelector<HTMLElement>('[data-pipeline-preview] h2');
          if(title&&preview.selectedIndex===index)title.textContent='Review '+name;
          this.clearPipelineZip();
        }
      }
      input.value=name;
      status.textContent='Saved as '+name+'.';
    });
  }
  private async openResultInTool(form:HTMLFormElement,handoff:ResultHandoff,destination:V2Tool):Promise<void>{
    const current=()=>form.isConnected&&this.stage==='result'&&this.result===handoff.result
      &&location.hash===this.lastRouteHash;
    if(this.handoffCheck||!current())return;

    const controller=new AbortController();
    this.handoffCheck=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]);
    const controls=[...form.querySelectorAll<HTMLSelectElement|HTMLButtonElement>('select,button'),
      ...this.root.querySelectorAll<HTMLButtonElement>('[data-revision]:enabled,[data-result-rename] button')];
    const status=form.querySelector<HTMLElement>('[data-handoff-status]')!;
    controls.forEach(control=>{control.disabled=true;});
    status.textContent='Checking the PDF…';
    try{
      await validateHandoffFile(destination,handoff.file,signal);
      signal.throwIfAborted();
    }catch(error){
      if(current()&&!controller.signal.aborted){
        status.textContent=signal.aborted?'Checking this PDF timed out. Try again or download the result.':
          error instanceof Error?error.message:'This PDF cannot be opened in the selected tool.';
      }
      return;
    }finally{
      if(this.handoffCheck===controller)this.handoffCheck=null;
      controls.forEach(control=>{control.disabled=false;});
      if(controller.signal.aborted&&form.isConnected)status.textContent='';
    }
    if(!current()||controller.signal.aborted)return;
    history.pushState(null,'',base+handoff.toolId+'/work');
    await this.navigate({kind:'handoff',handoff});
  }
  private async execute():Promise<void>{
    const tool=this.tool;
    if(tool&&['workflow','batch'].includes(tool.id)){await this.executePipeline('run');return;}
    if(this.busy||!tool||(!tool.operation&&!['office-pdf','office-to-pdf','ocr','redact-secure','preview','pdf-to-images','extract-images','text-search','compare','protect-pdf','unlock-pdf','repair-pdf'].includes(tool.id))||!this.files.length)return;
    if(tool.id==='merge'&&this.files.length<2){this.message('Choose at least two PDFs to merge.');return;}
    if(tool.id==='compare'&&this.files.length!==2){this.message('Choose exactly two PDFs, A then B, to compare.');return;}
    const form=this.root.querySelector<HTMLFormElement>('[data-options]');
    if(!form)return;
    const options=readOptions(form);
    const imageWatermark=tool.id==='watermark'&&options.watermarkMode==='image';
    const watermarkImage=imageWatermark?this.watermarkImage:null;
    if(imageWatermark&&!form.reportValidity())return;
    if(imageWatermark&&!watermarkImage){this.message('Choose a PNG or JPEG watermark image.');return;}
    if(imageWatermark)options.rotation=options.imageRotation;
    if(tool.id==='office-to-pdf'||['ocr','compress'].includes(tool.id)&&form.querySelector<HTMLSelectElement>('[name=processingMode]')?.value==='server'){this.serverProcessing?.start(this.files[0]!);return;}
    if(tool.id==='ocr'){if(!form.reportValidity())return;try{scanOptions(options);}catch(error){this.message(error instanceof Error?error.message:'Invalid recognition settings.');return;}}
    const addingFields=tool.id==='forms'&&options.formTask==='create';
    if(tool.id==='forms'){try{if(!this.formFiller||!this.formBuilder)throw Error('Wait for the form preview to finish loading.');if(addingFields)options.fieldDefinitions=this.formBuilder.exportFields();else options.values=this.formFiller.exportValues();}catch(error){this.message(error instanceof Error?error.message:'Form fields could not be read.');return;}}
    if(tool.id==='redact-secure'){
      if(!this.redaction){this.message('Wait for the redaction preview to finish loading.');return;}
      if(this.redaction.hasPending){this.message('Finish drawing the current area before processing.');return;}
      if(!this.redactionDraft.marks.length){this.message('Mark at least one redaction area before processing.');return;}
      if(options.redactionMethod==='pictures'){
        if(!options.confirmRasterization){this.message('Please confirm that every page becomes a picture.');return;}
        if((this.preview?.pageCount??0)>REDACTION_MAX_PAGES){this.message('Pages as pictures supports up to 100 pages. Choose "Keep the text" for this document.');return;}
      }
    }
    if(['protect-pdf','unlock-pdf'].includes(tool.id)){
      const password=String(options.securityPassword??'');
      const length=new TextEncoder().encode(password).byteLength;
      const limits=tool.id==='protect-pdf'&&options.restrict===true,owner=String(options.permissionsPassword??'');
      if(!password&&!limits){this.message('Enter the PDF password.');return;}
      if(limits){
        const size=new TextEncoder().encode(owner).byteLength;
        if(size<8||size>127){this.message('Enter a permissions password with 8–127 characters.');return;}
        if(owner===password){this.message('Use a permissions password that differs from the password for opening.');return;}
      }
      if(password&&(length>127||(tool.id==='protect-pdf'&&length<8))){
        this.message('Password must use '+(tool.id==='protect-pdf'?'8–127':'1–127')+' UTF-8 bytes.');return;
      }
      if(tool.id==='protect-pdf'&&String(options.confirmPassword??'')!==password){
        this.message('The confirmation password does not match.');return;
      }
    }
    this.disposeReview?.();this.disposeReview=null;this.review=null;
    if(isEditor(tool.id)){
      if(!this.editor){this.message('Wait for the document editor to finish loading.');return;}
      if(this.editor.nativeBusy||this.nativePreviewBusy){this.message('Wait for the source change and preview to finish.');return;}
      if(this.editor.hasPendingSource){this.message('Apply or discard unapplied source text before exporting.');return;}
      try{options.plan=this.editor.prepareExport();}
      catch(error){this.message(error instanceof Error?error.message:'The edits could not be prepared.');return;}
    }
    if(tool.id==='sign-visual'){
      if(!this.editor){this.message('Wait for signature placement to finish loading.');return;}
      const plan=this.editor.prepareExport();if(!plan.objects.length){this.message('Add your signature or fill in something first.');return;}
      options.plan=plan;options.requireUnsigned=true;
    }
    if(tool.id==='organize'){
      if(!this.organizer){this.message('Wait for the page preview to finish loading.');return;}
      const part=this.extracting?this.organizer.selectedPages():null,extracting=this.extracting;this.extracting=false;
      if(extracting&&!part){this.message('Select the pages to extract first.');return;}
      options.order=(part?.order??this.organizer.getOrder()).join(',');options.rotations=(part?.turns??this.organizer.getTurns()).join(',');options.sources=(part?.sources??this.organizer.getSources()).join(',');if(part)options.extract=true;
    }
    if(tool.id==='rotate')options.degrees=Number(options.degrees);
    if(tool.id==='split')options.individualPdfResults=options.splitOutput==='pdfs';
    if(tool.id==='compress'){
      Object.assign(options,compressionSettings(options));
    }
    const previewPageCount=this.preview?.pageCount;
    if(previewPageCount&&visualPageTools.has(tool.id)&&(tool.id!=='split'||options.mode==='selected'||options.mode==='ranges')){
      try{
        if(tool.id==='split'&&options.mode==='ranges')parseSplitRanges(String(options.ranges??''),previewPageCount);
        else {
          const pages=parseRequiredPageSelection(String(options.pages??''),previewPageCount);
          if(tool.id==='remove-pages'&&pages.length===previewPageCount)throw Error('Keep at least one page in the PDF.');
        }
      }catch(error){this.message(error instanceof Error?error.message:'Enter a valid page range.');return;}
    }
    const button=this.root.querySelector<HTMLButtonElement>('[data-run]');
    const generation=++this.processingGeneration;
    this.setProcessing(true);this.message('Preparing files…');
    const progressMessage=(message:string)=>{if(generation===this.processingGeneration)this.message(message);};
    try{
      let sourceFiles=watermarkImage?[...this.files,watermarkImage]:tool.id==='organize'?[...this.files,...this.organizerDraft.inserted]:this.files;
      if(this.scanReview){
        const abort=new AbortController();
        this.cancel=()=>abort.abort();
        sourceFiles=await this.scanReview.inputs(abort.signal,(done,total)=>progressMessage('Preparing photo '+done+' of '+total));
        validateInputBudget(sourceFiles.map(file=>file.size));
      }
      if(generation!==this.processingGeneration)return;
      const input=await Promise.all(sourceFiles.map(async f=>({name:f.name,type:f.type,buffer:await f.arrayBuffer()})));
      if((isEditor(tool.id)||tool.id==='sign-visual')&&this.editor?.containsText){
        const response=await fetch(`${import.meta.env.BASE_URL}fonts/DocFlowSans.woff`);
        if(!response.ok)throw Error('Editor font unavailable. Reconnect and retry.');
        input.push({name:'DocFlowSans.woff',type:'font/ttf',buffer:await response.arrayBuffer()});
      }
      if(generation!==this.processingGeneration)return;
      let result:OperationResult;
      if(tool.id==='office-pdf'){
        const abort=new AbortController();let active:RunningOperation|null=null;this.cancel=()=>{abort.abort();active?.cancel();};
        result=await this.createOfficePdf(this.files,options,abort.signal,progressMessage,job=>{active=job;});
        if(generation!==this.processingGeneration)return;
        this.review={kind:'pdf',title:'Review the PDF',buffer:result.outputs[0]!.buffer};
      }else if(tool.id==='ocr'){
        const abort=new AbortController();this.cancel=()=>abort.abort();
        const {ocrPdf}=await import('../pdf/localOcr');
        if(generation!==this.processingGeneration){abort.abort();return;}
        const report=await ocrPdf(input[0]!.buffer,{language:[...new Set([String(options.language||'eng'),String(options.language2??'')])].filter(Boolean).join('+'),pages:String(options.pages??''),skipExistingText:options.skipExistingText!==false,preprocessing:scanOptions(options)},(done,total,note)=>progressMessage(note+' · '+done+' of '+total+' selected pages'),abort.signal);
        result=report.output;
        if(generation===this.processingGeneration)this.review={kind:'pdf',title:'Review searchable OCR PDF',buffer:result.outputs[0]!.buffer};
      }else if(tool.id==='redact-secure'){
        const marks=this.redactionDraft.marks.map(mark=>({...mark}));
        if(options.redactionMethod!=='pictures'){
          const running=runWorkerOperation('redact',input.slice(0,1),{marks,color:options.redactColor,label:options.redactLabel,sanitize:options.redactSanitize===true},p=>progressMessage(p.message+' · '+p.percent+'%'));this.cancel=running.cancel;
          result=await running.result;result.info!.warning=redactionNotes(result.info!);
        }else{
        const abort=new AbortController();this.cancel=()=>abort.abort();
        result=await redactPdf(input[0]!.buffer,marks,event=>progressMessage(event.message+' · '+Math.round(event.current*100/Math.max(1,event.total))+'%'),abort.signal,Number(options.redactionDpi??115.2));
        }
        if(generation!==this.processingGeneration)return;
        this.review={kind:'pdf',title:'Review redacted PDF',buffer:result.outputs[0]!.buffer};
      }else if(tool.id==='preview'){
        result={outputs:[{name:this.files[0]!.name,type:'application/pdf',buffer:input[0]!.buffer}],info:{originalBytesUnchanged:true,pageCount:this.preview?.pageCount??0}};
      }else if(tool.id==='text-search'){
        let cancelled=false;
        this.cancel=()=>{cancelled=true;};
        const query=String(options.query??'').trim();
        const extracted=await extractAndSearchText(input[0]!.buffer,query,
          (done,total)=>progressMessage('Reading page '+done+' of '+total+' · '+Math.round(done*100/Math.max(1,total))+'%'),
          ()=>cancelled||generation!==this.processingGeneration);
        if(cancelled||generation!==this.processingGeneration)return;
        result=extracted.result;
        this.review={kind:'text',query,hits:extracted.hits,pageCount:extracted.pageCount,scannedPages:extracted.scannedPages};
      }else if(tool.id==='pdf-to-images'&&options.format==='text'){
        let cancelled=false;this.cancel=()=>{cancelled=true;};
        const extracted=await extractAndSearchText(input[0]!.buffer,'',(done,total)=>progressMessage('Reading page '+done+' of '+total),()=>cancelled||generation!==this.processingGeneration);
        if(cancelled||generation!==this.processingGeneration)return;
        if(extracted.scannedPages===extracted.pageCount)throw Error('This PDF has no selectable text. Use OCR scanned PDF first.');
        result=extracted.result;
        this.review={kind:'text',query:'',hits:[],pageCount:extracted.pageCount,scannedPages:extracted.scannedPages};
      }else if(tool.id==='extract-images'){
        let cancelled=false;this.cancel=()=>{cancelled=true;};
        const extracted=await extractEmbeddedImages(input[0]!.buffer,(message,percent)=>progressMessage(message+' · '+Math.round(percent)+'%'),()=>cancelled||generation!==this.processingGeneration);
        if(cancelled||generation!==this.processingGeneration)return;
        const buffer=await extracted.blob.arrayBuffer();
        if(cancelled||generation!==this.processingGeneration)return;
        this.review={kind:'images',images:extracted.images,skipped:extracted.skipped};
        result={outputs:[{name:'embedded-images.zip',type:'application/zip',buffer}],info:{extractedImages:extracted.count,skippedRasterOperations:extracted.skipped.length,format:'Decoded PNG; original compressed streams are not preserved'}};
      }else if(tool.id==='compare'){
        let cancelled=false;
        this.cancel=()=>{cancelled=true;};
        const comparison=await comparePdfs(input[0]!.buffer,input[1]!.buffer,
          {mode:options.mode==='text'||options.mode==='visual'?options.mode:'both',
           maxPages:Number(options.maxPages??500)},
          (done,total)=>progressMessage('Comparing page pair '+done+' of '+total+' · '+Math.round(done*100/Math.max(1,total))+'%'),
          ()=>cancelled||generation!==this.processingGeneration);
        if(cancelled||generation!==this.processingGeneration)return;
        this.review={kind:'compare',comparison};
        const outputs=await Promise.all([
          comparison.report.arrayBuffer().then(buffer=>({name:'comparison-report.txt',type:'text/plain',buffer})),
          comparison.htmlReport.arrayBuffer().then(buffer=>({name:'comparison-report.html',type:'text/html',buffer}))
        ]);
        const marked=options.mode==='visual'?null:await import('../pdf/comparisonMarks').then(async({markChanges})=>markChanges(await this.files[1]!.arrayBuffer(),comparison.rows)).catch(()=>null);if(cancelled||generation!==this.processingGeneration)return;
        if(marked)outputs.push({name:'new-version-with-changes-marked.pdf',type:'application/pdf',buffer:marked.slice().buffer});
        result={outputs,info:{leftPages:comparison.leftPages,rightPages:comparison.rightPages,
          pagesCompared:comparison.pagesCompared,changedPages:comparison.changedPages,limited:comparison.limited}};
      }else if(['protect-pdf','unlock-pdf','repair-pdf'].includes(tool.id)){
        const operation=tool.id==='protect-pdf'?'protect':tool.id==='unlock-pdf'?'unlock':'repair';
        const password=operation==='repair'?'':String(options.securityPassword??'');
        const restrictions=()=>operation==='protect'&&options.restrict===true?{ownerPassword:String(options.permissionsPassword),print:options.allowPrint as 'none',edit:options.allowEdit as 'none',copy:options.allowCopy===true}:undefined;
        const running=runQpdfOperation(operation,input[0]!,password,p=>progressMessage(p.message+' · '+p.percent+'%'),restrictions());
        this.cancel=running.cancel;
        const verify=async(candidate:OperationResult,note:string):Promise<OperationResult>=>{
          const bytes=candidate.outputs[0]?.buffer;if(!bytes)throw Error('The PDF engine returned no file.');
          if(generation!==this.processingGeneration)throw new DOMException('Operation cancelled','AbortError');
          const validation=new AbortController();this.cancel=()=>validation.abort();
          await verifyRepairedPdf(bytes,validation.signal,(page,total)=>progressMessage(note+' '+page+' of '+total),operation==='protect'?password:undefined);return candidate;
        };
        if(operation==='repair'){
          try{result=await verify(await running.result,'Validating repaired page');}
          catch(error){
            if(generation!==this.processingGeneration||error instanceof DOMException&&error.name==='AbortError')throw error;
            // The usual repair found no way into the file, so its pages are collected one by one.
            progressMessage('Looking for pages that can be saved…');const saving=runWorkerOperation('salvage',[{name:this.files[0]!.name,type:'application/pdf',buffer:await this.files[0]!.arrayBuffer()}],{},p=>progressMessage(p.message));this.cancel=saving.cancel;
            result=await verify(await saving.result,'Validating saved page');
          }
        }else{
          result=await running.result;
          // A damaged source can make a file that other programs cannot open. Nobody should find that out later.
          if(result.info?.warning){try{
            if(operation==='protect'){
              // Clean the structure first, then protect the clean file.
              const file=this.files[0]!,cleaning=runWorkerOperation('salvage',[{name:file.name,type:'application/pdf',buffer:await file.arrayBuffer()}],{},()=>progressMessage('Correcting the structure of the file…'));this.cancel=cleaning.cancel;
              const clean=(await cleaning.result).outputs[0]!.buffer,again=runQpdfOperation('protect',{name:file.name,type:'application/pdf',buffer:clean},password,p=>progressMessage(p.message+' · '+p.percent+'%'),restrictions());this.cancel=again.cancel;result=await again.result;result.info!.warning='corrected';
            }
            result=await verify(result,'Checking page');}catch(error){if(generation!==this.processingGeneration||error instanceof DOMException&&error.name==='AbortError')throw error;const damaged=Error('This PDF is damaged. Repair it first.');damaged.name='INVALID_PDF';throw damaged;}
            result.info!.warning='The file had small faults in its structure, which DocFlow corrected. Please look through the pages.';}
        }
      }else if(tool.id==='pdf-to-images'&&['docx','xlsx','pptx'].includes(String(options.format))){
        let cancelled=false;this.cancel=()=>{cancelled=true;};
        const {exportOffice}=await import('../pdf/officeExport');
        result=await exportOffice(input[0]!.buffer,options.format as OfficeFormat,String(options.pages??''),this.files[0]!.name.replace(/\.pdf$/i,'')||'document',(['flow','exact'] as const).find(value=>value===options.wordLayout)??'auto',
          (page,pages)=>progressMessage('Converting page '+page+' of '+pages+' · '+Math.round(page*100/pages)+'%'),()=>cancelled||generation!==this.processingGeneration);
      }else if(tool.id==='pdf-to-images'){
        let cancelled=false;
        this.cancel=()=>{cancelled=true;};
        const format=options.format==='jpeg'?'jpeg':'png';
        const scale=Number(options.scale??1.5);
        let pageCount=0;
        const blob=await pdfToImages(input[0]!.buffer,format,Number.isFinite(scale)?scale:1.5,
          (done,total)=>{
            pageCount=total;
            progressMessage('Rendering image '+done+' of '+total+' · '+Math.round(done*100/total)+'%');
          },
          ()=>cancelled||generation!==this.processingGeneration,String(options.pages??''));
        const archive=await blob.arrayBuffer();
        if(options.imageOutput==='files'&&pageCount<=30){
          const {default:JSZip}=await import('jszip');const zip=await JSZip.loadAsync(archive);
          const outputs=await Promise.all(Object.values(zip.files).filter(entry=>!entry.dir).map(async entry=>({name:entry.name,type:format==='jpeg'?'image/jpeg':'image/png',buffer:await entry.async('arraybuffer')})));
          result={outputs,info:{format,pageCount}};
        }else result={outputs:[{name:'pdf-pages.zip',type:'application/zip',buffer:archive}],info:{format,pageCount}};
      }else{
        const operation:WorkerOperation=imageWatermark?'watermark-image':addingFields?'forms-create':tool.operation!;
        const running=runWorkerOperation(operation,input,options,p=>progressMessage(p.message+' · '+p.percent+'%'));
        this.cancel=running.cancel;
        result=await running.result;
      }
      if(tool.id==='sign-visual'&&generation===this.processingGeneration){result.outputs[0]!.name='visually-signed.pdf';this.review={kind:'pdf',title:'Review visually signed PDF',buffer:result.outputs[0]!.buffer};}
      if(tool.id==='forms'&&generation===this.processingGeneration)this.review={kind:'pdf',title:addingFields?'Review PDF with new form fields':'Review '+(options.flatten?'flattened':'filled')+' PDF form',buffer:result.outputs[0]!.buffer};
      if(generation!==this.processingGeneration)return;
      if(result.info?.attachmentsLeftOut)result.info.warning=`The original has ${result.info.attachmentsLeftOut===1?'an attached file':result.info.attachmentsLeftOut+' attached files'}. Attached files belong to the whole document, so they are not part of this extract.`;
      if(tool.id==='watermark')this.review={kind:'pdf',title:'Review watermarked PDF',buffer:result.outputs[0]!.buffer};
      // The unredacted or unprotected source must not stay one tap away.
      if(clearsHistory(tool.id)){this.revisions.clear();this.files.forEach(file=>this.recents.remove(file));this.viewerFile=null;}
      this.result=result;
      this.busy=false;
      this.cancel=()=>{};
      // Hashchange is the single authority for transition to result stage.
      location.hash=base+tool.id+'/result';
    }catch(error){if(generation===this.processingGeneration){this.message(error instanceof Error?'Could not finish: '+error.message:'Processing failed.');void this.explain(error);}}
    finally {if(generation===this.processingGeneration){this.setProcessing(false);if(button)button.disabled=false;this.cancel=()=>{};}}
  }
  /** When a file is the reason for a failure, says what is wrong with it and offers the tool that helps. */
  private async explain(error:unknown):Promise<void>{
    if(!mayBeTheFile(error)||!this.tool)return;const generation=this.navigationGeneration,trouble=await findTrouble(this.files,this.tool.id),work=this.root.querySelector<HTMLElement>('.df2-work');
    if(!trouble||!work||generation!==this.navigationGeneration||this.stage!=='work')return;this.message('Could not finish: '+trouble.title+'.');showTrouble(work,trouble,(tool,file)=>void this.openFiles(tool,[file]));
  }
  private paintPipelineReport():void{const host=this.root.querySelector<HTMLElement>('[data-pipeline-live]');if(host){host.replaceChildren();if(this.pipelineReport)mountPipelineReport(host,this.pipelineReport);}}
  private async executePipeline(mode:'run'|'retry'|'check'):Promise<void>{
    if(this.busy||!this.pipelineEditor||!this.files.length||!this.tool)return;
    const generation=++this.processingGeneration,tool=this.tool;let report:PipelineReport;
    try{
      this.pipelineEditor.cancelPendingImport();
      if(mode==='retry'&&!this.pipelineReport?.items.some(item=>item.state==='failed'||item.state==='cancelled'))throw Error('No failed or cancelled files to retry.');
      const recipe=mode==='retry'?this.pipelineReport!.items[0]!.recipe:this.pipelineEditor.recipe;
      report=createPipeline(this.files,recipe,mode==='retry'?this.pipelineReport!:undefined);
    }catch(error){this.message(error instanceof Error?error.message:'Invalid workflow.');return;}
    this.invalidateResult();this.pipelineReport=report;this.paintPipelineReport();let cancelled=false,active:RunningOperation|null=null;
    this.cancel=()=>{cancelled=true;active?.cancel();};this.setProcessing(true);
    try{
      await runPipeline(report,runWorkerOperation,{cancelled:()=>cancelled||generation!==this.processingGeneration,active:job=>{active=job;if(cancelled)job?.cancel();},update:message=>{if(generation===this.processingGeneration){this.message(message);this.paintPipelineReport();}},checkOnly:mode==='check'});
      if(generation!==this.processingGeneration)return;
      this.paintPipelineReport();this.message((mode==='check'?'Check finished · ':'Queue finished · ')+pipelineSummary(report));
      if(mode!=='check'){
        const outputs=report.items.flatMap(item=>item.output?[item.output]:[]);
        this.disposeReview?.();this.disposeReview=null;this.review={kind:'pipeline',report};this.result={outputs,info:{summary:pipelineSummary(report),warning:report.items.some(item=>['failed','cancelled'].includes(item.state))?'Some files did not complete. Review the per-file report; only completed PDFs are downloadable.':''}};
        location.hash=base+tool.id+'/result';
      }
    }finally{if(generation===this.processingGeneration){this.cancel=()=>{};this.setProcessing(false);}}
  }
  private async preparePipelineZip():Promise<void>{
    if(this.busy||this.stage!=='result'||this.review?.kind!=='pipeline'||!this.result)return;
    const outputs=this.result.outputs.filter(out=>out.type==='application/pdf'),button=this.root.querySelector<HTMLButtonElement>('[data-pipeline-zip]'),status=this.root.querySelector<HTMLElement>('[data-pipeline-zip-status]');if(!button||button.disabled||!status||!outputs.length)return;
    if(outputs.reduce((sum,out)=>sum+out.buffer.byteLength,0)>75*1024*1024){status.textContent='ZIP preparation supports up to 75 MB of completed PDFs. Download these PDFs individually.';return;}
    const generation=this.processingGeneration,navigation=this.navigationGeneration;button.disabled=true;button.setAttribute('aria-busy','true');status.textContent='Preparing ZIP…';
    const zipGeneration=++this.pipelineZipGeneration;
    const current=()=>generation===this.processingGeneration&&navigation===this.navigationGeneration&&zipGeneration===this.pipelineZipGeneration;
    try{
      const {default:JSZip}=await import('jszip');
      if(!current())return;
      const zip=new JSZip();outputs.forEach(out=>zip.file(out.name,out.buffer));
      const blob=await zip.generateAsync({type:'blob',compression:'STORE'},()=>{if(!current())throw new DOMException('Cancelled','AbortError');});
      if(!current())return;
      const url=URL.createObjectURL(blob);this.links.push(url);const link=document.createElement('a');link.className='df2-output';link.dataset.pipelineZipOutput='';link.href=url;link.download='docflow-results.zip';link.textContent='Download all completed PDFs · '+bytes(blob.size);
      const group=document.createElement('div');group.className='df2-result-file';group.append(link);addFileSharing(link,blob);
      this.root.querySelector('.df2-downloads')?.append(group);button.hidden=true;status.textContent='ZIP ready · '+outputs.length+' completed PDFs. ZIP preparation limit: 75 MB.';
    }catch(error){if(current()){status.textContent=error instanceof Error?error.message:'ZIP could not be prepared.';button.disabled=false;}}
    finally{if(current())button.setAttribute('aria-busy','false');}
  }
  private clearPipelineZip():void{
    const link=this.root.querySelector<HTMLAnchorElement>('[data-pipeline-zip-output]');
    const button=this.root.querySelector<HTMLButtonElement>('[data-pipeline-zip]');
    const status=this.root.querySelector<HTMLElement>('[data-pipeline-zip-status]');
    if(!button||!status||(!link&&!button.disabled))return;
    ++this.pipelineZipGeneration;
    if(link){
      URL.revokeObjectURL(link.href);
      this.links=this.links.filter(url=>url!==link.href);
      link.closest('.df2-result-file')?.remove();
    }
    button.disabled=button.hidden=false;
    button.setAttribute('aria-busy','false');
    status.textContent='Filenames changed. Prepare a new ZIP.';
  }
  private setServerProcessing(value:boolean):void{
    this.busy=value;
    const run=this.root.querySelector<HTMLButtonElement>('[data-run]');if(run)run.disabled=value;
    const cancel=this.root.querySelector<HTMLButtonElement>('[data-cancel-processing]');if(cancel)cancel.hidden=!value;
  }
  private updateProcessingMode():void{
    const form=this.root.querySelector<HTMLFormElement>('[data-options]'),host=form?.querySelector<HTMLElement>('[data-processing-server]'),local=form?.querySelector<HTMLFieldSetElement>('[data-processing-local]');
    if(!form||!host)return;
    const server=(this.tool?.id==='office-to-pdf'||form.querySelector<HTMLSelectElement>('[name=processingMode]')?.value==='server')&&serverProcessingAvailable();
    if(local){local.hidden=server;local.disabled=server;}host.hidden=!server;
    if(server&&!this.serverProcessing){
      const operation=this.tool?.id==='compress'?'compress':this.tool?.id==='office-to-pdf'?'office-to-pdf':'ocr',toolId=this.tool!.id;
      this.serverProcessing=new V2ServerProcessing(host,form,result=>{
        this.disposeReview?.();this.disposeReview=null;this.result=result;this.review={kind:'pdf',title:operation==='ocr'?'Review server OCR PDF':operation==='compress'?'Review server compressed PDF':'Review converted Office PDF',buffer:result.outputs[0]!.buffer};this.serverResultReady=true;location.hash=base+toolId+'/result';
      },held=>this.setServerProcessing(held),message=>this.message(message),operation);
      const values={...this.optionValues};delete values.processingMode;restoreOptions(form,values);
    }else if(!server&&this.serverProcessing&&!this.serverProcessing.held){this.serverProcessing.dispose();this.serverProcessing=null;host.replaceChildren();}
  }
  private setProcessing(value:boolean):void{
    this.busy=value;
    const run=this.root.querySelector<HTMLButtonElement>('[data-run]');if(run)run.disabled=value;
    const cancel=this.root.querySelector<HTMLButtonElement>('[data-cancel-processing]');if(cancel)cancel.hidden=!value;
    const content=this.root.querySelector<HTMLElement>('.df2-workflow');if(content)content.inert=value;
  }
  /** Quiet messages are routine; the phone layout shows only the others. */
  private message(value:string,quiet=false):void{const node=this.root.querySelector<HTMLElement>('[data-run-status]');if(node){node.textContent=value;node.toggleAttribute('data-idle',quiet);}}
  private invalidateOcrPreview(event:Event):void{
    const target=event.target;
    if(this.tool?.id!=='ocr'||!(target instanceof HTMLInputElement||target instanceof HTMLSelectElement)||!['rotation','deskew','cleanup','previewPage'].includes(target.name))return;
    ++this.ocrPreviewGeneration;
    const host=this.root.querySelector<HTMLElement>('[data-ocr-preview-pair]');
    host?.querySelectorAll('canvas').forEach(canvas=>{canvas.width=canvas.height=1;});host?.replaceChildren();
    const status=this.root.querySelector<HTMLElement>('[data-ocr-preview-status]');if(status)status.textContent='Settings changed. Review the recognition preview again.';
  }
  private async previewOcr():Promise<void>{
    const file=this.files[0],form=this.root.querySelector<HTMLFormElement>('[data-options]'),host=this.root.querySelector<HTMLElement>('[data-ocr-preview-pair]'),status=this.root.querySelector<HTMLElement>('[data-ocr-preview-status]');
    if(this.busy||this.tool?.id!=='ocr'||!file||!form||!host||!status)return;
    const generation=++this.ocrPreviewGeneration;
    status.textContent='Preparing recognition preview…';
    try{
      const options=readOptions(form),preprocessing=scanOptions(options),page=Number(options.previewPage??1),key=JSON.stringify([options.rotation,options.deskew,options.cleanup,options.previewPage]);
      const {ocrPreview}=await import('../pdf/localOcr');
      const pair=await ocrPreview(await file.arrayBuffer(),page,preprocessing);
      if(generation!==this.ocrPreviewGeneration||this.files[0]!==file||!host.isConnected){pair.original.width=pair.original.height=pair.corrected.width=pair.corrected.height=1;return;}
      const latest=readOptions(form);if(key!==JSON.stringify([latest.rotation,latest.deskew,latest.cleanup,latest.previewPage])){pair.original.width=pair.original.height=pair.corrected.width=pair.corrected.height=1;status.textContent='Settings changed. Review the recognition preview again.';return;}
      host.replaceChildren();
      for(const [canvas,label] of [[pair.original,'Source scan · stays visible'],[pair.corrected,'Recognition input · corrections only']] as const){const figure=document.createElement('figure'),caption=document.createElement('figcaption');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',label);canvas.style.maxWidth='100%';canvas.style.height='auto';caption.textContent=label;figure.append(canvas,caption);host.append(figure);}
      status.textContent='Preview page '+page+'. Corrections affect recognition only; source appearance stays unchanged.';
    }catch(error){if(generation===this.ocrPreviewGeneration)status.textContent=error instanceof Error?error.message:'Recognition preview unavailable.';}
  }
  private onInput(event:Event):void {
    const target=event.target;
    if(target instanceof HTMLInputElement&&target.hasAttribute('data-tool-search')){
      const start=target.selectionStart??target.value.length;
      this.search=target.value;
      const catalog=this.root.querySelector<HTMLElement>('.df2-toolgrid'),status=this.root.querySelector<HTMLElement>('.df2-catalog-status');
      const matches=this.matchingTools(),empty=this.root.querySelector<HTMLElement>('[data-no-tools]');
      if(catalog)catalog.innerHTML=this.cards(matches);
      if(status)status.textContent=matches.length+(matches.length===1?' matching tool':' matching tools');
      if(empty){empty.hidden=matches.length>0;empty.textContent=noToolMessage;}
      target.setSelectionRange(start,start);
      return;
    }
    if(target instanceof HTMLInputElement&&target.name==='restrict')this.syncOptionGroups();
    if(target instanceof HTMLSelectElement&&target.name==='format'&&this.tool?.id==='page-numbers')this.syncOptionGroups();
    if(target instanceof HTMLSelectElement&&target.name==='formTask')this.updateFormTask();
    if(target instanceof HTMLSelectElement&&target.name==='redactionMethod')this.updateRedactionMethod();
    if(target instanceof HTMLSelectElement&&target.name==='format'&&this.tool?.id==='pdf-to-images')this.updateExportFormat();
    if(target instanceof HTMLSelectElement&&target.name==='processingMode'){this.captureOptions();this.updateProcessingMode();}
    if((this.tool?.id==='pdf-to-images'||visualPageTools.has(this.tool?.id??''))&&target instanceof HTMLInputElement&&target.name==='pages')this.syncPageSelection();
    if(target instanceof HTMLSelectElement&&target.name==='compressionPreset'){
      const preset=compressionPresets[target.value];
      const form=target.form;if(preset&&form){form.querySelector<HTMLInputElement>('[name=jpegQuality]')!.value=String(Math.round(preset.imageQuality*100));form.querySelector<HTMLInputElement>('[name=maxImagePixels]')!.value=String(preset.maxImageDimension);}
    }
    if(target instanceof HTMLInputElement&&['jpegQuality','maxImagePixels'].includes(target.name)){
      const preset=target.form?.querySelector<HTMLSelectElement>('[name=compressionPreset]');if(preset)preset.value='custom';
    }
    this.invalidateResult();
  }
  /** Shows settings that only matter after another choice. */
  private syncOptionGroups():void{
    const show=(selector:string,on:boolean)=>{const group=this.root.querySelector<HTMLFieldSetElement>(selector);if(group){group.hidden=group.disabled=!on;}};
    show('[data-permissions]',this.root.querySelector<HTMLInputElement>('[name=restrict]')?.checked===true);
    show('[data-bates]',this.root.querySelector<HTMLSelectElement>('[data-options] [name=format]')?.value==='bates');
  }
  /** Shows only the choices that fit the chosen files. */
  private updateOfficeOptions():void{
    const kind=(pattern:RegExp)=>this.files.some(file=>pattern.test(file.name)),show=(selector:string,on:boolean)=>{const node=this.root.querySelector<HTMLElement>(selector);if(node)node.hidden=!on;};
    show('[data-office-several]',this.files.length>1);show('[data-office-sheets]',kind(/\.(xls[xm]?|xltx|ods)$/i));show('[data-office-word]',kind(/\.(do[ct][xm]?|rtf|odt)$/i));show('[data-office-slides]',kind(/\.(pp[ts][xm]?|potx|odp)$/i));
    const host=this.root.querySelector<HTMLElement>('[data-office-fonts]');if(host)void import('./officeTools').then(({mountOfficeFonts})=>{if(host.isConnected)mountOfficeFonts(host,()=>this.officeFonts);});
  }
  private async createOfficePdf(files:readonly File[],options:Record<string,unknown>,signal:AbortSignal,report:(message:string)=>void,active:(job:RunningOperation|null)=>void):Promise<OperationResult>{
    const [{expectFiles,officeToPdf},{officeOptions,missingText}]=await Promise.all([import('../pdf/officeEngine'),import('./officeTools')]),settings=officeOptions(options),one=files.length>1&&options.output!=='each';
    if(settings.archive&&(one||files.some(isPicture)))throw Error('PDF/A works for single Office documents. Choose a separate PDF for each file, or turn PDF/A off.');
    const outputs:OperationResult['outputs']=[],missing=new Set<string>(),fonts=new Set<string>(),run=async(operation:WorkerOperation,input:Parameters<typeof runWorkerOperation>[1],values:Record<string,unknown>)=>{const job=runWorkerOperation(operation,input,values,progress=>report(progress.message+' · '+progress.percent+'%'));active(job);try{return await job.result;}finally{active(null);}};
    await expectFiles(files);
    for(const [index,file] of files.entries()){
      const place=files.length>1?`${index+1} of ${files.length} · `:'',name=file.name.replace(/\.[^.]+$/,'')+'.pdf';signal.throwIfAborted();
      if(isPicture(file))outputs.push({name,type:'application/pdf',buffer:(await run('images-to-pdf',[{name:file.name,type:file.type,buffer:await file.arrayBuffer()}],{pageSize:'a4',orientation:'auto',margin:24})).outputs[0]!.buffer});
      else{const pdf=await officeToPdf(file,settings,(message,percent)=>report(place+message+(percent!==undefined&&!message.includes('%')?' · '+Math.round(percent)+'%':'')),signal);pdf.missing.forEach(font=>missing.add(font));pdf.fonts.forEach(font=>fonts.add(font));outputs.push({name,type:'application/pdf',buffer:pdf.buffer});}
    }
    signal.throwIfAborted();this.officeFonts=[...fonts];const warning=missingText([...missing]),info={...(warning?{warning}:{})};
    if(!one)return {outputs,info};
    const merged=await run('merge',outputs,{});signal.throwIfAborted();
    return {outputs:[{...merged.outputs[0]!,name:'Combined documents.pdf'}],info:{...merged.info,...info}};
  }
  private updateExportFormat():void{
    const format=this.root.querySelector<HTMLSelectElement>('[data-options] [name=format]')?.value??'',office:Record<string,string>={
      docx:'Text, headings, lists, tables and pictures become editable in Word. With “Best match”, simple pages become running text, and pages with boxes, colours or text side by side keep everything in its place.',
      xlsx:'Each page becomes a sheet. Tables keep their rows and columns, and amounts become numbers you can calculate with.',
      pptx:'Each page becomes a slide with editable text boxes on top of the page’s graphics.'};
    const show=(selector:string,on:boolean)=>{const node=this.root.querySelector<HTMLElement>(selector);if(node)node.hidden=!on;return node;};
    show('[data-export-word]',format==='docx');show('[data-export-images]',format==='png'||format==='jpeg');show('[data-export-pages]',format!=='text');show('[data-export-text]',format==='text');
    show('[data-export-office]',format in office)!.textContent=office[format]??'';
  }
  private updateRedactionMethod():void{
    const pictures=this.root.querySelector<HTMLSelectElement>('[name=redactionMethod]')?.value==='pictures';
    for(const [selector,on] of [['[data-redact-text]',!pictures],['[data-redact-pictures]',pictures]] as const){const node=this.root.querySelector<HTMLFieldSetElement>(selector);if(node)node.hidden=node.disabled=!on;}
  }
  private updateFormTask():void{
    const creating=this.root.querySelector<HTMLSelectElement>('[name=formTask]')?.value==='create';
    this.formFiller?.setActive(!creating);this.formBuilder?.setActive(creating);
    for(const [selector,hidden] of [['[data-form-fill-options]',creating],['[data-form-create-note]',!creating]] as const){const node=this.root.querySelector<HTMLElement>(selector);if(node)node.hidden=hidden;}
    const run=this.root.querySelector<HTMLButtonElement>('[data-run]');if(run)run.firstChild!.textContent=creating?'Add fields to PDF ':getTool('forms')!.action+' ';
  }
  private syncPageSelection():void {
    const input=this.root.querySelector<HTMLInputElement>('[data-options] [name=pages]');
    if(!input||!this.preview)return;
    this.selected.clear();
    this.selectionAnchor=null;
    try{
      if(input.value.trim())parseRequiredPageSelection(input.value,this.preview.pageCount).forEach(page=>this.selected.add(page+1));
      input.removeAttribute('aria-invalid');
    }catch{input.setAttribute('aria-invalid','true');}
    this.paintSelectedThumbnails();
  }
  private commitPageSelection(input:HTMLInputElement):void{
    const mode=input.form?.querySelector<HTMLSelectElement>('[name=mode]');
    if(this.tool?.id==='split'&&mode)mode.value='selected';
    input.value=range(this.selected);
    input.removeAttribute('aria-invalid');
    this.invalidateResult();
    this.paintSelectedThumbnails();
  }
  private paintSelectedThumbnails():void {
    this.root.querySelectorAll<HTMLButtonElement>('.df2-thumb[data-page]').forEach(button=>{
      button.setAttribute('aria-pressed',String(this.selected.has(Number(button.dataset.page))));
    });
    const count=this.root.querySelector<HTMLElement>('[data-page-selection-count]');
    if(count&&this.preview)count.textContent=this.selected.size+' of '+this.preview.pageCount+' selected';
  }
  private async jumpReaderPage():Promise<void>{
    const input=this.root.querySelector<HTMLInputElement>('[name=readerPage]'),status=this.root.querySelector<HTMLElement>('[data-reader-status]');if(!input||!status)return;
    const page=Number(input.value),count=this.preview?.pageCount;
    if(!count){status.textContent='Wait for the document preview to finish loading.';return;}
    if(!Number.isInteger(page)||page<1||page>count){input.setAttribute('aria-invalid','true');status.textContent='Choose a page from 1–'+count+'.';return;}
    input.removeAttribute('aria-invalid');await this.showPage(page);
  }
  private async placeSignature(typed:boolean):Promise<void>{
    const editor=this.editor,generation=this.signatureGeneration;if(this.busy||this.tool?.id!=='sign-visual'||!editor){this.message('Wait for signature placement to finish loading.');return;}
    try{
      const data=typed?await typedSignature(this.root.querySelector<HTMLInputElement>('[name=signatureText]')?.value??''):this.signaturePad?.getData();
      if(generation!==this.signatureGeneration||editor!==this.editor||this.stage!=='work')return;
      if(!data)throw Error('Draw a signature first or enter your name.');
      this.ownMarks[this.signing]=data;editor.placeSignature(data,this.signing==='initials'?90:220);this.signing='signature';this.invalidateResult();if(isPhone())this.closeOptions();this.message('Signature placed. Move or resize it on the page, then create a signed copy.');
    }catch(error){if(generation===this.signatureGeneration)this.message(error instanceof Error?error.message:'Signature could not be placed.');}
  }
  private syncImageLabel():void{
    if(!this.imagePreview)return;
    const label=this.root.querySelector<HTMLElement>('[data-page-label]');
    if(label)label.textContent=this.root.querySelector<HTMLElement>('[data-render-status]')?.textContent??'Image preview';
  }
  // ---- Viewer ----
  private get night():boolean{try{return localStorage.getItem('docflow.night')==='1';}catch{return false;}}
  private setNight(on:boolean):void{
    try{localStorage.setItem('docflow.night',on?'1':'0');}catch{/* The choice then lasts until the next document. */}
    this.root.querySelector('.df2-work')?.toggleAttribute('data-night',on);this.root.querySelector('[data-ph-do=night]')?.setAttribute('aria-pressed',String(on));
  }
  private mountViewer(controller:PreviewController,stage:HTMLElement,file:File):void{
    const pane=this.root.querySelector<HTMLElement>('.df2-canvas-pane');if(!pane)return;
    const viewer=new ViewerTools(controller.document,stage,pane,{
      go:(page,rect)=>{if(this.phonePages)this.phonePages.go(page,true,rect?viewer.share(page,rect):0);else void(page===this.currentPage?Promise.resolve():this.showPage(page)).then(()=>{if(rect)stage.querySelector('[data-find-hit=current]')?.scrollIntoView({block:'center'});});},
      mark:marks=>{this.pendingMarks=marks;this.currentPage=marks[0]!.page;void this.openFiles('annotate',[file]);},
      note:toast,
      recognise:()=>openSheet('This document has no readable text',[{items:[{icon:'scan',label:'Recognise the text',detail:'OCR makes a scan searchable, in 38 languages',run:()=>void this.openFiles('ocr',[file])}]}])
    });
    this.viewer=viewer;if(pane.querySelector('.df2-canvas-toolbar'))pane.querySelector('.df2-canvas-toolbar')!.after(viewer.bar);
    this.setNight(this.night);
    const side=this.root.querySelector<HTMLElement>(isDesktop()?'[data-dt-info]':'[data-viewer-side]');if(side&&!isPhone())void this.fillViewerSide(viewer,side);
  }
  private async fillViewerSide(viewer:ViewerTools,side:HTMLElement):Promise<void>{
    const list=(title:string,rows:[string,string,number|null][],empty:string)=>{
      const box=document.createElement('details'),summary=document.createElement('summary');box.open=rows.length>0;summary.textContent=title+(rows.length?' · '+rows.length:'');box.append(summary);
      if(!rows.length){const note=document.createElement('p');note.textContent=empty;box.append(note);}
      for(const [label,detail,page] of rows.slice(0,500)){const button=document.createElement('button');button.type='button';button.disabled=!page;const strong=document.createElement('b');strong.textContent=label;button.append(strong);if(detail){const small=document.createElement('small');small.textContent=detail;button.append(small);}if(page)button.addEventListener('click',()=>void this.showPage(page));box.append(button);}
      return box;
    };
    const bookmarks=await viewer.bookmarks().catch(()=>[]);if(viewer!==this.viewer)return;
    const first=list('Bookmarks',bookmarks.map(item=>['\u2003'.repeat(item.level)+item.title,'',item.page]),'This document has no bookmarks.');side.replaceChildren(first);
    const comments=await viewer.comments().catch(()=>[]);if(viewer!==this.viewer)return;
    side.append(list('Comments',comments.map(item=>[(item.reply?'\u2003↳ ':'')+(item.text||item.type),[item.text?item.type:'','page '+item.page,item.author,item.date,item.state??''].filter(Boolean).join(' · '),item.page]),'This document has no comments.'));
  }
  private async viewerList(kind:'bookmarks'|'comments'):Promise<void>{
    const viewer=this.viewer;if(!viewer)return;
    const items:SheetItem[]=kind==='bookmarks'?(await viewer.bookmarks().catch(()=>[])).map(item=>({icon:'bookmark',label:'\u2003'.repeat(item.level)+item.title,...(item.page?{detail:'Page '+item.page}:{}),disabled:!item.page,run:()=>void this.showPage(item.page!)}))
      :(await viewer.comments().catch(()=>[])).map(item=>({icon:'note',label:(item.reply?'\u2003↳ ':'')+(item.text||item.type),detail:[item.text?item.type:'','page '+item.page,item.author,item.date,item.state??''].filter(Boolean).join(' · '),run:()=>void this.showPage(item.page)}));
    if(viewer!==this.viewer)return;
    if(!items.length){toast(kind==='bookmarks'?'This document has no bookmarks.':'This document has no comments.');return;}
    openSheet(kind==='bookmarks'?'Bookmarks':'Comments',[{items:items.slice(0,500)}]);
  }
  private async printDocument():Promise<void>{
    const viewer=this.viewer;if(!viewer)return;
    try{
      const job=await viewer.preparePrint((page,pages)=>toast('Preparing page '+page+' of '+pages+' for printing…'));if(!job||viewer!==this.viewer)return;
      clearToast();
      // Phones open the print window only straight from a tap.
      if(isPhone())openSheet('Ready to print',[{items:[{icon:'print',label:'Print',run:job.print},{icon:'close',label:'Cancel',run:job.cancel}]}]);else job.print();
    }catch(error){toast(error instanceof Error?error.message:'This document could not be printed.');}
  }
  private pageSheet():void{
    const pages=this.preview?.pageCount??0;if(!pages)return;
void askPage(this.currentPage,pages).then(page=>page?this.showPage(page):undefined);
  }
  // ---- Phone layout ----
  private get phoneView():'continuous'|'single'{try{return localStorage.getItem('docflow.phone-view')==='single'?'single':'continuous';}catch{return 'continuous';}}
  private releasePhone():void{this.phoneCleanup.forEach(clean=>clean());this.phoneCleanup=[];}
  private rememberThumb(file:File,canvas:HTMLCanvasElement):void{
    const item=this.recents.list.find(entry=>entry.file===file);if(!item||item.thumb||canvas.width<2)return;
    const small=document.createElement('canvas'),scale=Math.min(96/canvas.width,120/canvas.height);small.width=Math.max(1,Math.round(canvas.width*scale));small.height=Math.max(1,Math.round(canvas.height*scale));
    const context=small.getContext('2d');if(!context)return;context.imageSmoothingQuality='high';context.drawImage(canvas,0,0,small.width,small.height);item.thumb=small.toDataURL('image/jpeg',.8);small.width=small.height=1;
  }
  private openPanel(sheet=''):void{
    const panel=this.root.querySelector<HTMLElement>('[data-options-pane]');if(!panel)return;
    if(sheet)panel.dataset.sheet=sheet;else panel.removeAttribute('data-sheet');
    panel.classList.add('opened');this.root.querySelector('[data-mobile-options]')?.setAttribute('aria-expanded','true');panel.querySelector<HTMLElement>('[data-close-options]')?.focus({preventScroll:true});
  }
  private mountPhoneWork():void{
    const tool=this.tool!,stage=this.root.querySelector<HTMLElement>('.df2-page-stage'),fresh=this.freshWork;this.freshWork=false;
    if(!stage)return;
    this.phoneCleanup.push(mountPinch(stage,{
      content:()=>this.root.querySelector<HTMLElement>('.ph-pages')??this.root.querySelector<HTMLElement>('.df2-canvas-paper'),zoom:()=>this.zoom,
      apply:zoom=>{if(!isPhone())return;this.zoom=zoom;if(this.phonePages)this.phonePages.setZoom(zoom);else void this.showPage(this.currentPage);},
      swipe:direction=>{if(isPhone()&&!this.phonePages&&!this.imagePreview&&!this.editor?.placement&&tool.id!=='redact-secure'&&!this.root.querySelector('.df2-organizing:not(.df2-page-preview)'))void this.showPage(this.currentPage+direction);}
    }));
    const list=this.root.querySelector<HTMLElement>('.df2-rail-list');
    if(list&&tool.multiple&&this.files.length>1)this.phoneCleanup.push(mountTouchReorder(list,{item:'[data-file-index]',handle:'[data-ph-grip]',enabled:()=>!this.busy,move:(from,to)=>this.moveFile(from,to)}));
    if(isPhone()&&tool.id==='images-to-pdf')this.root.querySelectorAll<HTMLElement>('.df2-file').forEach((row,index)=>{
      const file=this.files[index],badge=row.querySelector('.df2-file-badge');if(!file||!badge)return;
      const url=URL.createObjectURL(file),image=document.createElement('img');image.src=url;image.alt='';image.className='ph-row-image';badge.replaceWith(image);this.phoneCleanup.push(()=>URL.revokeObjectURL(url));
    });
    if(isPhone()&&tool.id==='pdf-to-images'&&this.optionValues.imageOutput===undefined){const output=this.root.querySelector<HTMLSelectElement>('[name=imageOutput]');if(output)output.value='files';}
    if(isPhone()&&fresh&&opensSettings(tool.id)){this.root.querySelector('[data-options-pane]')?.classList.add('opened');this.root.querySelector('[data-mobile-options]')?.setAttribute('aria-expanded','true');}
  }
  private mountPhoneEditor(editor:V2PageEditor):void{
    const host=this.root.querySelector<HTMLElement>('[data-ph-props]');if(!host)return;
    const draw=mountObjectControls(host,editor),set=(action:string,change:(button:HTMLButtonElement)=>void)=>{this.root.querySelectorAll<HTMLButtonElement>(`[data-ph-do="${action}"]`).forEach(change);};
    editor.onState=()=>{
      if(editor.selection)clearToast();
      draw();this.comments?.update();this.root.querySelector('.df2-work')?.toggleAttribute('data-object',!host.hidden);
      set('undo',button=>{button.disabled=!editor.canUndo;});set('redo',button=>{button.disabled=!editor.canRedo;});
      set('source',button=>button.setAttribute('aria-pressed',String(editor.sourceSelection)));
      this.root.querySelectorAll('[data-ph-do^="add:"]').forEach(button=>button.setAttribute('aria-pressed',String('add:'+editor.placement===(button as HTMLElement).dataset.phDo)));
    };
    const bar=this.root.querySelector<HTMLElement>('.ph-toolbar');if(bar&&isEditor(this.tool?.id))bar.dataset.group=this.tool!.id==='annotate'?'comment':'edit';
    if((isPhone()||isDesktop())&&this.tool?.id==='edit-pdf'&&!this.editorDraft.history.canUndo)editor.setSourceSelection(true);
    editor.onState();
    const start=this.pendingTool;this.pendingTool=null;if(start)this.startTool(start,false);
  }
  /** A keyboard or screen reader press has no position on the page, so the item is placed for the person. */
  private startTool(kind:EditObject['kind'],keyboard:boolean,content:{data?:string;text?:string}={}):void{
    const editor=this.editor;if(!editor)return;
    if(keyboard){editor.addNow(kind,content);return;}
    editor.setSourceSelection(false);editor.beginPlacement(kind,content);if(!editor.toolStyle)toast('Tap the page where you want it.');
  }
  private signatureSheet(target:'signature'|'initials'):void{
    const own=this.ownMarks[target],label=target==='signature'?'signature':'initials',editor=this.editor!;
    const panel=(sheet:string)=>{this.signing=target;this.openPanel(sheet);const node=this.root.querySelector<HTMLElement>(sheet==='draw'?'[data-signature-pad-host]':'[name=signatureText]');node?.scrollIntoView({block:'nearest'});if(sheet==='type')node?.focus({preventScroll:true});};
    openSheet(target==='signature'?'Your signature':'Your initials',[{items:[
      ...(own?[{icon:'check',label:'Use my '+label+' again',detail:'Tap the page where you want it',run:()=>{editor.beginPlacement('signature',{data:own});toast('Tap the page where you want it.');}}]:[]),
      {icon:'draw',label:'Draw',detail:'With your finger, a pen or the mouse',run:()=>panel('draw')},
      {icon:'keyboard',label:'Type',run:()=>panel('type')},
      {icon:'camera',label:'From a picture',detail:'A photo of your '+label+' on white paper',run:()=>void pickFiles(pictureAccept,false).then(files=>readablePictures(files)).then(async([picture])=>{
        if(!picture||editor!==this.editor)return;
        try{const data=await pictureSignature(picture);if(editor!==this.editor)return;this.ownMarks[target]=data;editor.placeSignature(data,target==='initials'?90:220);}
        catch(error){toast(error instanceof Error?error.message:'This picture could not be used.');}
      })}
    ]}],'Stays on this device and is not saved');
  }
  private openInserted(file:File):Promise<PreviewController>{return file.arrayBuffer().then(buffer=>createPreview(buffer,document.createElement('canvas'),document.createElement('p')));}
  private insertSheet():void{
    const where=this.organizer?.selectedCount?'After the last selected page':'At the end of the document';
    openSheet('Insert pages',[{items:[
      {icon:'open',label:'From another PDF',detail:where,run:()=>void pickFiles('.pdf,application/pdf',false).then(([file])=>file?this.insertPdf(file):undefined)},
      {icon:'file',label:'Blank page',detail:where,run:()=>{if(!this.organizer?.insert([{page:0,turns:0}]))toast('The limit of 1,000 pages is reached.');}}
    ]}]);
  }
  private async insertPdf(file:File):Promise<void>{
    const organizer=this.organizer,draft=this.organizerDraft;if(!organizer)return;
    try{
      validateInputBudget([...this.files,...draft.inserted,file].map(item=>item.size));toast('Opening '+file.name+'…');
      const opened=await this.openInserted(file);if(organizer!==this.organizer){await opened.destroy();return;}
      const number=draft.inserted.push(file);this.insertedPreviews[number-1]=opened;
      if(organizer.insert(Array.from({length:opened.pageCount},(_,index)=>({page:index+1,turns:0,file:number}))))toast(opened.pageCount+(opened.pageCount===1?' page':' pages')+' inserted. Drag them to another place if needed.');
      else toast('The result would have more than 1,000 pages.');
    }catch(error){toast(error instanceof Error&&error.name==='PasswordException'?'This PDF has a password. Unlock it first.':error instanceof Error?error.message:'This PDF could not be opened.');}
  }
  private syncPhoneOrganizer():void{
    const organizer=this.organizer,count=organizer?.selectedCount??0;
    this.root.querySelectorAll<HTMLButtonElement>('[data-ph-do^="page:"]').forEach(button=>{button.disabled=button.dataset.phDo==='page:insert'?!organizer:!organizer||!count||button.dataset.phDo==='page:view'&&count!==1||button.dataset.phDo==='page:remove'&&count===organizer.getOrder().length;});
    this.root.querySelectorAll<HTMLButtonElement>('[data-ph-do=undo]').forEach(button=>{button.disabled=!organizer?.canUndo;});this.root.querySelectorAll<HTMLButtonElement>('[data-ph-do=redo]').forEach(button=>{button.disabled=!organizer?.canRedo;});
    const title=this.root.querySelector<HTMLElement>('[data-ph-title]');if(title&&this.tool?.id==='organize')title.textContent=count?count+' selected':phoneTitle(this.tool.id,this.tool.name);
  }
  // ---- Computer layout ----
  /** Moves the parts of the document view to the places a desktop program has them. */
  private mountDesktopWork():void{
    const tool=this.tool!,work=this.root.querySelector<HTMLElement>('.df2-work')!,flow=work.querySelector<HTMLElement>('.df2-workflow')!,pane=flow.querySelector<HTMLElement>('.df2-canvas-pane')!,options=flow.querySelector<HTMLElement>('[data-options-pane]')!,bottom=work.querySelector<HTMLElement>('.df2-work-bottom')!,find=(selector:string)=>work.querySelector<HTMLElement>(selector),viewer=tool.id==='preview';
    work.dataset.desktop='';
    // Left: the tool list, or the settings of the tool in use.
    const title=options.querySelector<HTMLElement>('.df2-pane-title')!,close=title.querySelector<HTMLElement>('[data-close-options]')!;close.innerHTML=icon('close');close.setAttribute('aria-label',viewer?'Close tool list':'Close tool settings');
    if(viewer){title.querySelector('strong')!.textContent='All tools';title.insertAdjacentHTML('afterend',toolList(''));}
    else{title.querySelector('strong')!.replaceWith(find('.df2-crumbs')!);}
    options.append(find('.df2-work-actions')!);
    pane.insertAdjacentHTML('beforeend',`<button type="button" class="dt-reopen" data-dt-tools aria-label="${viewer?'Show tool list':'Show tool settings'}" title="${viewer?'Show tool list':'Show tool settings'}">${icon('chevron')}</button>`);
    this.showToolPanel(!viewer||toolPanelOpen(),false);
    // Right: panels, page number and zoom.
    if(viewer)flow.insertAdjacentHTML('beforeend',infoPanel());
    flow.insertAdjacentHTML('beforeend',sideBar(viewer,tool.multiple));
    const railTitle=find('.df2-rail .df2-pane-title');railTitle?.insertAdjacentHTML('beforeend',`<button type="button" class="dt-x" data-dt-panel="none" aria-label="Close side panel">${icon('close')}</button>`);
    const zoom=find('.df2-zoom')!;zoom.setAttribute('role','group');zoom.setAttribute('aria-label','Pages and zoom');flow.querySelector('.dt-side-bottom')!.append(zoom);
    const set=(selector:string,name:string)=>{const button=zoom.querySelector<HTMLElement>(selector);if(button){button.innerHTML=icon(name);button.title=button.getAttribute('aria-label')!;}};
    set('[data-page-prev]','up');set('[data-page-next]','down');set('[data-zoom-in]','zoomIn');set('[data-zoom-out]','zoomOut');set('[data-fit]','fit');
    const label=find('[data-page-label]')!,field=find('[data-dt-page]') as HTMLInputElement,total=find('[data-dt-pages]')!,sync=()=>{const [,page,pages]=/(\d+)\D+(\d+)/.exec(label.textContent??'')??[];field.closest<HTMLElement>('.dt-page')!.hidden=!pages;if(page&&document.activeElement!==field)field.value=page;total.textContent=pages??'';};
    const observer=new MutationObserver(sync);observer.observe(label,{childList:true,characterData:true,subtree:true});sync();this.phoneCleanup.push(()=>observer.disconnect());
    const go=()=>{const page=Number(field.value),pages=Number(total.textContent);if(Number.isInteger(page)&&page>=1&&page<=pages)void this.showPage(page);else{if(pages)toast('Choose a page from 1–'+pages+'.');field.value=String(this.currentPage);}};
    field.addEventListener('focus',()=>field.select());field.addEventListener('change',go);field.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();go();field.blur();}});
    const wanted=readPanel();this.showSidePanel(tool.multiple?'pages':tool.id==='organize'?'none':!viewer&&wanted!=='none'?'pages':wanted,false);
    // Top right: actions for the document. The main button stays at the end.
    const actions=document.createElement('div');actions.className='dt-actions';actions.setAttribute('role','group');actions.setAttribute('aria-label','Document actions');
    const undoable=isEditor(tool.id)||tool.id==='sign-visual'||tool.id==='organize',action=(name:string,symbol:string,text:string,off=false)=>`<button type="button" class="ph-icon" data-ph-do="${name}" aria-label="${text}" title="${text}" ${off?'disabled':''}>${icon(symbol)}</button>`;
    if(undoable)actions.innerHTML=action('undo','undo','Undo last change',true)+action('redo','redo','Redo change',true);
    const reading=find('.df2-viewer-actions');if(reading){actions.append(...reading.childNodes);reading.remove();actions.insertAdjacentHTML('beforeend',action('share','share','Share or save'));}
    bottom.querySelector('[data-cancel-processing]')!.before(actions);
    // On the page: the floating toolbar and the look of the selected item.
    let bar=find('.ph-toolbar');if(viewer){bar?.remove();pane.insertAdjacentHTML('beforeend',quickToolbar());bar=find('.dt-quick');}
    if(bar){bar.querySelectorAll('button').forEach(button=>{if(!button.title)button.title=button.textContent!.trim();});pane.append(bar);if(tool.id!=='organize')this.phoneCleanup.push(dragToolbar(bar));}
    pane.append(find('.ph-props')!);
  }
  private showToolPanel(open:boolean,byHand=true):void{
    const work=this.root.querySelector<HTMLElement>('.df2-work');if(!work)return;
    work.toggleAttribute('data-tools-closed',!open);if(!byHand)return;
    if(this.tool?.id==='preview')setToolPanel(open);
    work.querySelector<HTMLElement>(open?'[data-close-options]':'[data-dt-tools]')?.focus({preventScroll:true});this.fitAgain();
  }
  private showSidePanel(panel:SidePanel,byHand=true):void{
    const work=this.root.querySelector<HTMLElement>('.df2-work');if(!work)return;
    work.dataset.panel=panel;work.querySelectorAll('.dt-side [data-dt-panel]').forEach(button=>button.setAttribute('aria-pressed',String((button as HTMLElement).dataset.dtPanel===panel)));
    const name=work.querySelector<HTMLElement>('[data-dt-info-title]');if(name)name.textContent=panel==='bookmarks'?'Bookmarks':'Comments';
    if(byHand){writePanel(panel);this.fitAgain();}
  }
  /** The page keeps filling the space when a panel opens or closes. */
  private fitAgain():void{const width=this.root.querySelector<HTMLElement>('.df2-page-stage')?.clientWidth??0;if(this.stage!=='work'||!this.preview||!width)return;this.stageWidth=width;if(this.phonePages)this.phonePages.setZoom(this.zoom);else void this.showPage(this.currentPage);}
  private desktopMenu():void{
    const working=this.stage==='work'&&!!this.tool,file=this.files.length===1?this.files[0]!:null,reading=working&&!!this.viewer,press=(selector:string)=>()=>this.root.querySelector<HTMLButtonElement>(selector)?.click();
    openSheet('Menu',[
      {title:'File',items:[{icon:'open',label:'Open',keys:'Ctrl O',run:()=>void this.chooseAndOpen()},{icon:'create',label:'Create PDF',run:()=>this.createSheet()},
        ...(working&&file?[{icon:'download',label:'Save a copy of the original',run:()=>this.saveFile(file)}]:[]),...(reading?[{icon:'print',label:'Print',keys:'Ctrl P',run:()=>void this.printDocument()}]:[]),
        ...(working&&file&&/\.pdf$/i.test(file.name)?[{icon:'info',label:'Document properties',run:()=>void this.switchTool('metadata')},{icon:'lock',label:'Protect with a password',run:()=>void this.switchTool('protect-pdf')}]:[]),
        ...(this.activeTab?[{icon:'close',label:'Close document',run:()=>void this.closeTab(this.activeTab)}]:[])]},
      ...(working?[{title:'View',items:[{icon:'fit',label:'Fit page or width',run:press('[data-fit]')},{icon:'zoomIn',label:'Zoom in',keys:'Ctrl +',run:press('[data-zoom-in]')},{icon:'zoomOut',label:'Zoom out',keys:'Ctrl −',run:press('[data-zoom-out]')},
        ...(reading?[{icon:'pages',label:'Page display',run:()=>this.viewSheet()},{icon:'moon',label:'Night mode',checked:this.night,run:()=>this.setNight(!this.night)}]:[])]}]:[]),
      {title:'DocFlow',items:[{icon:'search',label:'Find a tool',keys:'Ctrl K',run:()=>this.openSearch()},{icon:'offline',label:'Offline and storage',run:()=>openOfflineDialog(this.root.querySelector<HTMLElement>('[data-dt-menu]'))},{icon:'keyboard',label:'Keyboard shortcuts',run:()=>openKeys()}]}
    ]);
  }
  private async viewSize(size:'page'|'width'|'actual'):Promise<void>{
    this.fitMode=size==='page'?'page':'width';this.zoom=1;await this.showPage(this.currentPage);if(size!=='actual'||!this.preview)return;
    const page=await this.preview.document.getPage(this.currentPage),shown=this.root.querySelector<HTMLElement>('.ph-page,[data-page-canvas]')?.getBoundingClientRect().width??0;
    // 72 points on paper are 96 pixels on a screen at its normal size.
    if(shown){this.zoom=Math.min(2.4,Math.max(.55,page.getViewport({scale:96/72}).width/shown));await this.showPage(this.currentPage);}
  }
  private async desktopClick(target:Element,_event:MouseEvent):Promise<boolean>{
    const found=(name:string)=>target.closest<HTMLElement>(`[data-dt-${name}]`);
    const close=found('close');if(close){await this.closeTab(Number(close.dataset.dtClose));return true;}
    const tab=found('tab');if(tab){await this.showTab(Number(tab.dataset.dtTab));return true;}
    if(found('menu')){this.desktopMenu();return true;}
    if(found('keys')){openKeys();return true;}
    const recent=found('recent');if(recent){setRecentGrid(recent.dataset.dtRecent==='grid');this.home();this.root.querySelector<HTMLElement>(`[data-dt-recent="${recent.dataset.dtRecent}"]`)?.focus();return true;}
    const panel=found('panel');if(panel){const wanted=panel.dataset.dtPanel as SidePanel;this.showSidePanel(this.root.querySelector<HTMLElement>('.df2-work')?.dataset.panel===wanted?'none':wanted);return true;}
    if(found('tools')){this.showToolPanel(true);return true;}
    const tool=found('tool');if(tool){await this.switchTool(tool.dataset.dtTool!);return true;}
    const quick=found('quick')?.dataset.dtQuick;if(!quick)return false;
    if(quick==='all'){openSheet('All tools',this.toolItems(this.files[0]!).map(section=>({...section,grid:true})),this.files[0]!.name);return true;}
    if(quick==='sign'){await this.switchTool('sign-visual');return true;}
    if(quick.startsWith('add:')){this.pendingTool=quick.slice(4) as EditObject['kind'];await this.switchTool(this.pendingTool==='text'?'edit-pdf':'annotate');return true;}
    return true;
  }
  private desktopKey(event:KeyboardEvent):boolean{
    const key=event.key,command=event.ctrlKey||event.metaKey,at=event.target instanceof Element?event.target:null,typing=!!at?.closest('input,textarea,select,[contenteditable]')||!!document.querySelector('dialog[open]'),press=(selector:string)=>{const button=this.root.querySelector<HTMLButtonElement>(selector);if(!button||button.disabled)return false;event.preventDefault();button.click();return true;};
    if(document.querySelector('dialog[open]'))return false;
    if(command&&!event.altKey){
      const letter=key.toLowerCase();
      if(letter==='o'){event.preventDefault();void this.chooseAndOpen();return true;}
      if(this.stage!=='work'||!this.tool)return false;
      if(letter==='s'){event.preventDefault();this.root.querySelector<HTMLButtonElement>('[data-run]')?.click();return true;}
      if(letter==='p'&&this.viewer){event.preventDefault();void this.printDocument();return true;}
      if(letter==='g'&&this.preview){event.preventDefault();this.root.querySelector<HTMLInputElement>('[data-dt-page]')?.focus();return true;}
      if(key==='='||key==='+')return press('[data-zoom-in]');
      if(key==='-')return press('[data-zoom-out]');
      if(this.preview&&['0','1','2'].includes(key)){event.preventDefault();void this.viewSize(key==='0'?'page':key==='1'?'actual':'width');return true;}
      return false;
    }
    if(typing||event.altKey||command||this.stage!=='work'||!this.tool)return false;
    // These also work while a toolbar button has the keyboard; the page handles them itself when it is focused.
    if(this.editor&&!event.defaultPrevented){
      if(key==='Escape'&&(this.editor.placement||this.editor.selection)){event.preventDefault();if(this.editor.placement)this.editor.beginPlacement(null);else this.editor.deselect();return true;}
      if((key==='Delete'||key==='Backspace')&&this.editor.selection&&!at?.closest('[data-organizer-host],[role=group][aria-label="Page thumbnails"]')){event.preventDefault();this.editor.deleteSelected();return true;}
    }
    if(key==='F4'){event.preventDefault();this.showToolPanel(this.root.querySelector('.df2-work')!.hasAttribute('data-tools-closed'));return true;}
    if(!this.preview||at?.closest('[role=group][aria-label="Page thumbnails"],[data-organizer-host],.df2-edit-object'))return false;
    const pages=this.preview.pageCount;
    if((key==='Home'||key==='End')&&(!at||at===document.body||at.matches('.df2-page-stage,main,h1,[data-page-canvas]'))){event.preventDefault();void this.showPage(key==='Home'?1:pages);return true;}
    if((key==='ArrowLeft'||key==='ArrowRight')&&!this.editor?.selection&&(!at||at===document.body||at.matches('.df2-page-stage,main,h1,[data-page-canvas]'))){event.preventDefault();void this.showPage(Math.max(1,Math.min(pages,this.currentPage+(key==='ArrowLeft'?-1:1))));return true;}
    const tools:Record<string,EditObject['kind']>={s:'comment',u:'native-highlight',d:'ink',x:'text',k:'stamp'},kind=event.shiftKey?undefined:tools[key.toLowerCase()];
    if(!kind||!isEditor(this.tool.id)&&this.tool.id!=='preview')return false;
    event.preventDefault();
    if(this.editor){this.startTool(kind,false);return true;}
    if(this.tool.id==='preview'){this.pendingTool=kind;void this.switchTool(kind==='text'?'edit-pdf':'annotate');return true;}
    return false;
  }
  private phoneBack():void{
    const work=this.root.querySelector<HTMLElement>('.df2-work');
    if(work?.classList.contains('ph-previewing')){work.classList.remove('ph-previewing');return;}
    if(work?.classList.contains('df2-page-preview')){this.root.querySelector<HTMLButtonElement>('[data-show-grid]')?.click();return;}
    if(this.stage==='result'&&this.files.length){location.hash=base+this.tool!.id+'/work';return;}
    if(this.stage==='work'&&this.tool!.id!=='preview'&&this.viewerFile){void this.openFiles('preview',[this.viewerFile],true);return;}
    location.hash='#/';
  }
  private async chooseAndOpen():Promise<void>{const files=await pickFiles('.pdf,application/pdf,'+pictureAccept+','+officeAccept,true);if(files.length)await this.openAny(files);}
  private async openAny(files:File[]):Promise<void>{
    const pdfs=files.filter(file=>file.type==='application/pdf'||/\.pdf$/i.test(file.name)),images=files.filter(isAnyPicture);
    if(pdfs.length===1&&files.length===1)await this.openFiles('preview',pdfs);
    else if(images.length===files.length)await this.openFiles('images-to-pdf',images);
    else if(files.some(isOffice))await this.openOffice(files);
    else if(pdfs.length+images.length===files.length)await this.openFiles('merge',files);
    else toast('DocFlow opens PDFs, pictures, and Word, Excel or PowerPoint files.');
  }
  /** Office files alone or with pictures go to the Office tool; together with PDFs they are combined. */
  private async openOffice(files:File[]):Promise<void>{
    if(isDesktop()&&this.hasWork())this.parkTab();else if(this.hasWork()&&!this.nothingToLose&&!window.confirm('Leave this document? Your current files and unsaved changes will be discarded.'))return;
    this.files=[];this.result=null;const target=files.every(file=>isOffice(file)||isAnyPicture(file))?'office-pdf':'merge';
    history.pushState(null,'',base+target);await this.navigate();if(this.tool?.id===target)await this.receive(files);
  }
  private createSheet():void{
    const images=pictureAccept,open=(tool:string,accept:string,camera=false)=>{void pickFiles(accept,!camera,camera).then(files=>files.length?this.openFiles(tool,files):undefined);};
    openSheet('Create PDF',[{items:[
      {icon:'camera',label:'Scan with camera',detail:'Take a photo, then crop and straighten it',run:()=>open('images-to-pdf',images,true)},
      {icon:'image',label:'From photos',detail:'Turn JPG, PNG, HEIC and other pictures into one PDF',run:()=>open('images-to-pdf',images)},
      {icon:'file',label:'From Word, Excel or PowerPoint',detail:'Turn Office files into a PDF',run:()=>void pickFiles(officeAccept,true).then(files=>files.length?this.openOffice(files):undefined)},
      {icon:'combine',label:'Combine files',detail:'Join several PDFs into one',run:()=>open('merge','.pdf,application/pdf')}
    ]}]);
  }
  private toolItems(file:File):{title:string;items:SheetItem[]}[]{
    const usable=activeTools.filter(tool=>tool.accepts.split(',').includes('application/pdf')&&!['preview',this.stage==='work'?this.tool?.id:''].includes(tool.id));
    const item=(tool:V2Tool):SheetItem=>({icon:'file',svg:toolIcon(tool.id),label:tool.name,run:()=>void this.openFiles(tool.id,[file])});
    return [{title:'Main tools',items:usable.filter(tool=>mainTools.includes(tool.id)).map(item)},...groups.filter(group=>group.id!=='all').map(group=>({title:group.label,items:usable.filter(tool=>tool.category===group.id&&!mainTools.includes(tool.id)).map(item)}))];
  }
  private async shareFile(file:File):Promise<void>{
    const copy=new File([file],file.name,{type:file.type||'application/pdf'});
    try{if(navigator.canShare?.({files:[copy]})){await navigator.share({files:[copy],title:file.name});return;}}
    catch(error){if(error instanceof Error&&error.name==='AbortError')return;}
    this.saveFile(file);
  }
  private saveFile(file:File):void{
    const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);toast('Saved to your downloads.');
  }
  private recentSheet(id:number):void{
    const item=this.recents.find(id);if(!item)return;const {file}=item,pdf=/\.pdf$/i.test(file.name);
    const go=(tool:string,name:string,label:string):SheetItem=>({icon:name,label,run:()=>void this.openFiles(tool,[file])});
    openSheet(file.name,[{items:pdf?[go('preview','eye','Open'),go('organize','organize','Organize pages'),go('edit-pdf','edit','Edit PDF'),go('annotate','note','Comment'),go('sign-visual','sign','Fill & Sign'),go('pdf-to-images','export','Export PDF'),go('merge','combine','Combine files'),go('compress','compress','Compress PDF')]:[go('images-to-pdf','create','Create PDF')]},
      {items:[{icon:'share',label:'Share or save',run:()=>void this.shareFile(file)},{icon:'trash',label:'Remove from this list',detail:'The original file on your phone is not deleted',danger:true,run:()=>{this.recents.removeId(id);this.home();}}]}],fileSize(file.size));
  }
  private fileSheet(index:number):void{
    const file=this.files[index];if(!file)return;
    openSheet(file.name,[{items:[
      {icon:'eye',label:'Preview',run:()=>{
        if(this.imagePreview){void this.imagePreview.show(index).then(()=>this.syncImageLabel());}
        else if(index!==this.activeFile){this.captureOptions();this.activeFile=index;this.currentPage=1;this.workspace();}
        this.root.querySelector('.df2-work')?.classList.add('ph-previewing');
        // The page was laid out while hidden, so it has to be sized for the screen now.
        if(!this.imagePreview)void this.showPage(this.currentPage);
      }},
      {icon:'up',label:'Move up',disabled:index===0,run:()=>this.moveFile(index,index-1)},
      {icon:'down',label:'Move down',disabled:index===this.files.length-1,run:()=>this.moveFile(index,index+1)},
      {icon:'trash',label:'Remove',danger:true,run:()=>this.root.querySelector<HTMLButtonElement>(`[data-remove-file="${index}"]`)?.click()}
    ]}],fileSize(file.size));
  }
  private viewSheet():void{
    const choose=(value:'continuous'|'single')=>{try{localStorage.setItem('docflow.phone-view',value);}catch{/* The choice then lasts until the next visit. */}this.captureOptions();this.workspace();};
    openSheet('View settings',[{items:[
      {icon:'pages',label:'Continuous',detail:'Scroll through all pages',checked:this.phoneView==='continuous',run:()=>choose('continuous')},
      {icon:'file',label:'Single page',detail:isPhone()?'Swipe between pages':'One page at a time',checked:this.phoneView==='single',run:()=>choose('single')}
    ]}]);
  }
  private workMenu():void{
    const tool=this.tool!,file=this.files[0]!,items:SheetItem[]=[];
    if(tool.id==='preview'){
      items.push({icon:'bookmark',label:'Bookmarks',run:()=>void this.viewerList('bookmarks')},{icon:'note',label:'Comments',run:()=>void this.viewerList('comments')},
        {icon:'number',label:'Go to page',detail:'Page '+this.currentPage+' of '+(this.preview?.pageCount??1),run:()=>this.pageSheet()},
        {icon:'pages',label:'View settings',detail:this.phoneView==='continuous'?'Continuous':'Single page',run:()=>this.viewSheet()},{icon:'moon',label:'Night mode',checked:this.night,run:()=>this.setNight(!this.night)},{icon:'print',label:'Print',run:()=>void this.printDocument()},
        {icon:'export',label:'Export PDF',run:()=>void this.openFiles('pdf-to-images',[file])},{icon:'combine',label:'Combine files',run:()=>void this.openFiles('merge',[file])},{icon:'lock',label:'Protect PDF',run:()=>void this.openFiles('protect-pdf',[file])},
        {icon:'info',label:'Document information',detail:fileSize(file.size),run:()=>void this.openFiles('metadata',[file])},{icon:'download',label:'Save a copy',run:()=>this.saveFile(file)});
    }
    if(tool.id==='organize')items.push({icon:'check',label:'Select all pages',run:()=>this.organizer?.act('select-all')},{icon:'close',label:'Clear selection',disabled:!this.organizer?.selectedCount,run:()=>this.organizer?.act('clear')},{icon:'undo',label:'Reset page order',run:()=>this.organizer?.act('reset')});
    if(['edit-pdf','annotate','sign-visual','forms'].includes(tool.id))items.push({icon:'settings',label:tool.id==='forms'?'Form fields':'All settings',run:()=>this.openPanel()});
    if(this.revisions.peek('previous'))items.push({icon:'undo',label:'Previous version',run:()=>void this.openRevision('previous')});
    if(this.revisions.peek('next'))items.push({icon:'redo',label:'Next version',run:()=>void this.openRevision('next')});
    items.push({icon:'open',label:tool.multiple?'Add files':'Open another file',run:()=>this.root.querySelector<HTMLInputElement>('[data-add-file]')?.click()});
    if(tool.id!=='preview')items.push({icon:'close',label:'Start over',danger:true,run:()=>this.root.querySelector<HTMLButtonElement>('[data-reset]')?.click()});
    openSheet(tool.id==='preview'?file.name:tool.name,[{items}]);
  }
  private async phoneClick(target:Element,event:MouseEvent):Promise<boolean>{
    if(target.closest('[data-ph-back]')){this.phoneBack();return true;}
    if(target.closest('[data-ph-open]')){await this.chooseAndOpen();return true;}
    if(target.closest('[data-ph-create]')){this.createSheet();return true;}
    const menu=target.closest<HTMLElement>('[data-ph-recent-menu]');if(menu){this.recentSheet(Number(menu.dataset.phRecentMenu));return true;}
    const recent=target.closest<HTMLElement>('[data-ph-recent]');
    if(recent){const item=this.recents.find(Number(recent.dataset.phRecent));if(item)await this.openFiles(this.tool?this.tool.id:/\.pdf$/i.test(item.file.name)?'preview':'images-to-pdf',[item.file]);return true;}
    const row=target.closest<HTMLElement>('[data-ph-file]');if(row){this.fileSheet(Number(row.dataset.phFile));return true;}
    if(target.closest('.df2-output'))this.resultSaved=true;
    const phone=isPhone(),editor=this.editor;
    if(phone&&this.stage==='work'&&target.closest('[data-source-select]')&&!target.closest('.df2-source-list')){editor?.deselect();this.openPanel('source');return true;}
    if(phone&&editor&&this.pressedPage&&target.matches('[data-page-canvas],.df2-canvas-paper,.df2-page-stage')){editor.deselect();if(this.root.querySelector('[data-options-pane][data-sheet]'))this.closeOptions();return true;}
    if(isDesktop()&&await this.desktopClick(target,event))return true;
    const action=target.closest<HTMLElement>('[data-ph-do]')?.dataset.phDo;if(!action)return false;
    const file=this.files[0];if(!file)return true;
    if(action==='menu'){this.workMenu();return true;}
    if(action==='share'){await this.shareFile(file);return true;}
    if(action==='find'){this.viewer?.open();return true;}
    if(action==='night'){this.setNight(!this.night);return true;}
    if(action==='view'){this.viewSheet();return true;}
    if(action==='print'){await this.printDocument();return true;}
    if(action==='all-tools'){openSheet('All tools',this.toolItems(file).map(section=>({...section,grid:true})),file.name);return true;}
    if(action.startsWith('go:')){await this.openFiles(action.slice(3),[file]);return true;}
    if(action==='page:insert'){this.insertSheet();return true;}
    if(action==='page:extract'){this.extracting=true;await this.execute();return true;}
    if(this.tool?.id==='organize'){this.organizer?.act((action.startsWith('page:')?action.slice(5):action) as OrganizerAction);return true;}
    if(!editor)return true;
    if(action==='undo'){editor.undo();return true;}
    if(action==='redo'){editor.redo();return true;}
    if(this.root.querySelector('[data-options-pane].opened'))this.closeOptions();
    if(action.startsWith('group:')){const group=action.slice(6);this.root.querySelector<HTMLElement>('.ph-toolbar')!.dataset.group=group;editor.beginPlacement(null);editor.setSourceSelection(group==='edit');this.root.querySelector<HTMLElement>(`[data-group="${group}"] button`)?.focus({preventScroll:true});return true;}
    if(action==='signature'||action==='initials'){this.signatureSheet(action);return true;}
    if(action==='shapes'){
      const shape=(kind:EditObject['kind'],name:string,label:string):SheetItem=>({icon:name,label,run:()=>this.startTool(kind,event.detail===0)});
      openSheet('Shapes',[{items:[shape('line','line','Line'),shape('arrow','arrow','Arrow'),shape('outline','box','Rectangle'),shape('ellipse','oval','Oval'),shape('rectangle','boxFill','Filled box')]}]);return true;
    }
    if(action==='stamps'){openSheet('Stamps',[{items:stampWords.map(text=>({icon:'stamp',label:text,run:()=>this.startTool('stamp',event.detail===0,{text})}))}],'Tap one, then tap the page. The words can be changed.');return true;}
    if(action==='comments'){if(isDesktop())this.showToolPanel(true);else this.openPanel('comments');this.comments?.focus();return true;}
    if(action==='date'){this.startTool('text',event.detail===0,{text:new Date().toLocaleDateString(undefined,{day:'2-digit',month:'2-digit',year:'numeric'})});return true;}
    if(action==='source'){editor.beginPlacement(null);editor.setSourceSelection(!editor.sourceSelection);toast(editor.sourceSelection?'Tap text or a picture on the page to change it.':'Existing text is locked.');return true;}
    if(action==='image'){
      const [image]=await readablePictures(await pickFiles(pictureAccept,false)).catch(()=>{toast('This picture could not be read.');return [] as File[];});if(!image||editor!==this.editor)return true;
      if(!['image/png','image/jpeg'].includes(image.type)||image.size>10*1024*1024){toast('Choose a PNG or JPEG smaller than 10 MB.');return true;}
      const reader=new FileReader();reader.onload=()=>{if(editor===this.editor&&typeof reader.result==='string'){editor.addNow('image',{data:reader.result});toast('Drag the picture to move it. Pull a corner to resize it.');}};reader.readAsDataURL(image);return true;
    }
    if(action.startsWith('add:')){
      const kind=action.slice(4) as EditObject['kind'];
      if(editor.placement===kind)editor.beginPlacement(null);else this.startTool(kind,event.detail===0);
    }
    return true;
  }
  private async click(event:MouseEvent):Promise<void>{
    const target=event.target instanceof Element?event.target:null;
    if(!target)return;
    // With a document open, the links at the top continue with that document.
    const link=isDesktop()&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey?target.closest<HTMLAnchorElement>('.df2-nav a,.df2-work .df2-crumbs a'):null;
    if(link&&this.tool&&(this.stage==='work'||this.stage==='result')&&!this.serverProcessing?.held&&!this.busy){
      const id=link.hash.startsWith(base)?link.hash.slice(base.length):'preview',single=this.stage==='result'?this.result?.outputs.length===1&&this.result.outputs[0]!.type==='application/pdf':this.files.length===1&&/\.pdf$/i.test(this.files[0]!.name);
      if(single&&getTool(id)?.accepts.includes('application/pdf')&&getTool(id)!.id!=='images-to-pdf'){event.preventDefault();if(id==='preview'&&this.tool.id==='preview'&&this.stage==='work')this.showToolPanel(this.root.querySelector('.df2-work')!.hasAttribute('data-tools-closed'));else await this.switchTool(id);return;}
    }
    if(target.closest('.df2-skip')){event.preventDefault();const main=this.root.querySelector<HTMLElement>('main');if(main){main.tabIndex=-1;main.focus();}return;}
    if(target.closest('a[href="#df2-catalog"]')){event.preventDefault();this.root.querySelector('#df2-catalog')?.scrollIntoView({behavior:'smooth'});return;}
    const category=target.closest<HTMLElement>('[data-category]');
    if(category){this.filter=category.dataset.category??'all';this.home();return;}
    const favorite=target.closest<HTMLButtonElement>('[data-favorite]')?.dataset.favorite;
    if(favorite&&preferenceToolIds.has(favorite)){toggleFavorite(favorite);return;}
    const cloud=target.closest<HTMLButtonElement>('[data-open-cloud]');
    if(cloud){
      openPreferencesDialog(cloud,{
        allowedToolIds:preferenceToolIds,
        capture:()=>({favorite_tools:[...getFavorites()],recent_tools:this.recentTools}),
        apply:state=>{
          this.setRecentTools(state.recent_tools);
          replaceFavorites(state.favorite_tools);
        }
      });
      return;
    }
    if(target.closest('[data-open-offline]')){openOfflineDialog(target.closest<HTMLElement>('[data-open-offline]'));return;}
    if(target.closest('[data-open-search]')){this.openSearch();return;}
    const revision=target.closest<HTMLElement>('[data-revision]')?.dataset.revision;
    if(revision==='previous'||revision==='next'){await this.openRevision(revision);return;}
    if(target.closest('[data-ocr-preview]')){await this.previewOcr();return;}
    if(target.closest('[data-cancel-processing]')){if(this.serverProcessing?.held){await this.serverProcessing.cancel();return;}if(this.tool&&['workflow','batch'].includes(this.tool.id)){this.cancel();this.message('Cancelling queue · completed PDFs will remain available.');return;}++this.processingGeneration;this.cancel();this.cancel=()=>{};this.setProcessing(false);this.message('Cancelled · your document and settings are ready to use.');return;}
    const t=target.closest<HTMLElement>('[data-card-tool]');
    if(t&&getTool(t.dataset.cardTool??'')?.readiness!=='active'){event.preventDefault();const tool=getTool(t.dataset.cardTool??'');if(tool){this.tool=tool;this.unavailable();}return;}
    if(target.closest('[data-return-edit]')){location.hash=base+this.tool!.id+'/work';return;}
    if(target.closest('[data-show-grid]')){this.root.querySelector('.df2-work')?.classList.remove('df2-page-preview');this.root.querySelector<HTMLButtonElement>('[data-show-grid]')!.hidden=true;return;}
    if(target.closest('[data-reset],[data-again]')){if(this.serverProcessing?.held){this.message('Cancel or finish this server attempt before starting over.');return;}if(this.stage==='work'&&this.hasWork()&&!window.confirm('Start over? Your current files, edits and revisions will be discarded.'))return;this.files=[];this.revisions.clear();this.resetDraft();if(this.tool)location.hash=base+this.tool.id;else location.hash='#/';return;}
    if(target.closest('[data-change-files]')){this.root.querySelector<HTMLInputElement>('[data-add-file]')?.click();return;}
    if(target.closest('[data-pipeline-check]')){await this.executePipeline('check');return;}
    if(target.closest('[data-pipeline-retry]')){await this.executePipeline('retry');return;}
    if(target.closest('[data-pipeline-zip]')){await this.preparePipelineZip();return;}
    const previewFile=target.closest<HTMLButtonElement>('[data-preview-file]');
    if(previewFile){
      const index=Number(previewFile.dataset.previewFile);
      if(!Number.isInteger(index)||!this.files[index]||index===this.activeFile)return;
      this.captureOptions();this.activeFile=index;this.currentPage=1;this.workspace();
      this.root.querySelector<HTMLButtonElement>(`[data-preview-file="${index}"]`)?.focus();
      return;
    }
    const up=target.closest<HTMLElement>('[data-move-up]'),down=target.closest<HTMLElement>('[data-move-down]'),remove=target.closest<HTMLElement>('[data-remove-file]');
    if(up||down||remove){const index=Number((up??down??remove)?.dataset.moveUp??(down??remove)?.dataset.moveDown??remove?.dataset.removeFile);
      if(!Number.isInteger(index)||index<0||index>=this.files.length)return;
      if(!remove){
        const next=index+(up?-1:1);
        if(!this.files[next])return;
        this.moveFile(index,next);
        const actions=this.root.querySelector<HTMLElement>(`[data-file-index="${next}"] .df2-file-actions`);
        const sameDirection=up?'data-move-up':'data-move-down';
        (actions?.querySelector<HTMLButtonElement>(`[${sameDirection}]:enabled`)??actions?.querySelector<HTMLButtonElement>('button:enabled'))?.focus();
        return;
      }
      this.captureOptions();this.invalidateResult();
      this.pipelineReport=null;
      const [removed]=this.files.splice(index,1);
      if(removed&&!this.files.includes(removed))this.photoCorrections.delete(removed);
      if(index===this.activeFile){
        this.activeFile=Math.max(0,Math.min(index,this.files.length-1));
        this.currentPage=1;
      }else if(index<this.activeFile)this.activeFile--;
      if(!this.files.length){this.revisions.clear();location.hash=base+this.tool!.id;return;}
      this.workspace();return;
    }
    const pagesField=this.root.querySelector<HTMLInputElement>('[data-options] input[name="pages"]');
    const selectionAction=target.closest<HTMLButtonElement>('[data-select-all-pages],[data-clear-pages]');
    if(selectionAction&&pagesField&&this.preview){
      this.selected.clear();
      if(selectionAction.hasAttribute('data-select-all-pages')){
        for(let page=1;page<=this.preview.pageCount;page++)this.selected.add(page);
      }
      this.selectionAnchor=null;
      this.commitPageSelection(pagesField);
      return;
    }
    const thumb=target.closest<HTMLElement>('[data-page]');
    if(thumb&&thumb.classList.contains('df2-thumb')){
      const p=Number(thumb.dataset.page);
      const imageExport=this.tool?.id==='pdf-to-images',visual=visualPageTools.has(this.tool?.id??'');
      if((imageExport||visual)&&pagesField){
        if(pagesField.getAttribute('aria-invalid')==='true'){
          this.message('Fix the page range or clear it before selecting thumbnails.');
          await this.showPage(p);return;
        }
        if(imageExport&&this.selected.size===1&&this.selected.has(p)){
          this.message('Keep at least one selected page. Clear the page field to export every page.');
          await this.showPage(p);return;
        }
      }
      if(pagesField){
        if(visual&&event.shiftKey&&this.selectionAnchor!==null){
          const start=Math.min(p,this.selectionAnchor),end=Math.max(p,this.selectionAnchor);
          for(let page=start;page<=end;page++)this.selected.add(page);
        }else {
          if(this.selected.has(p))this.selected.delete(p);else this.selected.add(p);
          if(visual)this.selectionAnchor=p;
        }
        this.commitPageSelection(pagesField);
      }
      await this.showPage(p);return;
    }
    const imgThumb=target.closest<HTMLElement>('[data-image-index]');
    if(imgThumb&&this.imagePreview){
      await this.imagePreview.show(Number(imgThumb.dataset.imageIndex));
      const label=this.root.querySelector<HTMLElement>('[data-page-label]');
      if(label)label.textContent=this.root.querySelector<HTMLElement>('[data-render-status]')?.textContent??'Image preview';
      return;
    }
    if(target.closest('[data-reader-go]')){await this.jumpReaderPage();return;}
    if(target.closest('[data-signature-place]')){await this.placeSignature(false);return;}
    if(target.closest('[data-signature-type]')){await this.placeSignature(true);return;}
    if(target.closest('[data-page-prev]')){if(this.imagePreview)await this.imagePreview.next(-1);else await this.showPage(this.currentPage-1);this.syncImageLabel();return;}
    if(target.closest('[data-page-next]')){if(this.imagePreview)await this.imagePreview.next(1);else await this.showPage(this.currentPage+1);this.syncImageLabel();return;}
    if(target.closest('[data-zoom-out]')){this.zoom=Math.max(.55,this.zoom-.15);await this.showPage(this.currentPage);return;}
    if(target.closest('[data-zoom-in]')){this.zoom=Math.min(2.4,this.zoom+.15);await this.showPage(this.currentPage);return;}
    if(target.closest('[data-fit]')){this.fitMode=this.fitMode==='width'?'page':'width';this.zoom=1;await this.showPage(this.currentPage);return;}
    if(target.closest('[data-close-options]')){if(isDesktop())this.showToolPanel(false);else this.closeOptions();return;}
    if(target.closest('[data-mobile-options]')){const panel=this.root.querySelector<HTMLElement>('[data-options-pane]');if(panel?.classList.contains('opened'))this.closeOptions();else this.openPanel();return;}
    // Processing starts in the same event as the press, so later focus changes by the person are respected.
    if(target.closest('[data-run]')){await this.execute();return;}
    if(await this.phoneClick(target,event))return;
  }
}
export function mountV2(root:HTMLDivElement|null):void{
  if(!root)throw Error('APP_ROOT_MISSING');
  new DocFlowV2(root);
}
