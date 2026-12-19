import { useRef, useState, type ComponentProps } from 'react';
import { App, Button, Radio, Space } from 'antd';
import { getSession } from '../lib/api';
import { saveDocument } from '../lib/ledgerExport';
import { StatementDocument, type StatementAmounts, type StatementView } from './StatementDocument';
import css from './StatementDocument.css?inline';

type Props = {
  statement: ComponentProps<typeof StatementDocument>['statement'] & StatementAmounts & { priceLabel?: string };
  view: StatementView;
  storeDocument?: StatementView & StatementAmounts;
};

async function embedEvidence(root: HTMLElement, view: StatementView) {
  const session = getSession();
  if (!session) throw new Error('请重新登录');
  for (const container of root.querySelectorAll<HTMLElement>('[data-attachments]')) {
    const line = view.lines.find(item => item.supplierOrderId === container.dataset.attachments);
    container.replaceChildren();
    for (const group of line?.evidence || []) {
      const note = document.createElement('p');
      note.textContent = [group.label, group.note].filter(Boolean).join(' · ');
      container.append(note);
      for (const file of group.files) {
        if (!file.mimeType.startsWith('image/')) { container.append(document.createTextNode(file.filename)); continue; }
        const response = await fetch('/api/v1/files/' + encodeURIComponent(file.id) + '/download', {
          headers: { Authorization: 'Bearer ' + session.accessToken }, signal: AbortSignal.timeout(15000),
        });
        const blob = await response.blob();
        if (!response.ok || !['image/png', 'image/jpeg'].includes(blob.type)) throw new Error('凭证读取失败，请重试');
        const image = new Image();
        image.alt = file.filename;
        image.src = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        await image.decode();
        container.append(image);
      }
    }
  }
  if (getSession()?.accessToken !== session.accessToken) throw new Error('账号已变化，请重新打开账单');
}

export function StatementCopies({ statement, view, storeDocument }: Props) {
  const [store, setStore] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { message } = App.useApp();
  const alternate = store ? storeDocument : undefined;
  const basis = alternate ? '门店结算价' : statement.priceLabel || '结算价';
  async function exportCopy(format: 'html' | 'pdf' | 'print') {
    if (busy || !ref.current) return;
    setBusy(true);
    try {
      const copy = ref.current.cloneNode(true) as HTMLElement;
      await embedEvidence(copy, alternate ?? view);
      if (!ref.current) return;
      const doc = document.implementation.createHTMLDocument(statement.statementNo + ' · ' + basis);
      const meta = doc.createElement('meta');
      meta.setAttribute('charset', 'utf-8');
      const style = doc.createElement('style');
      style.textContent = css;
      doc.head.prepend(meta, style);
      doc.body.append(copy);
      await saveDocument('<!doctype html>' + doc.documentElement.outerHTML, statement.statementNo + '-' + basis, format);
    } catch (err) { message.error((err as Error).message || '账单导出失败'); }
    finally { setBusy(false); }
  }
  return <>
    <Space wrap style={{ marginTop: 14 }}>
      {storeDocument && <Radio.Group disabled={busy} value={store} onChange={e => setStore(e.target.value)}>
        <Radio.Button value={false}>供应商对账单</Radio.Button><Radio.Button value={true}>门店对账单</Radio.Button>
      </Radio.Group>}
      <Button disabled={busy} onClick={() => void exportCopy('html')}>导出HTML</Button>
      <Button title="图片版PDF保留中文及凭证；复制文字请导出HTML" disabled={busy} onClick={() => void exportCopy('pdf')}>下载PDF</Button>
      <Button disabled={busy} onClick={() => void exportCopy('print')}>打印／另存PDF</Button>
      {busy && <span role="status">正在准备导出，请稍候…</span>}
    </Space>
    <div ref={ref}><StatementDocument statement={statement} view={alternate ?? view} basis={basis} totals={alternate ?? statement} /></div>
  </>;
}
