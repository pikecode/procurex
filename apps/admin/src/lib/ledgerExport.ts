import { getSession } from './api';
import type { SettlementLedger } from '../../../../packages/domain/src/settlement-ledger';
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
export type LedgerExportFormat = 'html' | 'pdf' | 'png';
const download = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const asDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); });
export async function exportLedger(ledger: SettlementLedger, format: LedgerExportFormat) {
  const identity = getSession()?.user.id;
  const images = new Map<string, string>();
  for (const order of ledger.orders) for (const group of order.evidence) for (const file of group.files) {
    if (images.has(file.id)) continue;
    if (!file.mimeType.startsWith('image/')) continue;
    const response = await fetch(`/api/v1/files/${encodeURIComponent(file.id)}/download`, { headers: { Authorization: `Bearer ${getSession()?.accessToken}` } });
    if (!response.ok) throw new Error(`凭证“${file.filename}”读取失败，请重试，导出尚未生成`);
    const src = await asDataUrl(await response.blob());
    const decoded = new Image(); decoded.src = src;
    try { await decoded.decode(); } catch { throw new Error(`凭证“${file.filename}”图片内容无效，请重新上传后导出`); }
    images.set(file.id, src);
  }
  if (identity !== getSession()?.user.id) throw new Error('登录身份已变化，请重新查询后导出');
  const title = `${ledger.storeName} · ${ledger.supplierName} · ${ledger.periodStart}至${ledger.periodEnd}对账单`;
  const summary = [`金额口径：${ledger.amountBasis === 'SUPPLY' ? '供应商供货结算价' : '门店销售结算价'}`, `履约：${ledger.fulfillmentStatus === 'COMPLETED' ? '全部收货完成' : '含在途订单'}`, `已完成确认金额：¥${ledger.confirmedAmount}`, `在途暂估：¥${ledger.estimatedAmount}（非最终应付）`, `原付款记录已确认金额：¥${ledger.confirmedPaidAmount}`, `待确认付款：¥${ledger.pendingPaymentAmount}`, `按当前有效价格计算待付：¥${ledger.payableAmount}`, `超付待核对：¥${ledger.overpaidAmount}`, '已冻结账单及原付款流水保持原样，调价退补按差额记录处理。'];
  const products = ledger.products.map(product => `<tr><td>${escape(product.productName)}</td><td>${escape(product.unitName)}</td><td>${escape(product.confirmedQuantity)}</td><td>${escape(product.estimatedQuantity)}</td><td>${escape(product.quantity)}</td></tr>`).join('');
  const orders = ledger.orders.map(order => `<section><h2>${escape(order.supplierOrderNo)} · ${order.provisional ? '在途暂估' : '已完成'}</h2><p>下单 ${escape(date(order.createdAt))} · 首次发货 ${escape(date(order.firstShippedAt))}${order.completedAt ? ` · 完成 ${escape(date(order.completedAt))}` : ''}</p><p>货款 ¥${escape(order.goodsAmount)} · 运费 ¥${escape(order.freightAmount)} · 合计 ¥${escape(order.totalAmount)}${order.frozenAmount ? ` · 原冻结金额 ¥${escape(order.frozenAmount)}` : ''}</p><table><thead><tr><th>商品</th><th>单位</th><th>订购</th><th>已发</th><th>实收</th><th>损耗</th><th>${order.provisional ? '暂估量' : '结算量'}</th><th>单价</th><th>货款</th></tr></thead><tbody>${order.items.map(item => `<tr>${[item.productName, item.unitName, item.orderedQuantity, item.shippedQuantity, item.receivedQuantity, item.normalLossQuantity, item.quantity, item.unitPrice, item.amount].map(value => `<td>${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>${order.evidence.map(group => `<div><h3>${escape(group.label)}</h3><p>${escape(group.note)}</p>${group.files.map(file => images.has(file.id) ? `<img alt="${escape(file.filename)}" src="${images.get(file.id)}">` : `<p>附件：${escape(file.filename)}</p>`).join('')}</div>`).join('')}</section>`).join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>${escape(title)}</title><style>body{font:14px/1.6 sans-serif;color:#173c30;margin:24px}h1{font-size:22px}h2{font-size:18px;margin-top:28px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #b8cbbf;padding:6px;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tr,img{break-inside:avoid}img{max-width:100%;max-height:850px;display:block;margin:12px 0}p{white-space:pre-wrap;overflow-wrap:anywhere}@page{size:A4;margin:14mm}</style><h1>${escape(title)}</h1>${summary.map(line => `<p>${escape(line)}</p>`).join('')}<h2>商品汇总（数量降序）</h2><table><thead><tr><th>商品</th><th>单位</th><th>已完成</th><th>在途暂估</th><th>合计</th></tr></thead><tbody>${products}</tbody></table>${orders}</html>`;
  const filename = `${ledger.periodStart}-${ledger.storeName}-${ledger.supplierName}`.replace(/[\\/:*?"<>|]/g, '-');
  if (format !== 'png') return saveDocument(html, filename, format);
  // Explicitly paginate canvas output rather than silently clipping a tall screenshot.
  let canvas = document.createElement('canvas'); canvas.width = 1400; canvas.height = 1980;
  let ctx = canvas.getContext('2d')!, y = 55, page = 1;
  const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1400, 1980); ctx.fillStyle = '#173c30'; ctx.font = '24px sans-serif'; y = 55; };
  reset();
  const flush = async () => { if (identity !== getSession()?.user.id) throw new Error('登录身份已变化，请重新查询后导出'); const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败')), 'image/png')); download(blob, `${filename}-${page++}.png`); reset(); };
  const text = async (value: string) => {
    let line = ''; for (const char of value) { if (ctx.measureText(line + char).width > 1290 || char === '\n') { if (y > 1890) await flush(); ctx.fillText(line, 55, y); y += 36; line = ''; } if (char !== '\n') line += char; }
    if (y > 1890) await flush(); ctx.fillText(line, 55, y); y += 40;
  };
  await text(title); for (const line of summary) await text(line);
  await text('商品汇总'); for (const product of ledger.products) await text(`${product.productName}（${product.unitName}） 已完成${product.confirmedQuantity} · 在途${product.estimatedQuantity} · 合计${product.quantity}`);
  for (const order of ledger.orders) {
    await text(`${order.supplierOrderNo} · ${order.provisional ? '在途暂估' : '已完成'}`); await text(`下单${date(order.createdAt)} · 首发${date(order.firstShippedAt)}`);
    await text(`货款${order.goodsAmount} · 运费${order.freightAmount} · 合计${order.totalAmount}`);
    for (const item of order.items) await text(`${item.productName} ${item.unitName} · 订${item.orderedQuantity} 发${item.shippedQuantity} 收${item.receivedQuantity} 损耗${item.normalLossQuantity} 结算/暂估${item.quantity} · 单价${item.unitPrice} · 货款${item.amount}`);
    for (const group of order.evidence) { await text(group.label); if (group.note) await text(group.note); for (const file of group.files) { const src = images.get(file.id); if (!src) { await text(`附件：${file.filename}`); continue; } const image = new Image(); image.src = src; await image.decode(); const scale = Math.min(1290 / image.width, 1700 / image.height, 1), height = image.height * scale; if (y + height > 1900) await flush(); ctx.drawImage(image, 55, y, image.width * scale, height); y += height + 30; } }
  }
  await flush();
}

export async function saveDocument(html: string, filename: string, format: 'html' | 'pdf' | 'print' | 'png') {
  if (format === 'html') { download(new Blob([html], { type: 'text/html;charset=utf-8' }), filename + '.html'); return; }
  if (format === 'pdf' || format === 'png') { const { downloadPdf } = await import('./pdfExport'); return downloadPdf(html, filename, format); }
  if (format === 'print') {
    const frame = document.createElement('iframe'); frame.title = '对账单打印'; frame.style.cssText = 'position:fixed;width:0;height:0;border:0'; document.body.appendChild(frame);
    try { await new Promise<void>((resolve, reject) => { frame.onload = () => resolve(); frame.onerror = reject; frame.srcdoc = html; }); await Promise.all(Array.from(frame.contentDocument!.images).map(image => image.complete ? Promise.resolve() : new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; }))); frame.contentWindow!.focus(); frame.contentWindow!.print(); } finally { setTimeout(() => frame.remove(), 60000); }
    return;
  }
}
