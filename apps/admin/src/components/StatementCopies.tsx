import { useState, type ComponentProps } from 'react';
import { App, Button, Radio, Space } from 'antd';
import { getSession } from '../lib/api';
import { saveDocument } from '../lib/ledgerExport';
import { StatementDocument, statementTitle, type StatementAmounts, type StatementView } from './StatementDocument';
import css from './StatementDocument.css?inline';

type Props = {
  statement: ComponentProps<typeof StatementDocument>['statement'] & StatementAmounts & { priceLabel?: string };
  view: StatementView;
  storeDocument?: StatementView & StatementAmounts;
};

async function imageSource(blob: Blob, pdf: boolean) {
  if (pdf) {
    const image = new Image();
    image.src = URL.createObjectURL(blob);
    try {
      await image.decode();
      const ratio = Math.min(1, 1200 / image.width, 1200 / image.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法处理凭证图片');
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg',0.86);
    } finally { URL.revokeObjectURL(image.src); }
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('凭证读取失败，请重试'));
    reader.readAsDataURL(blob);
  });
}

async function embedEvidence(doc: Document, view: StatementView, token: string, pdf: boolean) {
  const files = new Map(view.lines.flatMap(line => (line.evidence || []).flatMap(group => group.files.map(file=>[file.id,file] as const))));
  for (const placeholder of doc.querySelectorAll<HTMLElement>('[data-proof]')) {
    const file = files.get(placeholder.dataset.proof!);
    if (!file) throw new Error('凭证信息不完整，请重新打开账单');
    placeholder.removeAttribute('data-proof');
    if (!file.mimeType.startsWith('image/')) continue;
    const response = await fetch('/api/v1/files/' + encodeURIComponent(file.id) + '/download', {
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000),
    });
    const blob = await response.blob();
    if (!response.ok || !['image/png','image/jpeg'].includes(blob.type)) throw new Error('凭证读取失败，请重试');
    const image = new Image();
    image.alt = file.filename;
    image.src = await imageSource(blob,pdf);
    await image.decode();
    placeholder.replaceWith(image);
  }
}

export function StatementCopies({ statement, view, storeDocument }: Props) {
  const [store, setStore] = useState(false);
  const [busy, setBusy] = useState(false);
  const { message } = App.useApp();
  const primary = { view, totals:statement, basis:statement.priceLabel || '结算价' };
  const secondary = storeDocument && {view:storeDocument,totals:storeDocument,basis:'门店结算价'};
  const preview = store && secondary ? secondary : primary;
  async function exportCopy(format: 'html' | 'pdf' | 'print', copy = preview) {
    if (busy) return;
    setBusy(true);
    try {
      const token = getSession()?.accessToken;
      if (!token) throw new Error('请重新登录');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const doc = document.implementation.createHTMLDocument(statementTitle(statement)+' · '+copy.basis);
      const meta = doc.createElement('meta');
      meta.setAttribute('charset','utf-8');
      const style = doc.createElement('style');
      style.textContent = css;
      doc.head.prepend(meta,style);
      // Render the requested side independently of the preview and approval UI.
      doc.body.innerHTML = renderToStaticMarkup(<StatementDocument statement={statement} {...copy} exporting />);
      await embedEvidence(doc,copy.view,token,format==='pdf');
      if (getSession()?.accessToken !== token) throw new Error('账号已变化，请重新打开账单');
      await saveDocument('<!doctype html>' + doc.documentElement.outerHTML, statement.statementNo+'-'+copy.basis, format);
    } catch (err) { message.error((err as Error).message || '账单导出失败'); }
    finally { setBusy(false); }
  }
  return <>
    <Space wrap style={{ marginTop: 14 }}>
      {secondary && <Radio.Group disabled={busy} value={store} onChange={e=>setStore(e.target.value)}>
        <Radio.Button value={false}>供应商对账单</Radio.Button><Radio.Button value={true}>门店对账单</Radio.Button>
      </Radio.Group>}
      <Button disabled={busy} onClick={()=>void exportCopy('html')}>导出HTML</Button>
      <Button disabled={busy} onClick={()=>void exportCopy('print')}>打印／另存PDF</Button>
      {secondary ? <>
        <Button disabled={busy} onClick={()=>void exportCopy('pdf',primary)}>下载供应商结算单PDF</Button>
        <Button disabled={busy} onClick={()=>void exportCopy('pdf',secondary)}>下载门店结算单PDF</Button>
      </> : <Button disabled={busy} onClick={()=>void exportCopy('pdf')}>下载PDF</Button>}
      {busy && <span role="status">正在准备导出，请稍候…</span>}
    </Space>
    <StatementDocument statement={statement} {...preview}/>
  </>;
}
