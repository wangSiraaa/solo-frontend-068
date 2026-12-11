// 对外回单的唯一列契约。
// 电子表格轨道与打印联轨道都只消费这一份列定义，任何轨道不得自行增删改列，
// 从根上保证“双轨金额与字段零漂移”。

export const DATASET_SIZE = 800;
export const SEED = 20261210;

export const PROPERTY_NAME = '安宁里物业服务中心';
export const DEPT_NAME = '工程维修部';
export const ISSUE_DATE = '2026-12-10';
export const BATCH_NO = 'WX-2026-W50';

// 对外回单列（住户联）。全部按文本口径序列化，金额也固定为两位小数字符串，
// 以便电子表格整表锁死文本类型；打印联使用同值字符串。
export const RECEIPT_COLUMNS = [
  { key: 'receiptNo', label: '回单号', width: 22, align: 'left' },
  { key: 'revLabel', label: '版本', width: 7, align: 'center' },
  { key: 'door', label: '门牌地址', width: 20, align: 'left' },
  { key: 'resident', label: '业主姓名', width: 10, align: 'center' },
  { key: 'phone', label: '联系电话', width: 18, align: 'left' },
  { key: 'category', label: '报修类别', width: 12, align: 'center' },
  { key: 'item', label: '维修项目', width: 22, align: 'left' },
  { key: 'description', label: '故障说明/备注', width: 48, align: 'left' },
  { key: 'amount', label: '回单金额(元)', width: 14, align: 'right' },
  { key: 'acceptedText', label: '业主验收', width: 11, align: 'center' },
  { key: 'repairTime', label: '报修时间', width: 17, align: 'center' },
];

// 内部核算列：只允许存在于本机原始模拟账中，严禁进入任何对外轨道。
// 末两列正是事故里泄露的“外包底价系数”和“返点”，另有“外包底价”。
export const INTERNAL_COLUMNS = [
  { key: 'outsourceBase', label: '外包底价(元)' },
  { key: 'baseCoeff', label: '外包底价系数' },
  { key: 'rebate', label: '返点(元)' },
];

// 制品扫描用的泄露特征词（同时覆盖中文表头与内部字段名）。
export const INTERNAL_LEAK_TERMS = [
  '外包底价',
  '底价系数',
  '返点',
  'outsourceBase',
  'baseCoeff',
  'rebate',
];

// 电子表格公式注入触发首字符（OWASP CSV/Spreadsheet Injection 口径）。
export const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

export const REASON_TEXT = {
  'missing-acceptance': '业主未验收确认',
  'insufficient-fund': '楼栋专项维修资金余额不足',
  stale: '旧版投影已被新版回单取代',
  locked: '旧结算单已永久锁定',
};

export function columnLetters(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function formatAmount(n) {
  return (Math.round((Number(n) + Number.EPSILON) * 100) / 100).toFixed(2);
}
