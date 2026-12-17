import { Decimal } from 'decimal.js';
import { OrderEvidence, type ProofGroup } from './OrderEvidence';
import './StatementDocument.css';

type Item = {
  id: string; productId?: string; productName: string; category?: string; parentCategory?: string;
  unitId?: string; unitName: string; quantity: string; unitPrice: string; amount?: string;
  orderedQuantity?: string; receivedQuantity?: string; shippedQuantity?: string; normalLossQuantity?: string;
};
type Line = {
  supplierOrderId: string; supplierOrderNo: string; createdAt?: string; firstShippedAt?: string;
  totalAmount: string; freightAmount?: string; goodsReconciliationAmount?: string; items: Item[];
  evidence?: ProofGroup[]; exceptions?: { note?: string; status?: string; response?: string }[];
};
export type StatementView = {
  lines: Line[];
  adjustments: { settlementItemId: string; supplierOrderNo?: string; amount: string; reason?: string }[];
};
export type StatementAmounts = { goodsAmount: string; freightAmount: string; totalAmount: string; adjustmentAmount: string };
type DocumentProps = {
  statement: { statementNo: string; storeName: string; supplierName: string; stageLabel: string; periodStart: string; periodEndExclusive: string };
  basis: string; view: StatementView; totals: StatementAmounts;
};
const money = (amount?: string) => amount == null ? '—' : '¥' + new Decimal(amount).toFixed(2);
const day = (date?: string) => date ? new Date(date).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '未记录';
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
      <td>{item.quantity}</td><td>¥{item.unitPrice}</td><td>{money(item.amount)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function StatementDocument({ statement, basis, view, totals }: DocumentProps) {
  const lines = [...view.lines].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.supplierOrderNo.localeCompare(b.supplierOrderNo));
  const end = new Date(statement.periodEndExclusive.slice(0, 10) + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - 1);
  return <article className="statement-document">
    <h2>{statement.storeName} · {statement.supplierName} 对账单</h2>
    <p>{statement.periodStart} 至 {end.toISOString().slice(0, 10)} · {statement.statementNo} · {statement.stageLabel}</p>
    <p><strong>{basis}　{money(totals.totalAmount)}</strong>　货款 {money(totals.goodsAmount)}　运费 {money(totals.freightAmount)}　调整 {money(totals.adjustmentAmount)}</p>
    <h3>商品汇总</h3>
    {lines.length ? <Products items={summarize(lines)} summary /> : <p>本单无商品行</p>}
    <p>货款合计 {money(totals.goodsAmount)}</p>
    {view.adjustments.map(row => <p key={row.settlementItemId}>差额调整 {row.supplierOrderNo}　{money(row.amount)}　{row.reason}</p>)}
    <h3>逐单核对</h3>
    {lines.map(line => <section key={line.supplierOrderId}>
      <strong>{line.supplierOrderNo}</strong>　发货 {day(line.firstShippedAt)}
      <Products items={line.items} />
      <p>运费 {money(line.freightAmount)}　{Number(line.goodsReconciliationAmount) ? '货款差额 ' + money(line.goodsReconciliationAmount) : ''}
        <strong>　订单合计 {money(line.totalAmount)}</strong></p>
    </section>)}
    <h3>订单详情</h3>
    {lines.map(line => <section key={line.supplierOrderId}>
      <strong>{line.supplierOrderNo}</strong>　下单 {day(line.createdAt)}　发货 {day(line.firstShippedAt)}
      {line.items.map(item => <p key={item.id}>{item.productName} · {item.unitName}　订 {item.orderedQuantity ?? '—'}　发 {item.shippedQuantity ?? '—'}　收 {item.receivedQuantity ?? '—'}　损耗 {item.normalLossQuantity ?? '—'}　结算 {item.quantity} × ¥{item.unitPrice} = {money(item.amount)}</p>)}
      {line.exceptions?.map((problem, index) => <p key={index}>收货异常 {problem.note} {problem.response}</p>)}
      <div data-attachments={line.supplierOrderId}><OrderEvidence groups={line.evidence} /></div>
    </section>)}
  </article>;
}
