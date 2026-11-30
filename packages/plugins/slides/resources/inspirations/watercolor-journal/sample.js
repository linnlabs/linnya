// 灵感「水彩手账」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容。这个灵感不用照片，画面全由下面「画法」里的函数生成：
// 只换参数（山脊高低、颜料、墨线小画的种类、站点位置），不要从零一笔一笔地画。

const PW = 10;
const L = 0.6;
const R = 9.4;
const CW = R - L;

// ---------- 视觉系统 ----------
// 白纸。三种颜料各有用处：indigo 远山和水，sap 近山和草木，ochre 阳光和暖处；rust 只写日期、季节这类小字。
const C = {
  paper: "#FFFFFF",
  ink: "#2A2724",       // 标题、正文、墨线
  muted: "#625D56",     // 次要文字
  rule: "#D8D3CB",      // 细线
  indigo: "#3F5D7D",
  sap: "#6F8A5E",
  ochre: "#C2913F",
  rust: "#A35A3A",
};
const TITLE = "SimSun";
const BODY = "Microsoft YaHei";
const NUM = "Georgia";

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "watercolor-journal", version: 1, cover: "ridges" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.indigo, C.sap, C.ochre, C.rust, C.rule],
    chart: [C.indigo, C.sap, C.ochre],
  },
  imagePalette: { source: "inspiration" },
  fonts: [TITLE, BODY, NUM],
};

// ---------- 画法 ----------
// 所有画都由这几种画法组成：远山带、色斑、墨线小画、手绘圈、路线。坐标是画框里的 0–100，横纵分别按画框缩放；
// 线宽按画框短边的百分比。每张画都用白纸作背景色，和页面一致。

// 画层和笔画的类型直接取自 createBrushArtwork 的参数：存进变量或函数返回的画层要标上它，
// 否则 "watercolor"、"spline" 这类字面量会被放宽成 string。
/** @typedef {Parameters<typeof createBrushArtwork>[0]["layers"][number]} PaintLayer */
/** @typedef {PaintLayer["marks"][number]} PaintMark */

// 墨线小画：每种一到三笔，压在色斑上。新题材从这里挑最接近的一种；没有合适的就只放色斑，
// 不要现画人物、动物、建筑这类要几十笔才像的东西。
/** @type {Record<"peaks" | "waves" | "sun" | "leaf" | "trail", PaintMark[]>} */
const SKETCH = {
  peaks: [{ type: "spline", points: [[18, 62], [30, 44], [44, 50], [58, 36], [82, 58]], curvature: 0.5 }],
  waves: [
    { type: "spline", points: [[14, 46], [30, 38], [46, 48], [62, 38], [80, 48]], curvature: 0.6 },
    { type: "spline", points: [[18, 62], [34, 54], [50, 64], [66, 54], [84, 62]], curvature: 0.6 },
  ],
  sun: [
    { type: "line", from: [22, 66], to: [78, 66] },
    { type: "arc", center: [50, 66], radius: 16, startAngle: 0, endAngle: 180 },
  ],
  leaf: [
    { type: "spline", points: [[50, 84], [49, 60], [52, 24]], curvature: 0.5 },
    { type: "spline", points: [[50, 64], [38, 58], [31, 46], [42, 46], [50, 56]], curvature: 0.6 },
    { type: "spline", points: [[51, 46], [61, 40], [67, 28], [57, 30], [51, 40]], curvature: 0.6 },
  ],
  trail: [{ type: "spline", points: [[16, 76], [42, 66], [30, 52], [58, 44], [48, 32], [80, 24]], curvature: 0.55 }],
};

// 山脊：只写从左到右的高低（0 顶、100 底），横向等距排开。
/** @param {number[]} heights */
function ridge(heights) {
  /** @type {Array<[number, number]>} */
  const points = [];
  heights.forEach((h, i) => { points.push([(i * 100) / (heights.length - 1), h]); });
  return points;
}

// 远山带：每条山脊一层水彩（越靠前越浓），再用墨线把各条山脊勾一遍。
// 山脊是凹形轮廓，必须关掉水彩的散点层（scatter: false），否则它会把少数顶点连成三角形漏到天空里。
/** @param {number[][]} ridges @param {string[]} pigments @returns {PaintLayer[]} */
function ridgeLayers(ridges, pigments) {
  /** @type {PaintLayer[]} */
  const layers = [];
  /** @type {PaintMark[]} */
  const outlines = [];
  ridges.forEach((heights, i) => {
    const top = ridge(heights);
    layers.push({
      fill: { kind: "watercolor", color: pigments[i % pigments.length], opacity: 75 + i * 20, bleed: 0.2, texture: 0.7, border: 0.35, scatter: false },
      marks: [{ type: "polygon", points: [...top, [100, 100], [0, 100]] }],
    });
    outlines.push({ type: "spline", points: top, curvature: 0.5 });
  });
  layers.push({ stroke: { brush: "rotring", color: C.ink, weight: 0.2 }, field: "hand", marks: outlines });
  return layers;
}

// 色斑：一块不规则的椭圆水彩，凸形，保留默认散点层。opacity 越大越浓（数字压在上面时用 70 左右）。
/** @param {string} pigment @param {number} opacity @returns {PaintLayer} */
function blotLayer(pigment, opacity) {
  return {
    fill: { kind: "watercolor", color: pigment, opacity, bleed: 0.28, texture: 0.8, border: 0.4 },
    marks: [{ type: "ellipse", center: [50, 52], radiusX: 38, radiusY: 34, irregularity: 0.65 }],
  };
}

// 圆色斑（太阳、月亮、站点）：box 是所在画框，按宽高比把椭圆换算成看起来是圆的。
/** @param {{w: number, h: number}} box @param {[number, number]} center @param {number} r @param {string} pigment @returns {PaintLayer} */
function dotLayer(box, center, r, pigment) {
  return {
    fill: { kind: "watercolor", color: pigment, opacity: 150, bleed: 0.3, texture: 0.6, border: 0.35 },
    marks: [{ type: "ellipse", center, radiusX: r, radiusY: (r * box.w) / box.h, irregularity: 0.4 }],
  };
}

// 墨线：针管笔沿手抖流场走，像钢笔速写。
/** @param {PaintMark[]} marks @param {number} weight @returns {PaintLayer} */
function inkLayer(marks, weight) {
  return { stroke: { brush: "rotring", color: C.ink, weight }, field: "hand", marks };
}

// 手绘圈：一笔钢笔椭圆，圈住编号。
/** @returns {PaintLayer} */
function ringLayer() {
  return {
    stroke: { brush: "pen", color: C.ink, weight: 0.32 },
    field: "hand",
    marks: [{ type: "ellipse", center: [52, 50], radiusX: 40, radiusY: 38, irregularity: 0.25 }],
  };
}

// 飞鸟：每只两段向上拱的小弧，at 是鸟的位置。arc 的角度 0° 朝右、逆时针增大（90° 朝上）。
/** @param {Array<[number, number]>} at @returns {PaintLayer} */
function birdsLayer(at) {
  /** @type {PaintMark[]} */
  const marks = [];
  for (const [x, y] of at) {
    marks.push({ type: "arc", center: [x, y], radius: 1.1, startAngle: 30, endAngle: 160 });
    marks.push({ type: "arc", center: [x + 2, y], radius: 1.1, startAngle: 20, endAngle: 150 });
  }
  return { stroke: { brush: "pen", color: C.ink, weight: 0.16 }, marks };
}

// 路线：一条钢笔线依次穿过各站，每站一个小圆色斑，颜料按 indigo、sap、ochre 轮换。
/** @param {{w: number, h: number}} box @param {Array<{at: number[]}>} stops @returns {PaintLayer[]} */
function routeLayers(box, stops) {
  const pigments = [C.indigo, C.sap, C.ochre];
  /** @type {Array<[number, number]>} */
  const points = [];
  stops.forEach((stop) => { points.push([stop.at[0], stop.at[1]]); });
  /** @type {PaintLayer[]} */
  const layers = [{
    stroke: { brush: "pen", color: C.ink, weight: 0.9 },
    field: "hand",
    marks: [{ type: "spline", points, curvature: 0.5 }],
  }];
  points.forEach((at, i) => { layers.push(dotLayer(box, at, 3.6, pigments[i % pigments.length])); });
  return layers;
}

/** @param {{x: number, y: number, w: number, h: number}} box @param {number} seed @param {PaintLayer[]} layers @param {string} alt */
function painting(box, seed, layers, alt) {
  return createBrushArtwork({
    seed, backgroundColor: C.paper, layers, alt,
    position: "absolute", x: box.x, y: box.y, width: box.w, height: box.h,
  });
}

// <content>
const CONTENT = {
  season: "〈2026 · AUTUMN〉",  // 日期或季节，16 个字符内
  cover: {
    title: "〈手账标题〉",  // 一行，6 字内
    subtitle: "〈一句话：这本手账记的是什么〉",  // 一行，16 字内
    ridges: [[62, 52, 57, 44, 54, 42, 50, 40], [80, 70, 77, 67, 75, 68, 73]],  // 远山、近山的山脊高低，从左到右 5–9 个，远山在前
  },
  coverBlot: {
    title: "〈手账\n标题〉",  // 两行，每行 4 字内
    subtitle: "〈一句话：这本手账记的是什么〉",  // 两行内，每行 12 字
    note: "〈日期、地点或作者〉",  // 20 字内
    pigment: C.ochre,
    sketch: SKETCH.peaks,
  },
  route: {
    title: "〈路线或行程的标题〉",  // 一行，16 字内
    lead: "〈一句话：全程多长、分几段〉",  // 一行，30 字内
    stops: [  // 3–5 站，从左到右；at 是站点在路线图里的位置（横 0–100，纵 25–75），横向大致等距
      { name: "〈站名〉", note: "〈一句说明〉", at: [10, 62] },  // name 5 字内；note 两行内，每行 7 字
      { name: "〈站名〉", note: "〈一句说明〉", at: [30, 34] },
      { name: "〈站名〉", note: "〈一句说明〉", at: [50, 58] },
      { name: "〈站名〉", note: "〈一句说明〉", at: [70, 30] },
      { name: "〈站名〉", note: "〈一句说明〉", at: [90, 50] },
    ],
  },
  chapter: {
    no: "01",
    title: "〈章节名〉",  // 6 字内
    lead: "〈一句话：这一章讲什么〉",  // 两行内，每行 14 字
    pigment: C.ochre,
  },
  trio: {
    title: "〈三处看点的标题〉",  // 一行，16 字内
    lead: "〈一句话：为什么是这三处〉",  // 一行，30 字内
    items: [
      { title: "〈看点〉", text: "〈一两句话〉", pigment: C.indigo, sketch: SKETCH.peaks },  // title 4 字内；text 两行内，每行 11 字
      { title: "〈看点〉", text: "〈一两句话〉", pigment: C.sap, sketch: SKETCH.waves },
      { title: "〈看点〉", text: "〈一两句话〉", pigment: C.ochre, sketch: SKETCH.sun },
    ],
  },
  essay: {
    kicker: "〈NOTE 02〉",  // 编号或日期，12 个字符内
    title: "〈随笔标题〉",  // 一行，12 字内
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 每段三行内，每行 22 字
    quote: "〈一句最想留下的话〉",  // 一行，18 字内
    pigment: C.sap,
    sketch: SKETCH.leaf,
  },
  numbers: {
    title: "〈一句话：用几个数说这一程〉",  // 一行，16 字内
    items: [
      { n: "14", unit: "〈公里〉", label: "〈这个数是什么〉", pigment: C.indigo },  // n 4 个字符内；unit 2 字内；label 两行内，每行 11 字
      { n: "6", unit: "〈小时〉", label: "〈这个数是什么〉", pigment: C.sap },
      { n: "980", unit: "〈米〉", label: "〈这个数是什么〉", pigment: C.ochre },
    ],
    note: "〈一句话：这些数说明什么〉",  // 一行，30 字内
  },
  closing: {
    line: "〈一句结语〉",  // 一行，12 字内
    note: "〈下一站、联系方式或致谢〉",  // 一行，30 字内
    ridges: [[46, 30, 40, 24, 36, 28, 34], [74, 58, 66, 54, 64, 60]],
  },
};
// </content>

// ======================================================================
// 第 1 页 · 远山封面（ridges）：上方标题，右上季节；下方整幅远山带，一个太阳色斑和三只飞鸟。
// ======================================================================
const COVER_ART = { x: 0, y: 1.9, w: PW, h: 3.725 };
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(painting(COVER_ART, 2611, [
  dotLayer(COVER_ART, [78, 22], 6, C.ochre),
  ...ridgeLayers(CONTENT.cover.ridges, [C.indigo, C.sap]),
  birdsLayer([[58, 30], [62.5, 26], [66, 31]]),
], "水彩远山与墨线山脊，天上一轮淡日和几只飞鸟"));
cover.add(
  createText({ content: CONTENT.cover.title, position: "absolute", x: L, y: 0.55, width: 6, height: 0.8,
    fontFamily: TITLE, fontSize: 40, fontWeight: "bold", color: C.ink, letterSpacing: 6 }),
  createText({ content: CONTENT.cover.subtitle, position: "absolute", x: L + 0.02, y: 1.32, width: 6, height: 0.4,
    fontFamily: BODY, fontSize: 16, color: C.muted }),
  createText({ content: CONTENT.season, position: "absolute", x: 6.6, y: 0.7, width: R - 6.6, height: 0.35,
    fontFamily: NUM, fontSize: 14, color: C.rust, letterSpacing: 2, textAlign: "right" }),
);

// ======================================================================
// 第 2 页 · 色斑封面（blot）：左侧季节、两行标题、副题和落款；右侧一大块色斑，压一幅墨线小画。
// ======================================================================
const BLOT_ART = { x: 5.3, y: 0.85, w: 3.9, h: 3.9 };
const coverBlot = createSlide({ slideKey: "cover-blot", background: { color: C.paper } });
coverBlot.add(painting(BLOT_ART, 1408, [
  blotLayer(CONTENT.coverBlot.pigment, 100),
  inkLayer(CONTENT.coverBlot.sketch, 0.3),
], "一大块水彩色斑，上面一幅墨线速写"));
coverBlot.add(
  createText({ content: CONTENT.season, position: "absolute", x: L, y: 1.2, width: 4.4, height: 0.35,
    fontFamily: NUM, fontSize: 14, color: C.rust, letterSpacing: 2 }),
  createText({ content: CONTENT.coverBlot.title, position: "absolute", x: L, y: 1.62, width: 4.4, height: 1.5,
    fontFamily: TITLE, fontSize: 40, fontWeight: "bold", color: C.ink, letterSpacing: 6, lineHeight: 1.15 }),
  createText({ content: CONTENT.coverBlot.subtitle, position: "absolute", x: L + 0.02, y: 3.25, width: 4.2, height: 0.7,
    fontFamily: BODY, fontSize: 16, color: C.muted }),
  createText({ content: CONTENT.coverBlot.note, position: "absolute", x: L + 0.02, y: 4.55, width: 4.2, height: 0.35,
    fontFamily: BODY, fontSize: 14, color: C.muted }),
);

// ======================================================================
// 第 3 页 · 路线页：左上标题和导语；中间一条穿过各站的钢笔路线；站名和说明对齐站点，排在路线图下方。
// ======================================================================
const ROUTE_ART = { x: L, y: 1.65, w: CW, h: 1.75 };
const STOP_W = 1.6;
const route = createSlide({ slideKey: "route", background: { color: C.paper } });
route.add(
  createText({ content: CONTENT.route.title, position: "absolute", x: L, y: 0.5, width: CW, height: 0.6,
    fontFamily: TITLE, fontSize: 28, fontWeight: "bold", color: C.ink }),
  createText({ content: CONTENT.route.lead, position: "absolute", x: L + 0.02, y: 1.12, width: CW, height: 0.4,
    fontFamily: BODY, fontSize: 15, color: C.muted }),
  painting(ROUTE_ART, 905, routeLayers(ROUTE_ART, CONTENT.route.stops), "一条手绘路线依次经过几处站点，每站一个小色斑"),
);
CONTENT.route.stops.forEach((stop) => {
  const x = ROUTE_ART.x + (stop.at[0] / 100) * ROUTE_ART.w - STOP_W / 2;
  route.add(
    createText({ content: stop.name, position: "absolute", x, y: 3.55, width: STOP_W, height: 0.4,
      fontFamily: TITLE, fontSize: 16, fontWeight: "bold", color: C.ink, textAlign: "center" }),
    createText({ content: stop.note, position: "absolute", x, y: 3.95, width: STOP_W, height: 0.7,
      fontFamily: BODY, fontSize: 14, color: C.muted, textAlign: "center" }),
  );
});

// ======================================================================
// 第 4 页 · 章节页：左侧色斑加手绘圈，圈里是大编号；右侧章节名和一句导语。
// ======================================================================
const CHAPTER_ART = { x: 0.9, y: 0.9, w: 3.8, h: 3.8 };
const chapter = createSlide({ slideKey: "chapter", background: { color: C.paper } });
chapter.add(
  painting(CHAPTER_ART, 77, [blotLayer(CONTENT.chapter.pigment, 110), ringLayer()], "水彩圆斑与手绘墨圈"),
  createText({ content: CONTENT.chapter.no, position: "absolute", x: CHAPTER_ART.x, y: 2.05, width: CHAPTER_ART.w, height: 1.4,
    fontFamily: NUM, fontSize: 88, color: C.ink, textAlign: "center" }),
  createText({ content: CONTENT.chapter.title, position: "absolute", x: 5.3, y: 2.0, width: 4.1, height: 0.7,
    fontFamily: TITLE, fontSize: 32, fontWeight: "bold", color: C.ink }),
  createText({ content: CONTENT.chapter.lead, position: "absolute", x: 5.3, y: 2.78, width: 4.1, height: 0.8,
    fontFamily: BODY, fontSize: 16, color: C.muted }),
);

// ======================================================================
// 第 5 页 · 三个看点：每栏一幅小画（色斑 + 墨线小画），下面名称与说明。
// ======================================================================
const trio = createSlide({ slideKey: "trio", background: { color: C.paper } });
trio.add(
  createText({ content: CONTENT.trio.title, position: "absolute", x: L, y: 0.5, width: CW, height: 0.6,
    fontFamily: TITLE, fontSize: 28, fontWeight: "bold", color: C.ink }),
  createText({ content: CONTENT.trio.lead, position: "absolute", x: L + 0.02, y: 1.12, width: CW, height: 0.4,
    fontFamily: BODY, fontSize: 15, color: C.muted }),
);
CONTENT.trio.items.forEach((item, i) => {
  const box = { x: L + i * 3.0, y: 1.75, w: 2.6, h: 2.0 };
  trio.add(
    painting(box, 300 + i, [blotLayer(item.pigment, 110), inkLayer(item.sketch, 0.45)], "水彩色斑与墨线小画"),
    createText({ content: item.title, position: "absolute", x: box.x, y: 3.9, width: box.w, height: 0.45,
      fontFamily: TITLE, fontSize: 20, fontWeight: "bold", color: C.ink }),
    createText({ content: item.text, position: "absolute", x: box.x, y: 4.38, width: box.w, height: 0.8,
      fontFamily: BODY, fontSize: 14, color: C.muted }),
  );
});

// ======================================================================
// 第 6 页 · 随笔页：左侧编号、标题、两段正文和一句留言；右侧一幅竖长的页边小画。
// ======================================================================
const ESSAY_ART = { x: 6.3, y: 0.75, w: 3.1, h: 4.1 };
const essay = createSlide({ slideKey: "essay", background: { color: C.paper } });
essay.add(
  painting(ESSAY_ART, 6202, [blotLayer(CONTENT.essay.pigment, 120), inkLayer(CONTENT.essay.sketch, 0.35)], "竖长的水彩色斑与墨线小画"),
  createText({ content: CONTENT.essay.kicker, position: "absolute", x: L, y: 0.75, width: 5.3, height: 0.35,
    fontFamily: NUM, fontSize: 14, color: C.rust, letterSpacing: 2 }),
  createText({ content: CONTENT.essay.title, position: "absolute", x: L, y: 1.12, width: 5.3, height: 0.6,
    fontFamily: TITLE, fontSize: 28, fontWeight: "bold", color: C.ink }),
  createText({ content: CONTENT.essay.paragraphs[0], position: "absolute", x: L, y: 1.95, width: 5.3, height: 1.05,
    fontFamily: BODY, fontSize: 15, color: C.ink, lineHeight: 1.5 }),
  createText({ content: CONTENT.essay.paragraphs[1], position: "absolute", x: L, y: 3.1, width: 5.3, height: 1.05,
    fontFamily: BODY, fontSize: 15, color: C.ink, lineHeight: 1.5 }),
  createShape({ x: L, y: 4.38, w: 0.5, h: 0.02, fill: C.rust, role: "decoration" }),
  createText({ content: CONTENT.essay.quote, position: "absolute", x: L, y: 4.48, width: 5.3, height: 0.45,
    fontFamily: TITLE, fontSize: 18, color: C.ink }),
);

// ======================================================================
// 第 7 页 · 数字页：三块淡色斑各托一个大数字，下面一句说明；页底一句总结。
// ======================================================================
const numbers = createSlide({ slideKey: "numbers", background: { color: C.paper } });
numbers.add(createText({ content: CONTENT.numbers.title, position: "absolute", x: L, y: 0.5, width: CW, height: 0.6,
  fontFamily: TITLE, fontSize: 28, fontWeight: "bold", color: C.ink }));
CONTENT.numbers.items.forEach((item, i) => {
  const box = { x: L + i * 3.0, y: 1.4, w: 2.6, h: 2.0 };
  numbers.add(
    painting(box, 700 + i, [blotLayer(item.pigment, 70)], "淡淡的水彩色斑"),
    createText({
      content: [
        { text: item.n, style: { fontFamily: NUM, fontSize: 54, color: C.ink } },
        { text: " " + item.unit, style: { fontFamily: TITLE, fontSize: 18, color: C.ink } },
      ],
      position: "absolute", x: box.x, y: 1.95, width: box.w, height: 0.9, textAlign: "center",
    }),
    createText({ content: item.label, position: "absolute", x: box.x, y: 3.6, width: box.w, height: 0.7,
      fontFamily: BODY, fontSize: 15, color: C.muted, textAlign: "center" }),
  );
});
numbers.add(createText({ content: CONTENT.numbers.note, position: "absolute", x: L, y: 4.6, width: CW, height: 0.4,
  fontFamily: BODY, fontSize: 15, color: C.ink }));

// ======================================================================
// 第 8 页 · 结尾页：中间一句结语和一行说明；页底一条矮一些的远山带。
// ======================================================================
const CLOSING_ART = { x: 0, y: 3.35, w: PW, h: 2.275 };
const closing = createSlide({ slideKey: "closing", background: { color: C.paper } });
closing.add(
  painting(CLOSING_ART, 8120, ridgeLayers(CONTENT.closing.ridges, [C.indigo, C.sap]), "页底的水彩远山与墨线山脊"),
  createText({ content: CONTENT.closing.line, position: "absolute", x: L, y: 1.15, width: CW, height: 0.7,
    fontFamily: TITLE, fontSize: 32, fontWeight: "bold", color: C.ink, letterSpacing: 4, textAlign: "center" }),
  createText({ content: CONTENT.closing.note, position: "absolute", x: L, y: 1.95, width: CW, height: 0.4,
    fontFamily: BODY, fontSize: 15, color: C.muted, textAlign: "center" }),
  createText({ content: CONTENT.season, position: "absolute", x: L, y: 2.45, width: CW, height: 0.35,
    fontFamily: NUM, fontSize: 14, color: C.rust, letterSpacing: 2, textAlign: "center" }),
);

compose({
  title: "灵感 · 水彩手账",
  slides: [cover, coverBlot, route, chapter, trio, essay, numbers, closing],
  theme: {
    colors: { accent1: C.indigo, accent2: C.sap, accent3: C.ochre, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: TITLE, minor: BODY },
    chart: { palette: [C.indigo, C.sap, C.ochre] },
    reading: "present",
    direction,
  },
});
