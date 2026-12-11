// 维修结算归档台引擎（纯逻辑，浏览器与 Node 核查共用）。
//
// 业务规则：
// - 归档台只接“对外回单金额”（来自净化投影的金额，不接内部账）；
// - 同一结算单号以最高版本回单落账：新版到达则更新未归档记录；
//   低版本投影（滞留旧投影）一律拒绝覆盖；
// - 业主未验收确认，或楼栋专项维修资金余额不足 → 当场挂起，不得归档扣款；
// - 已验收且资金足额 → 归档并从楼栋资金台账扣款（落账）；
// - 已归档的旧结算单永久锁定：任何重复导入/换版/归档尝试都被拒绝且状态不变。

export const STATUS = {
  INTAKE: 'intake',       // 已收投影，待核查
  READY: 'ready',         // 核查通过，可归档
  SUSPENDED: 'suspended', // 当场挂起
  ARCHIVED: 'archived',   // 已归档（永久锁定）
  LEGACY: 'legacy',       // 既往旧结算单（永久锁定）
};

export class ArchiveError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

export function createArchiveDesk(dataset, { now = '2026-12-10 10:00' } = {}) {
  const funds = new Map((dataset.funds || []).map((f) => [f.building, { ...f }]));
  // settleId -> record
  const records = new Map();
  // 既往单：独立锁定台账，快照用于“既往单不动”比对。
  const legacy = new Map();
  const legacySnapshots = new Map();
  for (const l of dataset.legacy || []) {
    const snap = Object.freeze(JSON.parse(JSON.stringify(l)));
    legacy.set(l.settleId, { ...snap, status: STATUS.LEGACY, locked: true });
    legacySnapshots.set(l.settleId, snap);
  }
  const events = [];

  function log(level, code, settleId, detail) {
    events.push({ at: now, level, code, settleId, detail });
  }

  function fundOf(building) {
    return funds.get(building) || { building, balance: 0 };
  }

  // 用当前验收/资金条件重算记录状态（不扣款）。
  function evaluate(rec) {
    const fund = fundOf(rec.building);
    const reasons = [];
    if (!rec.accepted) reasons.push('missing-acceptance');
    if (fund.balance < rec.amount) reasons.push('insufficient-fund');
    rec.fundBalance = fund.balance;
    rec.reasons = reasons;
    rec.status = reasons.length ? STATUS.SUSPENDED : STATUS.READY;
    return rec;
  }

  function lockedRecord(settleId) {
    if (legacy.has(settleId)) return { where: 'legacy', rec: legacy.get(settleId) };
    const r = records.get(settleId);
    if (r && r.status === STATUS.ARCHIVED) return { where: 'archived', rec: r };
    return null;
  }

  // 接收一张对外回单投影。projection 至少含
  // { settleId, receiptNo, rev, amount, building, accepted, issuedAt }。
  function ingest(p) {
    if (!p || !p.settleId) throw new ArchiveError('BAD_PROJECTION', '投影缺少结算单号');
    const locked = lockedRecord(p.settleId);
    if (locked) {
      log('reject', 'locked', p.settleId, `旧结算单永久锁定，拒绝接收版本 v${p.rev ?? '?'}`);
      return { ok: false, code: 'locked', record: locked.rec };
    }

    let rec = records.get(p.settleId);
    if (!rec) {
      rec = {
        settleId: p.settleId,
        receiptNo: p.receiptNo || '',
        building: p.building || '',
        door: p.door || '',
        resident: p.resident || '',
        phone: p.phone || '',
        accepted: Boolean(p.accepted),
        amount: Number(p.amount),
        latestRev: 0,
        versions: [],
        stale: [],
        reasons: [],
        fundBalance: 0,
        status: STATUS.INTAKE,
        locked: false,
        archivedAt: null,
        ledgerDeduction: 0,
      };
      records.set(p.settleId, rec);
    }

    const rev = Number(p.rev || 1);

    // 版本号低于当前落账版本：无论该旧版本是否曾收过，都是滞留旧投影，
    // 必须拒绝覆盖（典型场景：新版回单已落账，旧投影仍在队列/群里重投）。
    if (rev < rec.latestRev) {
      rec.stale.push({ rev, amount: Number(p.amount), issuedAt: p.issuedAt || null });
      log('warn', 'stale', p.settleId, `滞留旧投影 v${rev}（金额 ${p.amount}）被拒绝，当前落账版本 v${rec.latestRev}`);
      return { ok: false, code: 'stale', record: rec };
    }

    const sameRev = rec.versions.find((v) => v.rev === rev);
    if (sameRev) {
      // 同版本（即当前最新版）重复投影：幂等忽略，不产生金额漂移。
      log('info', 'duplicate', p.settleId, `v${rev} 重复投影，幂等忽略`);
      return { ok: true, code: 'duplicate', record: rec };
    }

    // 新版回单：同一结算按新版落账。
    rec.versions.push({ rev, amount: Number(p.amount), issuedAt: p.issuedAt || null });
    rec.latestRev = rev;
    rec.amount = Number(p.amount);
    if (typeof p.accepted === 'boolean') rec.accepted = p.accepted;
    if (p.receiptNo) rec.receiptNo = p.receiptNo;
    if (p.building) rec.building = p.building;
    if (p.door) rec.door = p.door;
    if (p.resident) rec.resident = p.resident;
    if (p.phone) rec.phone = p.phone;
    evaluate(rec);
    log('info', 'version', p.settleId, `接收回单 v${rev}，金额 ${rec.amount.toFixed(2)}，核查状态 ${rec.status}`);
    return { ok: true, code: 'accepted', record: rec };
  }

  // 当场归档一单：再次实时核查资金（批量扣款后余额可能变化），通过才落账扣款。
  function archive(settleId) {
    const locked = lockedRecord(settleId);
    if (locked) {
      log('reject', 'locked', settleId, '旧结算单永久锁定，禁止归档/修改');
      return { ok: false, code: 'locked', record: locked.rec };
    }
    const rec = records.get(settleId);
    if (!rec) throw new ArchiveError('NOT_FOUND', `未找到结算 ${settleId}`);
    if (rec.status === STATUS.ARCHIVED) {
      return { ok: false, code: 'locked', record: rec };
    }
    evaluate(rec);
    if (rec.status === STATUS.SUSPENDED) {
      log('hold', rec.reasons[0], settleId, `当场挂起：${rec.reasons.join('、')}`);
      return { ok: false, code: 'suspended', reasons: [...rec.reasons], record: rec };
    }
    const fund = fundOf(rec.building);
    fund.balance = round2(fund.balance - rec.amount);
    rec.status = STATUS.ARCHIVED;
    rec.locked = true;
    rec.archivedAt = now;
    rec.ledgerDeduction = rec.amount;
    log('archive', 'archived', settleId, `按 v${rec.latestRev} 落账 ${rec.amount.toFixed(2)}，${rec.building} 资金余额 → ${fund.balance.toFixed(2)}`);
    return { ok: true, code: 'archived', record: rec };
  }

  // 批量核查归档：按单号顺序处理所有未锁定记录；合规的当场归档，其余挂起。
  function batchArchive() {
    const summary = { archived: 0, suspended: 0, locked: 0, stale: 0, byReason: {} };
    for (const settleId of [...records.keys()].sort()) {
      const rec = records.get(settleId);
      if (rec.status === STATUS.ARCHIVED) {
        summary.locked += 1;
        continue;
      }
      evaluate(rec);
      const r = archive(settleId);
      if (r.code === 'archived') summary.archived += 1;
      else if (r.code === 'suspended') {
        summary.suspended += 1;
        for (const reason of r.reasons) summary.byReason[reason] = (summary.byReason[reason] || 0) + 1;
      } else if (r.code === 'locked') summary.locked += 1;
    }
    return summary;
  }

  function allRecords() {
    const current = [...records.values()].map((r) => ({ ...r, versions: [...r.versions], stale: [...r.stale], reasons: [...r.reasons] }));
    const old = [...legacy.values()].map((r) => ({ ...r, status: STATUS.LEGACY, reasons: ['locked'] }));
    return [...old, ...current].sort((a, b) => String(a.settleId).localeCompare(String(b.settleId), 'zh-Hans-CN'));
  }

  function fundList() {
    return [...funds.values()].map((f) => ({ ...f }));
  }

  // 核查“既往单不动”：逐字段比对旧单业务快照（台账视图状态 status=legacy 属
  // 归档台展示口径，不参与不可变比对）。
  function legacyIntegrity() {
    const IMMUTABLE_FIELDS = ['settleId', 'receiptNo', 'rev', 'building', 'door', 'resident', 'amount', 'accepted', 'locked', 'archivedAt', 'version'];
    const diffs = [];
    for (const [id, snap] of legacySnapshots) {
      const cur = legacy.get(id);
      for (const field of IMMUTABLE_FIELDS) {
        if (JSON.stringify(snap[field]) !== JSON.stringify(cur[field])) {
          diffs.push({ settleId: id, field, expected: snap[field], actual: cur[field] });
        }
      }
      if (cur.status !== STATUS.LEGACY || cur.locked !== true) {
        diffs.push({ settleId: id, field: 'lock-view', expected: 'legacy+locked', actual: `${cur.status}+${cur.locked}` });
      }
    }
    return diffs;
  }

  return { ingest, archive, batchArchive, evaluate, allRecords, fundList, legacyIntegrity, events, funds };
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// 把净化后的对外回单行装配成归档台接收的投影——金额取自对外回单，不接触内部账。
export function projectionFromExternal(row) {
  return {
    settleId: row.__settleId,
    receiptNo: row.receiptNo,
    rev: Number(String(row.revLabel).replace(/^v/, '')) || 1,
    amount: Number(row.amount),
    building: row.__building,
    door: row.__door,
    resident: row.__resident,
    phone: row.__phone,
    accepted: row.__accepted,
    issuedAt: null,
  };
}
