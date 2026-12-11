// 归档核查剧本：在全新归档台上确定性推演
// 回单换版 / 滞留旧投影 / 缺验收 / 缺资金 / 邻栋照常归档 / 既往单永久锁定，
// 供 CLI 核查、浏览器自检与界面“重放核查”共用。

import { createArchiveDesk } from './archive.js';

export const SCENARIO_IDS = {
  version: 'BX-2026-0007',
  stale: 'BX-2026-0013',
  acceptance: 'BX-2026-0021',
  fund: 'BX-2026-0029',
  neighbor: 'BX-2026-0035',
};

function findOrder(ds, id) {
  const o = ds.orders.find((x) => x.id === id);
  if (!o) throw new Error(`缺少剧本样例单 ${id}`);
  return o;
}

function projFromHistory(order, revEntry) {
  return {
    settleId: order.id,
    receiptNo: order.receiptNo,
    rev: revEntry.rev,
    amount: revEntry.amount,
    building: order.building,
    door: order.door,
    resident: order.resident,
    phone: order.phone,
    accepted: order.accepted,
    issuedAt: revEntry.issuedAt,
  };
}

// 运行五类归档核查，返回逐条结果与事件流（不依赖界面）。
export function runArchiveScenarios(ds) {
  const desk = createArchiveDesk(ds);
  const results = [];
  const push = (id, name, ok, detail, extra = {}) => results.push({ id, name, ok, detail, ...extra });

  // 1) 回单换版：0007 先收 v1(860)，再收 v2(920)，归档必须按新版 920 落账。
  {
    const o = findOrder(ds, SCENARIO_IDS.version);
    desk.ingest(projFromHistory(o, o.history[0]));
    desk.ingest(projFromHistory(o, o.history[1]));
    const r = desk.archive(o.id);
    const rec = desk.allRecords().find((x) => x.settleId === o.id);
    const ok = r.ok && rec.status === 'archived' && rec.amount === 920 && rec.latestRev === 2 && rec.ledgerDeduction === 920;
    push('archive-version', '回单换版按新版落账', ok,
      ok ? `BX-2026-0007 按 v2 ¥920.00 归档（v1 ¥860.00 未采用）`
         : `实际 status=${rec?.status} amount=${rec?.amount} rev=${rec?.latestRev}`,
      { amount: rec?.amount, rev: rec?.latestRev });
  }

  // 2) 滞留旧投影：0013 收 v1(540) → v2(560)；旧 v1 投影再次滞留到达必须被拒，金额保持 560。
  {
    const o = findOrder(ds, SCENARIO_IDS.stale);
    desk.ingest(projFromHistory(o, o.history[0]));
    desk.ingest(projFromHistory(o, o.history[1]));
    const staleResult = desk.ingest(projFromHistory(o, o.history[0])); // 旧投影滞留重投
    const r = desk.archive(o.id);
    const rec = desk.allRecords().find((x) => x.settleId === o.id);
    const ok = staleResult.ok === false && staleResult.code === 'stale'
      && r.ok && rec.amount === 560 && rec.latestRev === 2 && rec.stale.length >= 1;
    push('archive-stale', '滞留旧投影不覆盖新版', ok,
      ok ? `BX-2026-0013 旧 v1 ¥540 投影被拒（stale），按 v2 ¥560 归档`
         : `staleCode=${staleResult.code} amount=${rec?.amount} staleCount=${rec?.stale?.length}`,
      { amount: rec?.amount });
  }

  // 3) 缺验收：0021 业主验收标志为 false，资金充足也必须当场挂起，不得扣款。
  {
    const o = findOrder(ds, SCENARIO_IDS.acceptance);
    const fundBefore = desk.fundList().find((f) => f.building === o.building).balance;
    desk.ingest({
      settleId: o.id, receiptNo: o.receiptNo, rev: 1, amount: o.amount,
      building: o.building, door: o.door, resident: o.resident, phone: o.phone,
      accepted: false, issuedAt: o.repairTime,
    });
    const r = desk.archive(o.id);
    const fundAfter = desk.fundList().find((f) => f.building === o.building).balance;
    const rec = desk.allRecords().find((x) => x.settleId === o.id);
    const ok = !r.ok && r.code === 'suspended'
      && r.reasons.includes('missing-acceptance')
      && rec.status === 'suspended' && fundBefore === fundAfter;
    push('archive-missing-acceptance', '缺业主验收当场挂起', ok,
      ok ? `BX-2026-0021 挂起：业主未验收确认；5栋资金余额未变动（¥${fundAfter.toFixed(2)}）`
         : `result=${r.code} reasons=${JSON.stringify(r.reasons)} fundMoved=${fundBefore !== fundAfter}`,
      { reasons: r.reasons || [] });
  }

  // 4) 缺资金：0029 已验收，但 3栋余额 1280 < 金额 2680，必须挂起。
  {
    const o = findOrder(ds, SCENARIO_IDS.fund);
    const fundBefore = desk.fundList().find((f) => f.building === o.building).balance;
    desk.ingest({
      settleId: o.id, receiptNo: o.receiptNo, rev: 1, amount: o.amount,
      building: o.building, door: o.door, resident: o.resident, phone: o.phone,
      accepted: true, issuedAt: o.repairTime,
    });
    const r = desk.archive(o.id);
    const fundAfter = desk.fundList().find((f) => f.building === o.building).balance;
    const rec = desk.allRecords().find((x) => x.settleId === o.id);
    const ok = !r.ok && r.code === 'suspended'
      && r.reasons.includes('insufficient-fund')
      && rec.status === 'suspended' && fundBefore === 1280 && fundAfter === 1280;
    push('archive-insufficient-fund', '维修资金不足当场挂起', ok,
      ok ? `BX-2026-0029 挂起：3栋资金余额 ¥1280.00 < 回单金额 ¥2680.00，未扣款`
         : `result=${r.code} reasons=${JSON.stringify(r.reasons)} balance=${fundAfter}`,
      { reasons: r.reasons || [], fundBalance: fundAfter });
  }

  // 5) 邻栋照常归档：0035 在 4栋，已验收且余额 96800 足额，正常归档扣款。
  {
    const o = findOrder(ds, SCENARIO_IDS.neighbor);
    const fundBefore = desk.fundList().find((f) => f.building === o.building).balance;
    desk.ingest({
      settleId: o.id, receiptNo: o.receiptNo, rev: 1, amount: o.amount,
      building: o.building, door: o.door, resident: o.resident, phone: o.phone,
      accepted: true, issuedAt: o.repairTime,
    });
    const r = desk.archive(o.id);
    const fundAfter = desk.fundList().find((f) => f.building === o.building).balance;
    const rec = desk.allRecords().find((x) => x.settleId === o.id);
    const ok = r.ok && rec.status === 'archived'
      && Math.abs(fundBefore - o.amount - fundAfter) < 1e-6;
    push('archive-neighbor-ok', '资金足的邻栋照常归档', ok,
      ok ? `BX-2026-0035（4栋）归档 ¥315.50，余额 ¥96800.00 → ¥${fundAfter.toFixed(2)}`
         : `result=${r.code} status=${rec?.status} fund ${fundBefore}→${fundAfter}`,
      { fundAfter });
  }

  // 6) 既往单不动：对三张旧结算单尝试重投、归档、换版，全部锁定且快照零差异。
  {
    const attempts = [];
    for (const legacy of ds.legacy) {
      const ingestR = desk.ingest({
        settleId: legacy.settleId, receiptNo: legacy.receiptNo, rev: 2,
        amount: legacy.amount + 100, building: legacy.building, accepted: true,
      });
      const archiveR = desk.archive(legacy.settleId);
      attempts.push(ingestR.code, archiveR.code);
    }
    const diffs = desk.legacyIntegrity();
    const ok = attempts.every((c) => c === 'locked') && diffs.length === 0 && ds.legacy.length === 3;
    push('archive-legacy-locked', '既往旧结算单永久锁死', ok,
      ok ? `3 张既往单重投/归档均返回 locked，快照比对零差异`
         : `attempts=${JSON.stringify(attempts)} diffs=${diffs.length}`,
      { diffs });
  }

  return { results, events: desk.events, desk };
}

// 全量八百单批次归档核查：所有归档单必须满足验收+资金闸门，且资金台账永不透支。
export function runBatchArchiveCheck(ds) {
  const desk = createArchiveDesk(ds);
  // 用每单当前最新版本的对外口径投影导入。
  for (const o of ds.orders) {
    const latest = o.history[o.history.length - 1];
    desk.ingest({
      settleId: o.id,
      receiptNo: o.receiptNo,
      rev: o.history.length,
      amount: latest.amount,
      building: o.building,
      door: o.door,
      resident: o.resident,
      phone: o.phone,
      accepted: o.accepted,
      issuedAt: latest.issuedAt,
    });
  }
  const summary = desk.batchArchive();

  // 不变量校验：逐栋余额非负；归档记录金额与版本一致；挂起原因合法。
  const fundOverdrafts = desk.fundList().filter((f) => f.balance < -1e-6);
  const records = desk.allRecords().filter((r) => r.status !== 'legacy');
  const archived = records.filter((r) => r.status === 'archived');
  const suspended = records.filter((r) => r.status === 'suspended');
  const badArchived = archived.filter((r) => !r.accepted || r.reasons.length > 0);
  const badSuspended = suspended.filter((r) => r.reasons.length === 0);
  const amountMismatch = archived.filter((r) => {
    const o = ds.orders.find((x) => x.id === r.settleId);
    const latest = o.history[o.history.length - 1];
    return Math.abs(r.amount - latest.amount) > 1e-6 || r.latestRev !== o.history.length;
  });

  const ok = fundOverdrafts.length === 0 && badArchived.length === 0
    && badSuspended.length === 0 && amountMismatch.length === 0
    && archived.length + suspended.length === ds.count
    && summary.archived === archived.length
    && summary.suspended === suspended.length;

  return {
    id: 'archive-batch-invariants',
    name: '八百单批量归档闸门与台账不变量',
    ok,
    detail: `归档 ${archived.length} 单、挂起 ${suspended.length} 单（缺验收 ${summary.byReason['missing-acceptance'] || 0} / 缺资金 ${summary.byReason['insufficient-fund'] || 0}）；透支楼栋 ${fundOverdrafts.length}；金额漂移 ${amountMismatch.length}`,
    summary,
    counts: { archived: archived.length, suspended: suspended.length },
  };
}
