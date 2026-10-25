import { Checkbox, Select } from 'antd';
export function AnnouncementAudienceSelect({options,value=[],onChange,disabled,label,id}:{options:{value:string;label:string}[];value?:string[];onChange?:(value:string[])=>void;disabled?:boolean;label:string;id?:string}) {
 const selected=options.filter(o=>value.includes(o.value)).length;
 return <Select id={id} aria-label={label} mode="multiple" value={value} onChange={onChange} disabled={disabled} showSearch optionFilterProp="label" options={options} maxTagCount="responsive" placeholder={`请选择${label}`} popupRender={menu=><><div className="announcement-select-all" onMouseDown={e=>e.preventDefault()}><Checkbox checked={!!options.length&&selected===options.length} indeterminate={selected>0&&selected<options.length} disabled={disabled||!options.length} onChange={e=>onChange?.(e.target.checked?options.map(o=>o.value):[])}>{`全选${label}`}</Checkbox><span>已选 {selected} / {options.length}</span></div>{menu}</>}/>;
}
