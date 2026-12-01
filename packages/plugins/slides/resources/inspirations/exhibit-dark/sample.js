// 灵感「展厅暗场」样张：10 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前三页是三种封面写法，ppt_direction 指定用哪一页，另两页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *_ASPECT 改成真实原图的宽高比（像素宽 / 高）。几何函数直接复制，改参数，不改公式。

const PW = 10;
const PH = 5.625;

// ---------- 视觉系统 ----------
const C = {
  stage: "#111916",     // 场景底：墨绿黑。封面、章节、器物、工艺页都用它
  glow: "#2B3934",      // 聚光中心，只出现在径向渐变里
  hall: "#EEF0EB",      // 阅读页浅底：铭文、长段落、表格才用
  ink: "#ECE7DC",       // 暗底正文
  inkDim: "#A9B3AD",    // 暗底次要文字
  label: "#84918B",     // 暗底标签、页码
  inkDark: "#17201C",   // 浅底正文
  mutedDark: "#56635D", // 浅底次要文字
  patina: "#6AA58F",    // 铜绿：编号、引线、强调
  cinnabar: "#C2513B",  // 朱砂：一页最多一处
  gold: "#C9A45C",      // 图表第三色
};
const SERIF = "SimSun";          // 标题、展示大字
const SANS = "Microsoft YaHei";  // 正文
const LABEL = SANS;              // 展签、标签：同正文字体，靠字号、颜色和字距区分
const NUM = "Georgia";           // 编号、年代、尺寸

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "exhibit-dark", version: 2, cover: "spotlight" },
  palette: {
    backgrounds: [C.stage, C.hall],
    ink: C.ink,
    muted: C.inkDim,
    accents: [C.patina, C.cinnabar, C.gold],
    chart: [C.patina, C.cinnabar, C.gold, C.inkDim],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SERIF, SANS, NUM, "KaiTi"],
};

// <images>
const IMAGES = {
  heroCutout: "conversation:/assets/REPLACE-hero-cutout.png",       // 封面主器物，`linnya image cutout` 去背
  heroAspect: 0.767,
  closeup: "conversation:/assets/REPLACE-closeup.jpg",              // 章节页：一张局部特写，画面要连续
  closeupAspect: 1.5,
  objectCutout: "conversation:/assets/REPLACE-object-cutout.png",   // 器物页：去背的器物；细节卡也从这张裁，背景是透明的，不会露出展厅墙面
  objectAspect: 0.775,
  objectPixelAspect: 1644 / 2122, // 去背图的像素宽 / 高，细节卡区域按它算
  rubbingInk: "conversation:/assets/REPLACE-rubbing-ink.png",       // 铭文页：`linnya image ink` 转成的透明墨迹
  rubbingAspect: 1.415,
  fadePhoto: "conversation:/assets/REPLACE-fade-photo.jpg",          // 渐隐封面：暗背景的器物或局部照片，主体偏右
  veilPhoto: "conversation:/assets/REPLACE-veil-photo.jpg",          // 压暗封面：纹样或微距照片，铺满后压暗
  numbersCutout: "conversation:/assets/REPLACE-numbers-cutout.png",  // 器物详解（数字版）：去背的器物
  numbersAspect: 0.767,
  essayPhoto: "conversation:/assets/REPLACE-essay-photo.jpg",        // 图文页：一张照片占左半页，竖幅或横幅都行
  pointsCutout: "conversation:/assets/REPLACE-points-cutout.png",    // 要点页：去背的器物
  pointsAspect: 0.46,
};
// </images>

// <content>
const CONTENT = {
  cover: {
    kicker: "〈场合 · 第几讲〉",  // 8–14 字
    title: "〈主题〉",  // 4–6 字
    subtitle: "〈一句话副题〉",  // 10–16 字
    ghost: "〈两个字的展示大字〉",
    exhibitName: "〈封面器物名〉",
    exhibitMeta: "〈年代 · 出土地 · 藏地〉",
    exhibitSize: "〈尺寸或重量〉",
    spine: "〈英文副题〉",  // 全大写
  },
  coverFade: {
    kicker: "〈场合 · 第几讲〉",
    title: "〈主题前半〉\n〈后半〉",  // 两行，每行 2–4 字
    subtitle: "〈一句话副题〉",  // 10–16 字
    caption: "〈封面图是什么 · 藏地〉",
  },
  coverVeil: {
    kicker: "〈场合 · 第几讲〉",
    title: "〈主题〉",  // 4–6 字
    subtitle: "〈一句话副题〉",  // 10–16 字
    caption: "〈封面图是什么 · 藏地〉",
  },
  chapter: {
    numeral: "壹",
    label: "〈第几部分〉",
    title: "〈章节名〉",  // 4–6 字
    subtitle: "〈这一章讲什么〉",  // 10–16 字
    caption: "〈特写是哪件器物的哪个部位 · 年代 · 藏地〉",
  },
  object: {
    number: "〈展品 03〉",
    name: "〈器物名〉",
    period: "〈年代与时期〉",
    facts: [
      ["出土", "〈出土地与时间〉"],
      ["藏地", "〈收藏机构〉"],
      ["尺寸", "〈主要尺寸〉"],  // 12 字内
      ["看点", "〈一句独有的看点〉"],  // 12 字内
    ],
    details: [
      { title: "〈细节一〉", body: "〈一句说明〉" },  // 9 字内
      { title: "〈细节二〉", body: "〈一句说明〉" },  // 9 字内
    ],
  },
  objectNumbers: {
    number: "〈展品 04〉",
    name: "〈器物名〉",
    period: "〈年代与时期〉",
    body: "〈两三句话：这件器物为什么重要〉",  // 60 字内
    numbers: [
      { value: "〈0〉", unit: "〈单位〉", label: "〈量什么〉" },  // value 6 个字符内；unit、label 4 字内
      { value: "〈0〉", unit: "〈单位〉", label: "〈量什么〉" },
      { value: "〈0〉", unit: "〈单位〉", label: "〈量什么〉" },
    ],
    keyNumber: 2,  // 用朱砂写的那个数（从 0 数）
  },
  essay: {
    label: "〈第几部分 · 小标题〉",
    title: "〈这一页的论点〉",  // 两行内，每行 9 字
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 一到两段，每段 60 字内
    caption: "〈左图是什么 · 年代 · 藏地〉",
  },
  points: {
    title: "〈这一页讲什么〉",  // 12 字内
    note: "〈一句话补充〉",  // 24 字内
    items: [
      { name: "〈要点一〉", body: "〈一句说明〉" },  // name 10 字内；body 两行内，每行 16 字
      { name: "〈要点二〉", body: "〈一句说明〉" },
      { name: "〈要点三〉", body: "〈一句说明〉" },
    ],
    caption: "〈器物名 · 年代 · 藏地〉",
  },
  process: {
    title: "〈流程名〉",  // 4–8 字
    note: "〈一句话说清整个流程〉",  // 16–24 字
    steps: [
      { name: "〈第一步〉", body: "〈两行内说明〉" },  // 20 字内
      { name: "〈第二步〉", body: "〈两行内说明〉" },  // 20 字内
      { name: "〈第三步〉", body: "〈两行内说明〉" },  // 20 字内
      { name: "〈第四步〉", body: "〈两行内说明〉" },  // 20 字内
    ],
  },
  reading: {
    title: "〈文献名〉",  // 竖排，6 字内
    lines: ["〈释文〉", "〈释文〉", "〈释文〉", "〈释文〉"],  // 每行 9 字内
    gloss: "〈这段文字说了什么〉",  // 一到两句，40 字内
    source: "〈拓片来源与许可〉",
    seal: "铭",
  },
};
// </content>

// ---------- 通用几何：只返回数据或节点，不建页 ----------

// 照片按 cover 铺满一个“虚拟画框”时，画框里任意一块矩形 box 露出原图的哪一部分；几块共用一个画框，拼起来画面连续。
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

// 原图上的一块区域（0–1 归一化）放大进细节卡。区域宽高比要和细节卡里的图框一致，否则 cover 会再裁一次。
function regionCrop(region) {
  return { left: region.x, right: 1 - region.x - region.w, top: region.y, bottom: 1 - region.y - region.h };
}

// 多点折线（页面英寸坐标），用作引线。盒子由点算出，不能零宽高。
function polyline(points, color, width) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const w = Math.max(Math.max(...xs) - left, 0.02);
  const h = Math.max(Math.max(...ys) - top, 0.02);
  return createShape({
    x: left, y: top, w: w, h: h,
    role: "decoration",
    geometry: {
      type: "path",
      viewBox: { width: w * 100, height: h * 100 },
      commands: points.map((p, i) => ({ type: i === 0 ? "moveTo" : "lineTo", x: (p[0] - left) * 100, y: (p[1] - top) * 100 })),
    },
    border: { color: color, width: width },
    fill: { color: "#000000", transparency: 100 },
  });
}

// 暗场的聚光：页面底写成径向渐变，中心落在主体上（0–1 页面坐标）。渐变必须直接写在 createSlide 的参数里，
// 不能由函数返回，否则类型检查会把 "radial" 放宽成 string。
// 器物落地的影子：主体底边下的一块扁椭圆径向渐变，中心最深、向外散开。
function floorShadow(box) {
  return createShape({
    x: box.x - box.w * 0.1, y: box.y + box.h - 0.22, w: box.w * 1.2, h: 0.42,
    geometry: "ellipse",
    role: "decoration",
    fill: {
      type: "radial",
      stops: [
        { color: "#000000", position: 0, opacity: 0.6 },
        { color: "#000000", position: 1, opacity: 0 },
      ],
    },
  });
}

// 页码：所有内页同一位置。
function pageNumber(n) {
  return createText({ content: String(n).padStart(2, "0"), role: "page-number", right: 0.5, y: 5.17, fontSize: 10, fontFamily: NUM, color: C.label });
}

// ---------- 第 1 页 · 封面写法「聚光主体」
const HERO = { x: 5.25, y: 0.55, h: 4.55 };
HERO.w = HERO.h * IMAGES.heroAspect;

const cover = createSlide({ slideKey: "cover", background: { gradient: { type: "radial", center: { x: 0.69, y: 0.55 }, radius: { x: 0.55, y: 0.8 }, stops: [{ color: C.glow, position: 0 }, { color: C.stage, position: 1 }] } } });
cover.add(
  createText({ content: CONTENT.cover.ghost, role: "decoration", x: 3.9, y: 0.35, fontSize: 210, fontFamily: SERIF, color: C.ink, opacity: 0.07, lineHeight: 1 }),
  floorShadow(HERO),
  createImage({ src: IMAGES.heroCutout, x: HERO.x, y: HERO.y, w: HERO.w, h: HERO.h, fitMode: "contain" }),
  createText({ content: CONTENT.cover.kicker, role: "label", x: 0.6, y: 1.05, fontSize: 12, fontFamily: LABEL, color: C.patina, letterSpacing: 3 }),
  createText({ content: CONTENT.cover.title, x: 0.6, y: 1.45, w: 4.6, fontSize: 54, fontFamily: SERIF, color: C.ink, lineHeight: 1.05 }),
  createText({ content: CONTENT.cover.subtitle, x: 0.6, y: 2.55, w: 4.4, fontSize: 16, fontFamily: SANS, color: C.inkDim }),
  createText({ content: CONTENT.cover.exhibitName, x: 0.6, y: 3.95, w: 4.2, fontSize: 16, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.cover.exhibitMeta, role: "caption", x: 0.6, y: 4.38, w: 4.4, fontSize: 12, fontFamily: LABEL, color: C.inkDim }),
  createText({ content: CONTENT.cover.exhibitSize, role: "caption", x: 0.6, y: 4.7, w: 4.4, fontSize: 12, fontFamily: LABEL, color: C.inkDim }),
  createText({ content: CONTENT.cover.spine, role: "label", x: 9.4, y: 0.6, fontSize: 12, fontFamily: NUM, color: C.label, letterSpacing: 4, writingMode: "vertical-rl" }),
);

// ---------- 第 2 页 · 封面写法「暗场渐隐」
const FADE = { x: 3.4, w: PW - 3.4 };
const coverFade = createSlide({ slideKey: "cover-fade", background: { color: C.stage } });
coverFade.add(
  createImage({ src: IMAGES.fadePhoto, x: FADE.x, y: 0, w: FADE.w, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    role: "decoration", x: FADE.x - 0.01, y: 0, w: 3.6, h: PH,
    fill: { type: "linear", direction: "to-right", stops: [{ color: C.stage, position: 0, opacity: 1 }, { color: C.stage, position: 1, opacity: 0 }] },
  }),
  createText({ content: CONTENT.coverFade.kicker, role: "label", x: 0.6, y: 1.3, fontSize: 12, fontFamily: LABEL, color: C.patina, letterSpacing: 3 }),
  createText({ content: CONTENT.coverFade.title, x: 0.6, y: 1.65, w: 4.4, fontSize: 48, fontFamily: SERIF, color: C.ink, lineHeight: 1.15 }),
  createShape({ x: 0.7, y: 3.62, w: 0.55, h: 0.035, fill: C.patina }),
  createText({ content: CONTENT.coverFade.subtitle, x: 0.6, y: 3.8, w: 4.2, fontSize: 16, fontFamily: SANS, color: C.inkDim }),
  createText({ content: CONTENT.coverFade.caption, role: "caption", x: 0.6, y: 5.0, w: 4.4, fontSize: 10, fontFamily: LABEL, color: C.label }),
);

// ---------- 第 3 页 · 封面写法「满版压暗」
const coverVeil = createSlide({ slideKey: "cover-veil", background: { color: C.stage } });
coverVeil.add(
  createImage({ src: IMAGES.veilPhoto, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    role: "decoration", x: 0, y: 0, w: PW, h: PH,
    fill: { type: "radial", stops: [{ color: C.stage, position: 0, opacity: 0.66 }, { color: C.stage, position: 1, opacity: 0.92 }] },
  }),
  createText({ content: CONTENT.coverVeil.kicker, role: "label", x: 0.5, y: 1.5, w: PW - 1, textAlign: "center", fontSize: 12, fontFamily: LABEL, color: C.patina, letterSpacing: 4 }),
  createText({ content: CONTENT.coverVeil.title, x: 0.5, y: 1.9, w: PW - 1, textAlign: "center", fontSize: 54, fontFamily: SERIF, color: C.ink }),
  createShape({ x: PW / 2 - 0.28, y: 3.05, w: 0.56, h: 0.035, fill: C.patina }),
  createText({ content: CONTENT.coverVeil.subtitle, x: 0.5, y: 3.22, w: PW - 1, textAlign: "center", fontSize: 16, fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.coverVeil.caption, role: "caption", x: 0.5, y: 5.0, w: PW - 1, textAlign: "center", fontSize: 10, fontFamily: LABEL, color: C.inkDim }),
);

// ---------- 第 4 页 · 章节页
const STRIP_FRAME = { x: 5.0, y: 0.55, w: 4.45, h: 4.35 };
const STRIP_W = 1.38;
const STRIP_GAP = 0.15;
const STRIP_SHIFT = [0, 0.3, 0.1];

const chapter = createSlide({ slideKey: "chapter", background: { color: C.stage } });
chapter.add(
  createText({
    content: CONTENT.chapter.numeral, role: "decoration", bleed: 0.6,
    x: -0.35, y: 0.25, fontSize: 330, fontFamily: SERIF, lineHeight: 1,
    fill: {
      type: "linear", direction: "to-bottom",
      stops: [
        { color: C.patina, position: 0, opacity: 0.55 },
        { color: C.patina, position: 1, opacity: 0.04 },
      ],
    },
  }),
  createText({ content: CONTENT.chapter.label, role: "label", x: 0.6, y: 3.45, fontSize: 12, fontFamily: LABEL, color: C.patina, letterSpacing: 3 }),
  createText({ content: CONTENT.chapter.title, x: 0.6, y: 3.8, w: 4.0, fontSize: 40, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.chapter.subtitle, x: 0.6, y: 4.6, w: 4.0, fontSize: 15, fontFamily: SANS, color: C.inkDim }),
);
for (let i = 0; i < 3; i++) {
  const box = { x: STRIP_FRAME.x + i * (STRIP_W + STRIP_GAP), y: STRIP_FRAME.y + STRIP_SHIFT[i], w: STRIP_W, h: STRIP_FRAME.h - 0.35 };
  chapter.add(createImage({ src: IMAGES.closeup, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover", crop: frameCrop(IMAGES.closeupAspect, STRIP_FRAME, box) }));
}
chapter.add(
  createText({ content: CONTENT.chapter.caption, role: "caption", x: 5.0, y: 4.98, w: 3.8, fontSize: 10, fontFamily: LABEL, color: C.label }),
  pageNumber(4),
);

// ---------- 第 5 页 · 器物详解
const OBJ = { x: 2.1, y: 0.6, h: 4.35 };
OBJ.w = OBJ.h * IMAGES.objectAspect;
const LABEL_X = 6.05;
const CARD = { w: 1.55, h: 1.25, thumbH: 0.78 };
// 细节卡的区域：给左上角和宽度，高度按细节卡图框的宽高比与原图像素宽高比算出来，cover 不会再裁。
function detailRegion(x, y, w) {
  return { x: x, y: y, w: w, h: (w * IMAGES.objectPixelAspect) / (CARD.w / CARD.thumbH) };
}
const DETAILS = [
  { box: { x: 0.35, y: 0.75 }, region: detailRegion(0.32, 0.22, 0.36), anchor: [3.38, 1.86] },
  { box: { x: 0.35, y: 3.5 }, region: detailRegion(0.0, 0.64, 0.3), anchor: [2.5, 3.65] },
];

const object = createSlide({ slideKey: "object", background: { gradient: { type: "radial", center: { x: 0.4, y: 0.5 }, radius: { x: 0.55, y: 0.8 }, stops: [{ color: C.glow, position: 0 }, { color: C.stage, position: 1 }] } } });
object.add(
  floorShadow(OBJ),
  createImage({ src: IMAGES.objectCutout, x: OBJ.x, y: OBJ.y, w: OBJ.w, h: OBJ.h, fitMode: "contain" }),
  createText({ content: CONTENT.object.number, role: "label", x: LABEL_X, y: 0.75, fontSize: 12, fontFamily: NUM, color: C.patina, letterSpacing: 2 }),
  createText({ content: CONTENT.object.name, x: LABEL_X, y: 1.05, w: 3.5, fontSize: 34, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.object.period, x: LABEL_X, y: 1.8, w: 3.5, fontSize: 14, fontFamily: SANS, color: C.inkDim }),
);
CONTENT.object.facts.forEach((fact, i) => {
  const y = 2.45 + i * 0.6;
  object.add(
    createShape({ x: LABEL_X, y: y - 0.08, w: 3.45, h: 0.012, fill: C.label, opacity: 0.45 }),
    createText({ content: fact[0], role: "label", x: LABEL_X, y: y + 0.01, fontSize: 12, fontFamily: LABEL, color: C.label, letterSpacing: 2 }),
    createText({ content: fact[1], x: LABEL_X + 0.7, y: y - 0.04, w: 2.75, fontSize: 14, fontFamily: SANS, color: C.ink }),
  );
});
DETAILS.forEach((detail, i) => {
  const copy = CONTENT.object.details[i];
  const b = detail.box;
  const edgeX = b.x + CARD.w;
  const midY = b.y + CARD.thumbH / 2;
  object.add(
    createImage({ src: IMAGES.objectCutout, x: b.x, y: b.y, w: CARD.w, h: CARD.thumbH, fitMode: "cover", crop: regionCrop(detail.region) }),
    createShape({ x: b.x, y: b.y, w: CARD.w, h: CARD.thumbH, role: "decoration", fill: { color: "#000000", transparency: 100 }, border: { color: C.patina, width: 0.75 } }),
    createText({ content: copy.title, role: "label", x: b.x, y: b.y + CARD.thumbH + 0.06, fontSize: 12, fontWeight: "bold", fontFamily: LABEL, color: C.ink }),
    createText({ content: copy.body, role: "caption", x: b.x, y: b.y + CARD.thumbH + 0.32, w: CARD.w + 0.25, fontSize: 12, fontFamily: LABEL, color: C.inkDim }),
    polyline([[edgeX, midY], [edgeX + 0.22, midY], detail.anchor], C.patina, 0.75),
    createShape({ x: detail.anchor[0] - 0.045, y: detail.anchor[1] - 0.045, w: 0.09, h: 0.09, geometry: "ellipse", fill: C.patina, role: "decoration" }),
  );
});
object.add(pageNumber(5));

// ---------- 第 6 页 · 器物详解（数字版）
const NUM_OBJ = { y: 0.55, h: 4.5 };
NUM_OBJ.w = NUM_OBJ.h * IMAGES.numbersAspect;
NUM_OBJ.x = 7.4 - NUM_OBJ.w / 2;
const NUM_COL = 5.0 / CONTENT.objectNumbers.numbers.length;
const objectNumbers = createSlide({ slideKey: "object-numbers", background: { gradient: { type: "radial", center: { x: 0.74, y: 0.5 }, radius: { x: 0.5, y: 0.8 }, stops: [{ color: C.glow, position: 0 }, { color: C.stage, position: 1 }] } } });
objectNumbers.add(
  floorShadow(NUM_OBJ),
  createImage({ src: IMAGES.numbersCutout, x: NUM_OBJ.x, y: NUM_OBJ.y, w: NUM_OBJ.w, h: NUM_OBJ.h, fitMode: "contain" }),
  createText({ content: CONTENT.objectNumbers.number, role: "label", x: 0.6, y: 0.75, fontSize: 12, fontFamily: NUM, color: C.patina, letterSpacing: 2 }),
  createText({ content: CONTENT.objectNumbers.name, x: 0.6, y: 1.05, w: 4.8, fontSize: 34, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.objectNumbers.period, x: 0.6, y: 1.8, w: 4.8, fontSize: 14, fontFamily: SANS, color: C.inkDim }),
  createShape({ x: 0.7, y: 2.35, w: 4.7, h: 0.012, fill: C.label, opacity: 0.45 }),
  createText({ content: CONTENT.objectNumbers.body, x: 0.6, y: 2.5, w: 4.8, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.45 }),
);
CONTENT.objectNumbers.numbers.forEach((item, i) => {
  const x = 0.6 + i * NUM_COL;
  const color = i === CONTENT.objectNumbers.keyNumber ? C.cinnabar : C.patina;
  objectNumbers.add(
    createText({ content: item.value, x: x, y: 3.85, w: NUM_COL, fontSize: 30, fontFamily: NUM, color: color }),
    createText({ content: item.label + " · " + item.unit, role: "label", x: x, y: 4.5, w: NUM_COL, fontSize: 12, fontFamily: LABEL, color: C.label }),
  );
});
objectNumbers.add(pageNumber(6));

// ---------- 第 7 页 · 图文说明
const ESSAY_W = 4.7;
const essay = createSlide({ slideKey: "essay", background: { color: C.stage } });
essay.add(
  createImage({ src: IMAGES.essayPhoto, x: 0, y: 0, w: ESSAY_W, h: PH, fitMode: "cover" }),
  createShape({
    role: "decoration", x: ESSAY_W - 1.2, y: 0, w: 1.21, h: PH,
    fill: { type: "linear", direction: "to-right", stops: [{ color: C.stage, position: 0, opacity: 0 }, { color: C.stage, position: 1, opacity: 1 }] },
  }),
  createText({ content: CONTENT.essay.label, role: "label", x: 5.2, y: 0.75, fontSize: 12, fontFamily: LABEL, color: C.patina, letterSpacing: 3 }),
  createText({ content: CONTENT.essay.title, x: 5.2, y: 1.08, w: 4.3, fontSize: 30, fontFamily: SERIF, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.essay.paragraphs.join("\n\n"), x: 5.2, y: 2.45, w: 4.2, fontSize: 14, fontFamily: SANS, color: C.inkDim, lineHeight: 1.5 }),
  createText({ content: CONTENT.essay.caption, role: "caption", x: 5.2, y: 5.12, w: 3.6, fontSize: 10, fontFamily: LABEL, color: C.label }),
  pageNumber(7),
);

// ---------- 第 8 页 · 要点配主体
const PTS_OBJ = { y: 0.6, h: 4.3 };
PTS_OBJ.w = PTS_OBJ.h * IMAGES.pointsAspect;
PTS_OBJ.x = 7.7 - PTS_OBJ.w / 2;
const points = createSlide({ slideKey: "points", background: { gradient: { type: "radial", center: { x: 0.77, y: 0.55 }, radius: { x: 0.45, y: 0.8 }, stops: [{ color: C.glow, position: 0 }, { color: C.stage, position: 1 }] } } });
points.add(
  createText({ content: CONTENT.points.title, x: 0.6, y: 0.45, w: 5.4, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.points.note, x: 0.6, y: 1.12, w: 5.4, fontSize: 14, fontFamily: SANS, color: C.inkDim }),
  floorShadow(PTS_OBJ),
  createImage({ src: IMAGES.pointsCutout, x: PTS_OBJ.x, y: PTS_OBJ.y, w: PTS_OBJ.w, h: PTS_OBJ.h, fitMode: "contain" }),
  createText({ content: CONTENT.points.caption, role: "caption", x: 6.2, y: 5.12, w: 2.6, textAlign: "center", fontSize: 10, fontFamily: LABEL, color: C.label }),
);
CONTENT.points.items.forEach((item, i) => {
  const y = 1.85 + i * 1.05;
  points.add(
    createShape({ x: 0.7, y: y, w: 4.9, h: 0.012, fill: C.label, opacity: 0.45 }),
    createText({ content: String(i + 1).padStart(2, "0"), role: "decoration", x: 0.6, y: y + 0.1, fontSize: 24, fontFamily: NUM, color: C.patina }),
    createText({ content: item.name, x: 1.35, y: y + 0.1, w: 4.3, fontSize: 16, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item.body, x: 1.35, y: y + 0.45, w: 4.3, fontSize: 14, fontFamily: SANS, color: C.inkDim }),
  );
});
points.add(pageNumber(8));

// ---------- 第 9 页 · 工艺流程
const STROKE = 'fill="none" stroke="' + C.ink + '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"';
// 四个线描图标：泥模的器形、分开的两半外范、倾倒的坩埚与浇口、器物与锉刀。
const STEP_ICONS = [
  '<svg viewBox="0 0 48 48"><path d="M9 18h30l-3 13H12zM14 18v-6h4v6M30 18v-6h4v6M16 31l-1.5 8M24 31v8M32 31l1.5 8" ' + STROKE + "/></svg>",
  '<svg viewBox="0 0 48 48"><path d="M15 9H7v31h8M33 9h8v31h-8" ' + STROKE + '/><path d="M18 17h12l-1.6 9h-8.8zM20.5 26l-.6 6M27.5 26l.6 6" ' + STROKE + ' stroke-dasharray="2 2.4"/></svg>',
  '<svg viewBox="0 0 48 48"><path d="M6 9l15 5-3.5 9L5 19zM19 22c2.5 4 3.5 7 3.5 11M15 35h15l-2.5 6h-10z" ' + STROKE + "/></svg>",
  '<svg viewBox="0 0 48 48"><path d="M6 22h22l-2.5 11H8.5zM10.5 33L9.5 40M17 33v7M23.5 33l1 7M30 6l11 11-4.5 4.5-11-11zM25.5 21.5l-4 4M35 30v6M32 33h6" ' + STROKE + "/></svg>",
];
const STEP_X0 = 0.75;
const STEP_PITCH = 2.2;

const process = createSlide({ slideKey: "process", background: { color: C.stage } });
process.add(
  createText({ content: CONTENT.process.title, x: 0.6, y: 0.45, w: 5, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.process.note, x: 0.6, y: 1.12, w: 7.5, fontSize: 14, fontFamily: SANS, color: C.inkDim }),
  createShape({ x: STEP_X0 + 0.45, y: 2.26, w: STEP_PITCH * 3, h: 0.012, fill: C.patina, opacity: 0.6, role: "decoration" }),
);
CONTENT.process.steps.forEach((step, i) => {
  const x = STEP_X0 + i * STEP_PITCH;
  process.add(
    createShape({ x: x + 0.38, y: 2.19, w: 0.15, h: 0.15, geometry: "ellipse", fill: C.patina, role: "decoration" }),
    createText({ content: String(i + 1), role: "decoration", x: x + 0.2, y: 1.6, fontSize: 30, fontFamily: NUM, color: C.patina }),
    createSvgGraphic({ source: STEP_ICONS[i], x: x + 0.1, y: 2.65, w: 0.75, h: 0.75, decorative: true }),
    createText({ content: step.name, x: x + 0.1, y: 3.6, w: 1.95, fontSize: 18, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: step.body, x: x + 0.1, y: 4.05, w: 1.95, fontSize: 14, fontFamily: SANS, color: C.inkDim, lineHeight: 1.15 }),
  );
});
process.add(pageNumber(9));

// ---------- 第 10 页 · 铭文阅读页
const RUB = { x: 0.45, y: 0.5, w: 5.3 };
RUB.h = RUB.w / IMAGES.rubbingAspect;

const reading = createSlide({ slideKey: "reading", background: { color: C.hall } });
reading.add(
  createImage({ src: IMAGES.rubbingInk, x: RUB.x, y: RUB.y, w: RUB.w, h: RUB.h, fitMode: "contain", transparency: 0.15, role: "decoration" }),
  createText({ content: CONTENT.reading.title, x: 9.0, y: 0.55, fontSize: 26, fontFamily: SERIF, color: C.inkDark, writingMode: "vertical-rl", letterSpacing: 6 }),
  createShape({ x: 9.08, y: 3.6, w: 0.46, h: 0.46, fill: C.cinnabar, borderRadius: 0.04, content: [{ text: CONTENT.reading.seal, style: { fontSize: 18, fontFamily: SERIF, color: "#F6F1E8", align: "center", valign: "middle" } }] }),
);
// 释文一行一句，行距固定；说明紧接在最后一行下面，行数变了位置跟着变。
const LINE_PITCH = 0.52;
CONTENT.reading.lines.forEach((line, i) => {
  reading.add(
    createText({ content: String(i + 1), role: "label", x: 6.15, y: 0.72 + i * LINE_PITCH, fontSize: 10, fontFamily: NUM, color: C.mutedDark }),
    createText({ content: line, x: 6.45, y: 0.62 + i * LINE_PITCH, w: 2.4, fontSize: 16, fontFamily: "KaiTi", color: C.inkDark }),
  );
});
reading.add(
  createText({ content: CONTENT.reading.gloss, x: 6.15, y: 0.82 + CONTENT.reading.lines.length * LINE_PITCH, w: 2.7, fontSize: 14, fontFamily: SANS, color: C.inkDark, lineHeight: 1.2 }),
  createText({ content: CONTENT.reading.source, role: "source", x: 0.45, y: 5.12, w: 5, fontSize: 9, fontFamily: LABEL, color: C.mutedDark }),
  createText({ content: "10", role: "page-number", right: 0.5, y: 5.17, fontSize: 10, fontFamily: NUM, color: C.mutedDark }),
);

compose({
  title: "灵感 · 展厅暗场",
  slides: [cover, coverFade, coverVeil, chapter, object, objectNumbers, essay, points, process, reading],
  theme: {
    colors: { accent1: C.patina, accent2: C.cinnabar, accent3: C.gold, background: C.stage, text: C.ink, muted: C.inkDim },
    fonts: { major: SERIF, minor: SANS },
    chart: { palette: [C.patina, C.cinnabar, C.gold, C.inkDim] },
    reading: "present",
    direction,
  },
});
