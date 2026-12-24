import {commentStates,MAX_REPLY,type CommentReply,type CommentState} from '../pdf/commentThreads';
import {icon} from './icons';

/** One comment with its answers, as the panel shows it. Answers of this session can still be removed. */
export interface CommentItem {id:string;page:number;type:string;author:string;text:string;date:string;state:CommentState;stateBy:string;replies:(CommentReply&{fresh:boolean})[];selected:boolean}
export interface CommentActions {list:()=>CommentItem[];open:(id:string)=>void;reply:(id:string,text:string)=>void;removeReply:(id:string,reply:string)=>void;state:(id:string,state:CommentState)=>void}
const stored='docflow-comment-author';
export function commentAuthor():string{try{return localStorage.getItem(stored)?.trim().slice(0,80)||'';}catch{return '';}}
const stateNames:Record<CommentState,string>={None:'No status',Accepted:'Accepted',Rejected:'Rejected',Cancelled:'Cancelled',Completed:'Completed'};
const when=(iso:string):string=>iso?new Date(iso).toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',name=''):HTMLElementTagNameMap[K]=>{const element=document.createElement(tag);if(text)element.textContent=text;if(name)element.className=name;return element;};

/** All comments of the document with answers and a status. Text comes from the file, so it is only ever set as text. */
export class V2CommentPanel {
  private readonly root=node('section','','df2-comments');
  private readonly body=node('div','','df2-comment-list');
  private readonly title=node('h2');
  private shown='';
  private answering:{id:string;text:string}|null=null;
  constructor(host:HTMLElement,private readonly actions:CommentActions,before:Element|null=null){
    this.root.setAttribute('aria-labelledby','df2-comments-title');this.title.id='df2-comments-title';this.title.tabIndex=-1;
    const name=node('label','Your name on new comments','df2-comment-name'),input=node('input');input.name='commentAuthor';input.maxLength=80;input.autocomplete='name';input.placeholder='DocFlow';input.value=commentAuthor();input.setAttribute('data-private-option','');
    input.addEventListener('change',()=>{try{localStorage.setItem(stored,input.value.trim());}catch{/* The name is only a convenience. */}});name.append(input);
    this.root.append(this.title,name,this.body);host.insertBefore(this.root,before);
    this.body.addEventListener('click',this.click);this.body.addEventListener('change',this.change);this.body.addEventListener('input',event=>{if(event.target instanceof HTMLTextAreaElement&&this.answering)this.answering.text=event.target.value;});
    this.body.addEventListener('keydown',event=>{if(!(event.target instanceof HTMLTextAreaElement))return;event.stopPropagation();if(event.key==='Escape'){event.preventDefault();this.close();}else if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();this.send();}});
    this.update();
  }
  focus():void{this.root.scrollIntoView({block:'start'});this.title.focus({preventScroll:true});}
  get count():number{return this.actions.list().length;}
  private close():void{const id=this.answering?.id;this.answering=null;this.shown='';this.update();if(id)this.find(id)?.querySelector<HTMLElement>('[data-comment-reply]')?.focus();}
  private find(id:string):HTMLElement|undefined{return [...this.body.querySelectorAll<HTMLElement>('[data-comment]')].find(item=>item.dataset.comment===id);}
  private send():void{const answer=this.answering;if(!answer?.text.trim())return;this.answering=null;this.shown='';this.actions.reply(answer.id,answer.text.trim());this.update();this.find(answer.id)?.querySelector<HTMLElement>('[data-comment-reply]')?.focus();}
  private click=(event:Event):void=>{
    const button=event.target instanceof Element?event.target.closest<HTMLElement>('button'):null,id=button?.closest<HTMLElement>('[data-comment]')?.dataset.comment;if(!button||!id)return;
    if(button.hasAttribute('data-comment-open'))this.actions.open(id);
    else if(button.hasAttribute('data-comment-reply')){this.answering={id,text:''};this.shown='';this.update();this.find(id)?.querySelector('textarea')?.focus();}
    else if(button.hasAttribute('data-comment-send'))this.send();
    else if(button.hasAttribute('data-comment-cancel'))this.close();
    else if(button.dataset.commentRemove){this.actions.removeReply(id,button.dataset.commentRemove);this.update();}
  };
  private change=(event:Event):void=>{const target=event.target,id=target instanceof HTMLSelectElement?target.closest<HTMLElement>('[data-comment]')?.dataset.comment:undefined;if(target instanceof HTMLSelectElement&&id){event.stopPropagation();this.actions.state(id,target.value as CommentState);this.update();}};
  update():void{
    const list=this.actions.list(),key=JSON.stringify(list);if(key===this.shown)return;this.shown=key;
    const active=document.activeElement instanceof HTMLElement&&this.body.contains(document.activeElement)?document.activeElement:null,typing=active instanceof HTMLTextAreaElement?[active.selectionStart,active.selectionEnd] as const:null,back=active?.dataset.commentControl&&{id:active.closest<HTMLElement>('[data-comment]')!.dataset.comment!,control:active.dataset.commentControl};
    this.title.textContent=list.length?`Comments (${list.length})`:'Comments';this.body.replaceChildren();
    if(!list.length)this.body.append(node('p','No comments yet. Choose Highlight, Draw or Note and use it on the page.'));
    for(const item of list.slice(0,500))this.body.append(this.row(item));
    if(list.length>500)this.body.append(node('p',`And ${list.length-500} more comments on later pages.`));
    if(typing){const field=this.body.querySelector('textarea');field?.focus({preventScroll:true});field?.setSelectionRange(typing[0],typing[1]);}
    else if(back)this.find(back.id)?.querySelector<HTMLElement>(`[data-comment-control="${back.control}"]`)?.focus({preventScroll:true});
  }
  private row(item:CommentItem):HTMLElement{
    const row=node('article','','df2-comment');row.dataset.comment=item.id;row.toggleAttribute('data-selected',item.selected);row.dataset.state=item.state;
    const open=node('button','','df2-comment-main');open.type='button';open.dataset.commentOpen='';open.dataset.commentControl='open';open.append(node('b',item.author||'Unknown author'),node('small',[item.type,'page '+item.page,when(item.date)].filter(Boolean).join(' · ')));if(item.text)open.append(node('span',item.text));row.append(open);
    if(item.replies.length){
      const replies=node('ul','','df2-comment-replies');replies.setAttribute('aria-label','Replies');
      for(const reply of item.replies){const entry=node('li');entry.append(node('b',reply.author||'Unknown author'),node('small',when(reply.date)),node('span',reply.text));if(reply.fresh){const remove=node('button');remove.type='button';remove.dataset.commentRemove=reply.id;remove.setAttribute('aria-label','Remove this reply');remove.innerHTML=icon('trash');entry.append(remove);}replies.append(entry);}
      row.append(replies);
    }
    if(this.answering?.id===item.id){
      const box=node('div','','df2-comment-answer'),field=node('textarea'),send=node('button','Reply'),cancel=node('button','Cancel');field.rows=3;field.maxLength=MAX_REPLY;field.setAttribute('aria-label','Your reply');field.placeholder='Write a reply';field.value=this.answering.text;field.setAttribute('data-private-option','');
      send.type=cancel.type='button';send.dataset.commentSend='';cancel.dataset.commentCancel='';box.append(field,send,cancel);row.append(box);
    }else{
      const foot=node('div','','df2-comment-foot'),reply=node('button','Reply'),state=node('select');reply.type='button';reply.dataset.commentReply='';reply.dataset.commentControl='reply';state.dataset.commentControl='state';state.setAttribute('aria-label','Status of this comment');state.setAttribute('data-private-option','');
      for(const value of commentStates){const option=node('option',stateNames[value]);option.value=value;option.selected=value===item.state;state.append(option);}
      if(item.stateBy&&item.state!=='None')state.title=`Set by ${item.stateBy}`;foot.append(reply,state);row.append(foot);
    }
    return row;
  }
  dispose():void{this.root.remove();}
}
