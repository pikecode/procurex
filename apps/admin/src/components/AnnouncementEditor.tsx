import { useEffect, useRef } from 'react';
import Quill from 'quill';
import 'quill/dist/quill.snow.css';
import { announcementFromDelta, announcementToDelta, type AnnouncementBlock } from '../lib/announcementContent';
export function AnnouncementEditor({value,onChange,disabled}:{value:AnnouncementBlock[];onChange:(value:AnnouncementBlock[])=>void;disabled:boolean}) {
 const host=useRef<HTMLDivElement>(null),instance=useRef<Quill|null>(null),callback=useRef(onChange);callback.current=onChange;
 useEffect(()=>{
  const root=host.current!;const element=document.createElement('div');root.append(element);
  const quill=new Quill(element,{theme:'snow',placeholder:'请输入公告内容，可选中文字设置格式',formats:['header','bold','italic','underline','strike','list','align'],modules:{toolbar:[[{header:[false,1,2,3]}],['bold','italic','underline','strike'],[{list:'ordered'},{list:'bullet'}],[{align:[]}],['clean']]}});
  instance.current=quill;quill.setContents(announcementToDelta(value));quill.root.setAttribute('role','textbox');quill.root.setAttribute('aria-label','公告正文');quill.root.setAttribute('aria-multiline','true');
  const labels:Record<string,string>={bold:'加粗',italic:'斜体',underline:'下划线',strike:'删除线',clean:'清除格式'};
  root.querySelectorAll<HTMLButtonElement>('button').forEach(button=>{const format=button.className.replace('ql-','');const label=labels[format]??(format==='list'?(button.value==='ordered'?'编号列表':'项目列表'):'设置格式');button.title=label;button.setAttribute('aria-label',label);});
  root.querySelector('.ql-header .ql-picker-label')?.setAttribute('aria-label','段落格式');root.querySelector('.ql-align .ql-picker-label')?.setAttribute('aria-label','对齐方式');
  const change=()=>callback.current(announcementFromDelta(quill.getContents().ops));quill.on('text-change',change);
  return()=>{quill.off('text-change',change);instance.current=null;root.replaceChildren();};
 },[]);
 useEffect(()=>{instance.current?.enable(!disabled);host.current?.querySelectorAll<HTMLButtonElement|HTMLSelectElement>('.ql-toolbar button,.ql-toolbar select').forEach(el=>{el.disabled=disabled;});},[disabled]);
 return <div className={`announcement-rich-editor${disabled?' is-disabled':''}`} ref={host}/>;
}
