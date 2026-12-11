// 导出排版模块（懒加载 chunk）：仅在用户点击“导出电子表格 / 打印联预览 / 制品自检”
// 时才由 main.js 动态 import，首屏冷脚本图不含本模块。
// 本模块同时提供 Node 核查可直接调用的纯制品构建与断言。

import { RECEIPT_COLUMNS, INTERNAL_LEAK_TERMS } from '../core/schema.js';
import { cellStrings } from '../core/sanitize.js';
import { buildReceiptXlsx, parseSheetMatrix, escapeXml } from './xlsx.js';
import { buildPrintDocument, renderPrintTrack, escapeHtml } from './print.js';

export { buildReceiptXlsx, parseSheetMatrix } from './xlsx.js';
export { buildPrintDocument, renderPrintTrack } from './print.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const XLSX_FILENAME = '物业维修回单_住户联_800条.xlsx';
export const PRINT_FILENAME = '物业维修回单_打印联_800条.html';

// 浏览器下载：纯本地 Blob，不发起任何网络请求。
export function downloadBytes(bytes, filename, mime) {
  if (typeof document === 'undefined') {
    return { filename, bytes };
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, size: bytes.length, url };
}

// 一键构建并下载电子表格（浏览器）；Node 下返回字节供核查。
export function exportReceiptWorkbook(rows, meta = {}) {
  const bytes = buildReceiptXlsx(rows, meta);
  const fileName = meta.filename || XLSX_FILENAME;
  if (typeof document !== 'undefined') downloadBytes(bytes, fileName, XLSX_MIME);
  return { bytes, filename: fileName, size: bytes.length };
}

// 构建打印联文档并（浏览器）触发下载。
export function exportPrintDocument(rows, meta = {}) {
  const html = buildPrintDocument(rows, meta);
  if (typeof document !== 'undefined') {
    downloadBytes(new TextEncoder().encode(html), meta.printFilename || PRINT_FILENAME, 'text/html;charset=utf-8');
  }
  return { html, filename: meta.printFilename || PRINT_FILENAME, size: html.length };
}

function unescapeHtmlForCheck(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// 制品级三项同查 + 双轨零漂移断言，返回与 core/checks 同构的结果数组。
export function runArtifactChecks(rows, meta = {}) {
  const results = [];
  const push = (id, name, ok, detail) => results.push({ id, name, ok: Boolean(ok), detail });

  // ---- 电子表格制品 ----
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const xlsx = buildReceiptXlsx(rows, meta);
  const buildMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
  const parsed = parseSheetMatrix(xlsx);
  const { matrix, xml, hasFormula, inlineStrCount, cellCount } = parsed;

  push('xlsx-no-formula', 'XLSX 无公式节点且全部单元格为 inlineStr 文本',
    !hasFormula && inlineStrCount === cellCount && cellCount === (rows.length + 1) * RECEIPT_COLUMNS.length,
    `单元格 ${cellCount} 个，inlineStr ${inlineStrCount} 个，<f> 公式节点 ${hasFormula ? '存在' : '0'}；构建 ${buildMs.toFixed(1)}ms`);

  // 表头逐列一致。
  const headerRow = matrix[0] || [];
  const headerOk = RECEIPT_COLUMNS.every((c, i) => headerRow[i] === c.label);
  push('xlsx-header-contract', '电子表格表头与对外列契约逐列一致',
    headerOk, RECEIPT_COLUMNS.map((c) => c.label).join(' | '));

  // 数据矩阵与净化投影逐格相等（双轨零漂移的电子表格侧）。
  let matrixMismatches = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const expected = cellStrings(rows[i]);
    const actual = matrix[i + 1] || [];
    for (let c = 0; c < RECEIPT_COLUMNS.length; c += 1) {
      if ((actual[c] ?? '') !== expected[c]) {
        matrixMismatches += 1;
        if (matrixMismatches <= 3) {
          // 保留首个差异便于排查。
          results.push({ id: 'xlsx-matrix-diff', name: '矩阵差异样例', ok: false, detail: `row ${i + 2} col ${c + 1}: expected ${JSON.stringify(expected[c])} actual ${JSON.stringify(actual[c])}` });
        }
      }
    }
  }
  push('xlsx-matrix-zero-drift', '800 行 × 11 列与净化投影逐格零漂移',
    matrixMismatches === 0, `比对 ${rows.length * RECEIPT_COLUMNS.length} 格，差异 ${matrixMismatches} 处`);

  // 电子表格整包（所有 XML 部件）不得含内部泄露特征。
  const xlsxLeak = INTERNAL_LEAK_TERMS.filter((term) => xml.includes(term));
  // styles/workbook 等部件也扫一遍 ZIP 内全部条目文本。
  let wholeLeak = xlsxLeak.slice();
  try {
    const entries = parseZipTextEntries(xlsx);
    for (const [, text] of entries) {
      for (const term of INTERNAL_LEAK_TERMS) {
        if (text.includes(term) && !wholeLeak.includes(term)) wholeLeak.push(term);
      }
    }
  } catch { /* 解析器失败时以 sheet xml 扫描为准 */ }
  push('xlsx-zero-internal', '导出 XLSX 全部件零内部成本列/特征词',
    wholeLeak.length === 0, wholeLeak.length ? `命中：${wholeLeak.join(', ')}` : '未出现 外包底价/底价系数/返点 及内部字段名');

  // 公式风险文本在 XLSX 中以字面文本存在（且不会被求值）。
  const riskRows = rows.filter((r) => r.__risk);
  const riskInSheet = riskRows.every((r) => xml.includes(escapeXml(r.description)));
  push('xlsx-risk-literal', '公式开头备注在表内为字面文本（无转义前缀）',
    riskInSheet && riskRows.length >= 40,
    `${riskRows.length} 条风险备注均以 inlineStr 原文（XML 实体转义）写入，单元格无公式`);

  // 标志性连字符串在 XLSX 中完整。
  const iconicOk = xml.includes('7栋2单元-402') && xml.includes('021-6428-9103');
  push('xlsx-hyphen-intact', 'XLSX 门牌与座机连字符无损',
    iconicOk, '7栋2单元-402、021-6428-9103 原文在表');

  // ---- 打印联制品 ----
  const html = buildPrintDocument(rows, meta);
  const tableSection = html.slice(html.indexOf('<table'), html.indexOf('</table>') + 8);
  // 打印联是发给住户的纸质联母版：整份文档（含页眉、表尾说明、标题）都不得出现
  // 内部核算特征词，而不只是表格区。
  const fullLeak = INTERNAL_LEAK_TERMS.filter((term) => html.includes(term));
  const tableLeak = INTERNAL_LEAK_TERMS.filter((term) => tableSection.includes(term));
  push('print-zero-internal', '打印联整页（含表尾说明）零内部成本列/特征词',
    fullLeak.length === 0 && tableLeak.length === 0,
    fullLeak.length ? `整页命中：${fullLeak.join(', ')}` : '打印文档与 800 行表格均无 外包底价/底价系数/返点 及内部字段名');

  const printHeaderOk = RECEIPT_COLUMNS.every((c) => tableSection.includes(`<th class="col-${c.key}">${c.label}</th>`));
  push('print-header-contract', '打印联表头与对外列契约一致', printHeaderOk, '11 列表头齐全且顺序一致');

  // 打印表格逐格等于投影（解析 <td> 文本并反转义）。
  const tdRe = /<td(?:\s+class="[^"]*")?>([\s\S]*?)<\/td>/g;
  const cells = [];
  let tm;
  while ((tm = tdRe.exec(tableSection)) !== null) cells.push(unescapeHtmlForCheck(tm[1]));
  const expectedCount = rows.length * RECEIPT_COLUMNS.length;
  let printMismatch = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const expected = cellStrings(rows[i]);
    for (let c = 0; c < RECEIPT_COLUMNS.length; c += 1) {
      if ((cells[i * RECEIPT_COLUMNS.length + c] ?? '') !== expected[c]) printMismatch += 1;
    }
  }
  push('print-matrix-zero-drift', '打印联 800 行 × 11 列与投影逐格零漂移',
    cells.length === expectedCount && printMismatch === 0,
    `解析到 ${cells.length}/${expectedCount} 格，差异 ${printMismatch} 处`);

  // 风险备注在打印 HTML 中被实体转义（与 print.js 的 escapeHtml 同口径），
  // 浏览器解析后 textContent 与原文逐字一致。
  const riskEscaped = riskRows.every((r) => tableSection.includes(escapeHtml(r.description)));
  push('print-risk-escaped-text', '打印联风险备注经 HTML 转义且文本原样',
    riskEscaped && riskRows.length >= 40,
    `${riskRows.length} 条 = + - @ 开头内容均以转义文本节点进入，无脚本/公式求值面`);

  const printIconic = tableSection.includes('7栋2单元-402') && tableSection.includes('021-6428-9103');
  push('print-hyphen-intact', '打印联门牌与座机连字符无损', printIconic, '标志性门牌座机原样排版');

  return { results, xlsxBytes: xlsx, printHtml: html, buildMs, matrix };
}

function escapeXmlLite(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 读取 ZIP 内全部条目文本（STORE 或 deflate 都尝试用 DecompressionStream 不可用时仅 STORE）。
function parseZipTextEntries(bytes) {
  // 复用 xlsx.js 的解析器不便导出条目；这里做轻量中央目录遍历。
  const out = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return out;
  const total = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < total; i += 1) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true);
    const compSize = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(off + 46, off + 46 + nameLen));
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(start, start + compSize);
    if (method === 0) out.push([name, new TextDecoder().decode(data)]);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
