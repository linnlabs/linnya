// 灵感「朱线汇报」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *Aspect 改成真实原图的宽高比（像素宽 / 高）。坐标照用，只改参数。

const PW = 10;
const PH = 5.625;
const L = 0.6;          // 左边距：页眉、标题、正文、表格的左边缘都落在这条线上
const R = 9.4;          // 右边缘
const CW = R - L;

// ---------- 视觉系统 ----------
// 白底配一种朱红。朱红是结构色：页眉标记、页眉下那道朱线、要突出的那一项（红底卡片、进度线）。
// 一页里红底块最多一处，其余用浅灰面板；不铺整页红底，不用渐变、红绸和金色装饰。
const C = {
  paper: "#FFFFFF",
  zhu: "#B8262B",       // 朱红：标记、朱线、重点卡、关键数字
  zhuTint: "#FBECEC",   // 朱红浅底：核心解读条、计划表的重点行
  onZhu: "#FFFFFF",     // 红底上的标题和数字
  onZhuMuted: "#FBE3E4",// 红底上的说明文字
  panel: "#F4F5F7",     // 浅灰面板：非重点的卡片和问题格
  rule: "#DFE2E6",
  gray: "#C3C8CE",      // 图表里不是重点的柱、计划中的节点
  ink: "#1E2228",
  muted: "#5C636D",
};
const SANS = "Microsoft YaHei";
const NUM = "Arial";    // 数字、编号、年份、页码

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "vermilion-report", version: 1, cover: "seal" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.zhu, C.zhuTint, C.panel, C.gray, C.onZhuMuted],
    chart: [C.zhu, C.gray, C.ink],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SANS, NUM],
};

// <images>
const IMAGES = {
  cover: "conversation:/assets/REPLACE-cover.jpg",   // 封面：一张现场照片，两种封面写法共用；主体放在画面中部
  coverAspect: 1.5,
  photos: [
    { src: "conversation:/assets/REPLACE-photo-1.jpg", aspect: 1.5 },  // 现场页大图
    { src: "conversation:/assets/REPLACE-photo-2.jpg", aspect: 1.5 },
    { src: "conversation:/assets/REPLACE-photo-3.jpg", aspect: 1.5 },
  ],
};
// </images>

// <content>
const CONTENT = {
  report: "〈单位 · 年度工作汇报〉",  // 内页页眉右侧，16 字内
  org: "〈单位名称〉",  // 内页页脚左侧
  cover: {
    org: "〈单位名称〉",  // 20 字内
    title: "〈汇报主题：一句话说清这一年〉",  // 两行，每行 9 字内
    subtitle: "〈汇报类型与范围〉",  // 22 字内
    year: "〈2026〉",  // 年份或期次，4 个字符内
    yearNote: "〈年度汇报〉",  // 4 字内
    meta: [["汇报单位", "〈部门〉"], ["汇报人", "〈姓名〉"], ["日期", "〈2026 年 12 月〉"]],  // 每格 8 字内
  },
  coverPhoto: {
    kicker: "〈单位 · 年度工作汇报〉",  // 24 字内
    title: "〈汇报主题：一句话说清这一年〉",  // 一行，20 字内
    meta: "〈汇报人：姓名 · 职务　日期〉",  // 30 字内
  },
  numbers: {
    section: "〈一、主要成绩〉",  // 页眉章节名，10 字内
    title: "〈一句话：成绩怎么样〉",  // 一行，26 字内
    subtitle: "〈补一句：口径与期间〉",  // 36 字内
    items: [
      { label: "〈指标一〉", value: "〈35677〉", unit: "〈户〉", change: "〈▲ 比上年 +12.6%〉" },  // label 10 字内；value 6 个字符内；unit 3 字内；change 12 字内，一行
      { label: "〈指标二〉", value: "〈98.6〉", unit: "〈%〉", change: "〈▲ +1.2 个百分点〉" },
      { label: "〈指标三〉", value: "〈68〉", unit: "〈项〉", change: "〈▲ 比上年 +9 项〉" },
      { label: "〈指标四〉", value: "〈2.4〉", unit: "〈亿元〉", change: "〈▼ 比上年 -6.8%〉" },
    ],
    highlight: 0,  // 最重要的那个数（从 0 数），只有它是红底
    takeaway: "〈核心解读：这些数说明了什么，一句话〉",  // 40 字内
  },
  measures: {
    section: "〈二、重点工作〉",
    title: "〈一句话：今年主要做了哪几件事〉",  // 一行，26 字内
    subtitle: "〈补一句：这几件事围绕什么目标〉",  // 36 字内
    items: [
      { key: "〈关键词一〉", body: "〈做了什么、做到什么程度，带一个数〉" },  // key 6 字内；body 36 字内
      { key: "〈关键词二〉", body: "〈做了什么、做到什么程度，带一个数〉" },
      { key: "〈关键词三〉", body: "〈做了什么、做到什么程度，带一个数〉" },
      { key: "〈关键词四〉", body: "〈做了什么、做到什么程度，带一个数〉" },
      { key: "〈关键词五〉", body: "〈做了什么、做到什么程度，带一个数〉" },
    ],
    highlight: 2,  // 最重要的那一项（从 0 数）：卡片抬高、换红底
    takeaway: "〈一句话：这几件事的主线〉",  // 40 字内
  },
  issues: {
    section: "〈三、问题与措施〉",
    title: "〈一句话：主要问题和怎么改〉",  // 一行，26 字内
    subtitle: "〈补一句：问题从哪里看出来〉",  // 36 字内
    heads: ["存在问题", "改进措施"],
    rows: [
      { problem: "〈问题一〉", detail: "〈表现：带一个数或一个例子〉", measure: "〈措施一〉", how: "〈谁来做、怎么做、何时完成〉" },  // problem、measure 14 字内；detail、how 26 字内
      { problem: "〈问题二〉", detail: "〈表现：带一个数或一个例子〉", measure: "〈措施二〉", how: "〈谁来做、怎么做、何时完成〉" },
      { problem: "〈问题三〉", detail: "〈表现：带一个数或一个例子〉", measure: "〈措施三〉", how: "〈谁来做、怎么做、何时完成〉" },
    ],
  },
  timeline: {
    section: "〈四、推进情况〉",
    title: "〈一句话：进度到了哪一步〉",  // 一行，26 字内
    subtitle: "〈补一句：按什么节点推进〉",  // 36 字内
    nodes: [
      { date: "〈1 月〉", text: "〈节点事项〉", status: "done" },  // date 8 个字符内；text 两行内，每行约 8 字
      { date: "〈3 月〉", text: "〈节点事项〉", status: "done" },
      { date: "〈6 月〉", text: "〈节点事项〉", status: "done" },
      { date: "〈9 月〉", text: "〈节点事项〉", status: "current" },  // 只有一个 current：进度线画到这里
      { date: "〈11 月〉", text: "〈节点事项〉", status: "next" },
      { date: "〈次年 3 月〉", text: "〈节点事项〉", status: "next" },
    ],
    legend: "实心点为已完成，圆圈为进行中，空心点为计划",
  },
  photos: {
    section: "〈五、工作现场〉",
    title: "〈一句话：现场能看到的变化〉",  // 一行，26 字内
    subtitle: "〈补一句：拍的是哪里、什么时候〉",  // 36 字内
    captions: ["〈图注一：地点 · 事项〉", "〈图注二〉", "〈图注三〉"],  // 大图 30 字内，小图 18 字内
  },
  plan: {
    section: "〈六、下一步计划〉",
    title: "〈一句话：明年重点做什么〉",  // 一行，26 字内
    subtitle: "〈补一句：按什么排序〉",  // 36 字内
    heads: ["序号", "重点任务", "牵头部门", "完成时限", "目标"],
    rows: [
      ["01", "〈任务一〉", "〈部门〉", "〈时限〉", "〈可以验收的目标〉"],  // 任务 18 字内；部门 6 字内；时限 8 字内；目标 16 字内
      ["02", "〈任务二〉", "〈部门〉", "〈时限〉", "〈可以验收的目标〉"],
      ["03", "〈任务三〉", "〈部门〉", "〈时限〉", "〈可以验收的目标〉"],
      ["04", "〈任务四〉", "〈部门〉", "〈时限〉", "〈可以验收的目标〉"],
      ["05", "〈任务五〉", "〈部门〉", "〈时限〉", "〈可以验收的目标〉"],
    ],
    highlight: 0,  // 最要紧的那一行（从 0 数），浅红底
  },
};
// </content>

// ---------- 通用件 ----------

// 页眉：左边红色标记加章节名，右边汇报名称；下面一道朱线（前一段朱红，后面接灰细线）。所有内页同一位置。
function header(section) {
  return [
    createShape({ x: L, y: 0.27, w: 0.07, h: 0.26, fill: C.zhu }),
    createText({ content: section, x: L + 0.05, y: 0.24, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: CONTENT.report, role: "label", right: PW - R - 0.1, y: 0.25, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
    createShape({ x: L, y: 0.655, w: 1.0, h: 0.03, fill: C.zhu }),
    createShape({ x: L + 1.0, y: 0.666, w: CW - 1.0, h: 0.008, fill: C.rule }),
  ];
}

// 标题一句话，副题补一句；一行放不下就改短，不缩字号。
function titleBlock(title, subtitle) {
  const nodes = [createText({ content: title, x: L - 0.1, y: 0.82, w: CW + 0.2, fontSize: 21, fontWeight: "bold", fontFamily: SANS, color: C.ink })];
  if (subtitle) nodes.push(createText({ content: subtitle, x: L - 0.1, y: 1.28, w: CW + 0.2, fontSize: 12, fontFamily: SANS, color: C.muted }));
  return nodes;
}

// 页脚：左边单位，右边两位页码。
function footer(n) {
  return [
    createText({ content: CONTENT.org, role: "footnote", x: L - 0.1, y: 5.2, fontSize: 8, fontFamily: SANS, color: C.muted }),
    createText({ content: String(n).padStart(2, "0"), role: "page-number", right: PW - R - 0.1, y: 5.2, fontSize: 9, fontFamily: NUM, color: C.muted }),
  ];
}

// 大数字配小单位：数字 Arial 粗体，单位小一号写在同一行。
function figure(value, unit, size, color) {
  return [
    { text: value, style: { fontSize: size, fontFamily: NUM, bold: true, color: color } },
    { text: " " + unit, style: { fontSize: Math.round(size * 0.4), fontFamily: SANS, bold: true, color: color } },
  ];
}

// ======================================================================
// 第 1 页 · 封面写法「朱印封面」：右边一栏满高现场照片；左栏白底，左上一方朱红印块写年份，
// 下面单位、两行标题、汇报类型，再一道朱线，线下三格写汇报单位、汇报人和日期。
// ======================================================================
const COVER_COL = 5.5;   // 左栏右边缘：照片从 5.9 开始
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  createImage({ src: IMAGES.cover, x: 5.9, y: 0, w: PW - 5.9, h: PH, fitMode: "cover" }),
  // 印块：正方形，年份和期次居中；字都落在块内。
  createShape({ x: L, y: 0.6, w: 1.4, h: 1.4, fill: C.zhu }),
  createText({ content: CONTENT.cover.year, x: L, y: 0.82, w: 1.4, textAlign: "center", fontSize: 30, fontWeight: "bold", fontFamily: NUM, color: C.onZhu }),
  createText({ content: CONTENT.cover.yearNote, x: L, y: 1.45, w: 1.4, textAlign: "center", fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.onZhu, letterSpacing: 2 }),
  createText({ content: CONTENT.cover.org, x: L - 0.1, y: 2.22, w: COVER_COL - L + 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.zhu, letterSpacing: 2 }),
  createText({ content: CONTENT.cover.title, x: L - 0.1, y: 2.5, w: COVER_COL - L + 0.2, fontSize: 30, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.cover.subtitle, x: L - 0.1, y: 3.92, w: COVER_COL - L + 0.2, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createShape({ x: L, y: 4.42, w: 1.2, h: 0.05, fill: C.zhu }),
  createShape({ x: L + 1.2, y: 4.44, w: COVER_COL - L - 1.2, h: 0.01, fill: C.rule }),
);
CONTENT.cover.meta.forEach(function (cell, i) {
  const w = (COVER_COL - L) / 3;
  const x = L + i * w;
  cover.add(
    createText({ content: cell[0], role: "label", x: x - 0.1, y: 4.6, w: w - 0.1, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.muted }),
    createText({ content: cell[1], x: x - 0.1, y: 4.88, w: w - 0.1, fontSize: 12, fontFamily: SANS, color: C.ink }),
  );
});

// ======================================================================
// 第 2 页 · 封面写法「照片红带封面」：上面一张满宽现场照片，下面接一条朱红带写标题；
// 红带以下回到白底，写汇报人和日期。照片换成本稿真实的现场。
// ======================================================================
const coverPhoto = createSlide({ slideKey: "cover-photo", background: { color: C.paper } });
coverPhoto.add(
  createImage({ src: IMAGES.cover, x: 0, y: 0, w: PW, h: 3.5, fitMode: "cover" }),
  createShape({ x: 0, y: 3.5, w: PW, h: 1.25, fill: C.zhu }),
  createText({ content: CONTENT.coverPhoto.kicker, role: "label", x: L - 0.1, y: 3.64, w: CW + 0.2, fontSize: 10.5, fontFamily: SANS, color: C.onZhuMuted, letterSpacing: 1.5 }),
  createText({ content: CONTENT.coverPhoto.title, x: L - 0.1, y: 3.9, w: CW + 0.2, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.onZhu }),
  createText({ content: CONTENT.coverPhoto.meta, x: L - 0.1, y: 4.95, w: CW + 0.2, fontSize: 11, fontFamily: SANS, color: C.ink }),
);

// ======================================================================
// 第 3 页 · 成绩数字：一行数字卡，大数字配小单位，下面一句同比；最重要的那张卡红底，其余浅灰。
// 卡片下面一条浅红的“核心解读”。数字三到五个，不为凑满补指标。
// ======================================================================
const numbers = createSlide({ background: { color: C.paper } });
numbers.add(...header(CONTENT.numbers.section), ...titleBlock(CONTENT.numbers.title, CONTENT.numbers.subtitle));
const CARD_GAP = 0.2;
const CARD_W = (CW - CARD_GAP * (CONTENT.numbers.items.length - 1)) / CONTENT.numbers.items.length;
CONTENT.numbers.items.forEach(function (item, i) {
  const x = L + i * (CARD_W + CARD_GAP);
  const key = i === CONTENT.numbers.highlight;
  numbers.add(
    createShape({ role: "background", x: x, y: 1.85, w: CARD_W, h: 2.0, fill: key ? C.zhu : C.panel }),
    createText({ content: item.label, x: x + 0.1, y: 2.0, w: CARD_W - 0.2, fontSize: 10.5, fontFamily: SANS, color: key ? C.onZhuMuted : C.muted }),
    createText({ content: figure(item.value, item.unit, 34, key ? C.onZhu : C.zhu), x: x + 0.1, y: 2.38, w: CARD_W - 0.2 }),
    createText({ content: item.change, x: x + 0.1, y: 3.25, w: CARD_W - 0.2, fontSize: 10.5, fontFamily: SANS, color: key ? C.onZhu : C.ink }),
  );
});
numbers.add(
  createShape({ role: "background", x: L, y: 4.2, w: CW, h: 0.62, fill: C.zhuTint }),
  createText({ content: "核心解读", x: L + 0.1, y: 4.33, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.zhu }),
  createShape({ x: L + 1.2, y: 4.36, w: 0.012, h: 0.3, fill: C.zhu }),
  createText({ content: CONTENT.numbers.takeaway, x: L + 1.3, y: 4.33, w: CW - 1.45, fontSize: 12, fontFamily: SANS, color: C.ink }),
  ...footer(3),
);

// ======================================================================
// 第 4 页 · 重点工作：几项工作并排，每项一个编号、一个关键词、一段说明；
// 最重要的那一项卡片抬高、换红底。底部一句主线，前面一道朱红短竖线。
// ======================================================================
const measures = createSlide({ background: { color: C.paper } });
measures.add(...header(CONTENT.measures.section), ...titleBlock(CONTENT.measures.title, CONTENT.measures.subtitle));
const COL_GAP = 0.16;
const COL_W = (CW - COL_GAP * (CONTENT.measures.items.length - 1)) / CONTENT.measures.items.length;
CONTENT.measures.items.forEach(function (item, i) {
  const x = L + i * (COL_W + COL_GAP);
  const key = i === CONTENT.measures.highlight;
  const y = key ? 1.75 : 2.0;   // 重点卡抬高 0.25in，底边对齐
  measures.add(
    createShape({ role: "background", x: x, y: y, w: COL_W, h: 4.55 - y, fill: key ? C.zhu : C.panel }),
    createText({ content: String(i + 1).padStart(2, "0"), x: x + 0.08, y: y + 0.12, fontSize: 21, fontWeight: "bold", fontFamily: NUM, color: key ? C.onZhu : C.zhu }),
    createText({ content: item.key, x: x + 0.08, y: y + 0.64, w: COL_W - 0.16, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: key ? C.onZhu : C.ink }),
    createShape({ x: x + 0.18, y: y + 1.05, w: 0.3, h: 0.03, fill: key ? C.onZhu : C.zhu }),
    createText({ content: item.body, x: x + 0.08, y: y + 1.18, w: COL_W - 0.16, fontSize: 10.5, fontFamily: SANS, color: key ? C.onZhuMuted : C.muted, lineHeight: 1.4 }),
  );
});
measures.add(
  createShape({ x: L, y: 4.74, w: 0.06, h: 0.3, fill: C.zhu }),
  createText({ content: CONTENT.measures.takeaway, x: L + 0.12, y: 4.72, w: CW - 0.1, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  ...footer(4),
);

// ======================================================================
// 第 5 页 · 问题与措施：左边问题（浅灰格），中间朱红箭头，右边对应的措施（朱红竖线开头）。
// 一个问题对一条措施，行数按内容来，两到四行。
// ======================================================================
const ISSUE = { problemW: 3.6, arrowX: L + 3.78, measureX: L + 4.3 };
const issues = createSlide({ background: { color: C.paper } });
issues.add(...header(CONTENT.issues.section), ...titleBlock(CONTENT.issues.title, CONTENT.issues.subtitle));
issues.add(
  createText({ content: CONTENT.issues.heads[0], role: "label", x: L - 0.1, y: 1.72, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.issues.heads[1], role: "label", x: ISSUE.measureX - 0.1, y: 1.72, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.zhu }),
);
CONTENT.issues.rows.forEach(function (row, i) {
  const y = 2.04 + i * 0.94;
  issues.add(
    createShape({ role: "background", x: L, y: y, w: ISSUE.problemW, h: 0.8, fill: C.panel }),
    createText({ content: row.problem, x: L + 0.05, y: y + 0.08, w: ISSUE.problemW - 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: row.detail, x: L + 0.05, y: y + 0.42, w: ISSUE.problemW - 0.2, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
    createShape({
      x: ISSUE.arrowX, y: y + 0.28, w: 0.34, h: 0.24, fill: C.zhu,
      geometry: { type: "polygon", points: [{ x: 0, y: 0.3 }, { x: 0.55, y: 0.3 }, { x: 0.55, y: 0 }, { x: 1, y: 0.5 }, { x: 0.55, y: 1 }, { x: 0.55, y: 0.7 }, { x: 0, y: 0.7 }] },
    }),
    createShape({ x: ISSUE.measureX, y: y, w: 0.05, h: 0.8, fill: C.zhu }),
    createText({ content: row.measure, x: ISSUE.measureX + 0.1, y: y + 0.08, w: R - ISSUE.measureX - 0.05, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: row.how, x: ISSUE.measureX + 0.1, y: y + 0.42, w: R - ISSUE.measureX - 0.05, fontSize: 10.5, fontFamily: SANS, color: C.ink }),
  );
});
issues.add(...footer(5));

// ======================================================================
// 第 6 页 · 推进情况：一条时间轴，已完成的一段画成朱红，灰色是还没走到的；
// 节点上下交替写日期和事项，进行中的节点是一个大圆圈。
// ======================================================================
const AXIS_Y = 3.0;
const nodes = CONTENT.timeline.nodes;
const STEP = (CW - 0.9) / (nodes.length - 1);
function nodeX(i) { return L + 0.45 + i * STEP; }
const currentIndex = nodes.findIndex(function (node) { return node.status === "current"; });
const timeline = createSlide({ background: { color: C.paper } });
timeline.add(...header(CONTENT.timeline.section), ...titleBlock(CONTENT.timeline.title, CONTENT.timeline.subtitle));
timeline.add(
  createShape({ x: L, y: AXIS_Y - 0.01, w: CW, h: 0.02, fill: C.rule }),
  createShape({ x: L, y: AXIS_Y - 0.02, w: nodeX(currentIndex) - L, h: 0.04, fill: C.zhu }),
);
nodes.forEach(function (node, i) {
  const cx = nodeX(i);
  const up = i % 2 === 0;
  const d = node.status === "current" ? 0.3 : 0.17;
  const fill = node.status === "next" ? C.paper : (node.status === "current" ? C.paper : C.zhu);
  const border = node.status === "next" ? { color: C.gray, width: 1.5 } : (node.status === "current" ? { color: C.zhu, width: 3 } : undefined);
  timeline.add(createShape({ x: cx - d / 2, y: AXIS_Y - d / 2, w: d, h: d, geometry: "ellipse", fill: fill, border: border }));
  const dateY = up ? 1.78 : 3.36;
  const textY = up ? 2.08 : 3.66;
  const tickY = up ? 2.68 : 3.16;
  const strong = node.status === "current";
  timeline.add(
    createShape({ x: cx - 0.005, y: tickY, w: 0.01, h: 0.16, fill: C.rule }),
    createText({ content: node.date, x: cx - 0.8, y: dateY, w: 1.6, textAlign: "center", fontSize: 12, fontWeight: "bold", fontFamily: NUM, color: node.status === "next" ? C.muted : C.zhu }),
    createText({ content: node.text, x: cx - 0.8, y: textY, w: 1.6, textAlign: "center", fontSize: 10.5, fontWeight: strong ? "bold" : "normal", fontFamily: SANS, color: C.ink, lineHeight: 1.3 }),
  );
});
timeline.add(
  createText({ content: CONTENT.timeline.legend, role: "caption", x: L - 0.1, y: 4.75, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
  ...footer(6),
);

// ======================================================================
// 第 7 页 · 工作现场：一张大图配两张小图，每张图下面一行图注，编号朱红。
// 照片要能看出现场和变化；没有对应照片就不用这一页。
// ======================================================================
const BIG = { x: L, y: 1.72, w: 5.3, h: 3.05 };
const SMALL_X = L + 5.45;
const SMALL = [{ y: 1.72, h: 1.3 }, { y: 3.47, h: 1.3 }];
function caption(n, text, x, y, w) {
  return createText({
    content: [
      { text: String(n).padStart(2, "0") + "  ", style: { fontFamily: NUM, bold: true, color: C.zhu } },
      { text: text, style: { color: C.muted } },
    ],
    role: "caption", x: x - 0.1, y: y, w: w + 0.2, fontSize: 10, fontFamily: SANS,
  });
}
const photos = createSlide({ background: { color: C.paper } });
photos.add(...header(CONTENT.photos.section), ...titleBlock(CONTENT.photos.title, CONTENT.photos.subtitle));
photos.add(
  createImage({ src: IMAGES.photos[0].src, x: BIG.x, y: BIG.y, w: BIG.w, h: BIG.h, fitMode: "cover" }),
  caption(1, CONTENT.photos.captions[0], BIG.x, BIG.y + BIG.h + 0.04, BIG.w),
);
SMALL.forEach(function (box, i) {
  photos.add(
    createImage({ src: IMAGES.photos[i + 1].src, x: SMALL_X, y: box.y, w: R - SMALL_X, h: box.h, fitMode: "cover" }),
    caption(i + 2, CONTENT.photos.captions[i + 1], SMALL_X, box.y + box.h + 0.04, R - SMALL_X),
  );
});
photos.add(...footer(7));

// ======================================================================
// 第 8 页 · 下一步计划：原生表格，表头朱红底白字；最要紧的那一行浅红底，序号朱红。
// ======================================================================
const plan = createSlide({ background: { color: C.paper } });
plan.add(...header(CONTENT.plan.section), ...titleBlock(CONTENT.plan.title, CONTENT.plan.subtitle));
plan.add(createTable({
  x: L, y: 1.75, width: CW,
  headers: CONTENT.plan.heads.map(function (text) {
    return { text: text, fill: C.zhu, style: { fontSize: 11, fontFamily: SANS, bold: true, color: C.onZhu } };
  }),
  rows: CONTENT.plan.rows.map(function (row, i) {
    const key = i === CONTENT.plan.highlight;
    return row.map(function (text, j) {
      return {
        text: text,
        fill: key ? C.zhuTint : C.paper,
        style: { fontSize: 10.5, fontFamily: j === 0 ? NUM : SANS, bold: j === 0 || (key && j === 1), color: j === 0 ? C.zhu : C.ink },
      };
    });
  }),
  border: { color: C.rule, width: 0.75 },
  columnWidths: [0.6, 2.95, 1.4, 1.35, 2.5],
  cellPadding: { x: 0.12, y: 0.12 },
}));
plan.add(...footer(8));

compose({
  title: "灵感 · 朱线汇报",
  slides: [cover, coverPhoto, numbers, measures, issues, timeline, photos, plan],
  theme: {
    colors: { accent1: C.zhu, accent2: C.ink, accent3: C.gray, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.zhu, C.gray, C.ink] },
    reading: "read",
    direction,
  },
});
