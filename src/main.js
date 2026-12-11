// 冷入口：首屏只加载 core 纯逻辑与本文件；导出/排版模块 src/export/index.js
// 仅在点击“导出电子表格 / 打印联预览 / 完整制品自检”时动态 import。

import { RECEIPT_COLUMNS, PROPERTY_NAME, DEPT_NAME, ISSUE_DATE, BATCH_NO, REASON_TEXT } from './core/schema.js';
import { createDataset } from './core/data.js';
import { projectDataset } from './core/sanitize.js';
import { createArchiveDesk, projectionFromExternal, STATUS } from './core/archive.js';
import { runCoreChecks } from './core/checks.js';
import { runArchiveScenarios } from './core/scenario.js';

const META = {
  property: PROPERTY_NAME,
  dept: DEPT_NAME,
  date: ISSUE_DATE,
  batch: BATCH_NO,
  title: '物业维修回单（住户联）',
  created: '2026-12-10T09:00:00+08:00',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
function toast(message, kind = 'ok') {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 4200);
}

// ---------- 启动即造八百条 ----------
const ds = createDataset();
const rows = projectDataset(ds.orders);
const coreReport = runCoreChecks(ds);

let desk = createArchiveDesk(ds);
for (let i = 0; i < rows.length; i += 1) {
  desk.ingest(projectionFromExternal(rows[i]));
}

const receiptView = { q: '', category: 'all', risk: 'all' };
const archiveView = { q: '', status: 'all' };

// ---------- 顶部状态 ----------
function renderHeaderChips() {
  $('#chipCount').textContent = `模拟修单 ${ds.count} 条（启动即造）`;
  const failed = coreReport.summary.failed;
  const chip = $('#chipCheck');
  chip.textContent = `核心核查 ${coreReport.summary.passed}/${coreReport.summary.total} 通过`;
  chip.className = `chip ${failed === 0 ? 'chip-ok' : 'chip-bad'}`;
}

// ---------- 回单整理表 ----------
function buildReceiptHead() {
  const tr = $('#receiptHeadRow');
  tr.innerHTML = RECEIPT_COLUMNS.map((c) => `<th style="min-width:${c.width}px" data-col="${c.key}">${esc(c.label)}</th>`).join('');
}

function filteredReceiptRows() {
  const q = receiptView.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (receiptView.category !== 'all' && r.category !== receiptView.category) return false;
    if (receiptView.risk === 'risk' && !r.__risk) return false;
    if (receiptView.risk === 'normal' && r.__risk) return false;
    if (q) {
      const hay = [r.receiptNo, r.door, r.resident, r.phone, r.category, r.item, r.description, r.__settleId]
        .join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderReceiptTable() {
  const list = filteredReceiptRows();
  const tbody = $('#receiptBody');
  // 字符串拼装 + esc：800 行一次落地，避免上千次 DOM 操作。
  tbody.innerHTML = list.map((r) => {
    const cells = RECEIPT_COLUMNS.map((c) => {
      const v = r[c.key] ?? '';
      const cls = [c.align === 'right' ? 'num' : '', c.align === 'center' ? 'ctr' : '', c.key === 'description' && r.__risk ? 'risk-cell' : '']
        .filter(Boolean).join(' ');
      const title = c.key === 'description' && r.__risk ? ` title="公式首字符 ${esc(r.__risk)}，已按文本锁死，不会被求值"` : '';
      return `<td class="${cls}"${title}>${esc(v)}</td>`;
    }).join('');
    return `<tr data-testid="receipt-row" data-id="${esc(r.__settleId)}"${r.__risk ? ' data-risk="1"' : ''}>${cells}</tr>`;
  }).join('');
  $('#receiptCount').textContent = `显示 ${list.length} / ${rows.length} 条　·　电子表格与打印联共用同一净化投影`;
}

function renderCategoryOptions() {
  const cats = [...new Set(ds.orders.map((o) => o.category))];
  $('#categoryFilter').innerHTML = '<option value="all">全部类别</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
}

// ---------- 归档台 ----------
const STATUS_BADGE = {
  [STATUS.LEGACY]: ['旧单锁定', 'badge-locked'],
  [STATUS.ARCHIVED]: ['已归档', 'badge-archived'],
  [STATUS.SUSPENDED]: ['已挂起', 'badge-suspended'],
  [STATUS.READY]: ['可归档', 'badge-ready'],
  [STATUS.INTAKE]: ['待核查', 'badge-intake'],
};

function renderFundBoard() {
  const counts = new Map();
  for (const r of desk.allRecords()) {
    if (r.status === STATUS.ARCHIVED) counts.set(r.building, (counts.get(r.building) || 0) + 1);
  }
  $('#fundBoard').innerHTML = desk.fundList().map((f) => {
    const low = f.balance < 5000;
    return `<div class="fund-card ${low ? 'fund-low' : ''}" data-testid="fund-card" data-building="${esc(f.building)}">
      <div class="fund-name">${esc(f.building)}专项维修资金</div>
      <div class="fund-balance">¥${f.balance.toFixed(2)}</div>
      <div class="fund-sub">已归档 ${counts.get(f.building) || 0} 单${low ? ' · 余额告警' : ''}</div>
    </div>`;
  }).join('');
}

function filteredArchiveRecords() {
  const q = archiveView.q.trim().toLowerCase();
  return desk.allRecords().filter((r) => {
    if (archiveView.status !== 'all' && r.status !== archiveView.status) return false;
    if (q) {
      const hay = [r.settleId, r.receiptNo, r.door || '', r.resident || '', r.building || ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderArchiveTable() {
  const list = filteredArchiveRecords();
  $('#archiveBody').innerHTML = list.map((r) => {
    const [badgeText, badgeCls] = STATUS_BADGE[r.status] || ['未知', 'badge-intake'];
    const isLegacy = r.status === STATUS.LEGACY;
    const reasons = (r.reasons || []).map((x) => REASON_TEXT[x] || x).join('；');
    let action;
    if (isLegacy || r.status === STATUS.ARCHIVED) {
      action = '<button class="btn btn-mini" disabled>永久锁定</button>';
    } else if (r.status === STATUS.SUSPENDED) {
      action = '<button class="btn btn-mini" disabled>挂起</button>';
    } else {
      action = `<button class="btn btn-mini btn-primary" data-action="archive-one" data-id="${esc(r.settleId)}" data-testid="archive-one-${esc(r.settleId)}">归档落账</button>`;
    }
    const fund = Number(r.fundBalance || 0);
    const fundCls = !isLegacy && r.status === STATUS.SUSPENDED && (r.reasons || []).includes('insufficient-fund') ? 'num-danger' : '';
    return `<tr data-testid="archive-row" data-id="${esc(r.settleId)}" data-status="${esc(r.status)}">
      <td class="mono">${esc(r.settleId)}</td>
      <td class="mono">${esc(r.receiptNo || '—')}<div class="sub">${r.latestRev ? `v${r.latestRev}` : (r.version ? esc(r.version) : '')}</div></td>
      <td>${esc(r.door || '—')}</td>
      <td>${esc(r.resident || '—')}</td>
      <td class="num">¥${Number(r.amount).toFixed(2)}</td>
      <td class="ctr">${r.accepted ? '<span class="ok-text">已确认</span>' : '<span class="warn-text">未验收</span>'}</td>
      <td class="num ${fundCls}">${isLegacy ? '—' : `¥${fund.toFixed(2)}`}</td>
      <td><span class="badge ${badgeCls}" data-testid="archive-status">${badgeText}</span></td>
      <td class="reason-cell">${reasons ? esc(reasons) : (r.status === STATUS.ARCHIVED ? `已落账 ¥${Number(r.ledgerDeduction || r.amount).toFixed(2)}` : '核查通过')}${action ? `<div class="row-action">${action}</div>` : ''}</td>
    </tr>`;
  }).join('');

  const all = desk.allRecords();
  const archived = all.filter((r) => r.status === STATUS.ARCHIVED).length;
  const suspended = all.filter((r) => r.status === STATUS.SUSPENDED).length;
  const locked = all.filter((r) => r.status === STATUS.LEGACY).length;
  $('#archiveCount').textContent = `显示 ${list.length} / ${all.length} 条　·　已归档 ${archived}（含既往锁定 ${locked}）　挂起 ${suspended}`;
}

function renderScenarioResults() {
  const report = runArchiveScenarios(ds);
  $('#scenarioResults').innerHTML = report.results.map((r) => `
    <div class="scenario-card ${r.ok ? 'scenario-ok' : 'scenario-bad'}" data-testid="scenario-result" data-ok="${r.ok ? 'true' : 'false'}">
      <div class="scenario-title"><span class="scenario-icon">${r.ok ? '✓' : '✗'}</span>${esc(r.name)}</div>
      <div class="scenario-detail">${esc(r.detail)}</div>
    </div>`).join('');
  const okCount = report.results.filter((r) => r.ok).length;
  $('#scenarioSummary').textContent = `归档核查剧本：${okCount}/${report.results.length} 项通过（回单换版 · 滞留旧投影 · 缺验收 · 缺资金 · 邻栋归档 · 既往单锁定）`;
  $('#scenarioTimeline').innerHTML = report.events.slice(-14).map((e) =>
    `<li><span class="ev-at">${esc(e.at)}</span><span class="ev-code">${esc(e.code)}</span><span class="ev-id">${esc(e.settleId)}</span><span class="ev-detail">${esc(e.detail)}</span></li>`).join('');
}

// ---------- 自检页 ----------
function renderCheckList(checks, summary) {
  $('#checkSummary').innerHTML = `<div class="check-summary ${summary.failed === 0 ? 'check-all-pass' : 'check-has-fail'}">
    共 ${summary.total} 项核查：通过 <strong>${summary.passed}</strong>，失败 <strong>${summary.failed}</strong>
    <span class="check-hint">（数据/投影/归档为核心核查，首屏已随冷脚本运行；制品核查在点击按钮后载入导出模块执行）</span>
  </div>`;
  $('#checkList').innerHTML = checks.map((c) => `
    <li class="check-item ${c.ok ? 'check-ok' : 'check-fail'}" data-testid="check-item" data-check-id="${esc(c.id)}" data-ok="${c.ok ? 'true' : 'false'}">
      <span class="check-mark">${c.ok ? '✓' : '✗'}</span>
      <div><div class="check-name">${esc(c.name)}</div><div class="check-detail">${esc(c.detail)}</div></div>
    </li>`).join('');
}

function renderCoreChecks() {
  renderCheckList(coreReport.checks, coreReport.summary);
}

// ---------- 标签页与打印视图 ----------
function switchTab(name) {
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-panel').forEach((p) => { p.hidden = p.id !== `tab-${name}`; });
  if (name === 'checks') renderCoreChecks();
}

function openPrintView() {
  $('#printView').hidden = false;
  document.body.classList.add('printing-view');
  window.scrollTo(0, 0);
}
function closePrintView() {
  $('#printView').hidden = true;
  document.body.classList.remove('printing-view');
}

// ---------- 事件绑定 ----------
function bindEvents() {
  $$('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  $('#receiptSearch').addEventListener('input', (e) => { receiptView.q = e.target.value; renderReceiptTable(); });
  $('#categoryFilter').addEventListener('change', (e) => { receiptView.category = e.target.value; renderReceiptTable(); });
  $('#riskFilter').addEventListener('change', (e) => { receiptView.risk = e.target.value; renderReceiptTable(); });

  $('#archiveSearch').addEventListener('input', (e) => { archiveView.q = e.target.value; renderArchiveTable(); });
  $('#archiveStatusFilter').addEventListener('change', (e) => { archiveView.status = e.target.value; renderArchiveTable(); });

  $('#archiveBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="archive-one"]');
    if (!btn) return;
    const id = btn.dataset.id;
    const r = desk.archive(id);
    renderArchiveTable();
    renderFundBoard();
    if (r.ok) toast(`已按新版回单归档 ${id}，金额 ¥${r.record.amount.toFixed(2)}，资金已落账`);
    else if (r.code === 'suspended') toast(`${id} 当场挂起：${(r.reasons || []).map((x) => REASON_TEXT[x] || x).join('、')}`, 'warn');
    else toast(`${id} 操作被拒绝：${r.code}`, 'warn');
  });

  $('#batchArchive').addEventListener('click', () => {
    const summary = desk.batchArchive();
    renderArchiveTable();
    renderFundBoard();
    toast(`批量核查完成：归档 ${summary.archived} 单，当场挂起 ${summary.suspended} 单（缺验收 ${summary.byReason['missing-acceptance'] || 0}、缺资金 ${summary.byReason['insufficient-fund'] || 0}）`);
  });

  $('#resetArchive').addEventListener('click', () => {
    desk = createArchiveDesk(ds);
    for (let i = 0; i < rows.length; i += 1) desk.ingest(projectionFromExternal(rows[i]));
    archiveView.q = ''; archiveView.status = 'all';
    $('#archiveSearch').value = ''; $('#archiveStatusFilter').value = 'all';
    renderArchiveTable(); renderFundBoard();
    toast('归档台已重置为启动初始状态（八百单重新待核查，既往单仍锁定）');
  });

  $('#replayScenarios').addEventListener('click', () => {
    renderScenarioResults();
    $('#scenarioResults').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    toast('已在全新归档台重放六组核查剧本，结果见上方卡片');
  });

  // 导出电子表格：点击才载入导出排版模块。
  $('#exportXlsx').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; const old = btn.textContent; btn.textContent = '正在载入导出模块…';
    try {
      const mod = await import('./export/index.js');
      btn.textContent = '正在净化导出…';
      const t0 = performance.now();
      const out = mod.exportReceiptWorkbook(rows, META);
      const ms = performance.now() - t0;
      toast(`已导出 ${rows.length} 行 XLSX（${(out.size / 1024).toFixed(1)} KB，序列化 ${ms.toFixed(1)} ms）：内部核算列已剥净，全单元格文本锁定`);
    } catch (err) {
      console.error('[export-xlsx]', err);
      toast(`导出失败：${err.message}`, 'error');
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  });

  // 打印联预览：懒加载同一导出模块，渲染洁净打印轨。
  $('#printPreview').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; const old = btn.textContent; btn.textContent = '正在载入排版模块…';
    try {
      const mod = await import('./export/index.js');
      mod.renderPrintTrack($('#printSheet'), rows, META);
      openPrintView();
      toast('打印联已按统一投影排版：可直接打印或另存 PDF，无转义痕迹');
    } catch (err) {
      console.error('[print]', err);
      toast(`打印联生成失败：${err.message}`, 'error');
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  });

  $('#printNow').addEventListener('click', () => window.print());
  $('#printClose').addEventListener('click', closePrintView);
  $('#downloadPrintHtml').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const mod = await import('./export/index.js');
      const out = mod.exportPrintDocument(rows, META);
      toast(`打印联 HTML 已下载（${(out.size / 1024).toFixed(1)} KB），浏览器打开即可打印`);
    } catch (err) {
      toast(`下载失败：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 完整自检：载入导出模块执行制品级三项同查。
  $('#runSelfcheck').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; const old = btn.textContent; btn.textContent = '正在载入导出模块并核查…';
    try {
      const core = runCoreChecks(ds);
      const mod = await import('./export/index.js');
      const artifact = mod.runArtifactChecks(rows, META);
      const checks = [...core.checks, ...artifact.results];
      const passed = checks.filter((c) => c.ok).length;
      renderCheckList(checks, { total: checks.length, passed, failed: checks.length - passed });
      toast(`完整核查完成：${passed}/${checks.length} 项通过`, passed === checks.length ? 'ok' : 'error');
    } catch (err) {
      console.error('[selfcheck]', err);
      toast(`自检失败：${err.message}`, 'error');
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePrintView(); });
}

// ---------- 首屏渲染 ----------
renderHeaderChips();
renderCategoryOptions();
buildReceiptHead();
renderReceiptTable();
renderFundBoard();
renderArchiveTable();
renderScenarioResults();
renderCoreChecks();
bindEvents();
document.body.dataset.ready = 'true';
