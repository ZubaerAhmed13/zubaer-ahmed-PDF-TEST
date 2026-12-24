/** Pages that explain the tools. They are written by scripts/build-tool-pages.mjs; a test checks that every address exists. */
export const guides:Record<string,[slug:string,name:string]>={
  'office-pdf':['word-to-pdf','Word to PDF'],'images-to-pdf':['jpg-to-pdf','JPG to PDF'],'pdf-to-images':['pdf-to-word','PDF to Word'],ocr:['ocr-pdf','OCR PDF'],'extract-images':['extract-images-from-pdf','Extract images'],'text-search':['extract-text-from-pdf','Extract text'],
  merge:['merge-pdf','Merge PDF'],split:['split-pdf','Split PDF'],organize:['organize-pdf','Organize PDF'],'remove-pages':['delete-pdf-pages','Delete PDF pages'],'extract-pages':['extract-pdf-pages','Extract PDF pages'],rotate:['rotate-pdf','Rotate PDF'],crop:['crop-pdf','Crop PDF'],'page-numbers':['add-page-numbers-to-pdf','Add page numbers'],
  'edit-pdf':['edit-pdf','Edit PDF'],annotate:['annotate-pdf','Annotate PDF'],watermark:['watermark-pdf','Watermark PDF'],compress:['compress-pdf','Compress PDF'],'metadata-edit':['edit-pdf-properties','Edit PDF properties'],
  'sign-visual':['fill-and-sign-pdf','Fill & Sign PDF'],forms:['pdf-form-creator','Create PDF forms'],'redact-secure':['redact-pdf','Redact PDF'],'protect-pdf':['protect-pdf','Protect PDF'],'unlock-pdf':['unlock-pdf','Unlock PDF'],'repair-pdf':['repair-pdf','Repair PDF'],
  preview:['pdf-reader','PDF reader'],compare:['compare-pdf','Compare PDF'],metadata:['pdf-information','PDF information'],workflow:['pdf-workflow','PDF workflow'],batch:['batch-pdf','Batch PDF']
};
const popular=['office-pdf','pdf-to-images','merge','compress','edit-pdf','sign-visual','ocr','redact-secure','compare','forms'],page=(slug:string)=>`${import.meta.env.BASE_URL}tools/${slug}/`,text=(value:string)=>value.replace(/&/g,'&amp;');
export const guideLinks=():string=>popular.map(id=>guides[id]!).map(([slug,name])=>`<a href="${page(slug)}">${text(name)}</a>`).join('')+`<a href="${import.meta.env.BASE_URL}tools/">All guides</a>`;
export const guideFor=(id:string):string=>guides[id]?`<p class="df2-guide-link"><a href="${page(guides[id][0])}">How it works: steps, questions and answers</a></p>`:'';
