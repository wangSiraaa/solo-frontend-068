// 零依赖最小 XLSX 写出/解析器。
// 安全口径：
// - 所有单元格（含表头）一律 t="inlineStr"，值放在 <is><t> 中，工作簿里不存在
//   任何 <f> 公式节点——表格软件不可能把 = + - @ 开头的文本求值；
// - 数据单元格套用 numFmtId=49（格式码 @，文本）的样式，显式锁死文本类型；
// - 不做任何字符前缀转义，门牌/座机/备注按原文写入（XML 仅做必须的实体转义）。
// ZIP 采用 STORE（不压缩），写得快、堆占用低，Excel/WPS/SheetJS 均可正常读取。

import { RECEIPT_COLUMNS, columnLetters } from '../core/schema.js';

const encoder = new TextEncoder();

// ---------- CRC32 ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatBytes(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// ---------- 极简 ZIP(STORE) 写出 ----------
export function zipStore(files) {
  const localParts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.data instanceof Uint8Array ? file.data : encoder.encode(String(file.data));
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header signature
    lv.setUint16(4, 20, true);          // version needed
    lv.setUint16(6, 0x0800, true);     // flags: UTF-8 file names
    lv.setUint16(8, 0, true);          // compression: store
    lv.setUint16(10, 0, true);          // mod time
    lv.setUint16(12, 0x0021, true);     // mod date = 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); // compressed size
    lv.setUint32(22, data.length, true); // uncompressed size
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);           // extra length
    local.set(name, 30);

    localParts.push(local, data);

    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); // central header signature
    cv.setUint16(4, 20, true);          // version made by
    cv.setUint16(6, 20, true);          // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x0021, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk number
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    central.push(cen);

    offset += local.length + data.length;
  }

  const centralBytes = concatBytes(central);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralBytes.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatBytes([...localParts, centralBytes, eocd]);
}

// ---------- XML 转义（文本节点） ----------
export function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

function colWidthsXml(columns) {
  const cols = columns.map((c, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('');
  return `<cols>${cols}</cols>`;
}

function cellXml(ref, value, styleIndex) {
  const text = escapeXml(value);
  // xml:space="preserve" 保留首尾空格；全部为 inlineStr。
  return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

function sheetXml(columns, rows, { sheetName }) {
  const lastCol = columnLetters(columns.length - 1);
  const lastRow = rows.length + 1;
  const headCells = columns.map((c, i) => cellXml(`${columnLetters(i)}1`, c.label, 2)).join('');
  const bodyRows = rows.map((row, ri) => {
    const r = ri + 2;
    const cells = columns.map((c, ci) =>
      cellXml(`${columnLetters(ci)}${r}`, row[c.key] ?? '', 1)).join('');
    return `<row r="${r}" ht="20" customHeight="1">${cells}</row>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${colWidthsXml(columns)}
<dimension ref="A1:${lastCol}${lastRow}"/>
<sheetData>
<row r="1" ht="24" customHeight="1">${headCells}</row>
${bodyRows}
</sheetData>
<autoFilter ref="A1:${lastCol}${lastRow}"/>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
</worksheet>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

function workbookXml(sheetName) {
  const safeName = escapeXml(sheetName.replace(/[\\/?*\[\]:]/g, '_')).slice(0, 31);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="22000" windowHeight="12000"/></bookViews>
<sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
}

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

// s=0 默认；s=1 数据：文本格式 @ 锁死；s=2 表头：加粗 + 文本格式。
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="49" formatCode="@"/></numFmts>
<fonts count="2">
<font><sz val="11"/><name val="Microsoft YaHei"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F6F78"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function coreXml(meta) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:creator>${escapeXml(meta.creator || '安宁里物业服务中心工程维修部')}</dc:creator>
<cp:lastModifiedBy>${escapeXml(meta.creator || '工程维修部')}</cp:lastModifiedBy>
<dc:title>${escapeXml(meta.title || '物业维修回单（住户联）')}</dc:title>
<dcterms:created xsi:type="dcterms:W3CDTF">${meta.created || '2026-12-10T09:00:00+08:00'}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${meta.created || '2026-12-10T09:00:00+08:00'}</dcterms:modified>
</cp:coreProperties>`;
}

const APP_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>PropertyReceiptDesk</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>
<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:i4>1</vt:i4></vt:variant><vt:variant><vt:lpstr>维修回单对外联</vt:lpstr></vt:variant></vt:vector></HeadingPairs>
<TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>维修回单对外联</vt:lpstr></vt:vector></TitlesOfParts>
</Properties>`;

// 构建回单 XLSX 字节。rows 为 sanitize.projectDataset 的结果（含列键）。
export function buildReceiptXlsx(rows, meta = {}) {
  const columns = meta.columns || RECEIPT_COLUMNS;
  const sheetName = meta.sheetName || '维修回单对外联';
  const sheet = sheetXml(columns, rows, { sheetName });
  const files = [
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'xl/workbook.xml', data: workbookXml(sheetName) },
    { name: 'xl/_rels/workbook.xml.rels', data: WORKBOOK_RELS },
    { name: 'xl/styles.xml', data: STYLES_XML },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
    { name: 'docProps/core.xml', data: coreXml(meta) },
    { name: 'docProps/app.xml', data: APP_XML },
  ];
  return zipStore(files);
}

// ---------- 极简 XLSX 读取（仅服务于核查：定位 sheet1.xml 并解析单元格矩阵） ----------
function readZipEntries(bytes) {
  const entries = new Map();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 从尾部找 EOCD。
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('XLSX 解析失败：找不到 EOCD');
  const total = dv.getUint16(eocd + 10, true);
  let cenOff = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < total; i += 1) {
    if (dv.getUint32(cenOff, true) !== 0x02014b50) break;
    const method = dv.getUint16(cenOff + 10, true);
    const compSize = dv.getUint32(cenOff + 20, true);
    const nameLen = dv.getUint16(cenOff + 28, true);
    const extraLen = dv.getUint16(cenOff + 30, true);
    const commentLen = dv.getUint16(cenOff + 32, true);
    const localOff = dv.getUint32(cenOff + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(cenOff + 46, cenOff + 46 + nameLen));
    // 本地头定位数据起点。
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(dataStart, dataStart + compSize);
    entries.set(name, { method, data });
    cenOff += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function decodeXmlEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

// 解析 sheet1.xml 为二维字符串矩阵（按单元格引用归位，缺格补空）。
export function parseSheetMatrix(xlsxBytes) {
  const entries = readZipEntries(xlsxBytes);
  const sheetEntry = entries.get('xl/worksheets/sheet1.xml');
  if (!sheetEntry) throw new Error('XLSX 解析失败：缺少 sheet1.xml');
  const xml = new TextDecoder().decode(sheetEntry.data);

  const hasFormula = /<f[\s>\/]/.test(xml);
  const inlineStrCount = (xml.match(/t="inlineStr"/g) || []).length;
  const cellCount = (xml.match(/<c /g) || []).length;

  const matrix = [];
  const cellRe = /<c\b[^>]*\br="([A-Z]+)(\d+)"[^>]*?(?:\bt="([^"]+)")?[^>]*>([\s\S]*?)<\/c>|<c\b[^>]*\br="([A-Z]+)(\d+)"[^>]*?\/>/g;
  let m;
  while ((m = cellRe.exec(xml)) !== null) {
    const colLetters = m[1] || m[5];
    const rowNum = Number(m[2] || m[6]);
    const type = m[3] || null;
    const inner = m[4] || '';
    let value = '';
    const tMatch = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner);
    if (tMatch) value = decodeXmlEntities(tMatch[1]);
    else if (type === 'str') {
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (v) value = decodeXmlEntities(v[1]);
    } else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (v) value = decodeXmlEntities(v[1]);
    }
    const colIdx = colIndex(colLetters);
    if (!matrix[rowNum - 1]) matrix[rowNum - 1] = [];
    matrix[rowNum - 1][colIdx] = value;
  }
  for (const row of matrix) if (row) for (let i = 0; i < row.length; i += 1) if (row[i] === undefined) row[i] = '';
  return { matrix, xml, hasFormula, inlineStrCount, cellCount };
}

function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
