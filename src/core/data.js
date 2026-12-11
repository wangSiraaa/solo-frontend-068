// 八百条虚构报修单启动即造（确定性种子，重复运行结果一致）。
// 原始账里故意夹带三类内部核算字段、以 = + - @ 开头的备注，
// 以及带连字符的门牌与座机——它们是后续净化与归档核查的样本来源。

import { DATASET_SIZE, SEED } from './schema.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad2 = (n) => String(n).padStart(2, '0');
const pad4 = (n) => String(n).padStart(4, '0');
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const between = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const SURNAMES = [
  '王', '李', '张', '刘', '陈', '杨', '赵', '黄', '周', '吴', '徐', '孙', '马', '朱', '胡',
  '郭', '何', '高', '林', '罗', '郑', '梁', '谢', '宋', '唐', '许', '韩', '冯', '邓', '曹',
  '彭', '曾', '肖', '田', '董', '袁', '潘', '蒋', '蔡', '余', '杜', '叶', '程', '苏', '魏',
  '吕', '丁', '任', '沈', '姚', '卢', '姜', '崔', '钟', '谭', '陆', '汪', '范', '金', '石',
];
const GIVEN = [
  '伟', '芳', '娜', '敏', '静', '磊', '军', '洋', '勇', '艳', '杰', '娟', '涛', '明', '超',
  '霞', '平', '刚', '桂英', '建华', '文斌', '晓东', '海燕', '国强', '春梅', '志刚', '丽娟',
  '永强', '雪梅', '德海', '秀英', '建军', '桂兰', '晓明', '立新', '玉梅', '长顺', '淑珍',
  '雅琴', '国栋', '慧敏', '天宇', '梓萱', '浩然', '欣怡', '子涵', '雨泽', '思远',
];

const CATEGORIES = [
  {
    category: '水电维修',
    items: ['厨房水龙头更换', '下水道疏通', '马桶冲水故障检修', '电路跳闸排查', '楼道灯具更换', '水表阀门更换', '热水器不加热检修'],
    desc: (rng) => pick(rng, [
      '厨房水槽下方接口渗水，地面有积水，需尽快上门。',
      '卫生间下水慢，疑似油污堵塞，请带疏通设备。',
      '马桶冲水无力，水箱配件老化，希望本周内处理。',
      '客厅插座偶尔跳闸，已拔掉大功率电器，需查线路。',
      '阳台水龙头关不严，夜间滴水影响休息。',
    ]),
    fee: [80, 680],
  },
  {
    category: '门窗维修',
    items: ['入户门锁体更换', '窗户密封条更换', '玻璃破损更换', '推拉门滑轮检修', '单元门禁调试'],
    desc: (rng) => pick(rng, [
      '入户门反锁不灵，钥匙转动卡顿，存在安全隐患。',
      '次卧窗户密封条脱开，刮风时漏风并有哨声。',
      '厨房玻璃被碰裂一道纹，需量尺更换同款玻璃。',
      '阳台推拉门推拉沉重，疑似滑轮磨损。',
    ]),
    fee: [120, 980],
  },
  {
    category: '公共设施',
    items: ['楼道感应灯更换', '单元门闭门器调试', '电梯按键面板维修', '小区路灯检修', '消防通道指示灯更换'],
    desc: (rng) => pick(rng, [
      '三层楼道感应灯不亮，夜间上下楼不便。',
      '单元门闭门器力度过大，老人小孩开门困难。',
      '电梯内二层按键无响应，需检查面板与线路。',
      '园区西侧路灯连续两晚不亮，影响夜行安全。',
    ]),
    fee: [60, 2680],
  },
  {
    category: '暖通维修',
    items: ['暖气片排气维修', '空调不制冷检修', '地暖管路清洗', '壁挂炉异响检查'],
    desc: (rng) => pick(rng, [
      '卧室暖气片上半热下半凉，需要排气冲洗。',
      '空调开机后只出风不制冷，已清洗滤网无效。',
      '地暖部分回路不热，申请管路清洗保养。',
      '壁挂炉运行时有异响，代码偶尔报 E3。',
    ]),
    fee: [100, 1580],
  },
  {
    category: '厨卫维修',
    items: ['厨房水槽下水管更换', '油烟机不启动检修', '浴室花洒更换', '橱柜铰链调试'],
    desc: (rng) => pick(rng, [
      '厨房水槽下水管接口老化漏水，已用盆接水。',
      '油烟机按开关无反应，插座有电，怀疑主板。',
      '浴室花洒喷头堵塞出水不均，申请更换。',
      '吊柜一扇门下垂，铰链松动，需调试或更换。',
    ]),
    fee: [70, 860],
  },
];

// 公式注入候选备注：首字符严格为 = + - @，内容保持无害的公式形状。
// 按前缀分组，生成时用均衡轮询保证四种首字符样本数量相当。
const RISK_BY_PREFIX = {
  '=': ['=1+1', '=360+12', '=SUM(B2:B8)', '=CONCATENATE("维修","回单")', '=ROUND(1280.5,2)', '=IF(A1>0,"已派单","待派单")'],
  '+': ['+120-30', '+SUM(C3:C9)'],
  '-': ['-88.50', '-120+45'],
  '@': ['@SUM(A1:A9)', '@120+30'],
};
const RISK_PREFIX_CYCLE = ['=', '+', '-', '@'];

const AREA_CODES = ['021', '010', '020', '025', '027', '028', '0571', '0755', '0512', '022'];

function makePhone(rng) {
  if (rng() < 0.55) {
    // 正常座机：区号-四位-四位，连字符必须原样保留。
    const area = pick(rng, AREA_CODES);
    const g1 = `${between(rng, 6000, 8999)}`;
    const g2 = pad4(between(rng, 0, 9999));
    return `${area}-${g1}-${g2}`;
  }
  return `1${pick(rng, ['3', '5', '7', '8', '9'])}${pad4(between(rng, 0, 9999))}${pad4(between(rng, 0, 9999))}`;
}

function makeTime(rng) {
  // 2026-11-01 ~ 2026-12-10 之间的报修时间。
  const start = Date.UTC(2026, 10, 1);
  const end = Date.UTC(2026, 11, 10, 9);
  const t = new Date(start + Math.floor(rng() * (end - start)));
  const y = t.getUTCFullYear();
  const m = pad2(t.getUTCMonth() + 1);
  const d = pad2(t.getUTCDate());
  const hh = pad2(between(rng, 8, 19));
  const mm = pad2(between(rng, 0, 59));
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

// 归档核查的五个固定样例（索引 6/12/20/28/34 → 单号 0007/0013/0021/0029/0035）。
const SCENARIO_OVERRIDES = {
  6: {
    id: 'BX-2026-0007',
    receiptNo: 'HD-2026-0007',
    building: '7栋', unit: '2单元', room: '402', door: '7栋2单元-402',
    resident: '周建国', phone: '021-6428-9103',
    category: '水电维修', item: '厨房进水阀门更换',
    description: '厨房总阀锈蚀漏水，更换球阀并补发冷热水软管，试压合格，业主在场确认。',
    amount: 920.0, accepted: true,
    history: [
      { rev: 1, amount: 860.0, issuedAt: '2026-11-28 10:12' },
      { rev: 2, amount: 920.0, issuedAt: '2026-12-02 16:40' },
    ],
  },
  12: {
    id: 'BX-2026-0013',
    receiptNo: 'HD-2026-0013',
    building: '2栋', unit: '1单元', room: '601', door: '2栋1单元-601',
    resident: '林婉清', phone: '020-8336-2210',
    category: '门窗维修', item: '推拉门滑轮检修',
    description: '阳台推拉门滑轮磨损，更换两组滑轮并校正轨道，开关顺畅。',
    amount: 560.0, accepted: true,
    history: [
      { rev: 1, amount: 540.0, issuedAt: '2026-11-25 09:05' },
      { rev: 2, amount: 560.0, issuedAt: '2026-12-03 14:22' },
    ],
  },
  20: {
    id: 'BX-2026-0021',
    receiptNo: 'HD-2026-0021',
    building: '5栋', unit: '3单元', room: '1102', door: '5栋3单元-1102',
    resident: '吴桂英', phone: '0571-8899-1122',
    category: '暖通维修', item: '暖气片排气维修',
    description: '卧室暖气片上半热下半凉，排气后仍有积气，待业主回家验收签字。',
    amount: 430.0, accepted: false, history: [],
  },
  28: {
    id: 'BX-2026-0029',
    receiptNo: 'HD-2026-0029',
    building: '3栋', unit: '1单元', room: '地下管井', door: '3栋1单元-地下管井',
    resident: '物业工程部（公共部位）', phone: '025-5566-7788',
    category: '公共设施', item: '3栋主排水立管更换',
    description: '3栋主排水立管锈蚀渗漏，需整段更换，属楼栋专项维修资金列支范围。',
    amount: 2680.0, accepted: true, history: [],
  },
  34: {
    id: 'BX-2026-0035',
    receiptNo: 'HD-2026-0035',
    building: '4栋', unit: '2单元', room: '302', door: '4栋2单元-302',
    resident: '郑海涛', phone: '028-6677-8899',
    category: '水电维修', item: '热水器不加热检修',
    description: '热水器加热管结垢损坏，更换加热管并清洗内胆，业主验收正常。',
    amount: 315.5, accepted: true, history: [],
  },
};

// 既往已归档旧结算单：永久锁定，任何重放/导入都不得改动。
export const LEGACY_SETTLEMENTS = [
  {
    settleId: 'JS-2025-1118-001', receiptNo: 'HD-2025-1118-001', rev: 1,
    building: '1栋', door: '1栋3单元-1202', resident: '陈桂英', amount: 680.0,
    accepted: true, status: 'archived', locked: true,
    archivedAt: '2025-11-18 15:20', version: '旧账期',
  },
  {
    settleId: 'JS-2025-1202-002', receiptNo: 'HD-2025-1202-002', rev: 1,
    building: '2栋', door: '2栋2单元-801', resident: '赵德海', amount: 1240.5,
    accepted: true, status: 'archived', locked: true,
    archivedAt: '2025-12-02 10:05', version: '旧账期',
  },
  {
    settleId: 'JS-2026-1201-003', receiptNo: 'HD-2026-1201-003', rev: 1,
    building: '6栋', door: '6栋1单元-503', resident: '孙雅琴', amount: 356.0,
    accepted: true, status: 'archived', locked: true,
    archivedAt: '2026-12-01 16:48', version: '上一账期',
  },
];

export function createDataset({ count = DATASET_SIZE, seed = SEED } = {}) {
  const rng = mulberry32(seed);
  const orders = [];

  for (let i = 0; i < count; i += 1) {
    const override = SCENARIO_OVERRIDES[i];
    const catDef = override
      ? CATEGORIES.find((c) => c.category === override.category) || pick(rng, CATEGORIES)
      : pick(rng, CATEGORIES);

    const buildingNo = override ? Number(override.building.replace('栋', '')) : between(rng, 1, 12);
    const unitNo = override ? Number(override.unit.replace('单元', '')) : between(rng, 1, 4);
    const room = override ? override.room : `${between(rng, 1, 33)}${pad2(between(rng, 1, 4))}`;
    const door = override ? override.door : `${buildingNo}栋${unitNo}单元-${room}`;

    const fee = override
      ? override.amount
      : round2(between(rng, catDef.fee[0], catDef.fee[1]) + (rng() < 0.3 ? 0.5 : 0));

    // 内部核算账：外包底价、底价系数、返点——绝不能进入对外轨道。
    const outsourceBase = round2(fee * (0.42 + rng() * 0.3));
    const baseCoeff = round2((1.12 + rng() * 0.72) * 100) / 100;
    const rebate = round2(outsourceBase * (0.03 + rng() * 0.09));

    // 约 6% 的备注为公式注入首字符样本（确定性落点，四种前缀均衡覆盖）。
    const isRiskRow = !override && i % 17 === 5;
    let description;
    if (override) {
      description = override.description;
    } else if (isRiskRow) {
      const k = Math.floor((i - 5) / 17); // 第 k 个风险落点（0..46）
      const prefix = RISK_PREFIX_CYCLE[k % RISK_PREFIX_CYCLE.length];
      const list = RISK_BY_PREFIX[prefix];
      description = list[Math.floor(k / RISK_PREFIX_CYCLE.length) % list.length];
    } else {
      description = catDef.desc(rng);
    }

    const order = {
      id: override ? override.id : `BX-2026-${pad4(i + 1)}`,
      receiptNo: override ? override.receiptNo : `HD-2026-${pad4(i + 1)}`,
      seq: i + 1,
      building: `${buildingNo}栋`,
      unit: `${unitNo}单元`,
      room,
      door,
      resident: override ? override.resident : pick(rng, SURNAMES) + pick(rng, GIVEN),
      phone: override ? override.phone : makePhone(rng),
      category: catDef.category,
      item: override ? override.item : pick(rng, catDef.items),
      description,
      amount: round2(fee),
      repairTime: makeTime(rng),
      accepted: override ? override.accepted : rng() < 0.82,
      // —— 以下为内部核算列（末三列口径）——
      outsourceBase,
      baseCoeff,
      rebate,
      // 回单版本史：样例带换版历史；普通单当前即 v1。
      history: override
        ? override.history.map((h) => ({ ...h }))
        : [{ rev: 1, amount: round2(fee), issuedAt: '2026-11-20 09:00' }],
    };
    // 样例中未给换版历史的单（缺验收/缺资金/邻栋）补一条 v1 回单史，
    // 保证“当前版本金额”在所有单上都有同源历史条目。
    if (order.history.length === 0) {
      order.history = [{ rev: 1, amount: round2(fee), issuedAt: order.repairTime }];
    }
    order.currentRev = order.history.length;
    orders.push(order);
  }

  // 楼栋专项维修资金余额台账（12 栋）。3 栋故意压低，用于“缺资金”挂起样例；
  // 4 栋足额，用于“邻栋照常归档”样例。
  const funds = [];
  for (let b = 1; b <= 12; b += 1) {
    let balance = round2(42000 + rng() * 158000);
    if (b === 3) balance = 1280.0;
    if (b === 4) balance = 96800.0;
    if (b === 7) balance = 120500.0;
    funds.push({ building: `${b}栋`, balance });
  }

  return {
    seed,
    count: orders.length,
    generatedAt: '2026-12-10 09:00:00',
    orders,
    funds,
    legacy: LEGACY_SETTLEMENTS.map((l) => ({ ...l })),
  };
}
