// 灵感「博物标本册」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 aspect 改成真实原图的宽高比（像素宽 / 高）。坐标照用，只改参数。

const PW = 10;
const PH = 5.625;
const L = 0.95;         // 内页左边距放宽：页边竖排章节名
const R = 9.4;
const CW = R - L;

// ---------- 视觉系统 ----------
// 白纸、黑字、一种靛蓝，像标本馆盖章和编号用的蓝墨水。靛蓝只用在编号、章节名、标注点和强调的那一步；
// 版面靠标本签（细框小卡）、胶带、引线标注和竖排字撑起来，不铺色块。
const C = {
  paper: "#FFFFFF",
  ink: "#1D1F22",
  muted: "#5D6167",
  rule: "#D5D7DA",
  indigo: "#2E4C7D",    // 编号、章节名、标注点、强调的那一步
  tape: "#EFEFEF",      // 胶带：半透明浅灰，压在照片角上
};
const TITLE = "SimSun";           // 竖排大标题
const SANS = "Microsoft YaHei";   // 内页标题、正文、标签
const LATIN = "Georgia";          // 学名（斜体）、编号、日期

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "specimen-book", version: 1, cover: "label" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.indigo, C.rule, C.tape],
    chart: [C.indigo, C.muted, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [TITLE, SANS, LATIN],
};

// <images>
// 标本、实物或野外照片；能找到压制标本、白底标本照时优先用。
const IMAGES = {
  cover: { src: "conversation:/assets/REPLACE-cover.jpg", aspect: 0.9 },   // 两种封面共用：一件标本或一张近景
  plate: [
    { src: "conversation:/assets/REPLACE-plate-1.jpg", aspect: 0.8 },
    { src: "conversation:/assets/REPLACE-plate-2.jpg", aspect: 0.8 },
    { src: "conversation:/assets/REPLACE-plate-3.jpg", aspect: 0.8 },
    { src: "conversation:/assets/REPLACE-plate-4.jpg", aspect: 0.8 },
  ],
  anatomy: { src: "conversation:/assets/REPLACE-anatomy.jpg", aspect: 1.5 },  // 图解：结构看得清的一张
  compare: [
    { src: "conversation:/assets/REPLACE-compare-a.jpg", aspect: 0.85 },
    { src: "conversation:/assets/REPLACE-compare-b.jpg", aspect: 0.85 },
  ],
};
// </images>

// <content>
const CONTENT = {
  book: "〈册名〉",  // 页脚左侧，16 字内
  cover: {
    title: "〈四字题〉",  // 竖排，4–6 字
    kicker: "〈课程 · 第几课〉",  // 16 字内
    subtitle: "〈一句话：这一课看什么〉",  // 三行内，每行 9 字
    intro: "〈导语：从哪里看起〉",  // 70 字内
    route: "〈观察 → 图解 → 对比 → 记录〉",  // 20 字内
    label: [["名称", "〈标本名〉"], ["采集", "〈地点 · 日期〉"], ["编号", "〈No. 001〉"]],  // 值 14 字内
  },
  coverDiagram: {
    kicker: "〈课程 · 第几课〉",
    title: "〈标题〉",  // 一行，6 字内
    subtitle: "〈一句话：这一课看什么〉",  // 两行内，每行 13 字
    marks: [
      { name: "〈部位一〉", u: 0.42, v: 0.48 },  // u、v 是标注点在照片框里的位置（0–1，左上为 0）；name 6 字内
      { name: "〈部位二〉", u: 0.3, v: 0.64 },  // v 取 0.45–0.85（左栏副题以下的空当），彼此至少差 0.11（约 0.6in）
      { name: "〈部位三〉", u: 0.5, v: 0.8 },
    ],
    caption: "〈封面图：标本名 · 来源与许可〉",  // 24 字内
  },
  plate: {
    chapter: "〈第一章〉",  // 页边竖排，6 字内
    title: "〈标题：这一版看几件标本〉",  // 一行，24 字内
    subtitle: "〈副题：按什么排〉",  // 一行，40 字内
    items: [
      { no: "No. 01", name: "〈中文名〉", latin: "〈Latin name〉", note: "〈一句特征〉" },  // name 6 字内；latin 22 个字符内；note 两行内，每行约 10 字
      { no: "No. 02", name: "〈中文名〉", latin: "〈Latin name〉", note: "〈一句特征〉" },
      { no: "No. 03", name: "〈中文名〉", latin: "〈Latin name〉", note: "〈一句特征〉" },
      { no: "No. 04", name: "〈中文名〉", latin: "〈Latin name〉", note: "〈一句特征〉" },
    ],
  },
  anatomy: {
    chapter: "〈第二章〉",
    title: "〈标题：一件标本的结构〉",
    subtitle: "〈副题：看哪几处〉",
    marks: [
      { name: "〈部位一〉", note: "〈它是什么、做什么〉", u: 0.5, v: 0.18 },  // u、v 是标注点在照片框里的位置（0–1）；纵向至少差 0.18；name 6 字内；note 两行内，每行约 16 字
      { name: "〈部位二〉", note: "〈它是什么、做什么〉", u: 0.62, v: 0.4 },
      { name: "〈部位三〉", note: "〈它是什么、做什么〉", u: 0.35, v: 0.62 },
      { name: "〈部位四〉", note: "〈它是什么、做什么〉", u: 0.55, v: 0.85 },
    ],
    caption: "〈图注：标本名 · 来源与许可〉",  // 30 字内
  },
  compare: {
    chapter: "〈第三章〉",
    title: "〈标题：两件标本差在哪〉",
    subtitle: "〈副题：比较的条件〉",
    a: { name: "〈甲〉", latin: "〈Latin name〉" },
    b: { name: "〈乙〉", latin: "〈Latin name〉" },
    rows: [["〈甲的表现〉", "〈特征〉", "〈乙的表现〉"], ["〈甲〉", "〈特征〉", "〈乙〉"], ["〈甲〉", "〈特征〉", "〈乙〉"], ["〈甲〉", "〈特征〉", "〈乙〉"]],  // 表现 8 字内；特征 4 字内
  },
  stages: {
    chapter: "〈第四章〉",
    title: "〈标题：一年里的几个阶段〉",
    subtitle: "〈副题：观察的地点与年份〉",
    items: [
      { name: "〈阶段一〉", when: "〈Mar.–Apr.〉", note: "〈这一阶段看到什么〉" },  // name 6 字内；when 12 个字符内；note 40 字内
      { name: "〈阶段二〉", when: "〈May–Jun.〉", note: "〈这一阶段看到什么〉" },
      { name: "〈阶段三〉", when: "〈Jul.–Sep.〉", note: "〈这一阶段看到什么〉" },
      { name: "〈阶段四〉", when: "〈Oct.–Nov.〉", note: "〈这一阶段看到什么〉" },
    ],
    highlight: 3,  // 要强调的那一步（从 0 数），靛蓝实心
  },
  log: {
    chapter: "〈第五章〉",
    title: "〈标题：观察记录〉",
    subtitle: "〈副题：谁、在哪、记了多久〉",
    heads: ["日期", "地点", "对象", "看到了什么", "数量"],
    rows: [
      ["〈03-12〉", "〈地点〉", "〈对象〉", "〈一句观察〉", "〈12〉"],  // 日期 8 个字符内；地点、对象 6 字内；观察 22 字内；数量只写数
      ["〈04-02〉", "〈地点〉", "〈对象〉", "〈一句观察〉", "〈8〉"],
      ["〈05-20〉", "〈地点〉", "〈对象〉", "〈一句观察〉", "〈30〉"],
      ["〈09-15〉", "〈地点〉", "〈对象〉", "〈一句观察〉", "〈5〉"],
      ["〈11-03〉", "〈地点〉", "〈对象〉", "〈一句观察〉", "〈21〉"],
    ],
    note: "〈注：记录方法〉",
  },
  index: {
    chapter: "〈附录〉",
    title: "〈标本索引〉",
    subtitle: "〈副题：本册收了几件标本〉",
    cards: [
      { no: "No. 01", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },  // name 6 字内；latin 22 个字符内；where 16 字内
      { no: "No. 02", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },
      { no: "No. 03", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },
      { no: "No. 04", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },
      { no: "No. 05", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },
      { no: "No. 06", name: "〈中文名〉", latin: "〈Latin name〉", where: "〈采集地 · 日期〉" },
    ],
  },
};
// </content>

// ---------- 通用件 ----------

// 内页页眉：左边页边一列靛蓝竖排章节名；标题和副题从 L 开始。
function heading(chapter, title, subtitle) {
  return [
    createText({ content: chapter, role: "label", x: 0.3, y: 0.55, fontSize: 12, fontFamily: SANS, color: C.indigo, letterSpacing: 4, writingMode: "vertical-rl" }),
    createShape({ x: 0.72, y: 0.6, w: 0.01, h: 4.4, fill: C.rule }),
    createText({ content: title, x: L - 0.1, y: 0.5, w: CW + 0.2, fontSize: 22, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: subtitle, x: L - 0.1, y: 0.98, w: CW + 0.2, fontSize: 12, fontFamily: SANS, color: C.muted }),
  ];
}

function footer(n) {
  return [
    createText({ content: CONTENT.book, role: "footnote", x: L - 0.1, y: 5.2, fontSize: 8.5, fontFamily: SANS, color: C.muted }),
    createText({ content: String(n).padStart(2, "0"), role: "page-number", right: PW - R - 0.1, y: 5.2, fontSize: 9, fontFamily: LATIN, color: C.muted }),
  ];
}

// 胶带：一条半透明浅灰的短条，斜压在照片角上。只做装饰。
function tape(cx, cy, angle) {
  return createShape({ role: "decoration", x: cx - 0.42, y: cy - 0.12, w: 0.84, h: 0.24, fill: C.tape, opacity: 0.88, rotate: angle });
}

// 标本签：细框白卡，每行一个字段，标签小、值大。
function specimenLabel(rows, x, y, w) {
  return [
    createShape({ x: x, y: y, w: w, h: 0.22 + rows.length * 0.32, fill: C.paper, border: { color: C.ink, width: 0.75 } }),
    ...rows.map(function (row, i) {
      return createText({
        content: [
          { text: row[0] + "　", style: { fontSize: 9.5, color: C.muted } },
          { text: row[1], style: { fontSize: 11, color: C.ink } },
        ],
        x: x + 0.05, y: y + 0.1 + i * 0.32, w: w - 0.15, fontSize: 11, fontFamily: SANS,
      });
    }),
  ];
}

// 照片框里的相对位置（0–1）换算成页面坐标；fitMode "cover" 会裁切，标注点按渲染出来的画面调。
function boxPoint(box, u, v) {
  return { x: box.x + u * box.w, y: box.y + v * box.h };
}

// 引线标注：照片上一个靛蓝小点，一条细线水平引到文字边上。
function leader(point, toX) {
  const left = Math.min(point.x, toX);
  return [
    createShape({ x: left, y: point.y - 0.005, w: Math.abs(toX - point.x), h: 0.01, fill: C.ink }),
    createShape({ x: point.x - 0.07, y: point.y - 0.07, w: 0.14, h: 0.14, geometry: "ellipse", fill: C.indigo, border: { color: C.paper, width: 1.5 } }),
  ];
}

function picture(image, box) {
  return createImage({ src: image.src, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover" });
}

// ======================================================================
// 第 1 页 · 封面写法「标本签封面」：左边竖排宋体大标题和一条竖线，竖线右边课名、副题、导语；
// 右边一张标本照片，两角压着胶带，照片下方贴一张标本签，和照片右边对齐。
// ======================================================================
const SHEET = { x: 5.3, y: 0.55, w: 3.6, h: 3.3 };
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  createText({ content: CONTENT.cover.title, x: 0.5, y: 0.55, fontSize: 48, fontFamily: TITLE, color: C.ink, letterSpacing: 8, writingMode: "vertical-rl" }),
  createShape({ x: 1.62, y: 0.6, w: 0.01, h: 4.45, fill: C.ink }),
  createText({ content: CONTENT.cover.kicker, role: "label", x: 1.75, y: 0.58, w: 3.2, fontSize: 11, fontFamily: SANS, color: C.indigo }),
  createText({ content: CONTENT.cover.subtitle, x: 1.75, y: 0.95, w: 3.2, fontSize: 16, fontFamily: SANS, color: C.ink, lineHeight: 1.35 }),
  createText({ content: CONTENT.cover.intro, x: 1.75, y: 2.4, w: 3.2, fontSize: 11, fontFamily: SANS, color: C.muted, lineHeight: 1.5 }),
  createText({ content: CONTENT.cover.route, x: 1.75, y: 4.7, w: 3.2, fontSize: 10.5, fontFamily: SANS, color: C.indigo }),
  picture(IMAGES.cover, SHEET),
  tape(SHEET.x + 0.25, SHEET.y + 0.05, -32),
  tape(SHEET.x + SHEET.w - 0.25, SHEET.y + 0.05, 32),
  ...specimenLabel(CONTENT.cover.label, SHEET.x + SHEET.w - 2.9, SHEET.y + SHEET.h + 0.12, 2.9),
);

// ======================================================================
// 第 2 页 · 封面写法「引线图解封面」：右边一张满高照片；照片上几个靛蓝标注点，细线水平引到
// 左边白底上的部位名；左上课名、标题、副题，左下一行图注。
// ======================================================================
const DIAGRAM = { x: 4.3, y: 0, w: PW - 4.3, h: PH };
const coverDiagram = createSlide({ slideKey: "cover-diagram", background: { color: C.paper } });
coverDiagram.add(
  picture(IMAGES.cover, DIAGRAM),
  createText({ content: CONTENT.coverDiagram.kicker, role: "label", x: 0.5, y: 0.55, w: 3.4, fontSize: 11, fontFamily: SANS, color: C.indigo }),
  createText({ content: CONTENT.coverDiagram.title, x: 0.5, y: 0.85, w: 3.6, fontSize: 40, fontFamily: TITLE, color: C.ink }),
  createText({ content: CONTENT.coverDiagram.subtitle, x: 0.5, y: 1.6, w: 3.4, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
);
CONTENT.coverDiagram.marks.forEach(function (mark) {
  const p = boxPoint(DIAGRAM, mark.u, mark.v);
  coverDiagram.add(
    ...leader(p, 3.95),
    createText({ content: mark.name, right: PW - 3.88, y: p.y - 0.17, fontSize: 11, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  );
});
coverDiagram.add(createText({ content: CONTENT.coverDiagram.caption, role: "caption", x: 0.5, y: 5.05, w: 3.6, fontSize: 9.5, fontFamily: SANS, color: C.muted }));

// ======================================================================
// 第 3 页 · 标本图版：几件标本并排，每件一张照片（顶上压一条胶带）、靛蓝编号、中文名、斜体学名和一句特征。
// ======================================================================
const plate = createSlide({ background: { color: C.paper } });
plate.add(...heading(CONTENT.plate.chapter, CONTENT.plate.title, CONTENT.plate.subtitle));
const PLATE_GAP = 0.25;
const PLATE_W = (CW - PLATE_GAP * (CONTENT.plate.items.length - 1)) / CONTENT.plate.items.length;
CONTENT.plate.items.forEach(function (item, i) {
  const box = { x: L + i * (PLATE_W + PLATE_GAP), y: 1.55, w: PLATE_W, h: 2.3 };
  plate.add(
    picture(IMAGES.plate[i], box),
    tape(box.x + box.w / 2, box.y + 0.02, i % 2 === 0 ? -4 : 5),
    createText({ content: item.no, x: box.x - 0.1, y: 3.95, fontSize: 10.5, fontStyle: "italic", fontFamily: LATIN, color: C.indigo }),
    createText({ content: item.name, x: box.x - 0.1, y: 4.18, w: box.w + 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item.latin, x: box.x - 0.1, y: 4.45, w: box.w + 0.2, fontSize: 10.5, fontStyle: "italic", fontFamily: LATIN, color: C.muted }),
    createText({ content: item.note, x: box.x - 0.1, y: 4.7, w: box.w + 0.2, fontSize: 10.5, fontFamily: SANS, color: C.ink }),
  );
});
plate.add(...footer(3));

// ======================================================================
// 第 4 页 · 图解：左边一张结构看得清的照片，几个标注点用细线水平引到右栏，右栏写部位名和一句说明。
// 标注点从上到下排，引线不交叉。
// ======================================================================
const ANATOMY = { x: L, y: 1.5, w: 5.0, h: 3.45 };
const anatomy = createSlide({ background: { color: C.paper } });
anatomy.add(...heading(CONTENT.anatomy.chapter, CONTENT.anatomy.title, CONTENT.anatomy.subtitle));
anatomy.add(
  picture(IMAGES.anatomy, ANATOMY),
  createText({ content: CONTENT.anatomy.caption, role: "caption", x: ANATOMY.x - 0.1, y: ANATOMY.y + ANATOMY.h + 0.04, w: ANATOMY.w + 0.2, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
);
CONTENT.anatomy.marks.forEach(function (mark) {
  const p = boxPoint(ANATOMY, mark.u, mark.v);
  anatomy.add(
    ...leader(p, 6.3),
    createText({ content: mark.name, x: 6.35, y: p.y - 0.17, w: R - 6.25, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: mark.note, x: 6.35, y: p.y + 0.12, w: R - 6.25, fontSize: 10.5, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  );
});
anatomy.add(...footer(4));

// ======================================================================
// 第 5 页 · 对比：两件标本左右并排、同样大小，名称和学名写在图上方；中间一张三列表，
// 左列甲、中列特征、右列乙，同一行对齐。
// ======================================================================
const COMPARE_W = 2.5;
const compareBoxes = [
  { x: L, y: 1.95, w: COMPARE_W, h: 3.0 },
  { x: R - COMPARE_W, y: 1.95, w: COMPARE_W, h: 3.0 },
];
const compare = createSlide({ background: { color: C.paper } });
compare.add(...heading(CONTENT.compare.chapter, CONTENT.compare.title, CONTENT.compare.subtitle));
[CONTENT.compare.a, CONTENT.compare.b].forEach(function (side, i) {
  const box = compareBoxes[i];
  compare.add(
    createText({
      content: [
        { text: side.name + "  ", style: { fontSize: 12, bold: true, color: C.ink } },
        { text: side.latin, style: { fontSize: 10.5, fontFamily: LATIN, italic: true, color: C.muted } },
      ],
      x: box.x - 0.1, y: 1.52, w: box.w + 0.2, fontSize: 12, fontFamily: SANS,
    }),
    picture(IMAGES.compare[i], box),
  );
});
const MIDDLE = { x: L + COMPARE_W + 0.3, w: CW - 2 * COMPARE_W - 0.6 };
compare.add(createTable({
  x: MIDDLE.x, y: 1.95, width: MIDDLE.w,
  rows: CONTENT.compare.rows.map(function (row) {
    return [
      { text: row[0], style: { fontSize: 10.5, fontFamily: SANS, color: C.ink, align: "right" } },
      { text: row[1], style: { fontSize: 10.5, fontFamily: SANS, bold: true, color: C.indigo, align: "center" } },
      { text: row[2], style: { fontSize: 10.5, fontFamily: SANS, color: C.ink, align: "left" } },
    ];
  }),
  border: { color: C.rule, width: 0.5 },
  columnWidths: [1.25, 0.8, 1.25],
  cellPadding: { x: 0.1, y: 0.16 },
}));
compare.add(...footer(5));

// ======================================================================
// 第 6 页 · 生长阶段：几个圆圈连成一条线，圈里是序号；圈下写阶段名、斜体时间和一句观察。
// 要强调的那一步是靛蓝实心圆。
// ======================================================================
const stages = createSlide({ background: { color: C.paper } });
stages.add(...heading(CONTENT.stages.chapter, CONTENT.stages.title, CONTENT.stages.subtitle));
const STAGE_N = CONTENT.stages.items.length;
const STAGE_W = (CW - 0.3 * (STAGE_N - 1)) / STAGE_N;
const STAGE_Y = 2.0;
// 连线分段画在相邻两个圆圈之间，不从圈里的序号底下穿过。
for (let i = 0; i < STAGE_N - 1; i++) {
  const from = L + i * (STAGE_W + 0.3) + STAGE_W / 2 + 0.25;
  stages.add(createShape({ x: from, y: STAGE_Y + 0.25 - 0.006, w: STAGE_W + 0.3 - 0.5, h: 0.012, fill: C.indigo }));
}
CONTENT.stages.items.forEach(function (item, i) {
  const x = L + i * (STAGE_W + 0.3);
  const key = i === CONTENT.stages.highlight;
  stages.add(
    createShape({
      x: x + STAGE_W / 2 - 0.25, y: STAGE_Y, w: 0.5, h: 0.5, geometry: "ellipse",
      fill: key ? C.indigo : C.paper, border: { color: C.indigo, width: 1.5 },
      content: [{ text: String(i + 1), style: { fontSize: 12, fontFamily: LATIN, bold: true, color: key ? C.paper : C.indigo, align: "center", valign: "middle" } }],
    }),
    createText({ content: item.name, x: x - 0.1, y: 2.75, w: STAGE_W + 0.2, textAlign: "center", fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: key ? C.indigo : C.ink }),
    createText({ content: item.when, x: x - 0.1, y: 3.05, w: STAGE_W + 0.2, textAlign: "center", fontSize: 10.5, fontStyle: "italic", fontFamily: LATIN, color: C.muted }),
    createText({ content: item.note, x: x - 0.1, y: 3.4, w: STAGE_W + 0.2, textAlign: "center", fontSize: 10.5, fontFamily: SANS, color: C.ink, lineHeight: 1.45 }),
  );
});
stages.add(...footer(6));

// ======================================================================
// 第 7 页 · 观察记录：原生表格，表头靛蓝字、下面一道黑线，正文不加底色；日期和数量用 Georgia。
// ======================================================================
const log = createSlide({ background: { color: C.paper } });
log.add(...heading(CONTENT.log.chapter, CONTENT.log.title, CONTENT.log.subtitle));
const LOG_LAST = CONTENT.log.heads.length - 1;
log.add(createTable({
  x: L, y: 1.55, width: CW,
  headers: CONTENT.log.heads.map(function (text, j) {
    return { text: text, fill: C.paper, style: { fontSize: 10.5, fontFamily: SANS, bold: true, color: C.indigo, align: j === LOG_LAST ? "right" : "left" } };
  }),
  rows: CONTENT.log.rows.map(function (row) {
    return row.map(function (text, j) {
      const numeric = j === 0 || j === LOG_LAST;
      return { text: text, fill: C.paper, style: { fontSize: 10.5, fontFamily: numeric ? LATIN : SANS, color: C.ink, align: j === LOG_LAST ? "right" : "left" } };
    });
  }),
  border: { color: C.rule, width: 0.5 },
  columnWidths: [1.0, 1.3, 1.3, 3.85, 1.0],
  cellPadding: { x: 0.12, y: 0.12 },
}));
log.add(createText({ content: CONTENT.log.note, role: "source", x: L - 0.1, y: 4.7, w: CW + 0.2, fontSize: 9, fontFamily: SANS, color: C.muted }));
log.add(...footer(7));

// ======================================================================
// 第 8 页 · 标本索引：三列两行标本签式小卡，每张写编号、中文名、斜体学名、采集地与日期。
// ======================================================================
const index = createSlide({ background: { color: C.paper } });
index.add(...heading(CONTENT.index.chapter, CONTENT.index.title, CONTENT.index.subtitle));
const CARD_W = (CW - 0.25 * 2) / 3;
CONTENT.index.cards.forEach(function (card, i) {
  const x = L + (i % 3) * (CARD_W + 0.25);
  const y = 1.55 + Math.floor(i / 3) * 1.72;
  index.add(
    createShape({ x: x, y: y, w: CARD_W, h: 1.5, fill: C.paper, border: { color: C.ink, width: 0.75 } }),
    createText({ content: card.no, x: x + 0.08, y: y + 0.1, fontSize: 10.5, fontStyle: "italic", fontFamily: LATIN, color: C.indigo }),
    createText({ content: card.name, x: x + 0.08, y: y + 0.38, w: CARD_W - 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: card.latin, x: x + 0.08, y: y + 0.66, w: CARD_W - 0.2, fontSize: 10.5, fontStyle: "italic", fontFamily: LATIN, color: C.muted }),
    createShape({ x: x + 0.18, y: y + 1.0, w: CARD_W - 0.36, h: 0.01, fill: C.rule }),
    createText({ content: card.where, x: x + 0.08, y: y + 1.07, w: CARD_W - 0.2, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
  );
});
index.add(...footer(8));

compose({
  title: "灵感 · 博物标本册",
  slides: [cover, coverDiagram, plate, anatomy, compare, stages, log, index],
  theme: {
    colors: { accent1: C.indigo, accent2: C.ink, accent3: C.muted, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.indigo, C.muted, C.rule] },
    reading: "read",
    direction,
  },
});
