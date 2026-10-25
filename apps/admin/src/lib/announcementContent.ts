export type AnnouncementRun = { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean };
export type AnnouncementBlock = { type: 'paragraph'|'heading'|'list'; text: string; bold?: boolean; runs?: AnnouncementRun[]; headingLevel?: number; listStyle?: 'bullet'|'ordered'; align?: 'left'|'center'|'right' };
type Op = { insert?: unknown; attributes?: Record<string,unknown> };
export function announcementToDelta(blocks: AnnouncementBlock[]) {
 return blocks.flatMap(b=>[...(b.runs??[{text:b.text,bold:b.bold}]).map(r=>({insert:r.text,attributes:{bold:!!r.bold,italic:!!r.italic,underline:!!r.underline,strike:!!r.strike}})),{insert:'\n',attributes:{...(b.type==='heading'?{header:b.headingLevel??3}:{}),...(b.type==='list'?{list:b.listStyle??'bullet'}:{}),...(b.align&&b.align!=='left'?{align:b.align}:{})}}]);
}
export function announcementFromDelta(ops: Op[]): AnnouncementBlock[] {
 const blocks:AnnouncementBlock[]=[];let runs:AnnouncementRun[]=[];
 function line(attributes:Record<string,unknown>={}){const text=runs.map(r=>r.text).join('');const type=attributes.header?'heading':attributes.list?'list':'paragraph';blocks.push({type,text,runs,...(type==='heading'?{headingLevel:Number(attributes.header)}:{}),...(type==='list'?{listStyle:attributes.list==='ordered'?'ordered' as const:'bullet' as const}:{}),...(attributes.align==='center'||attributes.align==='right'?{align:attributes.align}:{})});runs=[];}
 for(const op of ops){if(typeof op.insert!=='string')continue;const parts=op.insert.split('\n');for(let i=0;i<parts.length;i++){if(parts[i])runs.push({text:parts[i]!,...Object.fromEntries(['bold','italic','underline','strike'].filter(k=>op.attributes?.[k]===true).map(k=>[k,true]))});if(i<parts.length-1)line(op.attributes);}}
 if(runs.length)line();
 return blocks;
}
