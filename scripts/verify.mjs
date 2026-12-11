// 本机核查总入口（零依赖，Node 18+）：
//   npm run verify
// 覆盖：仓库洁净度、首屏脚本体积与懒加载边界、八百样本三处同查
// （导出件零内部成本列 / 公式注入清除 / 门牌座机无损）、归档六类核查、
// 250ms 导出预算与 12MiB 堆增压预算。任一不过则退出码 1。

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import { createDataset } from '../src/core/data.js';
import { projectDataset } from '../src/core/sanitize.js';
import { runCoreChecks } from '../src/core/checks.js';
import { runArtifactChecks } from '../src/export/index.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const failures = [];
const passes = [];

function record(group, name, ok, detail) {
  const line = { group, name, ok, detail };
  (ok ? passes : failures).push(line);
  console.log(`  ${ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} [${group}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function section(title) {
  console.log(`\n\x1b[36m━━ ${title} ━━━\x1b[0m`);
}

// ---------- 1. 仓库洁净度 ----------
section('1. 仓内只留干净代码（无导出产物/临时文件/依赖目录）');
const ALLOWED_EXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.md', '.gitignore']);
const ALLOWED_FILES = new Set(['package.json', 'README.md', '.gitignore', 'server.js', 'index.html', 'styles.css']);
const FORBIDDEN_EXT = new Set(['.xlsx', '.xls', '.csv', '.log', '.tmp', '.pdf', '.zip', '.png', '.jpg']);
const stray = [];
function walk(dir, depth = 0) {
  if (depth > 4) return;
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules' || name === 'tmp' || name === 'dist') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { walk(p, depth + 1); continue; }
    const rel = relative(ROOT, p);
    const ext = extname(name).toLowerCase();
    if (FORBIDDEN_EXT.has(ext) || name.endsWith('.output')) stray.push(rel);
    if (!ALLOWED_EXT.has(ext) && !ALLOWED_FILES.has(name) && !rel.startsWith('src/') && !rel.startsWith('scripts/')) {
      stray.push(`未预期文件 ${rel}`);
    }
  }
}
walk(ROOT);
record('hygiene', '工作区无导出产物/临时垃圾', stray.length === 0, stray.length ? stray.join('；') : '仅含源码、样式、脚本与清单');

// ---------- 2. 首屏入口与懒加载边界 ----------
section('2. 冷进脚本体积（≤128000 字节）与导出模块懒加载');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const scriptTags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
const moduleScripts = scriptTags.filter((t) => /type=["']module["']/.test(t));
const srcScripts = moduleScripts.map((t) => /src=["']([^"']+)["']/.exec(t)?.[1]).filter(Boolean);
record('entry', 'index.html 仅一个模块入口 ./src/main.js',
  srcScripts.length === 1 && srcScripts[0] === './src/main.js',
  `脚本标签：${JSON.stringify(srcScripts)}`);
record('entry', '首屏无 modulepreload / 无导出模块静态引用',
  !/rel=["'][^"']*modulepreload/.test(html) && !/src\/export/.test(html),
  '未发现 modulepreload，HTML 中不出现 src/export');

const mainPath = join(ROOT, 'src/main.js');
const mainSrc = readFileSync(mainPath, 'utf8');
record('entry', 'main.js 以动态 import 载入 ./export/index.js',
  /import\(\s*['"]\.\/export\/index\.js['"]\s*\)/.test(mainSrc),
  '点击导出/打印/自检时才动态加载');

// 静态导入图遍历（不跟随动态 import()）。
const coldFiles = new Map();
function staticDeps(file) {
  const src = readFileSync(file, 'utf8');
  const specs = [];
  const re = /(?:^|\n)\s*import\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|(?:^|\n)\s*export\s+[^;]*?\sfrom\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src)) !== null) specs.push(m[1] || m[2]);
  return specs;
}
function visitColdRoot(file) {
  const norm = resolve(file);
  if (coldFiles.has(norm)) return;
  coldFiles.set(norm, readFileSync(norm));
  for (const spec of staticDeps(norm)) {
    if (spec.startsWith('./') || spec.startsWith('../')) {
      visitColdRoot(resolve(dirname(norm), spec));
    }
  }
}
visitColdRoot(mainPath);
let coldBytes = 0;
let coldHasExport = false;
for (const [p, buf] of coldFiles) {
  coldBytes += buf.length;
  if (p.includes(`${join('src', 'export')}`) || p.includes('/src/export/')) coldHasExport = true;
}
const mainBytes = statSync(mainPath).size;
record('budget', '冷入口 main.js ≤ 128000 字节', mainBytes <= 128000, `${mainBytes} 字节`);
record('budget', '首屏静态脚本图合计 ≤ 128000 字节', coldBytes <= 128000,
  `${coldFiles.size} 个文件共 ${coldBytes} 字节：${[...coldFiles.keys()].map((p) => relative(ROOT, p)).join(', ')}`);
record('lazy', '冷加载图不含 src/export 排版模块', !coldHasExport,
  coldHasExport ? '导出模块被静态拉入首屏' : 'export/* 仅存在于动态 import 块');
const exportEntry = join(ROOT, 'src/export/index.js');
record('lazy', '导出模块文件就位且为独立 chunk', statSync(exportEntry).size > 1000,
  `${statSync(exportEntry).size} 字节（懒加载）`);

// ---------- 3. 数据与核心核查 ----------
section('3. 八百条样本：数据完备性 + 投影三处同查（数据/投影层）');
const ds = createDataset();
const core = runCoreChecks(ds);
for (const c of core.checks) record('core', c.name, c.ok, c.detail);

// ---------- 4. 真实制品核查（XLSX 字节 + 打印 HTML） ----------
section('4. 导出件与打印页制品核查（零内部成本列 / 公式风险清除 / 门牌座机无损 / 双轨零漂移）');
const rows = projectDataset(ds.orders);
const artifact = runArtifactChecks(rows, {
  property: '安宁里物业服务中心', dept: '工程维修部', date: '2026-12-10', batch: 'WX-2026-W50',
});
for (const c of artifact.results) record('artifact', c.name, c.ok, c.detail);

// 落一份到系统临时目录供人工/外部解析（不污染仓库）。
const outDir = join(tmpdir(), 'prd-receipt-verify');
mkdirSync(outDir, { recursive: true });
const xlsxPath = join(outDir, '物业维修回单_住户联_800条.xlsx');
const htmlPath = join(outDir, '物业维修回单_打印联_800条.html');
writeFileSync(xlsxPath, artifact.xlsxBytes);
writeFileSync(htmlPath, artifact.printHtml);
console.log(`\n  制品副本（临时目录，不在仓内）：\n    ${xlsxPath}\n    ${htmlPath}`);

// 额外硬断言：XLSX 字节中绝不能出现内部表头中文（sheet xml 已由 artifact 全件扫描覆盖，
// 这里再对原始 ZIP 字节做一次 UTF-8 子串检查）。
const rawXlsxText = artifact.xlsxBytes.toString('latin1');
const leakTerms = ['外包底价', '底价系数', '返点'];
// UTF-8 中文在 latin1 视图下是多字节序列，改为 Buffer 直接 includes 编码缓冲。
const leakHit = leakTerms.filter((t) => artifact.xlsxBytes.includes(Buffer.from(t, 'utf8')));
record('artifact', 'XLSX 原始字节无内部表头 UTF-8 序列', leakHit.length === 0,
  leakHit.length ? `命中 ${leakHit.join(',')}` : 'ZIP 内所有部件均无内部核算词');

// ---------- 5. 性能与堆预算（独立 GC 子进程） ----------
section('5. 八百行净化导出 250ms 与堆增压 12MiB 预算');
const bench = spawnSync(process.execPath, ['--expose-gc', join(ROOT, 'scripts/bench.mjs'), '--json'], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
});
if (bench.status !== 0) {
  record('perf', 'bench 子进程运行', false, (bench.stderr || bench.stdout || '').slice(-800));
} else {
  const line = bench.stdout.trim().split('\n').pop();
  const b = JSON.parse(line);
  record('perf', `净化导出中位数 ${b.exportMedianMs}ms ≤ 250ms`, b.exportMedianMs <= 250,
    `最好 ${b.exportMinMs}ms / 末次 ${b.exportLastMs}ms（800 行，含 XLSX+打印+回读）`);
  record('heap', `收尾堆增压 ${b.heapDeltaMiB}MiB ≤ 12MiB`, b.heapDeltaMiB <= 12,
    `GC 后 heapUsed 净增 ${b.heapDeltaBytes} 字节；RSS +${b.rssDeltaMiB}MiB；gc=${b.gcAvailable}`);
}

// ---------- 汇总 ----------
section(`核查汇总：通过 ${passes.length} / ${passes.length + failures.length}`);
if (failures.length) {
  console.log('\n失败项：');
  for (const f of failures) console.log(`  ✗ [${f.group}] ${f.name} — ${f.detail}`);
  console.log('\n\x1b[31mVERIFY FAILED\x1b[0m');
  process.exit(1);
}
console.log('\n\x1b[32mALL CHECKS PASSED — 三处同查与归档核查全部满足，预算达标。\x1b[0m');
