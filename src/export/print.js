// 打印联轨道：与电子表格共用同一净化投影与列契约，输出洁净 A4 横版排版。
// 纯字符串文档构造供 Node 核查；DOM 渲染只用 createElement + textContent，
// 任何以 = + - @ 开头的备注都作为文本节点原样呈现，无注入、无转义痕迹。

import { RECEIPT_COLUMNS, PROPERTY_NAME, DEPT_NAME, ISSUE_DATE, BATCH_NO } from '../core/schema.js';

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printMeta(rows, meta = {}) {
  const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  return {
    property: meta.property || PROPERTY_NAME,
    dept: meta.dept || DEPT_NAME,
    date: meta.date || ISSUE_DATE,
    batch: meta.batch || BATCH_NO,
    count: rows.length,
    totalText: total.toFixed(2),
  };
}

// 生成可直接打印/另存 PDF 的独立 HTML 文档字符串。
export function buildPrintDocument(rows, meta = {}) {
  const m = printMeta(rows, meta);
  const head = RECEIPT_COLUMNS.map((c) => `<th class="col-${c.key}">${escapeHtml(c.label)}</th>`).join('');
  const body = rows.map((row) => {
    const tds = RECEIPT_COLUMNS.map((c) => {
      const align = c.align === 'right' ? ' class="num"' : c.align === 'center' ? ' class="ctr"' : '';
      return `<td${align}>${escapeHtml(row[c.key] ?? '')}</td>`;
    }).join('');
    return `<tr>${tds}</tr>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(m.property)} 维修回单（打印联） ${escapeHtml(m.batch)}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #1a1a1a;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif;
    font-size: 10.5px; }
  .sheet { padding: 10mm 9mm; }
  .sheet-head { border-bottom: 2.2px solid #1f6f78; padding-bottom: 6px; margin-bottom: 8px; }
  .org { font-size: 13px; color: #1f6f78; font-weight: 700; letter-spacing: 1px; }
  h1 { font-size: 21px; margin: 4px 0 6px; text-align: center; letter-spacing: 6px; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: 11px; color: #333; }
  .meta .spacer { flex: 1; }
  table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.grid th, table.grid td { border: 1px solid #8a8a8a; padding: 3px 4px; vertical-align: middle;
    word-break: break-all; line-height: 1.45; }
  table.grid thead th { background: #1f6f78; color: #fff; font-weight: 700; text-align: center; }
  table.grid tbody tr:nth-child(even) td { background: #f4f8f8; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td.ctr { text-align: center; }
  /* A4 横向可打印宽度约 277mm，11 列宽度合计约 269mm */
  .col-receiptNo { width: 30mm; } .col-revLabel { width: 9mm; } .col-door { width: 26mm; }
  .col-resident { width: 14mm; } .col-phone { width: 28mm; } .col-category { width: 16mm; }
  .col-item { width: 30mm; } .col-description { width: 56mm; } .col-amount { width: 18mm; }
  .col-acceptedText { width: 16mm; } .col-repairTime { width: 26mm; }
  .sign-row { display: flex; justify-content: space-between; margin-top: 14px; font-size: 12px; }
  .sign-row span { display: inline-block; min-width: 190px; border-bottom: 1px solid #333; padding: 0 8px 2px; }
  .foot-note { margin-top: 10px; color: #555; font-size: 10px; line-height: 1.7; }
  @page { size: A4 landscape; margin: 10mm; }
  @media print {
    .sheet { padding: 0; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
<section class="sheet">
  <header class="sheet-head">
    <div class="org">${escapeHtml(m.property)} · ${escapeHtml(m.dept)}</div>
    <h1>住户维修回单（打印联）</h1>
    <div class="meta">
      <span>批次：${escapeHtml(m.batch)}</span>
      <span>出单日期：${escapeHtml(m.date)}</span>
      <span>本批联数：<strong>${m.count}</strong> 联</span>
      <span class="spacer"></span>
      <span>回单金额合计：<strong>¥${escapeHtml(m.totalText)}</strong></span>
    </div>
  </header>
  <table class="grid">
    <thead><tr>${head}</tr></thead>
    <tbody>
${body}
    </tbody>
  </table>
  <div class="sign-row">
    <div>业主验收签字：<span>&nbsp;</span></div>
    <div>工程值班员：<span>&nbsp;</span></div>
    <div>出具日期：<span>${escapeHtml(m.date)}</span></div>
  </div>
  <div class="foot-note">
    说明：本联为物业工程部每周维修回单的住户打印联，所列金额为住户应付回单金额，
    门牌、电话与故障说明均按报修原始记录原样列示；如有异议请于 7 日内联系物业工程部。
  </div>
</section>
</body>
</html>`;
}

// 在浏览器容器中渲染洁净打印表（DOM 方式，杜绝 HTML 注入）。
export function renderPrintTrack(container, rows, meta = {}) {
  if (!container || typeof document === 'undefined') {
    throw new Error('renderPrintTrack 仅可在浏览器环境调用');
  }
  const m = printMeta(rows, meta);
  container.replaceChildren();

  const head = document.createElement('header');
  head.className = 'print-head';
  head.innerHTML = '';
  const org = document.createElement('div');
  org.className = 'print-org';
  org.textContent = `${m.property} · ${m.dept}`;
  const h1 = document.createElement('h1');
  h1.textContent = '住户维修回单（打印联）';
  const metaBar = document.createElement('div');
  metaBar.className = 'print-meta';
  const bits = [
    `批次：${m.batch}`, `出单日期：${m.date}`, `本批联数：${m.count} 联`, `回单金额合计：¥${m.totalText}`,
  ];
  for (const b of bits) {
    const s = document.createElement('span');
    s.textContent = b;
    metaBar.appendChild(s);
  }
  head.append(org, h1, metaBar);

  const table = document.createElement('table');
  table.className = 'print-grid';
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const col of RECEIPT_COLUMNS) {
    const th = document.createElement('th');
    th.className = `col-${col.key}`;
    th.textContent = col.label;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.dataset.receiptNo = row.receiptNo;
    for (const col of RECEIPT_COLUMNS) {
      const td = document.createElement('td');
      if (col.align === 'right') td.className = 'num';
      if (col.align === 'center') td.className = 'ctr';
      td.textContent = row[col.key] ?? '';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);

  const sign = document.createElement('div');
  sign.className = 'print-sign';
  sign.textContent = `业主验收签字：____________　　工程值班员：____________　　出具日期：${m.date}`;
  const note = document.createElement('div');
  note.className = 'print-note';
  note.textContent = '说明：本联为住户维修回单打印联，所列金额为住户应付回单金额；门牌、电话与故障说明按原始记录原样列示，如有异议请于 7 日内联系物业工程部。';

  container.append(head, table, sign, note);
  return { meta: m, rowCount: rows.length };
}
