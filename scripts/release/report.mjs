import { readFile, writeFile } from 'node:fs/promises';
import { atomicJSON } from './files.mjs';
const labels={lock:'取得远端发布锁',unlock:'释放远端发布锁',preflight:'发布预检',build:'构建与本地验证',prepare:'远端镜像与在线备份',backup:'异机备份完整核验',activate:'应用切换',verify:'上线核验',upload:'微信开发版上传'};
export function markdown(record) {
  const {plan}=record,clean=value=>String(value??'—').replace(/[\r\n|]/g,' ');
  const lines=[`# ${plan.release} 发布汇报`,'',`来源提交：\`${plan.commit}\`。比较基线：\`${plan.base}\`。`,`发布范围：${plan.targets.join('、')||'无应用变更'}。当前结果：${record.status}。`,'','| 环节 | 状态 | 开始 | 结束 | 执行秒 |','|---|---|---|---|---:|'];
  for(const [name,step]of Object.entries(record.stages))lines.push(`| ${labels[name]||name} | ${clean(step.status)} | ${clean(step.startedAt)} | ${clean(step.finishedAt)} | ${step.durationMs==null?'—':(step.durationMs/1000).toFixed(2)} |`);
  if(record.source)lines.push('',`Git来源已验证：${clean(record.source.pushedRef)} 包含来源提交；工具不自动执行commit或push。`);
  if(record.artifact)lines.push('',`发布包SHA-256：\`${record.artifact.sha256}\`。`);
  if(record.backup)lines.push('',`备份：${clean(record.backup.status)}；文件${record.backup.files}，对象${record.backup.objects}；本次缺失／损坏对象${record.backup.transferredObjects}。`,`数据库SHA-256：\`${record.backup.databaseSha256}\`。附件清单SHA-256：\`${record.backup.manifestSha256}\`。`);
  if(record.applicationStatus)lines.push('',`应用结果：${clean(record.applicationStatus)}。`);
  if(record.readOnly)lines.push('',`生产只读检查：${record.readOnly.readOnly?'通过':'未通过'}；正式账单价侧样例${record.readOnly.formalPriceSideSample?'已验证':'无样例，未验证'}。`);
  if(record.lockStatus)lines.push('',`发布锁：${clean(record.lockStatus)}，需要核对后继续。`);
  if(record.upload)lines.push('',`小程序${record.upload.reused?'复用已上传开发版':'本次上传开发版'}：${clean(record.upload.version)}，来源\`${clean(record.upload.commit)}\`，时间${clean(record.upload.uploadedAt)}；上传字节${record.upload.size??'—'}。`);
  if(record.failure)lines.push('',`失败阶段：${clean(record.failure.stage)}。请核对对应私有日志后处理，不自动重复审批或微信上传。`);
  lines.push('','本报告不代表Git提交／推送、真机验收、提审或正式发布完成。提交和推送由调用前的来源检查确认；开发版上传、应用部署各自按实际阶段记录。在线附件备份不等同于停写一致性恢复演练。','回退只恢复应用和配置，不恢复旧全库覆盖新增业务数据。执行时段与命令耗时不相加，工时与金额未确认结算。','');
  return lines.join('\n');
}
export async function saveRecord(dir,record){await atomicJSON(dir+'/release.json',record);await writeFile(dir+'/summary.md',markdown(record),{mode:0o600});}
export async function loadRecord(dir){return JSON.parse(await readFile(dir+'/release.json','utf8'));}
