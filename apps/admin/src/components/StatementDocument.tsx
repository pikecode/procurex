import { Decimal } from 'decimal.js';
import type { ProofGroup } from './OrderEvidence';
import { PrivateEvidence } from './PrivateEvidence';
import './StatementDocument.css';

type Item = {
  id: string; productId?: string; productName: string; category?: string; parentCategory?: string;
  unitId?: string; unitName: string; quantity: string; unitPrice: string; amount?: string;
  priceChange?: 'CHANGED' | 'ADJUSTED';
  orderedQuantity?: string; receivedQuantity?: string; shippedQuantity?: string; normalLossQuantity?: string;
};
type Line = {
  supplierOrderId: string; supplierOrderNo: string; createdAt?: string; firstShippedAt?: string; lastShippedAt?: string; receivedAt?: string; fulfillmentStatus?: string; status?: string; receiptReviewState?: string | null;
  totalAmount: string; goodsAmount?: string; freightAmount?: string; goodsReconciliationAmount?: string; items: Item[];
  evidence?: ProofGroup[]; exceptions?: { note?: string; status?: string; response?: string; resolution?: string }[];
};
export type StatementView = {
  lines: Line[];
  adjustments: { settlementItemId: string; supplierOrderNo?: string; amount: string; reason?: string }[];
};
export type StatementAmounts = { goodsAmount: string; freightAmount: string; totalAmount: string; adjustmentAmount: string };
type DocumentProps = {
  statement: { cycle?: string; batch?: number; statementNo: string; storeName: string; supplierName: string; stageLabel: string; periodStart: string; periodEndExclusive: string };
  exporting?: boolean; basis: string; view: StatementView; totals: StatementAmounts;
};
export function statementTitle(doc: DocumentProps['statement']) {
  const [year, month, date] = doc.periodStart.split('-').map(Number);
  let period = year + '年' + month + '月';
  if (doc.cycle === 'WEEKLY') period += '第' + '一二三四五'[Math.floor((date - 1) / 7)] + '周';
  else if (doc.cycle === 'HALF_MONTHLY') period += date <= 15 ? '上半月' : '下半月';
  else if (doc.cycle && doc.cycle !== 'MONTHLY') period = doc.periodStart;
  return doc.supplierName + ' & ' + doc.storeName + ' ' + period + '账期结算单'
    + (doc.batch && doc.batch > 1 ? '（补充单第' + doc.batch + '批）' : '');
}

function StageEvidence({groups, exporting}: {groups: ProofGroup[]; exporting?: boolean}) {
  return <div className="statement-evidence">
    <strong>订单备注与图片凭证</strong>
    {groups.map(group => <div className="statement-step" key={group.id}>
      <div className="statement-step-label">{group.label.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g,
        time => new Date(time).toLocaleString('zh-CN',{ timeZone:'Asia/Shanghai',hour12:false }))}</div>
      {group.note && <p>{group.note}</p>}
      {group.files.length > 0 && (exporting
        ? <div className="statement-files">{group.files.map(file => <span key={file.id} data-proof={file.id}>{file.filename}</span>)}</div>
        : <PrivateEvidence files={group.files}/>)}
    </div>)}
  </div>;
}

const money = (amount?: string) => amount == null ? '—' : '¥' + new Decimal(amount).toFixed(2);
const day = (date?: string) => date ? new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '未记录';
const receiptLabel = (line: Line) => line.receiptReviewState === 'PENDING' ? '待采购审核' : line.receiptReviewState === 'RETURNED' ? '退回待更正' : ({ COMPLETED: '已完成收货', SHIPPED: '待收货', PARTIAL_SHIPPED: '分批发货中', PENDING: '未发货', CANCELED: '已关闭' }[line.fulfillmentStatus || line.status || ''] || '历史未记录');
const sum = (a?: string, b?: string) => a == null || b == null ? undefined : new Decimal(a).plus(b).toString();

function summarize(lines: Line[]) {
  const result = new Map<string, Item>();
  for (const item of lines.flatMap(line => line.items)) {
    const key = JSON.stringify([item.productId ?? item.productName, item.unitId, item.unitName, item.unitPrice]);
    const existing = result.get(key);
    if (!existing) result.set(key, { ...item, id: key });
    else {
      existing.quantity = new Decimal(existing.quantity).plus(item.quantity).toString();
      existing.receivedQuantity = sum(existing.receivedQuantity, item.receivedQuantity);
      existing.amount = sum(existing.amount, item.amount);
    }
  }
  return [...result.values()].sort((a, b) =>
    (a.parentCategory || a.category || '').localeCompare(b.parentCategory || b.category || '', 'zh-CN')
    || (a.category || '').localeCompare(b.category || '', 'zh-CN')
    || new Decimal(b.quantity).comparedTo(a.quantity));
}

function Products({ items, summary = false }: { items: Item[]; summary?: boolean }) {
  return <div className="bill-scroll"><table>
    <thead><tr><th>商品 / 单位</th>{!summary && <th>发货</th>}<th>实收</th><th>结算量</th><th>结算单价</th><th>小计</th></tr></thead>
    <tbody>{items.map(item => <tr key={item.id}>
      <td>{summary && item.category && <small>{[item.parentCategory, item.category].filter(Boolean).join(' / ')}</small>}
        {item.productName} / {item.unitName}</td>
      {!summary && <td>{item.shippedQuantity ?? '—'}</td>}<td>{item.receivedQuantity ?? '—'}</td>
      <td>{item.quantity}</td><td>¥{item.unitPrice}{!summary && item.priceChange &&
        <span className="statement-repriced">{item.priceChange === 'ADJUSTED' ? '已改价 · 另计差额' : '已改价'}</span>}</td><td>{money(item.amount)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function StatementDocument({ statement, basis, view, totals, exporting }: DocumentProps) {
  const lines = [...view.lines].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.supplierOrderNo.localeCompare(b.supplierOrderNo));
  const end = new Date(statement.periodEndExclusive.slice(0, 10) + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - 1);
  return <article className="statement-document">
    {exporting && <h2>{statementTitle(statement)}</h2>}
    <div className="statement-period"><strong>账期 {statement.periodStart} 至 {end.toISOString().slice(0, 10)}</strong><span>{statement.statementNo} · 账单流程 {statement.stageLabel}</span></div>
    <p><strong>{basis}　{money(totals.totalAmount)}</strong>　货款 {money(totals.goodsAmount)}　运费 {money(totals.freightAmount)}　调整 {money(totals.adjustmentAmount)}</p>
    <h3>商品汇总</h3>
    {lines.length ? <Products items={summarize(lines)} summary /> : <p>本单无商品行</p>}
    <p>货款合计 {money(totals.goodsAmount)}</p>
    {view.adjustments.map(row => <p key={row.settlementItemId}>差额调整 {row.supplierOrderNo}　{money(row.amount)}　{row.reason}</p>)}
    <h3>逐单核对</h3>
    {lines.map(line => <section className="statement-order" key={line.supplierOrderId}>
      <div className="statement-order-heading"><strong>{line.supplierOrderNo}</strong><span>首次发货 {day(line.firstShippedAt)} · 最近发货 {day(line.lastShippedAt || line.firstShippedAt)} · {receiptLabel(line)}</span></div>
      <Products items={line.items} />
      <p>运费 {money(line.freightAmount)}　{Number(line.goodsReconciliationAmount) ? '货款差额 ' + money(line.goodsReconciliationAmount) : ''}
        <strong>　订单合计 {money(line.totalAmount)}</strong></p>
    </section>)}
    <h3>订单详情</h3>
    {lines.map(line => <section className="statement-order" key={line.supplierOrderId}>
      <div className="statement-order-heading"><strong>{line.supplierOrderNo}</strong><span>下单 {day(line.createdAt)} · 发货 {day(line.firstShippedAt)} · {receiptLabel(line)}</span></div>
      <Products items={line.items} />
      <p className="statement-order-total">货款 {money(line.goodsAmount)}　运费 {money(line.freightAmount)}　<strong>订单合计 {money(line.totalAmount)}</strong></p>
      {line.exceptions?.map((problem, index) => {
        const notes = [problem.note, problem.response, problem.resolution].filter(note =>
          note && !line.evidence?.some(group => group.note === note));
        return notes.length ? <p key={index}>收货异常 · {notes.join(' · ')}</p> : null;
      })}
      {line.evidence?.length ? <StageEvidence groups={line.evidence} exporting={exporting}/> : <p>未记录阶段备注或图片凭证</p>}
    </section>)}
  </article>;
}
