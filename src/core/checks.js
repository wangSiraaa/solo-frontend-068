// 核心核查集（不依赖导出轨道，首屏即可运行）。
// 覆盖题目要求的“八百条样本同查三处”中的数据与投影两处，以及归档四类核查。

import { DATASET_SIZE, FORMULA_PREFIXES, INTERNAL_COLUMNS } from './schema.js';
import {
  projectDataset, findProjectionLeaks, findRewriteDamage, inventoryRisk, isFormulaLike,
} from './sanitize.js';
import { runArchiveScenarios, runBatchArchiveCheck } from './scenario.js';

function check(id, name, ok, detail, extra) {
  return { id, name, ok: Boolean(ok), detail, ...(extra || {}) };
}

// 数据样本本身的完备性：800 条、内部账在场、四类风险备注、标志性门牌座机。
export function runDatasetChecks(ds) {
  const out = [];
  out.push(check('data-count', '模拟修单数量为 800',
    ds.orders.length === DATASET_SIZE, `实际 ${ds.orders.length} 条`));

  const internalPresent = ds.orders.every((o) => INTERNAL_COLUMNS.every((c) => c.key in o));
  out.push(check('data-internal-bait', '原始账夹带外包底价/系数/返点',
    internalPresent,
    `800 条均含 ${INTERNAL_COLUMNS.map((c) => c.label).join('、')} 三列内部核算字段`));

  const inv = inventoryRisk(projectDataset(ds.orders));
  const prefixOk = FORMULA_PREFIXES.filter((p) => p !== '\t' && p !== '\r')
    .every((p) => (inv.counts[p] || 0) >= 8);
  const riskTotal = Object.values(inv.counts).reduce((a, b) => a + b, 0);
  out.push(check('data-risk-remarks', '= + - @ 开头备注均衡内置',
    prefixOk && riskTotal >= 40,
    `风险备注共 ${riskTotal} 条；分布 ${JSON.stringify(inv.counts)}`));

  const iconicDoor = ds.orders.find((o) => o.door === '7栋2单元-402');
  const iconicPhone = ds.orders.find((o) => o.phone === '021-6428-9103');
  out.push(check('data-iconic-hyphen', '标志性门牌与座机原样在样',
    Boolean(iconicDoor) && Boolean(iconicPhone),
    `门牌 7栋2单元-402 → ${iconicDoor ? iconicDoor.id : '缺失'}；座机 021-6428-9103 → ${iconicPhone ? iconicPhone.id : '缺失'}`));

  const doorOk = ds.orders.every((o) => /^\d+栋\d+单元-.+$/.test(o.door) && o.door.includes('-'));
  const landlineOk = ds.orders.filter((o) => o.phone.includes('-')).every((o) => {
    const parts = o.phone.split('-');
    return parts.length >= 3 && parts.slice(1).every((p) => /^\d+$/.test(p));
  });
  const hyphenPhones = ds.orders.filter((o) => o.phone.includes('-')).length;
  out.push(check('data-hyphen-preserved', '门牌/座机连字符全部保留（未剃光）',
    doorOk && landlineOk && hyphenPhones >= 100,
    `门牌全部含连字符；带连字符座机 ${hyphenPhones} 部，分段完整`));

  return out;
}

// 净化投影核查：零内部列、零泄露词、原文零改写、金额同源。
export function runProjectionChecks(ds) {
  const rows = projectDataset(ds.orders);
  const out = [];

  const leaks = findProjectionLeaks(rows);
  out.push(check('proj-no-internal-columns', '对外投影零内部核算列/特征词',
    leaks.length === 0,
    leaks.length === 0
      ? `投影仅 ${rows[0] ? Object.keys(rows[0]).filter((k) => !k.startsWith('__')).length : 0} 个对外列，未出现底价/系数/返点`
      : `泄露 ${leaks.length} 处：${JSON.stringify(leaks.slice(0, 5))}`));

  const damage = findRewriteDamage(ds.orders, rows);
  out.push(check('proj-immutable-source', '门牌/电话/中文备注/金额逐字无损',
    damage.length === 0,
    damage.length === 0
      ? '800 行的 door/phone/description/resident/item/amount 与原始账完全一致，无加前缀、无剃连字符'
      : `漂移 ${damage.length} 处：${JSON.stringify(damage.slice(0, 5))}`));

  const riskRows = rows.filter((r) => isFormulaLike(r.description));
  const allRetained = riskRows.every((r) => {
    const src = ds.orders.find((o) => o.id === r.__settleId);
    return src.description === r.description;
  });
  out.push(check('proj-risk-retained-text', '公式开头备注原文保留（交由轨道类型封死）',
    allRetained && riskRows.length >= 40,
    `${riskRows.length} 条风险备注在投影中保持原字符串，未做任何转义前缀改写`));

  return { rows, checks: out };
}

// 归档核查集（六场景 + 八百单批量不变量）。
export function runArchiveChecks(ds) {
  const scenario = runArchiveScenarios(ds);
  const batch = runBatchArchiveCheck(ds);
  return { checks: [...scenario.results, batch], scenario };
}

// 一次性运行除“制品解析/体积/性能/堆”之外的全部核查（浏览器自检按钮调用）。
export function runCoreChecks(ds) {
  const dataChecks = runDatasetChecks(ds);
  const { rows, checks: projChecks } = runProjectionChecks(ds);
  const { checks: archiveChecks, scenario } = runArchiveChecks(ds);
  const checks = [...dataChecks, ...projChecks, ...archiveChecks];
  const passed = checks.filter((c) => c.ok).length;
  return {
    checks,
    rows,
    scenarioEvents: scenario.events,
    summary: { total: checks.length, passed, failed: checks.length - passed },
  };
}
