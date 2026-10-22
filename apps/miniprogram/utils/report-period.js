function month(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) throw new Error('请选择月份');
  const end = new Date(value + '-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from: value + '-01', to: end.toISOString().slice(0, 10) };
}

function quarter(year, number) {
  if (!Number.isInteger(year) || year < 2000 || year > 2099 || ![1, 2, 3, 4].includes(number)) throw new Error('请选择季度');
  return { from: `${year}-${String((number - 1) * 3 + 1).padStart(2, '0')}-01`,
    to: month(`${year}-${String(number * 3).padStart(2, '0')}`).to };
}

function quarters(today) {
  const year = Number(today.slice(0, 4)), current = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  return Array.from({ length: 8 }, (_, index) => {
    const ordinal = year * 4 + current - index;
    const y = Math.floor(ordinal / 4), q = ordinal % 4 + 1;
    return { name: `${y}年 第${q}季度`, ...quarter(y, q) };
  });
}

module.exports = { month, quarter, quarters };
