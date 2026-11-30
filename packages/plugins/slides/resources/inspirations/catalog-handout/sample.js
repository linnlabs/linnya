// 灵感「图录讲义」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 aspect 改成真实原图的宽高比（像素宽 / 高）。坐标照用，只改参数。

const PW = 10;
const PH = 5.625;
const L = 0.6;
const R = 9.4;
const CW = R - L;

// ---------- 栅格 ----------
// 横向 12 栏，栏间距 0.2in；图片、正文、图注的左右边线都落在栏线上。
const COL = (CW - 11 * 0.2) / 12;
function grid(start, span) {
  return { x: L + start * (COL + 0.2), w: span * COL + (span - 1) * 0.2 };
}

// ---------- 视觉系统 ----------
// 白底、黑字、一种铜褐。图录靠栅格、统一的图注和留白成立，不靠色块和装饰；
// 铜褐只用在栏目名、要点和年表里要强调的那一段。
const C = {
  paper: "#FFFFFF",
  ink: "#1B1B1B",
  muted: "#5E5E5E",
  rule: "#D6D6D6",
  copper: "#7A4630",    // 铜褐：栏目名、要点、强调的年代段
  band: "#F4F4F4",      // 表格隔行、年表里不强调的年代段
  night: "#111111",     // 图卡上的渐变压暗、表头
};
const TITLE = "SimSun";           // 标题：宋体，不加粗
const SANS = "Microsoft YaHei";   // 正文、图注
const NUM = "Georgia";            // 年代、尺寸、页码

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "catalog-handout", version: 2, cover: "plate" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.copper, C.band, C.night, C.rule],
    chart: [C.copper, C.muted, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [TITLE, SANS, NUM],
};

// <images>
// 每件器物一张矩形原图，拍摄条件尽量相近；全稿统一成两三种比例。
const IMAGES = {
  plate: [
    { src: "conversation:/assets/REPLACE-plate-1.jpg", aspect: 0.75 },  // 封面图版：竖幅主件
    { src: "conversation:/assets/REPLACE-plate-2.jpg", aspect: 1.33 },
    { src: "conversation:/assets/REPLACE-plate-3.jpg", aspect: 0.75 },
    { src: "conversation:/assets/REPLACE-plate-4.jpg", aspect: 0.75 },
  ],
  cover: { src: "conversation:/assets/REPLACE-cover.jpg", aspect: 1.6 },   // 满版图配题签：一张安静处在左下的整体画面
  spread: { src: "conversation:/assets/REPLACE-spread.jpg", aspect: 1.2 }, // 图文对页的主图
  catalog: [
    { src: "conversation:/assets/REPLACE-cat-1.jpg", aspect: 1.33 },       // 图录页主图
    { src: "conversation:/assets/REPLACE-cat-2.jpg", aspect: 1.33 },
    { src: "conversation:/assets/REPLACE-cat-3.jpg", aspect: 1.33 },
    { src: "conversation:/assets/REPLACE-cat-4.jpg", aspect: 1.33 },
    { src: "conversation:/assets/REPLACE-cat-5.jpg", aspect: 1.33 },
  ],
  cards: [
    { src: "conversation:/assets/REPLACE-card-1.jpg", aspect: 0.8 },
    { src: "conversation:/assets/REPLACE-card-2.jpg", aspect: 0.8 },
    { src: "conversation:/assets/REPLACE-card-3.jpg", aspect: 0.8 },
  ],
  detail: { src: "conversation:/assets/REPLACE-detail.jpg", aspect: 1.0 },  // 藏品详情的主图
};
// </images>

// <content>
const CONTENT = {
  handout: "〈讲义名〉",  // 页脚左侧，16 字内
  cover: {
    label: "〈机构 · 讲座或展览名〉",  // 18 字内
    title: "〈四字\n标题〉",  // 两行，每行 4 字内
    subtitle: "〈副题：这份讲义讲什么〉",  // 两行内，每行 11 字
    meta: "〈时代或分期 · 地点〉",  // 22 字内
    plateNote: "〈封面图版：图中几件器物的名称〉",  // 两行内，每行 18 字
  },
  coverInset: {
    label: "〈机构 · 讲座或展览名〉",
    title: "〈标题〉",  // 一行，7 字内
    subtitle: "〈副题：这份讲义讲什么〉",  // 一行，16 字内
    meta: "〈时代或分期 · 地点〉",  // 22 字内
    caption: "〈封面图：名称　年代　藏地〉",  // 26 字内
  },
  spread: {
    label: "〈章节 · 小节〉",  // 12 字内
    title: "〈标题：一句话\n说清这件事〉",  // 两行，每行 7 字内
    body: "〈正文：一段完整的说明，写清楚是什么、怎么用、为什么重要〉",  // 150 字内
    point: "〈要点：一句读者该记住的话〉",  // 两行内，每行 13 字
    caption: "图 1　〈名称　年代　藏地〉",  // 30 字内
  },
  catalog: {
    label: "〈章节 · 小节〉",
    title: "〈标题：这一组器物是什么〉",  // 一行，22 字内
    subtitle: "〈副题：按什么排列〉",  // 一行，36 字内
    main: "图 2　〈主图：名称　年代　藏地〉",  // 30 字内
    items: [
      { name: "图 3　〈名称〉", meta: "〈年代 · 藏地〉" },  // name 12 字内；meta 16 字内
      { name: "图 4　〈名称〉", meta: "〈年代 · 藏地〉" },
      { name: "图 5　〈名称〉", meta: "〈年代 · 藏地〉" },
      { name: "图 6　〈名称〉", meta: "〈年代 · 藏地〉" },
    ],
  },
  cards: {
    label: "〈章节 · 小节〉",
    title: "〈标题：几件器物放在一起比〉",
    subtitle: "〈副题：比什么〉",
    items: [
      { name: "〈器名〉", fact: "〈一句特征〉" },  // name 6 字内；fact 16 字内
      { name: "〈器名〉", fact: "〈一句特征〉" },
      { name: "〈器名〉", fact: "〈一句特征〉" },
    ],
    credit: "图 7–9　〈三件器物的藏地与来源〉",  // 40 字内
  },
  table: {
    label: "〈章节 · 小节〉",
    title: "〈标题：表里能读出什么〉",
    subtitle: "〈副题：数据范围与口径〉",
    heads: ["〈名称〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈高（厘米）〉"],
    rows: [
      ["〈器物一〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈133〉"],  // 名称 6 字内；出土地、收藏地 10 字内；数值列只写数
      ["〈器物二〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈58.3〉"],
      ["〈器物三〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈46.3〉"],
      ["〈器物四〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈38.5〉"],
      ["〈器物五〉", "〈年代〉", "〈出土地〉", "〈收藏地〉", "〈53.8〉"],
    ],
    note: "〈注：数据来源与口径〉",
  },
  eras: {
    label: "〈章节 · 小节〉",
    title: "〈标题：几个阶段，一条主线〉",
    subtitle: "〈副题：时间跨度〉",
    items: [
      { name: "〈阶段一〉", from: -1750, to: -1530, note: "〈这一阶段的代表与变化〉" },  // name 5 字内；from、to 写年份，公元前写负数；note 36 字内
      { name: "〈阶段二〉", from: -1600, to: -1300, note: "〈这一阶段的代表与变化〉" },
      { name: "〈阶段三〉", from: -1300, to: -1046, note: "〈这一阶段的代表与变化〉" },
      { name: "〈阶段四〉", from: -1046, to: -771, note: "〈这一阶段的代表与变化〉" },
      { name: "〈阶段五〉", from: -770, to: -476, note: "〈这一阶段的代表与变化〉" },
    ],
    highlight: 2,  // 要强调的那一段（从 0 数），铜褐色
  },
  detail: {
    label: "〈章节 · 第几件〉",
    title: "〈器名〉",  // 一行，8 字内
    meta: [["年代", "〈年代〉"], ["出土", "〈年份　地点〉"], ["收藏", "〈收藏地〉"], ["尺寸", "〈高　口径　重〉"]],  // 每格 18 字内
    body: "〈一段说明：这件器物最值得看的地方〉",  // 110 字内
    point: "〈一句话记住它〉",  // 一行，20 字内
    caption: "图 10　〈名称　年代　藏地〉",  // 30 字内
  },
};
// </content>

// ---------- 通用件 ----------

// 栏目名在左上，标题宋体不加粗；副题铜褐。所有内页同一位置。
function heading(label, title, subtitle) {
  const nodes = [
    createText({ content: label, role: "label", x: L - 0.1, y: 0.42, fontSize: 10, fontFamily: SANS, color: C.copper }),
    createText({ content: title, x: L - 0.1, y: 0.68, w: CW + 0.2, fontSize: 26, fontFamily: TITLE, color: C.ink }),
  ];
  if (subtitle) nodes.push(createText({ content: subtitle, x: L - 0.1, y: 1.2, w: CW + 0.2, fontSize: 13, fontFamily: SANS, color: C.copper }));
  return nodes;
}

// 页脚：左边讲义名，右边页码。
function footer(n) {
  return [
    createText({ content: CONTENT.handout, role: "footnote", x: L - 0.1, y: 5.2, fontSize: 8.5, fontFamily: SANS, color: C.muted }),
    createText({ content: String(n), role: "page-number", right: PW - R - 0.1, y: 5.2, fontSize: 9, fontFamily: NUM, color: C.muted }),
  ];
}

// 图注：全稿一种格式，“图 N”、名称、年代、藏地之间用全角空格隔开，紧贴图片下边，与图片左边线对齐。
function caption(text, box) {
  return createText({ content: text, role: "caption", x: box.x - 0.1, y: box.y + box.h + 0.05, w: box.w + 0.2, fontSize: 9.5, fontFamily: SANS, color: C.muted });
}

function picture(image, box) {
  return createImage({ src: image.src, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover" });
}

// ======================================================================
// 第 1 页 · 封面写法「图版拼贴」：左边三到四件器物拼成一块图版，出血到页边，图间留白缝；
// 右边一栏：机构名、两行宋体大标题、铜褐副题、细线、时代与地点，底部写图版里是哪几件。
// ======================================================================
const PLATE = [
  { x: 0, y: 0, w: 2.4, h: PH },
  { x: 2.46, y: 0, w: 3.54, h: 2.78 },
  { x: 2.46, y: 2.84, w: 1.74, h: PH - 2.84 },
  { x: 4.26, y: 2.84, w: 1.74, h: PH - 2.84 },
];
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
PLATE.forEach(function (box, i) { cover.add(picture(IMAGES.plate[i], box)); });
cover.add(
  createText({ content: CONTENT.cover.label, role: "label", x: 6.4, y: 0.62, w: 3.1, fontSize: 10, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.cover.title, x: 6.4, y: 0.95, w: 3.1, fontSize: 44, fontFamily: TITLE, color: C.ink, lineHeight: 1.1 }),
  createText({ content: CONTENT.cover.subtitle, x: 6.4, y: 2.62, w: 3.1, fontSize: 13, fontFamily: SANS, color: C.copper, lineHeight: 1.35 }),
  createShape({ x: 6.5, y: 3.42, w: 2.9, h: 0.01, fill: C.ink }),
  createText({ content: CONTENT.cover.meta, x: 6.4, y: 3.52, w: 3.1, fontSize: 10.5, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.cover.plateNote, role: "caption", x: 6.4, y: 4.6, w: 3.1, fontSize: 9.5, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
);

// ======================================================================
// 第 2 页 · 封面写法「满版图配题签」：一张整体画面铺满全页，左下一块白色题签，
// 像图录的封套；题签里机构名、宋体标题、副题、短线和时代，最下一行写封面图是什么。
// ======================================================================
const TAG = { x: L, y: 2.55, w: 4.4, h: 2.45 };
const coverInset = createSlide({ slideKey: "cover-inset", background: { color: C.paper } });
coverInset.add(
  createImage({ src: IMAGES.cover.src, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({ x: TAG.x, y: TAG.y, w: TAG.w, h: TAG.h, fill: C.paper }),
  createText({ content: CONTENT.coverInset.label, role: "label", x: TAG.x + 0.2, y: TAG.y + 0.2, w: TAG.w - 0.4, fontSize: 10, fontFamily: SANS, color: C.copper }),
  createText({ content: CONTENT.coverInset.title, x: TAG.x + 0.2, y: TAG.y + 0.45, w: TAG.w - 0.4, fontSize: 40, fontFamily: TITLE, color: C.ink }),
  createText({ content: CONTENT.coverInset.subtitle, x: TAG.x + 0.2, y: TAG.y + 1.25, w: TAG.w - 0.4, fontSize: 13, fontFamily: SANS, color: C.ink }),
  createShape({ x: TAG.x + 0.3, y: TAG.y + 1.72, w: 0.6, h: 0.03, fill: C.copper }),
  createText({ content: CONTENT.coverInset.meta, x: TAG.x + 0.2, y: TAG.y + 1.82, w: TAG.w - 0.4, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.coverInset.caption, role: "caption", x: TAG.x + 0.2, y: TAG.y + 2.1, w: TAG.w - 0.4, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
);

// ======================================================================
// 第 3 页 · 图文对页：左边主图占 7 栏，图注贴在下边；右边 5 栏写栏目名、两行标题、一段正文，
// 底部一句铜褐要点。
// ======================================================================
const SPREAD = Object.assign(grid(0, 7), { y: 0.6, h: 4.2 });
const right5 = grid(7, 5);
const spread = createSlide({ background: { color: C.paper } });
spread.add(
  picture(IMAGES.spread, SPREAD),
  caption(CONTENT.spread.caption, SPREAD),
  createText({ content: CONTENT.spread.label, role: "label", x: right5.x - 0.1, y: 0.6, fontSize: 10, fontFamily: SANS, color: C.copper }),
  createText({ content: CONTENT.spread.title, x: right5.x - 0.1, y: 0.88, w: right5.w + 0.2, fontSize: 26, fontFamily: TITLE, color: C.ink, lineHeight: 1.25 }),
  createText({ content: CONTENT.spread.body, x: right5.x - 0.1, y: 2.12, w: right5.w + 0.2, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.5 }),
  createText({ content: CONTENT.spread.point, x: right5.x - 0.1, y: 4.18, w: right5.w + 0.2, fontSize: 13, fontFamily: SANS, color: C.copper, lineHeight: 1.35 }),
  ...footer(3),
);

// ======================================================================
// 第 4 页 · 图录页：一张主图加四张编号小图；小图的图注排在各自右边，编号全稿连续。
// ======================================================================
const MAIN = Object.assign(grid(0, 7), { y: 1.62, h: 3.3 });
const THUMB = { x: grid(7, 2).x, w: grid(7, 2).w, h: 0.72 };
const thumbText = grid(9, 3);
const catalog = createSlide({ background: { color: C.paper } });
catalog.add(...heading(CONTENT.catalog.label, CONTENT.catalog.title, CONTENT.catalog.subtitle));
catalog.add(picture(IMAGES.catalog[0], MAIN), caption(CONTENT.catalog.main, MAIN));
CONTENT.catalog.items.forEach(function (item, i) {
  const y = 1.62 + i * 0.86;
  catalog.add(
    picture(IMAGES.catalog[i + 1], { x: THUMB.x, y: y, w: THUMB.w, h: THUMB.h }),
    createText({ content: item.name, x: thumbText.x - 0.1, y: y, w: thumbText.w + 0.2, fontSize: 11, fontFamily: SANS, color: C.ink }),
    createText({ content: item.meta, role: "caption", x: thumbText.x - 0.1, y: y + 0.3, w: thumbText.w + 0.2, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
  );
});
catalog.add(...footer(4));

// ======================================================================
// 第 5 页 · 器物图卡：三张等大的图卡，图片铺满卡片，下半部叠一层向下加深的渐变，
// 器名和一句特征写在渐变上。器物多就拆成两页，同一组图卡尺寸和渐变一致。
// ======================================================================
const cards = createSlide({ background: { color: C.paper } });
cards.add(...heading(CONTENT.cards.label, CONTENT.cards.title, CONTENT.cards.subtitle));
CONTENT.cards.items.forEach(function (item, i) {
  const box = Object.assign(grid(i * 4, 4), { y: 1.62, h: 3.25 });
  cards.add(
    picture(IMAGES.cards[i], box),
    createShape({
      x: box.x, y: box.y + box.h * 0.45, w: box.w, h: box.h * 0.55,
      fill: { type: "linear", direction: "to-bottom", stops: [{ color: C.night, position: 0, opacity: 0 }, { color: C.night, position: 0.55, opacity: 0.72 }, { color: C.night, position: 1, opacity: 0.88 }] },
    }),
    createText({ content: item.name, x: box.x + 0.1, y: box.y + box.h - 0.95, w: box.w - 0.2, fontSize: 13, fontFamily: SANS, fontWeight: "bold", color: "#FFFFFF" }),
    createText({ content: item.fact, x: box.x + 0.1, y: box.y + box.h - 0.55, w: box.w - 0.2, fontSize: 11, fontFamily: SANS, color: "#E6E6E6" }),
  );
});
cards.add(createText({ content: CONTENT.cards.credit, role: "caption", x: L - 0.1, y: 4.92, w: CW + 0.2, fontSize: 9.5, fontFamily: SANS, color: C.muted }));
cards.add(...footer(5));

// ======================================================================
// 第 6 页 · 对照表：原生表格，表头深底白字，正文隔行浅灰，数值列右对齐；表下一行注明来源。
// ======================================================================
const table = createSlide({ background: { color: C.paper } });
table.add(...heading(CONTENT.table.label, CONTENT.table.title, CONTENT.table.subtitle));
const lastColumn = CONTENT.table.heads.length - 1;
table.add(createTable({
  x: L, y: 1.68, width: CW,
  headers: CONTENT.table.heads.map(function (text, j) {
    return { text: text, fill: C.night, style: { fontSize: 10.5, fontFamily: SANS, bold: true, color: "#FFFFFF", align: j === lastColumn ? "right" : "left" } };
  }),
  rows: CONTENT.table.rows.map(function (row, i) {
    return row.map(function (text, j) {
      return { text: text, fill: i % 2 === 1 ? C.band : C.paper, style: { fontSize: 10.5, fontFamily: j === lastColumn ? NUM : SANS, color: C.ink, align: j === lastColumn ? "right" : "left" } };
    });
  }),
  border: { color: C.rule, width: 0.5 },
  columnWidths: [1.6, 1.6, 2.2, 2.0, 1.4],
  cellPadding: { x: 0.12, y: 0.1 },
}));
table.add(createText({ content: CONTENT.table.note, role: "source", x: L - 0.1, y: 4.62, w: CW + 0.2, fontSize: 9, fontFamily: SANS, color: C.muted }));
table.add(...footer(6));

// ======================================================================
// 第 7 页 · 分期年表：一条分段的年代条，每段宽度按年数比例（每段至少 0.9in），要强调的那段铜褐；
// 段界下标年份；下面等宽几栏按同样顺序写每段的代表与变化。
// ======================================================================
const ERA = { y: 1.75, h: 0.5, minW: 0.9 };
const eraItems = CONTENT.eras.items;
const eraTotal = eraItems.reduce(function (sum, era) { return sum + (era.to - era.from); }, 0);
function yearLabel(year) { return year < 0 ? "前 " + (-year) : String(year); }
const eras = createSlide({ background: { color: C.paper } });
eras.add(...heading(CONTENT.eras.label, CONTENT.eras.title, CONTENT.eras.subtitle));
let eraX = L;
const noteCols = eraItems.map(function (_, i) {
  const w = (CW - 0.2 * (eraItems.length - 1)) / eraItems.length;
  return { x: L + i * (w + 0.2), w: w };
});
eraItems.forEach(function (era, i) {
  const w = ERA.minW + (CW - ERA.minW * eraItems.length) * (era.to - era.from) / eraTotal;
  const key = i === CONTENT.eras.highlight;
  eras.add(
    createShape({
      x: eraX, y: ERA.y, w: w - 0.03, h: ERA.h, fill: key ? C.copper : C.band,
      content: [{ text: era.name, style: { fontSize: 11, fontFamily: SANS, bold: true, color: key ? "#FFFFFF" : C.ink, align: "center", valign: "middle" } }],
    }),
    createText({ content: yearLabel(era.from), role: "caption", x: eraX - 0.1, y: ERA.y + ERA.h + 0.04, fontSize: 9.5, fontFamily: NUM, color: C.muted }),
  );
  const col = noteCols[i];
  eras.add(
    createShape({ x: col.x, y: 2.8, w: col.w, h: 0.03, fill: key ? C.copper : C.rule }),
    createText({ content: era.name, x: col.x - 0.1, y: 2.9, w: col.w + 0.2, fontSize: 11, fontFamily: SANS, fontWeight: "bold", color: key ? C.copper : C.ink }),
    createText({ content: era.note, x: col.x - 0.1, y: 3.22, w: col.w + 0.2, fontSize: 10.5, fontFamily: SANS, color: C.ink, lineHeight: 1.45 }),
  );
  eraX += w;
});
eras.add(createText({ content: yearLabel(eraItems[eraItems.length - 1].to), role: "caption", right: PW - R - 0.1, y: ERA.y + ERA.h + 0.04, fontSize: 9.5, fontFamily: NUM, color: C.muted }));
eras.add(...footer(7));

// ======================================================================
// 第 8 页 · 藏品详情：右边一张主图配图注；左边栏目名、器名、四行档案（年代、出土、收藏、尺寸）、
// 一段说明和一句铜褐要点。每件重点器物一页。
// ======================================================================
const DETAIL = Object.assign(grid(6, 6), { y: 0.6, h: 4.25 });
const left6 = grid(0, 6);
const detail = createSlide({ background: { color: C.paper } });
detail.add(
  picture(IMAGES.detail, DETAIL),
  caption(CONTENT.detail.caption, DETAIL),
  createText({ content: CONTENT.detail.label, role: "label", x: L - 0.1, y: 0.6, fontSize: 10, fontFamily: SANS, color: C.copper }),
  createText({ content: CONTENT.detail.title, x: L - 0.1, y: 0.86, w: left6.w + 0.2, fontSize: 26, fontFamily: TITLE, color: C.ink }),
);
CONTENT.detail.meta.forEach(function (row, i) {
  const y = 1.5 + i * 0.32;
  detail.add(
    createText({ content: row[0], role: "label", x: L - 0.1, y: y, w: 0.7, fontSize: 10, fontFamily: SANS, color: C.muted }),
    createText({ content: row[1], x: L + 0.55, y: y - 0.01, w: left6.w - 0.55, fontSize: 11, fontFamily: SANS, color: C.ink }),
  );
});
detail.add(
  createShape({ x: L, y: 2.85, w: left6.w, h: 0.01, fill: C.rule }),
  createText({ content: CONTENT.detail.body, x: L - 0.1, y: 2.98, w: left6.w + 0.2, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.5 }),
  createText({ content: CONTENT.detail.point, x: L - 0.1, y: 4.5, w: left6.w + 0.2, fontSize: 13, fontFamily: SANS, color: C.copper }),
  ...footer(8),
);

compose({
  title: "灵感 · 图录讲义",
  slides: [cover, coverInset, spread, catalog, cards, table, eras, detail],
  theme: {
    colors: { accent1: C.copper, accent2: C.ink, accent3: C.muted, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: TITLE, minor: SANS },
    chart: { palette: [C.copper, C.muted, C.rule] },
    reading: "read",
    direction,
  },
});
