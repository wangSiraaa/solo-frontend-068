// 净化投影层：原始修单 → 唯一对外回单行。
// 关键原则（选定“电子表格 / 打印联分轨封装”方案）：
// 1. 只投影 RECEIPT_COLUMNS 契约内的字段，内部核算列在对象层面即不存在；
// 2. 绝不改写门牌、电话、中文备注原文——不加引号/撇号/制表符前缀，不剃连字符；
// 3. 公式风险不在数据层“转义”，而在各序列化轨道按类型封死（XLSX 全 inlineStr
//    + 文本数字格式；打印/DOM 一律转义或 textContent），因此纸质联也无痕迹。

import { RECEIPT_COLUMNS, FORMULA_PREFIXES, formatAmount, INTERNAL_LEAK_TERMS } from './schema.js';

export { RECEIPT_COLUMNS };

// 返回备注中触发表格公式求值的首字符（用于风险盘点与 UI 标记，不用于改写）。
export function formulaRiskPrefix(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const ch = value[0];
  return FORMULA_PREFIXES.includes(ch) ? ch : null;
}

export function isFormulaLike(value) {
  return formulaRiskPrefix(value) !== null;
}

// 单条原始修单 → 对外回单行（纯字符串单元格，列键与 RECEIPT_COLUMNS 一一对应）。
export function projectOrder(order) {
  const latest = order.history && order.history.length ? order.history[order.history.length - 1] : null;
  const amount = latest ? latest.amount : order.amount;
  return {
    receiptNo: order.receiptNo,
    revLabel: `v${order.currentRev || (order.history ? order.history.length : 1)}`,
    door: order.door,
    resident: order.resident,
    phone: order.phone,
    category: order.category,
    item: order.item,
    description: order.description,
    amount: formatAmount(amount),
    acceptedText: order.accepted ? '已验收确认' : '待验收',
    repairTime: order.repairTime,
    // 以下划线开头的辅助字段仅供归档台接金额/核查，不属于导出列：
    __settleId: order.id,
    __building: order.building,
    __door: order.door,
    __resident: order.resident,
    __phone: order.phone,
    __accepted: Boolean(order.accepted),
    __amountValue: Number(amount),
    __risk: formulaRiskPrefix(order.description),
  };
}

// 八百条一次性净化投影（导出与打印共用同一结果，保证零漂移）。
export function projectDataset(orders) {
  return orders.map(projectOrder);
}

// 取轨道实际渲染的单元格字符串（按列契约顺序）。
export function cellStrings(row) {
  return RECEIPT_COLUMNS.map((col) => {
    const v = row[col.key];
    return v === null || v === undefined ? '' : String(v);
  });
}

// 安全核查：投影行不得携带任何内部列键，且所有对外字符串不得含内部泄露特征。
export function findProjectionLeaks(rows) {
  const leaks = [];
  const internalKeys = ['outsourceBase', 'baseCoeff', 'rebate'];
  rows.forEach((row, ri) => {
    for (const key of internalKeys) {
      if (key in row) {
        leaks.push({ row: ri, kind: 'internal-key', term: key });
      }
    }
    for (const col of RECEIPT_COLUMNS) {
      const value = String(row[col.key] ?? '');
      for (const term of INTERNAL_LEAK_TERMS) {
        if (value.includes(term)) {
          leaks.push({ row: ri, kind: 'internal-term', column: col.key, term });
        }
      }
    }
  });
  return leaks;
}

// 原样保真核查：门牌、电话、备注与原始账逐字一致（连字符、等号开头均保留）。
export function findRewriteDamage(orders, rows) {
  const damage = [];
  const pairs = [
    ['door', 'door'],
    ['phone', 'phone'],
    ['description', 'description'],
    ['resident', 'resident'],
    ['item', 'item'],
  ];
  orders.forEach((order, i) => {
    const row = rows[i];
    for (const [from, to] of pairs) {
      if (String(order[from]) !== String(row[to])) {
        damage.push({ id: order.id, field: to, expected: order[from], actual: row[to] });
      }
    }
    // 金额必须等于最新回单版本金额（双轨金额口径的数据源）。
    const latest = order.history[order.history.length - 1];
    const expectAmount = formatAmount(latest ? latest.amount : order.amount);
    if (row.amount !== expectAmount) {
      damage.push({ id: order.id, field: 'amount', expected: expectAmount, actual: row.amount });
    }
  });
  return damage;
}

// 风险样本盘点：四种前缀各自的落点数量与样例。
export function inventoryRisk(rows) {
  const byPrefix = new Map();
  for (const row of rows) {
    const p = row.__risk;
    if (!p) continue;
    if (!byPrefix.has(p)) byPrefix.set(p, []);
    const list = byPrefix.get(p);
    if (list.length < 5) list.push({ receiptNo: row.receiptNo, description: row.description });
  }
  const counts = {};
  for (const p of FORMULA_PREFIXES) {
    counts[p === '\t' ? '\\t' : p === '\r' ? '\\r' : p] = rows.filter((r) => r.__risk === p).length;
  }
  return { counts, samples: Object.fromEntries(byPrefix) };
}
