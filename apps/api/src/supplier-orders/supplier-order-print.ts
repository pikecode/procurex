import { NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { SupplierOrderDetailView } from './supplier-orders.service.js';

/** Explicit print-only projection: no supply prices, margins or unrelated request data. */
export function supplierOrderPrint(order: SupplierOrderDetailView) {
  const noSupplyClosed=order.status==='CANCELED'&&order.deliveryState==='NO_SUPPLY';
  const completed = order.status === 'COMPLETED';
  const items = order.items.map(item => {
    const quantity = noSupplyClosed?'0':completed ? item.settlementQuantity ?? item.receivedQuantity : item.effectiveQuantity ?? item.quantity;
    return { id: item.id, name: item.productName || '历史商品', unit: item.unitName || '-', quantity,
      unitPrice: new Decimal(item.salesUnitPrice).toFixed(2), amount: noSupplyClosed?'0.00':new Decimal(item.salesLineAmount).toFixed(2) };
  });
  const batches = order.shipments.map(shipment => ({ id: shipment.id, no: shipment.shipmentNo, sequence: shipment.sequence,
    date: shipment.shippedAt, freight: new Decimal(shipment.freight).toFixed(2),
    items: shipment.items.map(line => {
      const item = items.find(value => value.id === line.orderItemId);
      if (!item) throw new NotFoundException('发货商品不属于当前订单');
      return { ...item, quantity: line.quantity, amount: new Decimal(line.salesLineAmount).toFixed(2) };
    }) }));
  const freight = batches.reduce((sum, batch) => sum.add(batch.freight), new Decimal(0));
  return { id: order.id, no: order.supplierOrderNo, supplierName: order.supplierName || '供应商',
    storeName: order.storeName || order.destination?.name || '-', destination: order.destination,
    noSupplyClosed, deliveryPhone: order.supplierContact?.deliveryContactPhone || '', completed,
    splitDelivery: batches.length > 1 || order.deliveryState === 'IN_PROGRESS',
    nonDefaultSupplier: Boolean(order.nonDefaultSupplier),
    items, batches, freight: freight.toFixed(2),
    total: items.reduce((sum, item) => sum.add(item.amount), freight).toFixed(2) };
}
