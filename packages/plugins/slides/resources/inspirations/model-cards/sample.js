// 灵感「模型图卡」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容。这个灵感不用照片，图都用代码画；
// 曲线、阶段、泳道的数据换成本稿的概念，坐标换算函数照用。

const PW = 10;
const L = 0.6;
const R = 9.4;
const CW = R - L;

// ---------- 视觉系统 ----------
// 白底，一个青绿色系的深浅：deep 写标题和重点，main 画重点块，mid、light、wash 依次变浅。
// 每张卡一个概念、一张图；图用形状和路径直接画出来，不放照片和图标。
const C = {
  paper: "#FFFFFF",
  ink: "#1A2423",
  muted: "#5A6866",
  rule: "#D9E2E0",
  deep: "#0D5753",      // 标题、曲线、重点文字
  main: "#1F7F78",      // 重点块、编号圆
  mid: "#6FB5AD",       // 次要块
  light: "#CFE7E3",     // 超大淡色编号、曲线下的面
  wash: "#EEF6F4",      // 面板、分区底
};
const SANS = "Microsoft YaHei";
const NUM = "Arial";

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "model-cards", version: 2, cover: "deck" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.deep, C.main, C.mid, C.light, C.wash, C.rule],
    chart: [C.main, C.mid, C.light],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SANS, NUM],
};

// <content>
const CONTENT = {
  series: "〈系列名〉",  // 卡片右上角的标签和页脚，12 字内
  cover: {
    title: "〈系列名〉",  // 一行，8 字内
    subtitle: "〈一句话：这组卡讲什么〉",  // 两行内，每行 14 字
    note: "〈怎么用这组卡〉",  // 60 字内
    tiles: [["〈001〉", "〈模型名〉"], ["〈002〉", "〈模型名〉"], ["〈003〉", "〈模型名〉"], ["〈004〉", "〈模型名〉"], ["〈005〉", "〈模型名〉"], ["〈006〉", "〈模型名〉"], ["〈007〉", "〈模型名〉"], ["〈008〉", "〈模型名〉"], ["〈009〉", "〈模型名〉"]],  // 编号 3 位；名称 6 字内
    featured: 4,  // 本期重点那一张（从 0 数），实底
  },
  coverCurve: {
    title: "〈系列名〉",
    subtitle: "〈一句话：这组卡讲什么〉",  // 一行，24 字内
    curve: [{ u: 0, v: 0.08 }, { u: 0.3, v: 0.15 }, { u: 0.55, v: 0.45 }, { u: 0.78, v: 0.78 }, { u: 1, v: 0.9 }],  // u 向右、v 向上，0–1
    marks: [{ at: 1, name: "〈起点〉" }, { at: 2, name: "〈拐点〉" }, { at: 3, name: "〈加速〉" }],  // at 是 curve 里第几个点；name 6 字内
  },
  curveCard: {
    no: "〈067〉",
    title: "〈模型名〉",  // 8 字内
    definition: "〈一句话定义〉",  // 和标题同一行，24 字内
    yAxis: "〈纵轴〉",
    xAxis: "〈横轴〉",
    zones: [{ name: "〈分区一〉", to: 0.25 }, { name: "〈分区二〉", to: 0.48 }, { name: "〈分区三〉", to: 0.74 }, { name: "〈分区四〉", to: 1 }],  // to 是这一区右边界（0–1）；name 6 字内，写在图框上方
    curve: [{ u: 0, v: 0.05 }, { u: 0.25, v: 0.18 }, { u: 0.48, v: 0.55 }, { u: 0.74, v: 0.6 }, { u: 0.88, v: 0.82 }, { u: 1, v: 0.9 }],  // u 向右、v 向上，0–1
    marks: [{ at: 1, name: "〈标注一〉" }, { at: 2, name: "〈标注二〉" }, { at: 3, name: "〈标注三〉" }, { at: 5, name: "〈标注四〉" }],  // at 是 curve 里第几个点，点的 u 至少 0.25（标注写在点的左上方）；name 6 字内
    summaryTitle: "〈一句结论〉",  // 14 字内
    summary: [["〈要点一〉", "〈一句说明〉"], ["〈要点二〉", "〈一句说明〉"], ["〈要点三〉", "〈一句说明〉"], ["〈要点四〉", "〈一句说明〉"]],  // 要点 8 字内；说明 18 字内
  },
  stages: {
    no: "〈022〉",
    title: "〈模型名〉",
    definition: "〈一句话定义〉",
    items: [
      { step: "STEP 01", name: "〈阶段一〉", glyph: "一", chip: "〈这一段要做的事〉", level: 0.15, note: "〈一个数或一句提醒〉" },  // name 6 字内；glyph 只写一个字（这一段的关键字），两个字会折行；chip 9 字内；level 是虚线在这一列的高度（0–1）；note 两行内，每行 10 字
      { step: "STEP 02", name: "〈阶段二〉", glyph: "二", chip: "〈这一段要做的事〉", level: 0.35, note: "〈一个数或一句提醒〉" },
      { step: "STEP 03", name: "〈阶段三〉", glyph: "三", chip: "〈这一段要做的事〉", level: 0.85, note: "〈一个数或一句提醒〉" },
      { step: "STEP 04", name: "〈阶段四〉", glyph: "四", chip: "〈这一段要做的事〉", level: 0.55, note: "〈一个数或一句提醒〉" },
    ],
    highlight: 2,  // 重点阶段（从 0 数），整列实底
  },
  lanes: {
    no: "〈043〉",
    title: "〈模型名〉",
    definition: "〈一句话定义〉",
    ticks: ["〈1 月〉", "〈2 月〉", "〈3 月〉", "〈4 月〉", "〈5 月〉", "〈6 月〉", "〈7 月〉", "〈8 月〉", "〈9 月〉", "〈10 月〉", "〈11 月〉", "〈12 月〉"],  // 时间轴的刻度，6–12 个
    keyTicks: [3, 9],  // 关键刻度（从 0 数），实底
    lanes: [
      { name: "〈泳道〉", steps: [{ at: 0, text: "〈步骤〉" }, { at: 3, text: "〈步骤〉" }, { at: 6, text: "〈步骤〉" }, { at: 9, text: "〈步骤〉" }] },  // name 4 字内；at 是第几个刻度；text 5 字内
      { name: "〈泳道〉", steps: [{ at: 1, text: "〈步骤〉" }, { at: 4, text: "〈步骤〉" }, { at: 7, text: "〈步骤〉" }, { at: 10, text: "〈步骤〉" }] },
    ],
    takeaway: "〈一句话：这张图说明什么〉",  // 40 字内
  },
  levels: {
    no: "〈031〉",
    title: "〈模型名〉",
    definition: "〈一句话定义〉",
    items: [
      { name: "〈顶层〉", note: "〈这一层是什么、什么时候到这一层〉" },  // 从上到下；name 5 字内；note 两行内，每行 18 字
      { name: "〈第二层〉", note: "〈这一层是什么、什么时候到这一层〉" },
      { name: "〈第三层〉", note: "〈这一层是什么、什么时候到这一层〉" },
      { name: "〈底层〉", note: "〈这一层是什么、什么时候到这一层〉" },
    ],
  },
  loop: {
    no: "〈012〉",
    title: "〈模型名〉",
    definition: "〈一句话定义〉",
    center: "〈循环名〉",  // 5 字内
    items: [
      { name: "〈第一步〉", note: "〈做什么〉" },  // 依次放在上、右、下、左；name 4 字内；note 两行内，每行 8 字
      { name: "〈第二步〉", note: "〈做什么〉" },
      { name: "〈第三步〉", note: "〈做什么〉" },
      { name: "〈第四步〉", note: "〈做什么〉" },
    ],
    whenLabel: "什么时候用",
    when: "〈一段话：适合什么情况，举一个例子〉",  // 100 字内
  },
  myths: {
    no: "〈088〉",
    title: "〈模型名〉",
    definition: "〈一句话定义〉",
    heads: ["常见误区", "更好的做法"],
    rows: [["〈误区一〉", "〈做法一〉"], ["〈误区二〉", "〈做法二〉"], ["〈误区三〉", "〈做法三〉"]],  // 每格 26 字内
  },
};
// </content>

// ---------- 通用件 ----------

// 卡片页眉：左上一个超大淡色编号，标题压在编号下半截，同一行接一句定义；右上系列标签。
function cardHeader(no, title, definition) {
  return [
    createText({ content: no, role: "decoration", x: L - 0.2, y: 0, fontSize: 64, fontWeight: "bold", fontFamily: NUM, color: C.light }),
    createText({
      content: [
        { text: title, style: { fontSize: 22, bold: true, color: C.deep } },
        { text: "　|　", style: { fontSize: 12, color: C.rule } },
        { text: definition, style: { fontSize: 12, color: C.muted } },
      ],
      x: L - 0.1, y: 0.48, w: 7.6, fontSize: 22, fontFamily: SANS,
    }),
    createText({ content: "#" + CONTENT.series, role: "label", right: PW - R - 0.1, y: 0.62, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
  ];
}

function footer(n) {
  return [
    createShape({ x: L, y: 5.12, w: CW, h: 0.01, fill: C.rule }),
    createText({ content: CONTENT.series, role: "footnote", x: L - 0.1, y: 5.18, fontSize: 8.5, fontFamily: SANS, color: C.muted }),
    createText({ content: String(n).padStart(2, "0"), role: "page-number", right: PW - R - 0.1, y: 5.18, fontSize: 9, fontFamily: NUM, color: C.muted }),
  ];
}

// 0–1 坐标换算到图框：u 向右、v 向上。
function plotPoint(box, p) {
  return { x: box.x + p.u * box.w, y: box.y + (1 - p.v) * box.h };
}

// 穿过各点的平滑曲线（Catmull-Rom 转三次贝塞尔），坐标在图框的 viewBox 里，与图框同比例，曲线不变形。
// area 为 true 时从底边起笔、闭合回底边，画曲线下的面。这里只算数，每步字段齐全；
// 路径命令必须直接写在 createShape 的参数里，先存进变量会把 type 放宽成 string。
function curveSteps(box, points, area) {
  const W = box.w * 100;
  const H = box.h * 100;
  const P = points.map(function (p) { return { x: p.u * W, y: (1 - p.v) * H }; });
  const first = P[0];
  const last = P[P.length - 1];
  const steps = [];
  function step(op, x, y) { steps.push({ op: op, x1: 0, y1: 0, x2: 0, y2: 0, x: x, y: y }); }
  if (area) { step("move", first.x, H); step("line", first.x, first.y); } else { step("move", first.x, first.y); }
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i];
    const p1 = P[i];
    const p2 = P[i + 1];
    const p3 = P[i + 2] || p2;
    steps.push({
      op: "cubic",
      x1: p1.x + (p2.x - p0.x) / 6, y1: p1.y + (p2.y - p0.y) / 6,
      x2: p2.x - (p3.x - p1.x) / 6, y2: p2.y - (p3.y - p1.y) / 6,
      x: p2.x, y: p2.y,
    });
  }
  if (area) { step("line", last.x, H); step("close", 0, 0); }
  return { W: W, H: H, steps: steps };
}

// 曲线和线下的面都是装饰图形：标注文字压在它们的外框里属于正常。
function curveShape(box, points, area, fill, border) {
  const c = curveSteps(box, points, area);
  return createShape({
    role: "decoration", x: box.x, y: box.y, w: box.w, h: box.h,
    geometry: {
      type: "path",
      viewBox: { width: c.W, height: c.H },
      commands: c.steps.map((s) => s.op === "cubic"
        ? { type: "cubicTo", x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, x: s.x, y: s.y }
        : s.op === "close" ? { type: "close" } : { type: s.op === "move" ? "moveTo" : "lineTo", x: s.x, y: s.y }),
    },
    fill: fill,
    ...(border ? { border: border } : {}),
  });
}
function curveLine(box, points, stroke) {
  return curveShape(box, points, false, { color: C.paper, transparency: 100 }, stroke);
}
function curveArea(box, points) {
  return curveShape(box, points, true, { color: C.light, transparency: 35 }, null);
}

// 曲线上的标注点：一个实心圆，名称写在点的左上方。
function curveMark(box, point, name) {
  const p = plotPoint(box, point);
  return [
    createShape({ x: p.x - 0.075, y: p.y - 0.075, w: 0.15, h: 0.15, geometry: "ellipse", fill: C.deep, border: { color: C.paper, width: 1.5 } }),
    createText({ content: name, right: PW - p.x + 0.02, y: p.y - 0.36, fontSize: 11, fontWeight: "bold", fontFamily: SANS, color: C.main }),
  ];
}

// 编号圆：重点用 main 实底白字。
function numberDot(n, x, y, d) {
  return createShape({
    x: x, y: y, w: d, h: d, geometry: "ellipse", fill: C.main,
    content: [{ text: String(n), style: { fontSize: 10, fontFamily: NUM, bold: true, color: C.paper, align: "center", valign: "middle" } }],
  });
}

// ======================================================================
// 第 1 页 · 封面写法「卡组封面」：左边系列名、副题和用法；右边一组编号小卡排成九宫格，
// 本期重点那张实底，像摊开的一组卡片。左下压一个超大淡色卡数。
// ======================================================================
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  createText({ content: String(CONTENT.cover.tiles.length).padStart(3, "0"), role: "decoration", x: L - 0.2, y: 3.15, fontSize: 120, fontWeight: "bold", fontFamily: NUM, color: C.wash }),
  createText({ content: "#" + CONTENT.series, role: "label", x: L - 0.1, y: 0.6, fontSize: 10.5, fontFamily: SANS, color: C.main }),
  createText({ content: CONTENT.cover.title, x: L - 0.1, y: 0.92, w: 4.6, fontSize: 40, fontWeight: "bold", fontFamily: SANS, color: C.deep }),
  createText({ content: CONTENT.cover.subtitle, x: L - 0.1, y: 1.8, w: 4.4, fontSize: 16, fontFamily: SANS, color: C.ink, lineHeight: 1.35 }),
  createText({ content: CONTENT.cover.note, x: L - 0.1, y: 2.75, w: 4.2, fontSize: 10.5, fontFamily: SANS, color: C.muted, lineHeight: 1.5 }),
);
const TILE = 1.2;
CONTENT.cover.tiles.forEach(function (tile, i) {
  const x = 5.6 + (i % 3) * (TILE + 0.1);
  const y = 0.7 + Math.floor(i / 3) * (TILE + 0.1);
  const key = i === CONTENT.cover.featured;
  cover.add(
    createShape({ role: "background", x: x, y: y, w: TILE, h: TILE, fill: key ? C.main : C.wash }),
    createText({ content: tile[0], x: x + 0.02, y: y + 0.1, fontSize: 16, fontWeight: "bold", fontFamily: NUM, color: key ? C.paper : C.main }),
    createText({ content: tile[1], x: x + 0.02, y: y + 0.78, w: TILE - 0.04, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: key ? C.paper : C.deep }),
  );
});

// ======================================================================
// 第 2 页 · 封面写法「曲线封面」：一条从左下到右上的平滑曲线横贯下半页，线下浅色面；
// 曲线上三个标注点；左上系列名和副题。
// ======================================================================
const COVER_PLOT = { x: 0.6, y: 2.0, w: 8.8, h: 3.0 };
const coverCurve = createSlide({ slideKey: "cover-curve", background: { color: C.paper } });
coverCurve.add(
  createText({ content: "#" + CONTENT.series, role: "label", x: L - 0.1, y: 0.6, fontSize: 10.5, fontFamily: SANS, color: C.main }),
  createText({ content: CONTENT.coverCurve.title, x: L - 0.1, y: 0.9, w: 6, fontSize: 40, fontWeight: "bold", fontFamily: SANS, color: C.deep }),
  createText({ content: CONTENT.coverCurve.subtitle, x: L - 0.1, y: 1.72, w: 6, fontSize: 16, fontFamily: SANS, color: C.ink }),
  curveArea(COVER_PLOT, CONTENT.coverCurve.curve),
  curveLine(COVER_PLOT, CONTENT.coverCurve.curve, { color: C.deep, width: 3 }),
  createShape({ x: L, y: COVER_PLOT.y + COVER_PLOT.h, w: CW, h: 0.012, fill: C.rule }),
);
CONTENT.coverCurve.marks.forEach(function (mark) {
  coverCurve.add(...curveMark(COVER_PLOT, CONTENT.coverCurve.curve[mark.at], mark.name));
});

// ======================================================================
// 第 3 页 · 分区曲线：纵横两条轴，背后按区间铺浅色分区带、区名写在图框上方；一条平滑曲线穿过，
// 关键位置打点标注；右边一张小结卡，编号要点和曲线上的分区一一对应。
// ======================================================================
const PLOT = { x: L + 0.35, y: 1.72, w: 5.0, h: 2.88 };
const curveCard = createSlide({ background: { color: C.paper } });
curveCard.add(...cardHeader(CONTENT.curveCard.no, CONTENT.curveCard.title, CONTENT.curveCard.definition));
let zoneFrom = 0;
CONTENT.curveCard.zones.forEach(function (zone, i) {
  const x = PLOT.x + zoneFrom * PLOT.w;
  const w = (zone.to - zoneFrom) * PLOT.w;
  curveCard.add(
    createShape({ role: "background", x: x, y: PLOT.y, w: w, h: PLOT.h, fill: i % 2 === 0 ? C.wash : C.paper }),
    createText({ content: zone.name, role: "label", x: x - 0.05, y: PLOT.y - 0.32, w: w + 0.1, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
  );
  zoneFrom = zone.to;
});
curveCard.add(
  curveArea(PLOT, CONTENT.curveCard.curve),
  curveLine(PLOT, CONTENT.curveCard.curve, { color: C.deep, width: 2.5 }),
  createShape({ x: PLOT.x, y: PLOT.y, w: 0.012, h: PLOT.h, fill: C.muted }),
  createShape({ x: PLOT.x, y: PLOT.y + PLOT.h, w: PLOT.w, h: 0.012, fill: C.muted }),
  createText({ content: CONTENT.curveCard.yAxis, role: "label", x: L - 0.15, y: PLOT.y, fontSize: 9.5, fontFamily: SANS, color: C.muted, writingMode: "vertical-rl" }),
  createText({ content: CONTENT.curveCard.xAxis + " →", role: "label", right: PW - PLOT.x - PLOT.w - 0.1, y: PLOT.y + PLOT.h + 0.05, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
);
CONTENT.curveCard.marks.forEach(function (mark) {
  curveCard.add(...curveMark(PLOT, CONTENT.curveCard.curve[mark.at], mark.name));
});
const SUMMARY = { x: 6.3, y: 1.45, w: R - 6.3, h: 3.5 };
curveCard.add(
  createShape({ role: "background", x: SUMMARY.x, y: SUMMARY.y, w: SUMMARY.w, h: SUMMARY.h, fill: C.wash }),
  createText({ content: CONTENT.curveCard.summaryTitle, x: SUMMARY.x + 0.1, y: SUMMARY.y + 0.15, w: SUMMARY.w - 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.deep }),
);
CONTENT.curveCard.summary.forEach(function (item, i) {
  const y = SUMMARY.y + 0.62 + i * 0.7;
  curveCard.add(
    numberDot(i + 1, SUMMARY.x + 0.2, y + 0.03, 0.24),
    createText({ content: item[0], x: SUMMARY.x + 0.5, y: y, w: SUMMARY.w - 0.6, fontSize: 11, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item[1], x: SUMMARY.x + 0.5, y: y + 0.28, w: SUMMARY.w - 0.6, fontSize: 10.5, fontFamily: SANS, color: C.muted }),
  );
});
curveCard.add(...footer(3));

// ======================================================================
// 第 4 页 · 阶段列：几列等宽的阶段，重点阶段整列实底。每列上半写 STEP、阶段名和一张白色小签；
// 下半压一个超大淡色字，一条虚线从各列中线的圆点穿过，表示走势（虚线只在下半，不穿过文字）；列下一句提醒。
// ======================================================================
const STAGE_TOP = 1.45;
const STAGE_H = 2.95;
const STAGE_GAP = 0.15;
const stageItems = CONTENT.stages.items;
const STAGE_W = (CW - STAGE_GAP * (stageItems.length - 1)) / stageItems.length;
const STAGE_BAND = { x: L, y: STAGE_TOP + 1.45, w: CW, h: STAGE_H - 1.7 };
const stageCenters = stageItems.map(function (item, i) {
  return { u: (i * (STAGE_W + STAGE_GAP) + STAGE_W / 2) / CW, v: item.level };
});
// 虚线两端延到页边，高度与首尾两列相同。
const stageTrend = [{ u: 0, v: stageItems[0].level }].concat(stageCenters, [{ u: 1, v: stageItems[stageItems.length - 1].level }]);
const stages = createSlide({ background: { color: C.paper } });
stages.add(...cardHeader(CONTENT.stages.no, CONTENT.stages.title, CONTENT.stages.definition));
stageItems.forEach(function (item, i) {
  const x = L + i * (STAGE_W + STAGE_GAP);
  const key = i === CONTENT.stages.highlight;
  stages.add(
    createShape({ role: "background", x: x, y: STAGE_TOP, w: STAGE_W, h: STAGE_H, fill: key ? C.main : C.wash }),
    createText({ content: item.glyph, role: "decoration", x: x, y: STAGE_TOP + 1.5, w: STAGE_W, textAlign: "center", fontSize: 72, fontWeight: "bold", fontFamily: SANS, color: key ? C.mid : C.light }),
    createText({ content: item.step, x: x, y: STAGE_TOP + 0.12, w: STAGE_W, textAlign: "center", fontSize: 11, fontWeight: "bold", fontFamily: NUM, color: key ? C.paper : C.main }),
    createText({ content: item.name, x: x, y: STAGE_TOP + 0.4, w: STAGE_W, textAlign: "center", fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: key ? C.paper : C.deep }),
    createShape({
      x: x + 0.15, y: STAGE_TOP + 0.85, w: STAGE_W - 0.3, h: 0.36, fill: C.paper, border: { color: key ? C.paper : C.rule, width: 0.75 },
      content: [{ text: item.chip, style: { fontSize: 10.5, fontFamily: SANS, bold: true, color: C.ink, align: "center", valign: "middle" } }],
    }),
    createText({ content: item.note, x: x, y: STAGE_TOP + STAGE_H + 0.1, w: STAGE_W, textAlign: "center", fontSize: 10.5, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  );
});
stages.add(curveLine(STAGE_BAND, stageTrend, { color: C.deep, width: 1.5, dash: "dash" }));
stageCenters.forEach(function (center, i) {
  const p = plotPoint(STAGE_BAND, center);
  const key = i === CONTENT.stages.highlight;
  stages.add(createShape({ x: p.x - 0.09, y: p.y - 0.09, w: 0.18, h: 0.18, geometry: "ellipse", fill: key ? C.paper : C.deep }));
});
stages.add(...footer(4));

// ======================================================================
// 第 5 页 · 泳道：中间一条时间轴，关键刻度实底；上下两条泳道，各自的步骤从对应刻度起、占一格半，
// 同一泳道的步骤之间用细线连起来；左边竖排写泳道名。底部一句结论。
// ======================================================================
const LANE = { x: L + 0.55, w: CW - 0.55 };
const tickCount = CONTENT.lanes.ticks.length;
const TICK_W = LANE.w / tickCount;
const STEP_W = TICK_W * 1.5 - 0.05;
const AXIS = { y: 2.72, h: 0.38 };
const laneY = [1.72, 3.55];
const lanes = createSlide({ background: { color: C.paper } });
lanes.add(...cardHeader(CONTENT.lanes.no, CONTENT.lanes.title, CONTENT.lanes.definition));
CONTENT.lanes.ticks.forEach(function (tick, i) {
  const key = CONTENT.lanes.keyTicks.indexOf(i) >= 0;
  lanes.add(createShape({
    x: LANE.x + i * TICK_W, y: AXIS.y, w: TICK_W - 0.03, h: AXIS.h, fill: key ? C.main : C.wash,
    content: [{ text: tick, style: { fontSize: 10, fontFamily: SANS, bold: true, color: key ? C.paper : C.deep, align: "center", valign: "middle" } }],
  }));
});
CONTENT.lanes.lanes.forEach(function (lane, li) {
  const y = laneY[li];
  lanes.add(
    createShape({ role: "background", x: L, y: y - 0.12, w: CW, h: 0.68, fill: C.paper, border: { color: C.rule, width: 0.75 } }),
    // 竖排泳道名贴着泳道框顶写：4 个字约 0.58 英寸，框高 0.68，起笔再低就越出框底。
    createText({ content: lane.name, role: "label", x: L + 0.06, y: y - 0.1, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.deep, writingMode: "vertical-rl" }),
  );
  lane.steps.forEach(function (step, si) {
    const x = LANE.x + step.at * TICK_W;
    lanes.add(createShape({
      x: x, y: y + 0.04, w: STEP_W, h: 0.36, fill: C.deep,
      content: [{ text: step.text, style: { fontSize: 10, fontFamily: SANS, bold: true, color: C.paper, align: "center", valign: "middle" } }],
    }));
    const next = lane.steps[si + 1];
    if (next) {
      lanes.add(createShape({ x: x + STEP_W, y: y + 0.215, w: (next.at - step.at) * TICK_W - STEP_W, h: 0.012, fill: C.mid }));
    }
  });
});
lanes.add(
  createShape({ x: L, y: 4.55, w: 0.06, h: 0.3, fill: C.main }),
  createText({ content: CONTENT.lanes.takeaway, x: L + 0.12, y: 4.53, w: CW - 0.1, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.deep }),
  ...footer(5),
);

// ======================================================================
// 第 6 页 · 层级：左边几层梯形叠成一座塔，越往上越深；每层名字写在塔里；
// 右边每层一段说明，和塔的层一一对齐。
// ======================================================================
const TOWER = { cx: 2.75, top: 1.5, h: 3.4, base: 4.3 };
const levelItems = CONTENT.levels.items;
const LEVEL_H = TOWER.h / levelItems.length;
const levelFills = [C.deep, C.main, C.mid, C.light];
const levelInk = [C.paper, C.paper, C.ink, C.ink];
const levels = createSlide({ background: { color: C.paper } });
levels.add(...cardHeader(CONTENT.levels.no, CONTENT.levels.title, CONTENT.levels.definition));
levelItems.forEach(function (item, i) {
  const topW = TOWER.base * i / levelItems.length;
  const bottomW = TOWER.base * (i + 1) / levelItems.length;
  const y = TOWER.top + i * LEVEL_H;
  const inset = (bottomW - topW) / 2 / bottomW;
  const points = i === 0
    ? [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
    : [{ x: inset, y: 0 }, { x: 1 - inset, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  levels.add(
    createShape({
      x: TOWER.cx - bottomW / 2, y: y, w: bottomW, h: LEVEL_H - 0.05, fill: levelFills[i % levelFills.length],
      geometry: { type: "polygon", points: points },
    }),
    createText({ content: item.name, x: TOWER.cx - 0.8, y: y + LEVEL_H / 2 - (i === 0 ? 0.05 : 0.2), w: 1.6, textAlign: "center", fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: levelInk[i % levelInk.length] }),
    createShape({ x: 5.3, y: y + LEVEL_H - 0.06, w: R - 5.3, h: 0.01, fill: C.rule }),
    createText({ content: item.name, x: 5.2, y: y + 0.08, w: 1.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.deep }),
    createText({ content: item.note, x: 6.4, y: y + 0.08, w: R - 6.3, fontSize: 10.5, fontFamily: SANS, color: C.ink, lineHeight: 1.4 }),
  );
});
levels.add(...footer(6));

// ======================================================================
// 第 7 页 · 循环：中间一个浅色圆写循环名，外面一圈细环，四步按上、右、下、左压在环上，
// 环上每两步之间一个顺时针的箭头头；右边一段“什么时候用”。
// ======================================================================
const RING = { cx: 2.95, cy: 3.2, r: 1.35 };
const STEP_BOX = { w: 1.4, h: 0.74 };
const ringSpots = [
  { x: RING.cx, y: RING.cy - RING.r },
  { x: RING.cx + RING.r, y: RING.cy },
  { x: RING.cx, y: RING.cy + RING.r },
  { x: RING.cx - RING.r, y: RING.cy },
];
// 箭头头落在环上 45° 的位置，朝顺时针方向（右上朝右下、右下朝左下……），三角形默认朝右。
const ARROW_OFFSET = RING.r * Math.SQRT1_2;
const arrowSpots = [
  { x: RING.cx + ARROW_OFFSET, y: RING.cy - ARROW_OFFSET, angle: 45 },
  { x: RING.cx + ARROW_OFFSET, y: RING.cy + ARROW_OFFSET, angle: 135 },
  { x: RING.cx - ARROW_OFFSET, y: RING.cy + ARROW_OFFSET, angle: 225 },
  { x: RING.cx - ARROW_OFFSET, y: RING.cy - ARROW_OFFSET, angle: 315 },
];
const loop = createSlide({ background: { color: C.paper } });
loop.add(...cardHeader(CONTENT.loop.no, CONTENT.loop.title, CONTENT.loop.definition));
loop.add(
  createShape({ role: "decoration", x: RING.cx - RING.r, y: RING.cy - RING.r, w: RING.r * 2, h: RING.r * 2, geometry: "ellipse", fill: { color: C.paper, transparency: 100 }, border: { color: C.mid, width: 1.5 } }),
  createShape({
    x: RING.cx - 0.6, y: RING.cy - 0.6, w: 1.2, h: 1.2, geometry: "ellipse", fill: C.wash,
    content: [{ text: CONTENT.loop.center, style: { fontSize: 12, fontFamily: SANS, bold: true, color: C.deep, align: "center", valign: "middle" } }],
  }),
);
arrowSpots.forEach(function (a) {
  loop.add(createShape({ role: "decoration", x: a.x - 0.13, y: a.y - 0.11, w: 0.26, h: 0.22, fill: C.main, rotate: a.angle, geometry: { type: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }, { x: 0.3, y: 0.5 }] } }));
});
CONTENT.loop.items.forEach(function (item, i) {
  const spot = ringSpots[i];
  const x = spot.x - STEP_BOX.w / 2;
  const y = spot.y - STEP_BOX.h / 2;
  loop.add(
    createShape({ role: "background", x: x, y: y, w: STEP_BOX.w, h: STEP_BOX.h, fill: i === 0 ? C.main : C.paper, border: { color: C.main, width: 1 } }),
    createText({ content: item.name, x: x + 0.02, y: y + 0.05, w: STEP_BOX.w - 0.04, textAlign: "center", fontSize: 11, fontWeight: "bold", fontFamily: SANS, color: i === 0 ? C.paper : C.deep }),
    createText({ content: item.note, x: x + 0.02, y: y + 0.33, w: STEP_BOX.w - 0.04, textAlign: "center", fontSize: 10, fontFamily: SANS, color: i === 0 ? C.paper : C.muted }),
  );
});
loop.add(
  createText({ content: CONTENT.loop.whenLabel, role: "label", x: 6.2, y: 1.55, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.main }),
  createText({ content: CONTENT.loop.when, x: 6.2, y: 1.88, w: R - 6.1, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.55 }),
  ...footer(7),
);

// ======================================================================
// 第 8 页 · 误区对照：左列常见误区（浅色底），右列更好的做法（左边一道 main 竖线），一行一对，文字在格里竖向居中。
// ======================================================================
const MYTH_W = (CW - 0.3) / 2;
const MYTH_H = 0.82;
const myths = createSlide({ background: { color: C.paper } });
myths.add(...cardHeader(CONTENT.myths.no, CONTENT.myths.title, CONTENT.myths.definition));
myths.add(
  createText({ content: CONTENT.myths.heads[0], role: "label", x: L - 0.1, y: 1.45, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.myths.heads[1], role: "label", x: L + MYTH_W + 0.2, y: 1.45, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.main }),
);
CONTENT.myths.rows.forEach(function (row, i) {
  const y = 1.8 + i * 1.0;
  myths.add(
    createShape({
      x: L, y: y, w: MYTH_W, h: MYTH_H, fill: C.wash,
      content: [{ text: row[0], style: { fontSize: 11, fontFamily: SANS, color: C.muted, align: "left", valign: "middle" } }],
    }),
    createShape({ x: L + MYTH_W + 0.3, y: y, w: 0.05, h: MYTH_H, fill: C.main }),
    createShape({
      x: L + MYTH_W + 0.4, y: y, w: MYTH_W - 0.1, h: MYTH_H, fill: { color: C.paper, transparency: 100 },
      content: [{ text: row[1], style: { fontSize: 11, fontFamily: SANS, bold: true, color: C.ink, align: "left", valign: "middle" } }],
    }),
  );
});
myths.add(...footer(8));

compose({
  title: "灵感 · 模型图卡",
  slides: [cover, coverCurve, curveCard, stages, lanes, levels, loop, myths],
  theme: {
    colors: { accent1: C.main, accent2: C.deep, accent3: C.mid, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.main, C.mid, C.light] },
    reading: "read",
    direction,
  },
});
