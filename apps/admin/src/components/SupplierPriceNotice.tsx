import { Alert } from 'antd';

export function SupplierPriceNotice({ record }: { record?: object | null }) {
  return record && 'nonDefaultSupplier' in record && record.nonDefaultSupplier === true
    ? <Alert type="warning" showIcon title="不同供应商，价格可能有浮动，以最终结算单价格为准" /> : null;
}
