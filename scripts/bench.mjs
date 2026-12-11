// 八百行净化导出性能 / 堆增压探针。
// 用法：node --expose-gc scripts/bench.mjs --json
// 计时口径：数据集在计时外生成（对应“启动即造”），计时只覆盖
// 投影净化 + XLSX 构建 + 打印文档构建 + XLSX 解析回读（即“净化导出落地”）。

import { createDataset } from '../src/core/data.js';
import { projectDataset } from '../src/core/sanitize.js';
import { buildReceiptXlsx, parseSheetMatrix } from '../src/export/xlsx.js';
import { buildPrintDocument } from '../src/export/print.js';

const asJson = process.argv.includes('--json');
const meta = {
  property: '安宁里物业服务中心', dept: '工程维修部', date: '2026-12-10', batch: 'WX-2026-W50',
};

const ds = createDataset({ count: 800 });
const rows = projectDataset(ds.orders);

if (typeof global.gc === 'function') global.gc();
const heapBefore = process.memoryUsage().heapUsed;
const rssBefore = process.memoryUsage().rss;

function once() {
  const t0 = performance.now();
  const projected = projectDataset(ds.orders);
  const xlsx = buildReceiptXlsx(projected, meta);
  const html = buildPrintDocument(projected, meta);
  const parsed = parseSheetMatrix(xlsx);
  const t1 = performance.now();
  return { ms: t1 - t0, xlsxBytes: xlsx.length, htmlBytes: html.length, cells: parsed.cellCount };
}

// 预热一次（含 JIT），再测三次取中位数与单次最好值。
once();
const runs = [once(), once(), once()];
const msValues = runs.map((r) => r.ms).sort((a, b) => a - b);
const medianMs = msValues[1];
const minMs = msValues[0];
const last = runs[runs.length - 1];

// 保留制品并强制 GC，测量“收尾堆增压”（相对 GC 后基线的净增长）。
const keep = once();
void keep;
if (typeof global.gc === 'function') global.gc();
const heapAfter = process.memoryUsage().heapUsed;
const rssAfter = process.memoryUsage().rss;
const heapDelta = heapAfter - heapBefore;
const rssDelta = rssAfter - rssBefore;

const result = {
  rows: ds.count,
  exportMedianMs: Number(medianMs.toFixed(2)),
  exportMinMs: Number(minMs.toFixed(2)),
  exportLastMs: Number(last.ms.toFixed(2)),
  thresholdMs: 250,
  heapDeltaBytes: heapDelta,
  heapDeltaMiB: Number((heapDelta / 1024 / 1024).toFixed(3)),
  rssDeltaMiB: Number((rssDelta / 1024 / 1024).toFixed(3)),
  heapThresholdMiB: 12,
  xlsxBytes: last.xlsxBytes,
  printHtmlBytes: last.htmlBytes,
  gcAvailable: typeof global.gc === 'function',
};

if (asJson) {
  console.log(JSON.stringify(result));
} else {
  console.log('八百行净化导出基准：');
  console.log(`  中位数 ${result.exportMedianMs} ms（最好 ${result.exportMinMs} ms），预算 250 ms`);
  console.log(`  XLSX ${(result.xlsxBytes / 1024).toFixed(1)} KB / 打印 HTML ${(result.printHtmlBytes / 1024).toFixed(1)} KB`);
  console.log(`  收尾堆增压 ${result.heapDeltaMiB} MiB（RSS +${result.rssDeltaMiB} MiB，gc=${result.gcAvailable}），预算 12 MiB`);
}
