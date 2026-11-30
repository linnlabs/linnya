// 灵感「实验手记」样张：9 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *_ASPECT 改成真实原图的宽高比（像素宽 / 高）。图解按本稿的机理重画，坐标换算函数照用。

const PW = 10;
const PH = 5.625;

// ---------- 视觉系统 ----------
// 三种颜色各有固定含义，全稿不换：能量（琥珀）、主角物质（绿）、水与气体（蓝）；碳和其他输入用灰。
const C = {
  paper: "#FFFFFF",
  grid: "#E3EBE7",      // 图区网格，只铺在图解后面
  tintEnergy: "#FBF2E2",
  tintMain: "#E6F2EB",
  tintNeutral: "#F2F5F3",
  ink: "#1B2420",
  muted: "#5B6762",
  rule: "#D3DDD8",
  main: "#2F8F5B",      // 主角物质：编号、图号、阶段二
  energy: "#D58D14",    // 能量：只用在箭头、色块、图形上
  energyText: "#9A5F00",// 需要写成文字时的能量色（对比度够）
  water: "#2B6CB0",
  carbon: "#7A808A",
};
const SANS = "Microsoft YaHei";
const MONO = "Consolas";        // 图号、编号、坐标、页码

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "lab-notebook", version: 2, cover: "slide-strips" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.main, C.energy, C.water, C.carbon, C.energyText],
    chart: [C.main, C.energy, C.water, C.carbon],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SANS, MONO, "Georgia"],
};

// <images>
const IMAGES = {
  macro: "conversation:/assets/REPLACE-macro.jpg",        // 封面：一张能看清结构的微距照片，画面要连续
  macroAspect: 1.372,
  detail: "conversation:/assets/REPLACE-detail.jpg",      // 目标页：一张局部特写，放进圆形视野
  detailAspect: 1.641,
  half: "conversation:/assets/REPLACE-half.jpg",          // 半版图封面：一张满高照片占左半页，竖幅或横幅都行
  explain: "conversation:/assets/REPLACE-explain.jpg",    // 讲解页：一张能看清结构的照片
};
// </images>

// <content>
const CONTENT = {
  cover: {
    course: "〈学科 · 年级 · 章节〉",
    title: "〈课题〉",  // 2–6 字
    subtitle: "〈一句话点出核心问题〉",  // 8–14 字
    formula: "A+B\\rightarrow C+D",
    formulaAlt: "〈公式读法〉",
    formulaNote: "〈条件或场所〉",  // 12 字内
    footer: "〈课时 · 用途〉",
    credit: "〈照片来源与许可〉",
  },
  coverHalf: {
    course: "〈学科 · 年级 · 章节〉",
    title: "〈课题〉",  // 2–6 字
    question: "〈用一个问句点出核心问题〉",  // 16 字内
    intro: "〈两三句导语：这节课从哪里看起〉",  // 60 字内
    footer: "〈课时 · 用途〉",
    credit: "〈照片来源与许可〉",
  },
  goals: {
    title: "〈这节课的目标〉",
    items: ["〈目标一：动词开头〉", "〈目标二：动词开头〉", "〈目标三：动词开头〉"],  // 24 字内
    lens: "〈圆里放大的是什么〉",  // 12 字内
    credit: "〈照片来源与许可〉",
  },
  explain: {
    header: "〈课题 · 小节〉",
    figure: "图 2",
    title: "〈这一页的结论〉",  // 14 字内
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 合计 90 字内
    term: "〈关键词〉",  // 6 字内
    termNote: "〈关键词的一句解释〉",  // 24 字内
    caption: "〈照片是什么〉",  // 16 字内
    credit: "〈照片来源与许可〉",
  },
  stages: {
    header: "〈课题 · 小节〉",
    figure: "图 3",
    stageA: { name: "〈阶段一〉", place: "〈发生在哪里〉" },
    stageB: { name: "〈阶段二〉", place: "〈发生在哪里〉" },
    inputs: { energy: "〈能量输入〉", water: "〈物质输入〉", carbon: "〈气体输入〉" },
    outputs: { gas: "〈气体产物〉", main: "〈主要产物〉" },
    forward: "〈阶段一交给阶段二的〉",
    back: "〈阶段二还回来的〉",
    caption: "〈一句结论〉",  // 两个阶段分别在哪里、做什么，18 字内，要一行放下
    explain: "〈补充一句〉",  // 24 字内
    legend: ["〈编号一说明〉", "〈编号二说明〉", "〈编号三说明〉"],  // 12 字内
  },
  curve: {
    header: "〈课题 · 小节〉",
    figure: "图 5",
    xAxis: "〈横轴变量〉",
    yAxis: "〈纵轴变量〉",
    zones: [
      { name: "〈区段一〉", body: "〈这一段谁在限制〉" },  // 14 字内
      { name: "〈区段二〉", body: "〈这一段谁在限制〉" },  // 14 字内
    ],
    points: ["〈关键点一〉", "〈关键点二〉"],
    caption: "〈一句结论〉",  // 18 字内
    explain: "〈补充一句〉",  // 24 字内
  },
  compare: {
    header: "〈课题 · 小节〉",
    title: "〈两样东西差在哪〉",  // 14 字内
    sides: [
      { name: "〈甲〉", place: "〈一句定位〉" },  // name 8 字内；place 14 字内
      { name: "〈乙〉", place: "〈一句定位〉" },
    ],
    rows: [
      ["〈比较项〉", "〈甲的情况〉", "〈乙的情况〉"],  // 比较项 4 字内；情况 14 字内
      ["〈比较项〉", "〈甲的情况〉", "〈乙的情况〉"],
      ["〈比较项〉", "〈甲的情况〉", "〈乙的情况〉"],
    ],
    link: "〈一句话：两者怎样连起来〉",  // 30 字内
  },
  experiment: {
    number: "实验 01",
    title: "〈实验名〉",  // 10 字内
    who: "〈人物 · 年份 · 国家〉",
    year: "〈年份〉",
    rows: [
      ["问题", "〈想弄清什么〉"],  // 24 字内
      ["做法", "〈怎么做〉"],  // 30 字内
      ["现象", "〈看到了什么〉"],  // 24 字内
      ["结论", "〈说明了什么〉"],  // 24 字内
    ],
    figureNote: "〈装置示意的说明〉",  // 16 字内
  },
  experimentSteps: {
    number: "实验 02",
    title: "〈实验名〉",  // 10 字内
    who: "〈人物 · 年份 · 国家〉",
    year: "〈年份〉",
    steps: [
      { name: "〈第一步〉", body: "〈做了什么〉" },  // name 6 字内；body 三行内，每行 8 字
      { name: "〈第二步〉", body: "〈做了什么〉" },
      { name: "〈第三步〉", body: "〈做了什么〉" },
      { name: "〈第四步〉", body: "〈做了什么〉" },
    ],
    result: "〈结论：说明了什么〉",  // 36 字内
  },
};
// </content>

// ---------- 通用几何 ----------

// 照片按 cover 铺满一个“虚拟画框”时，画框里任意一块 box 露出原图的哪一部分；几块共用一个画框，拼起来画面连续。
function frameCrop(imageAspect, frame, box) {
  const frameAspect = frame.w / frame.h;
  let vx = 0;
  let vy = 0;
  let vw = 1;
  let vh = 1;
  if (imageAspect > frameAspect) {
    vw = frameAspect / imageAspect;
    vx = (1 - vw) / 2;
  } else {
    vh = imageAspect / frameAspect;
    vy = (1 - vh) / 2;
  }
  return {
    left: vx + (vw * (box.x - frame.x)) / frame.w,
    right: 1 - (vx + (vw * (box.x + box.w - frame.x)) / frame.w),
    top: vy + (vh * (box.y - frame.y)) / frame.h,
    bottom: 1 - (vy + (vh * (box.y + box.h - frame.y)) / frame.h),
  };
}

// 图区坐标：图解的 SVG 用 1 单位 = 0.01 英寸，文字标签用同一套坐标换算到页面，箭头和标签不会对不上。
function figurePoint(frame, u, v) {
  return { x: frame.x + u / 100, y: frame.y + v / 100 };
}

// 图区底下的浅网格：一张装饰 SVG，只放在图解后面，不铺到文字区。
function gridGraphic(frame) {
  const w = Math.round(frame.w * 100);
  const h = Math.round(frame.h * 100);
  let d = "";
  for (let u = 0; u <= w; u += 25) d += "M" + u + " 0V" + h;
  for (let v = 0; v <= h; v += 25) d += "M0 " + v + "H" + w;
  return createSvgGraphic({
    source: '<svg viewBox="0 0 ' + w + " " + h + '"><path d="' + d + '" fill="none" stroke="' + C.grid + '" stroke-width="1"/></svg>',
    x: frame.x, y: frame.y, w: frame.w, h: frame.h, decorative: true,
  });
}

// 编号圆点：图上标号，和图注下的图例一一对应。圆是形状，数字是单独的 label 文字（形状里的文字按正文算字号下限）。
function marker(n, x, y) {
  return [
    createShape({ x: x - 0.14, y: y - 0.14, w: 0.28, h: 0.28, geometry: "ellipse", fill: C.main }),
    createText({ content: String(n), role: "label", x: x - 0.2, y: y - 0.115, w: 0.4, textAlign: "center", fontSize: 11, fontWeight: "bold", fontFamily: MONO, color: "#FFFFFF" }),
  ];
}

// 页眉行：左边课题与小节，右边图号；所有内页同一位置。
function header(left, right) {
  const nodes = [createText({ content: left, role: "label", x: 0.45, y: 0.22, fontSize: 11, fontFamily: SANS, color: C.muted })];
  if (right) nodes.push(createText({ content: right, role: "label", right: 0.45, y: 0.22, fontSize: 11, fontFamily: MONO, color: C.main }));
  return nodes;
}

// 图注：图号、一句结论（就是这一页的标题）、一句补充；放在图下面，替代页顶标题。
function caption(figure, title, explain) {
  return [
    createText({ content: figure, role: "label", x: 0.6, y: 4.42, fontSize: 12, fontFamily: MONO, color: C.main }),
    createText({ content: title, x: 1.35, y: 4.32, w: 5.0, fontSize: 20, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: explain, x: 1.35, y: 4.85, w: 5.0, fontSize: 14, fontFamily: SANS, color: C.muted }),
  ];
}

function pageNumber(n) {
  return createText({ content: String(n).padStart(2, "0"), role: "page-number", right: 0.45, y: 5.22, fontSize: 10, fontFamily: MONO, color: C.muted });
}

// ---------- 第 1 页 · 封面写法「错落玻片」
const SLICE_FRAME = { x: 5.1, y: 0.45, w: 4.5, h: 4.75 };
const SLICE_W = 1.02;
const SLICE_GAP = 0.14;
const SLICE_TOP = [0, 0.32, 0.12, 0.45];

const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
for (let i = 0; i < 4; i++) {
  const box = { x: SLICE_FRAME.x + i * (SLICE_W + SLICE_GAP), y: SLICE_FRAME.y + SLICE_TOP[i], w: SLICE_W, h: SLICE_FRAME.h - 0.45 };
  cover.add(createImage({ src: IMAGES.macro, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover", crop: frameCrop(IMAGES.macroAspect, SLICE_FRAME, box) }));
}
cover.add(
  createText({ content: CONTENT.cover.course, role: "label", x: 0.6, y: 0.6, fontSize: 12, fontFamily: SANS, color: C.main, letterSpacing: 2 }),
  createText({ content: CONTENT.cover.title, x: 0.6, y: 1.2, w: 4.3, fontSize: 54, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.cover.subtitle, x: 0.6, y: 2.25, w: 4.3, fontSize: 16, fontFamily: SANS, color: C.muted }),
  createFormula({ latex: CONTENT.cover.formula, fontSize: 20, color: C.main, align: "left", altText: CONTENT.cover.formulaAlt, x: 0.6, y: 3.0, w: 4.3, h: 0.5 }),
  createText({ content: CONTENT.cover.formulaNote, role: "label", x: 0.6, y: 3.62, fontSize: 12, fontFamily: SANS, color: C.energyText }),
  createText({ content: CONTENT.cover.footer, role: "label", x: 0.6, y: 4.75, fontSize: 12, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.cover.credit, role: "source", right: 0.4, y: 5.3, fontSize: 8, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 2 页 · 封面写法「半版图」
// 左半页一张满高照片出血；右半页像书的扉页：课程标签、大标题、问句副题、一条短线和一段导语。
const HALF_W = 4.8;
const coverHalf = createSlide({ slideKey: "cover-half", background: { color: C.paper } });
coverHalf.add(
  createImage({ src: IMAGES.half, x: 0, y: 0, w: HALF_W, h: PH, fitMode: "cover" }),
  createText({ content: CONTENT.coverHalf.course, role: "label", x: 5.3, y: 0.95, fontSize: 12, fontFamily: SANS, color: C.main, letterSpacing: 2 }),
  createText({ content: CONTENT.coverHalf.title, x: 5.3, y: 1.3, w: 4.3, fontSize: 48, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.coverHalf.question, x: 5.3, y: 2.3, w: 4.2, fontSize: 18, fontFamily: SANS, color: C.main }),
  createShape({ x: 5.4, y: 2.95, w: 0.5, h: 0.035, fill: C.main }),
  createText({ content: CONTENT.coverHalf.intro, x: 5.3, y: 3.12, w: 4.1, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.5 }),
  createText({ content: CONTENT.coverHalf.footer, role: "label", x: 5.3, y: 4.75, fontSize: 12, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.coverHalf.credit, role: "source", right: 0.4, y: 5.3, fontSize: 8, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 3 页 · 目标页
const LENS = { x: 5.95, y: 0.7, d: 3.55 };

const goals = createSlide({ slideKey: "goals", background: { color: C.paper } });
goals.add(
  createText({ content: CONTENT.goals.title, x: 0.6, y: 0.5, w: 4.8, fontSize: 30, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createImage({ src: IMAGES.detail, x: LENS.x, y: LENS.y, w: LENS.d, h: LENS.d, fitMode: "cover", maskShape: "circle" }),
  createShape({ x: LENS.x - 0.14, y: LENS.y - 0.14, w: LENS.d + 0.28, h: LENS.d + 0.28, geometry: "ellipse", role: "decoration", fill: { color: "#000000", transparency: 100 }, border: { color: C.main, width: 1 } }),
  createText({ content: CONTENT.goals.lens, role: "caption", x: LENS.x, y: LENS.y + LENS.d + 0.25, w: LENS.d, textAlign: "center", fontSize: 12, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.goals.credit, role: "source", x: LENS.x, y: LENS.y + LENS.d + 0.58, w: LENS.d, textAlign: "center", fontSize: 8, fontFamily: SANS, color: C.muted }),
);
CONTENT.goals.items.forEach((item, i) => {
  const y = 1.45 + i * 1.05;
  goals.add(
    createText({ content: "0" + (i + 1), role: "label", x: 0.6, y: y - 0.06, fontSize: 26, fontFamily: MONO, color: C.main }),
    createText({ content: item, x: 1.45, y: y, w: 3.9, fontSize: 18, fontFamily: SANS, color: C.ink, lineHeight: 1.15 }),
  );
});
goals.add(pageNumber(3));

// ---------- 第 4 页 · 讲解页
// 文字较多的讲解：左边结论式标题、两段话和一个浅绿底的关键词框；右边一张照片，图号和图注写在照片下面。
const PHOTO = { x: 5.6, y: 0.75, w: 3.85, h: 3.3 };
const explain = createSlide({ slideKey: "explain", background: { color: C.paper } });
explain.add(
  ...header(CONTENT.explain.header, CONTENT.explain.figure),
  createText({ content: CONTENT.explain.title, x: 0.6, y: 0.7, w: 4.7, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.explain.paragraphs.join("\n\n"), x: 0.6, y: 1.45, w: 4.6, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.55 }),
  createShape({ x: 0.7, y: 3.95, w: 4.5, h: 0.85, fill: C.tintMain }),
  createShape({ x: 0.7, y: 3.95, w: 0.05, h: 0.85, fill: C.main }),
  createText({ content: CONTENT.explain.term, role: "label", x: 0.85, y: 4.03, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.main }),
  createText({ content: CONTENT.explain.termNote, x: 0.85, y: 4.32, w: 4.3, fontSize: 14, fontFamily: SANS, color: C.ink }),
  createImage({ src: IMAGES.explain, x: PHOTO.x, y: PHOTO.y, w: PHOTO.w, h: PHOTO.h, fitMode: "cover" }),
  createText({ content: CONTENT.explain.figure, role: "label", x: PHOTO.x - 0.1, y: PHOTO.y + PHOTO.h + 0.12, fontSize: 12, fontFamily: MONO, color: C.main }),
  createText({ content: CONTENT.explain.caption, role: "caption", x: PHOTO.x + 0.45, y: PHOTO.y + PHOTO.h + 0.12, w: PHOTO.w - 0.45, fontSize: 12, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.explain.credit, role: "source", x: PHOTO.x + 0.45, y: PHOTO.y + PHOTO.h + 0.42, w: PHOTO.w - 0.45, fontSize: 8, fontFamily: SANS, color: C.muted }),
  pageNumber(4),
);

// ---------- 第 5 页 · 机理图版
const F = { x: 0.45, y: 0.6, w: 9.1, h: 3.5 };
const ZONE_A = { u: 70, v: 70, w: 320, h: 245 };
const ZONE_B = { u: 530, v: 70, w: 320, h: 245 };

function stagesSvg() {
  const arrow = (d, color) => '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  const head = (x, y, angle, color) => '<path d="M0 0L-12 -6L-12 6Z" fill="' + color + '" transform="translate(' + x + " " + y + ") rotate(" + angle + ')"/>';
  let s = '<svg viewBox="0 0 910 350">';
  s += '<rect x="' + ZONE_A.u + '" y="' + ZONE_A.v + '" width="' + ZONE_A.w + '" height="' + ZONE_A.h + '" rx="18" fill="' + C.tintEnergy + '" stroke="' + C.energy + '" stroke-width="1.5"/>';
  s += '<rect x="' + ZONE_B.u + '" y="' + ZONE_B.v + '" width="' + ZONE_B.w + '" height="' + ZONE_B.h + '" rx="18" fill="' + C.tintMain + '" stroke="' + C.main + '" stroke-width="1.5"/>';
  // 阶段一里的结构示意：一叠扁盘
  for (let i = 0; i < 4; i++) s += '<ellipse cx="230" cy="' + (190 + i * 24) + '" rx="78" ry="13" fill="#F3D9A6" stroke="#C98612" stroke-width="1.5"/>';
  // 阶段二里的循环：带箭头的圆
  s += '<path d="M690 150a52 52 0 1 1 -48 32" fill="none" stroke="' + C.main + '" stroke-width="5" stroke-linecap="round"/>';
  s += head(642, 182, 112, C.main);
  // 输入输出
  s += arrow("M150 8l16 22l-14 8l20 30", C.energy) + head(172, 68, 56, C.energy);                 // 能量输入
  s += arrow("M10 290H62", C.water) + head(68, 290, 0, C.water);                                    // 物质输入
  s += arrow("M330 70V18", C.water) + head(330, 12, -90, C.water);                                  // 气体产物
  s += arrow("M398 150H516", C.energy) + head(522, 150, 0, C.energy);                               // 交给阶段二
  s += arrow("M522 255H404", C.carbon) + head(398, 255, 180, C.carbon);                             // 还回阶段一
  s += arrow("M760 8V62", C.carbon) + head(760, 68, 90, C.carbon);                                  // 气体输入
  s += arrow("M850 290H896", C.main) + head(902, 290, 0, C.main);                                   // 主要产物
  return s + "</svg>";
}

function figureLabel(text, u, v, color, width) {
  const p = figurePoint(F, u, v);
  return createText({ content: text, role: "label", x: p.x, y: p.y, w: width, fontSize: 12, fontFamily: SANS, color: color });
}

const stages = createSlide({ slideKey: "stages", background: { color: C.paper } });
stages.add(
  ...header(CONTENT.stages.header, CONTENT.stages.figure),
  gridGraphic(F),
  createSvgGraphic({ source: stagesSvg(), x: F.x, y: F.y, w: F.w, h: F.h, decorative: true }),
  figureLabel(CONTENT.stages.stageA.name, ZONE_A.u + 18, ZONE_A.v + 12, C.ink, 2.0),
  figureLabel(CONTENT.stages.stageA.place, ZONE_A.u + 18, ZONE_A.v + 38, C.muted, 2.0),
  figureLabel(CONTENT.stages.stageB.name, ZONE_B.u + 18, ZONE_B.v + 12, C.ink, 2.0),
  figureLabel(CONTENT.stages.stageB.place, ZONE_B.u + 18, ZONE_B.v + 38, C.muted, 2.0),
  figureLabel(CONTENT.stages.inputs.energy, 185, 8, C.energyText, 1.4),
  figureLabel(CONTENT.stages.inputs.water, 0, 300, C.water, 0.62),
  figureLabel(CONTENT.stages.outputs.gas, 345, 6, C.water, 1.3),
  figureLabel(CONTENT.stages.forward, 400, 106, C.energyText, 1.3),
  figureLabel(CONTENT.stages.back, 405, 264, C.carbon, 1.25),
  figureLabel(CONTENT.stages.inputs.carbon, 775, 8, C.carbon, 1.3),
  figureLabel(CONTENT.stages.outputs.main, 853, 298, C.main, 0.56),
);
[[1, 150, 175], [2, 462, 196], [3, 700, 202]].forEach((m) => {
  const p = figurePoint(F, m[1], m[2]);
  stages.add(...marker(m[0], p.x, p.y));
});
stages.add(...caption(CONTENT.stages.figure, CONTENT.stages.caption, CONTENT.stages.explain));
CONTENT.stages.legend.forEach((text, i) => {
  stages.add(
    ...marker(i + 1, 6.75, 4.5 + i * 0.32),
    createText({ content: text, role: "label", x: 7.0, y: 4.39 + i * 0.32, w: 2.6, fontSize: 12, fontFamily: SANS, color: C.ink }),
  );
});

// ---------- 第 6 页 · 概念曲线 + 分区底色
const G = { x: 0.9, y: 0.7, w: 8.2, h: 3.2 };
const ZERO_V = 230;          // 纵轴的零点在图区里的位置（单位 0.01 英寸）
const SPLIT_U = 426;         // 曲线进入平台的位置，分区就从这里分开
const KEY_POINTS = [[74, 230], [426, 48]];

function curveSvg() {
  let s = '<svg viewBox="0 0 820 320">';
  s += '<rect x="0" y="0" width="' + SPLIT_U + '" height="320" fill="' + C.tintEnergy + '"/>';
  s += '<rect x="' + SPLIT_U + '" y="0" width="' + (820 - SPLIT_U) + '" height="320" fill="' + C.tintMain + '"/>';
  s += '<path d="M0 320V6M0 ' + ZERO_V + 'H812" fill="none" stroke="' + C.ink + '" stroke-width="1.5"/>';
  s += '<path d="M0 0L-5 10H5Z" fill="' + C.ink + '"/><path d="M820 ' + ZERO_V + 'L810 ' + (ZERO_V - 5) + "V" + (ZERO_V + 5) + 'Z" fill="' + C.ink + '"/>';
  s += '<path d="M0 270C120 230 180 90 330 60C450 40 600 38 820 38" fill="none" stroke="' + C.main + '" stroke-width="4" stroke-linecap="round"/>';
  return s + "</svg>";
}

const curve = createSlide({ slideKey: "curve", background: { color: C.paper } });
curve.add(
  ...header(CONTENT.curve.header, CONTENT.curve.figure),
  createSvgGraphic({ source: curveSvg(), x: G.x, y: G.y, w: G.w, h: G.h, decorative: true }),
  createShape({ x: G.x + SPLIT_U / 100 - 0.006, y: G.y, w: 0.012, h: G.h, fill: C.rule, role: "decoration" }),
);
KEY_POINTS.forEach((pt, i) => {
  const p = figurePoint(G, pt[0], pt[1]);
  curve.add(createShape({ x: p.x - 0.06, y: p.y - 0.06, w: 0.12, h: 0.12, geometry: "ellipse", fill: C.paper, border: { color: C.main, width: 2 }, role: "decoration" }));
});
const P1 = figurePoint(G, 8, 150);
const P2 = figurePoint(G, 445, 66);
curve.add(
  createText({ content: CONTENT.curve.points[0], role: "label", x: P1.x, y: P1.y, fontSize: 12, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.curve.points[1], role: "label", x: P2.x, y: P2.y, fontSize: 12, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.curve.yAxis, role: "label", x: G.x + 0.12, y: G.y - 0.02, fontSize: 12, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.curve.xAxis, role: "label", right: PW - G.x - G.w, y: G.y + 2.98, fontSize: 12, fontFamily: SANS, color: C.muted }),
);
[{ u: 110, zone: CONTENT.curve.zones[0] }, { u: SPLIT_U + 22, zone: CONTENT.curve.zones[1] }].forEach((z) => {
  const p = figurePoint(G, z.u, 246);
  curve.add(
    createText({ content: z.zone.name, role: "label", x: p.x, y: p.y, w: 3.0, fontSize: 13, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: z.zone.body, role: "label", x: p.x, y: p.y + 0.27, w: 3.0, fontSize: 12, fontFamily: SANS, color: C.muted }),
  );
});
curve.add(...caption(CONTENT.curve.figure, CONTENT.curve.caption, CONTENT.curve.explain), pageNumber(6));

// ---------- 第 7 页 · 对照页
// 两样东西逐项对照：两块浅底面板，颜色照颜色含义（能量一侧用琥珀浅底，主角物质一侧用绿浅底）；面板里每行一个比较项。
const SIDE_W = 4.3;
const SIDE_TINT = [C.tintEnergy, C.tintMain];
const SIDE_INK = [C.energyText, C.main];
const compare = createSlide({ slideKey: "compare", background: { color: C.paper } });
compare.add(
  ...header(CONTENT.compare.header),
  createText({ content: CONTENT.compare.title, x: 0.6, y: 0.55, w: 8.8, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
);
CONTENT.compare.sides.forEach((side, i) => {
  const x = 0.6 + i * (SIDE_W + 0.2);
  compare.add(
    createShape({ x: x, y: 1.35, w: SIDE_W, h: 3.3, fill: SIDE_TINT[i] }),
    createText({ content: side.name, x: x + 0.15, y: 1.5, w: SIDE_W - 0.3, fontSize: 20, fontWeight: "bold", fontFamily: SANS, color: SIDE_INK[i] }),
    createText({ content: side.place, role: "label", x: x + 0.15, y: 1.95, w: SIDE_W - 0.3, fontSize: 11, fontFamily: SANS, color: C.muted }),
  );
  CONTENT.compare.rows.forEach((row, r) => {
    const y = 2.45 + r * 0.7;
    compare.add(
      createShape({ x: x + 0.25, y: y - 0.06, w: SIDE_W - 0.5, h: 0.012, fill: C.rule }),
      createText({ content: row[0], role: "label", x: x + 0.15, y: y + 0.04, fontSize: 11, fontWeight: "bold", fontFamily: SANS, color: C.muted }),
      createText({ content: row[i + 1], x: x + 1.0, y: y, w: SIDE_W - 1.1, fontSize: 14, fontFamily: SANS, color: C.ink }),
    );
  });
});
compare.add(
  createText({ content: CONTENT.compare.link, x: 0.6, y: 4.78, w: 8.8, fontSize: 14, fontFamily: SANS, color: C.ink }),
  pageNumber(7),
);

// ---------- 第 8 页 · 实验卡
const RIG = { x: 0.6, y: 1.75, w: 3.9, h: 3.2 };

function rigSvg() {
  const line = 'fill="none" stroke="' + C.ink + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"';
  let s = '<svg viewBox="0 0 390 320">';
  s += '<path d="M110 70V280Q110 300 130 300H260Q280 300 280 280V70" ' + line + "/>";               // 烧杯
  s += '<path d="M110 150H280V280Q280 300 260 300H130Q110 300 110 280Z" fill="#DCEAF6" stroke="none"/>'; // 水
  s += '<path d="M195 290V190M195 230Q170 215 160 195M195 210Q220 195 232 176M195 250Q172 242 164 226" fill="none" stroke="' + C.main + '" stroke-width="4" stroke-linecap="round"/>'; // 水草
  for (const b of [[210, 170, 6], [222, 140, 5], [204, 118, 4], [182, 160, 5]]) s += '<circle cx="' + b[0] + '" cy="' + b[1] + '" r="' + b[2] + '" fill="none" stroke="' + C.water + '" stroke-width="2"/>'; // 气泡
  s += '<circle cx="340" cy="50" r="20" fill="#F6DDA9" stroke="' + C.energy + '" stroke-width="2.5"/>';     // 光源
  s += '<path d="M318 70L290 98M330 82L306 118M308 60L276 82" fill="none" stroke="' + C.energy + '" stroke-width="2.5" stroke-linecap="round"/>';
  return s + "</svg>";
}

const experiment = createSlide({ slideKey: "experiment", background: { color: C.paper } });
experiment.add(
  createText({ content: CONTENT.experiment.year, role: "decoration", right: 0.4, y: 0.12, fontSize: 90, fontFamily: "Georgia", color: C.main, opacity: 0.1, lineHeight: 1 }),
  createText({ content: CONTENT.experiment.number, role: "label", x: 0.6, y: 0.42, fontSize: 12, fontFamily: MONO, color: C.main }),
  createText({ content: CONTENT.experiment.title, x: 0.6, y: 0.68, w: 6.5, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.experiment.who, x: 0.6, y: 1.25, w: 6.5, fontSize: 14, fontFamily: SANS, color: C.muted }),
  gridGraphic(RIG),
  createSvgGraphic({ source: rigSvg(), x: RIG.x, y: RIG.y, w: RIG.w, h: RIG.h - 0.35, decorative: true }),
  createText({ content: CONTENT.experiment.figureNote, role: "caption", x: RIG.x, y: RIG.y + RIG.h - 0.3, w: RIG.w, fontSize: 12, fontFamily: SANS, color: C.muted }),
);
CONTENT.experiment.rows.forEach((row, i) => {
  const y = 1.8 + i * 0.8;
  experiment.add(
    createShape({ x: 4.95, y: y - 0.1, w: 4.6, h: 0.012, fill: C.rule }),
    createText({ content: row[0], role: "label", x: 4.95, y: y, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.main, letterSpacing: 2 }),
    createText({ content: row[1], x: 5.75, y: y - 0.03, w: 3.8, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.15 }),
  );
});
experiment.add(pageNumber(8));

// ---------- 第 9 页 · 实验卡（步骤版）
// 没有装置可画时用，和上一种实验卡换着用：顶上同样写实验编号、名称和人物；中间四步横排，Consolas 序号；底部浅绿底写结论。
const STEP_W = 8.8 / CONTENT.experimentSteps.steps.length;
const experimentSteps = createSlide({ slideKey: "experiment-steps", background: { color: C.paper } });
experimentSteps.add(
  createText({ content: CONTENT.experimentSteps.year, role: "decoration", right: 0.4, y: 0.12, fontSize: 90, fontFamily: "Georgia", color: C.main, opacity: 0.1, lineHeight: 1 }),
  createText({ content: CONTENT.experimentSteps.number, role: "label", x: 0.6, y: 0.42, fontSize: 12, fontFamily: MONO, color: C.main }),
  createText({ content: CONTENT.experimentSteps.title, x: 0.6, y: 0.68, w: 6.5, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.experimentSteps.who, x: 0.6, y: 1.25, w: 6.5, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createShape({ x: 0.7, y: 2.55, w: 8.7, h: 0.012, fill: C.rule }),
);
CONTENT.experimentSteps.steps.forEach((step, i) => {
  const x = 0.6 + i * STEP_W;
  experimentSteps.add(
    createText({ content: "0" + (i + 1), role: "label", x: x, y: 1.95, fontSize: 26, fontFamily: MONO, color: C.main }),
    createShape({ x: x + 0.1, y: 2.5, w: 0.12, h: 0.12, geometry: "ellipse", fill: C.main }),
    createText({ content: step.name, x: x, y: 2.75, w: STEP_W - 0.2, fontSize: 14, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: step.body, x: x, y: 3.08, w: STEP_W - 0.25, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.3 }),
  );
});
experimentSteps.add(
  createShape({ x: 0.7, y: 4.25, w: 8.7, h: 0.72, fill: C.tintMain }),
  createText({ content: "结论", role: "label", x: 0.85, y: 4.47, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.main, letterSpacing: 2 }),
  createText({ content: CONTENT.experimentSteps.result, x: 1.55, y: 4.41, w: 7.7, fontSize: 14, fontFamily: SANS, color: C.ink }),
  pageNumber(9),
);

compose({
  title: "灵感 · 实验手记",
  slides: [cover, coverHalf, goals, explain, stages, curve, compare, experiment, experimentSteps],
  theme: {
    colors: { accent1: C.main, accent2: C.energy, accent3: C.water, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.main, C.energy, C.water, C.carbon] },
    reading: "present",
    direction,
  },
});
