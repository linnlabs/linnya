// 灵感「纪实特刊」样张：9 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值；强调色 C.accent 换成从封面照片取的颜色（命令见 photo-feature.md 的“可变项”），
// 其余不动。页型按本稿内容挑，不必每种都用，也可以重复用同一种。前两页是两种封面写法，ppt_direction 指定用哪一页。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *_ASPECT 改成真实原图的宽高比（像素宽 / 高）。几何函数直接复制，改参数，不改公式。

const PW = 10;
const PH = 5.625;

// ---------- 视觉系统 ----------
const C = {
  paper: "#FFFFFF",     // 文字页
  night: "#141414",     // 照片页的底，压暗层也用它
  ink: "#151515",
  muted: "#666666",
  onDark: "#F5F2EC",    // 照片和深底上的文字
  onDarkDim: "#CFCAC0",
  rule: "#DADADA",
  accent: "#B4472E",    // 从封面主图取色后替换：章节号、大数字、引号
};
const SERIF = "SimSun";          // 标题、引语
const SANS = "Microsoft YaHei";  // 正文、图注
const LATIN = "Georgia";         // 数字、刊头小字

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
// C.accent 从封面照片取色后，imagePalette 换成选中那一套的 { id, excludedHues }。
const direction = {
  drawId: "sample",
  inspiration: { id: "photo-feature", version: 2, cover: "bottom-fade" },
  palette: {
    backgrounds: [C.paper, C.night],
    ink: C.ink,
    muted: C.muted,
    accents: [C.accent],
    chart: [C.accent, C.ink, C.muted, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SERIF, SANS, LATIN],
};

// <images>
const IMAGES = {
  cover: "conversation:/assets/REPLACE-cover.jpg",      // 封面：一张横幅大照片，下方留得出压字的暗部
  coverAspect: 1.5,
  wide: "conversation:/assets/REPLACE-wide.jpg",        // 章节页：一张横向全景，切成三条
  wideAspect: 1.5,
  cases: [                                              // 斜切面板：三张来源不同的照片
    { src: "conversation:/assets/REPLACE-case-1.jpg", focusX: 0.5 },
    { src: "conversation:/assets/REPLACE-case-2.jpg", focusX: 0.5 },
    { src: "conversation:/assets/REPLACE-case-3.jpg", focusX: 0.5 },
  ],
  backdrop: "conversation:/assets/REPLACE-backdrop.jpg", // 时间线页：整页铺底的照片
  veil: "conversation:/assets/REPLACE-veil.jpg",         // 压暗封面：主体居中、四周不太亮的照片
  chapterPhoto: "conversation:/assets/REPLACE-chapter.jpg", // 单图章节页：左边留得出暗部的照片
  essay: "conversation:/assets/REPLACE-essay.jpg",       // 图文页：占右边 55% 的照片
};
// </images>

// <content>
const CONTENT = {
  cover: {
    kicker: "〈刊头小字〉",  // 英文或系列名
    title: "〈标题〉",  // 4–8 字
    subtitle: "〈副题〉",  // 12–20 字
    spine: "〈竖排小字〉",  // 场合或日期
    credit: "〈封面照片来源与许可〉",
  },
  coverVeil: {
    kicker: "〈刊头小字〉",
    title: "〈标题〉",  // 4–8 字
    subtitle: "〈副题〉",  // 12–20 字
    credit: "〈封面照片来源与许可〉",
  },
  chapter: {
    bands: [
      { title: "〈分节一〉", body: "〈一句话〉" },  // 2–4 字；14 字内
      { title: "〈分节二〉", body: "〈一句话〉" },  // 2–4 字；14 字内
      { title: "〈分节三〉", body: "〈一句话〉" },  // 2–4 字；14 字内
    ],
  },
  chapterPhoto: {
    number: "02",  // 章节序号
    title: "〈章节名〉",  // 4–8 字
    body: "〈这一章讲什么〉",  // 24 字内
    credit: "〈照片来源与许可〉",
  },
  cases: {
    kicker: "〈刊头小字〉",
    title: "〈这一页讲什么〉",  // 6–12 字
    items: [
      { name: "〈案例一〉", fact: "〈一句事实〉" },  // 4–6 字；12 字内
      { name: "〈案例二〉", fact: "〈一句事实〉" },  // 4–6 字；12 字内
      { name: "〈案例三〉", fact: "〈一句事实〉" },  // 4–6 字；12 字内
    ],
    credit: "〈三张照片的来源与许可〉",
  },
  essay: {
    kicker: "〈刊头小字〉",
    title: "〈这一页的标题〉",  // 两行内，每行 7 字
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 一到三段，合计 100 字内
    credit: "〈照片来源与许可〉",
  },
  article: {
    kicker: "〈刊头小字〉",
    title: "〈文章标题〉",  // 18 字内
    dek: "〈一句导语〉",  // 30 字内
    columns: ["〈第一栏正文〉", "〈第二栏正文〉"],  // 每栏 110 字内，第二栏接着第一栏往下写
    quote: "〈从正文里摘一句〉",  // 30 字内
    who: "〈出处〉",
  },
  timeline: {
    title: "〈时间线标题〉",  // 8–14 字
    milestones: [
      { year: "〈年份〉", text: "〈事件〉" },  // 8 字内
      { year: "〈年份〉", text: "〈事件〉" },  // 8 字内
      { year: "〈年份〉", text: "〈事件〉" },  // 8 字内
      { year: "〈年份〉", text: "〈事件〉" },  // 8 字内
    ],
    credit: "〈照片来源与许可〉",
  },
  numbers: {
    kicker: "〈刊头小字〉",
    stats: [
      { value: "〈数字〉", unit: "〈单位〉", label: "〈这个数字是什么〉" },  // 14 字内
      { value: "〈数字〉", unit: "〈单位〉", label: "〈这个数字是什么〉" },  // 14 字内
    ],
    quote: "〈一句有分量的引语〉",  // 26 字内
    who: "〈引语出处〉",  // 人名 · 身份
    source: "〈数据来源〉",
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

// 两点直线（页面英寸坐标），用作斜切面板之间的分隔线。
function segment(a, b, color, width) {
  const left = Math.min(a[0], b[0]);
  const top = Math.min(a[1], b[1]);
  const w = Math.max(Math.abs(a[0] - b[0]), 0.02);
  const h = Math.max(Math.abs(a[1] - b[1]), 0.02);
  return createShape({
    x: left, y: top, w: w, h: h,
    role: "decoration",
    geometry: {
      type: "path",
      viewBox: { width: w * 100, height: h * 100 },
      commands: [
        { type: "moveTo", x: (a[0] - left) * 100, y: (a[1] - top) * 100 },
        { type: "lineTo", x: (b[0] - left) * 100, y: (b[1] - top) * 100 },
      ],
    },
    border: { color: color, width: width },
    fill: { color: "#000000", transparency: 100 },
  });
}

function credit(text, onDark) {
  return createText({ content: text, role: "source", right: 0.4, y: 5.3, fontSize: 8, fontFamily: SANS, color: onDark ? C.onDarkDim : C.muted });
}

// ---------- 第 1 页 · 封面写法「满版渐隐压题」
const cover = createSlide({ slideKey: "cover", background: { color: C.night } });
cover.add(
  createImage({ src: IMAGES.cover, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    x: 0, y: 2.3, w: PW, h: PH - 2.3,
    fill: {
      type: "linear", direction: "to-bottom",
      stops: [
        { color: C.night, position: 0, opacity: 0 },
        { color: C.night, position: 0.45, opacity: 0.78 },
        { color: C.night, position: 1, opacity: 0.94 },
      ],
    },
  }),
  createText({ content: CONTENT.cover.kicker, role: "label", x: 0.6, y: 3.4, fontSize: 12, fontFamily: LATIN, color: C.onDarkDim, letterSpacing: 3 }),
  createText({ content: CONTENT.cover.title, x: 0.6, y: 3.72, w: 8.5, fontSize: 52, fontFamily: SERIF, color: C.onDark }),
  createText({ content: CONTENT.cover.subtitle, x: 0.6, y: 4.68, w: 7.5, fontSize: 16, fontFamily: SANS, color: C.onDarkDim }),
  createText({ content: CONTENT.cover.spine, role: "label", x: 9.4, y: 0.45, fontSize: 12, fontFamily: SANS, color: C.onDark, letterSpacing: 3, writingMode: "vertical-rl" }),
  credit(CONTENT.cover.credit, true),
);

// ---------- 第 2 页 · 封面写法「满版压暗居中」
// 照片铺满，压一层中间浅、四周深的暗色；刊头小字、标题、强调色短线和副题都居中。
const coverVeil = createSlide({ slideKey: "cover-veil", background: { color: C.night } });
coverVeil.add(
  createImage({ src: IMAGES.veil, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    role: "decoration", x: 0, y: 0, w: PW, h: PH,
    fill: { type: "radial", stops: [{ color: C.night, position: 0, opacity: 0.5 }, { color: C.night, position: 1, opacity: 0.86 }] },
  }),
  createText({ content: CONTENT.coverVeil.kicker, role: "label", x: 0.5, y: 1.55, w: PW - 1, textAlign: "center", fontSize: 12, fontFamily: LATIN, color: C.onDarkDim, letterSpacing: 3 }),
  createText({ content: CONTENT.coverVeil.title, x: 0.5, y: 1.92, w: PW - 1, textAlign: "center", fontSize: 52, fontFamily: SERIF, color: C.onDark }),
  createShape({ x: PW / 2 - 0.3, y: 3.08, w: 0.6, h: 0.04, fill: C.accent }),
  createText({ content: CONTENT.coverVeil.subtitle, x: 0.5, y: 3.25, w: PW - 1, textAlign: "center", fontSize: 16, fontFamily: SANS, color: C.onDark }),
  credit(CONTENT.coverVeil.credit, true),
);

// ---------- 第 3 页 · 横切章节页
const PAGE_FRAME = { x: 0, y: 0, w: PW, h: PH };
const BAND_GAP = 0.06;
const BAND_H = (PH - BAND_GAP * 2) / 3;

const chapter = createSlide({ slideKey: "chapter", background: { color: C.night } });
CONTENT.chapter.bands.forEach((band, i) => {
  const box = { x: 0, y: i * (BAND_H + BAND_GAP), w: PW, h: BAND_H };
  const textOnLeft = i % 2 === 0;
  chapter.add(
    createImage({ src: IMAGES.wide, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover", crop: frameCrop(IMAGES.wideAspect, PAGE_FRAME, box) }),
    // 深色层铺满整条：文字一侧最深；另一侧不降到全透明，因为白色渐隐序号落在云、天空这类亮处会看不清。
    createShape({
      x: box.x, y: box.y, w: box.w, h: box.h,
      fill: {
        type: "linear", angle: textOnLeft ? 0 : 180,
        stops: [
          { color: C.night, position: 0, opacity: 0.88 },
          { color: C.night, position: 0.38, opacity: 0.58 },
          { color: C.night, position: 1, opacity: 0.32 },
        ],
      },
    }),
    createText({
      content: "0" + (i + 1), role: "decoration", bleed: 0.2,
      x: textOnLeft ? 7.1 : 0.4, y: box.y - 0.1, fontSize: 110, fontWeight: "bold", fontFamily: LATIN, lineHeight: 1,
      fill: {
        type: "linear", direction: "to-bottom",
        stops: [
          { color: "#FFFFFF", position: 0, opacity: 0.95 },
          { color: "#FFFFFF", position: 1, opacity: 0.05 },
        ],
      },
    }),
    createText({ content: band.title, x: textOnLeft ? 0.6 : 6.6, y: box.y + 0.38, w: 3, fontSize: 24, fontFamily: SERIF, color: C.onDark }),
    createText({ content: band.body, x: textOnLeft ? 0.6 : 6.6, y: box.y + 0.98, w: 3.2, fontSize: 14, fontFamily: SANS, color: C.onDarkDim }),
  );
});

// ---------- 第 4 页 · 单图章节页
// 没有全景可切时用：一张照片铺满，左侧压深色渐变，放出血的巨型序号、章节名和一句话。和横切章节页可以换着用。
const chapterPhoto = createSlide({ slideKey: "chapter-photo", background: { color: C.night } });
chapterPhoto.add(
  createImage({ src: IMAGES.chapterPhoto, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    role: "decoration", x: 0, y: 0, w: PW, h: PH,
    fill: { type: "linear", direction: "to-right", stops: [{ color: C.night, position: 0, opacity: 0.92 }, { color: C.night, position: 0.45, opacity: 0.7 }, { color: C.night, position: 1, opacity: 0.1 }] },
  }),
  createText({
    content: CONTENT.chapterPhoto.number, role: "decoration", bleed: 0.4,
    x: 0.35, y: 0.3, fontSize: 160, fontWeight: "bold", fontFamily: LATIN, lineHeight: 1,
    fill: { type: "linear", direction: "to-bottom", stops: [{ color: "#FFFFFF", position: 0, opacity: 0.95 }, { color: "#FFFFFF", position: 1, opacity: 0.05 }] },
  }),
  createShape({ x: 0.7, y: 3.05, w: 0.6, h: 0.04, fill: C.accent }),
  createText({ content: CONTENT.chapterPhoto.title, x: 0.6, y: 3.25, w: 5, fontSize: 36, fontFamily: SERIF, color: C.onDark }),
  createText({ content: CONTENT.chapterPhoto.body, x: 0.6, y: 4.05, w: 5.6, fontSize: 16, fontFamily: SANS, color: C.onDarkDim }),
  credit(CONTENT.chapterPhoto.credit, true),
);

// ---------- 第 5 页 · 斜切案例页
const SLANT = 0.9;
const PANEL_TOP = 1.45;
const PANEL_H = PH - PANEL_TOP;
const PANEL_PITCH = (PW + SLANT) / IMAGES.cases.length;

const cases = createSlide({ slideKey: "cases", background: { color: C.paper } });
cases.add(
  createText({ content: CONTENT.cases.kicker, role: "label", x: 0.6, y: 0.38, fontSize: 12, fontFamily: LATIN, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.cases.title, x: 0.6, y: 0.62, w: 8.6, fontSize: 30, fontFamily: SERIF, color: C.ink }),
);
IMAGES.cases.forEach((photo, i) => {
  const x = -SLANT + PANEL_PITCH * i;
  const w = PANEL_PITCH + SLANT;
  cases.add(createImage({
    src: photo.src, x: x, y: PANEL_TOP, w: w, h: PANEL_H, fitMode: "cover",
    focus: { x: photo.focusX, y: 0.5 },
    maskShape: { type: "parallelogram", slant: SLANT / w, direction: "right" },
    bleed: 1,
  }));
});
cases.add(
  createShape({ x: -SLANT, y: PANEL_TOP, w: PW + SLANT * 2, h: PANEL_H, fill: { color: C.night, transparency: 55 }, bleed: 1 }),
  // 标签压在面板下部：再叠一层向下加深的渐变，亮照片上的白字也读得清。
  createShape({
    x: -SLANT, y: 3.3, w: PW + SLANT * 2, h: PH - 3.3, bleed: 1,
    fill: { type: "linear", direction: "to-bottom", stops: [{ color: C.night, position: 0, opacity: 0 }, { color: C.night, position: 0.5, opacity: 0.7 }, { color: C.night, position: 1, opacity: 0.85 }] },
  }),
);
CONTENT.cases.items.forEach((item, i) => {
  const center = -SLANT + PANEL_PITCH * i + (PANEL_PITCH + SLANT) / 2;
  if (i > 0) cases.add(segment([center - PANEL_PITCH / 2 - SLANT / 2, PH], [center - PANEL_PITCH / 2 + SLANT / 2, PANEL_TOP], "#FFFFFF", 1.25));
  const labelX = Math.min(Math.max(0.3, center - 1.3), PW - 0.3 - 2.6);
  cases.add(
    createText({ content: item.name, x: labelX, y: 4.05, w: 2.6, textAlign: "center", fontSize: 20, fontFamily: SERIF, color: "#FFFFFF" }),
    createText({ content: item.fact, x: labelX, y: 4.58, w: 2.6, textAlign: "center", fontSize: 14, fontFamily: SANS, color: C.onDarkDim }),
  );
});
cases.add(credit(CONTENT.cases.credit, true));

// ---------- 第 6 页 · 图文说明
// 照片占右边 55%，出血到页边，底部压一条浅渐变托住署名；左边白底写刊头小字、标题和一到三段话。
const ESSAY_X = 4.5;
const essay = createSlide({ slideKey: "essay", background: { color: C.paper } });
essay.add(
  createImage({ src: IMAGES.essay, x: ESSAY_X, y: 0, w: PW - ESSAY_X, h: PH, fitMode: "cover" }),
  createShape({
    role: "decoration", x: ESSAY_X, y: PH - 0.9, w: PW - ESSAY_X, h: 0.9,
    fill: { type: "linear", direction: "to-bottom", stops: [{ color: C.night, position: 0, opacity: 0 }, { color: C.night, position: 1, opacity: 0.7 }] },
  }),
  createText({ content: CONTENT.essay.kicker, role: "label", x: 0.6, y: 0.5, fontSize: 12, fontFamily: LATIN, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.essay.title, x: 0.6, y: 0.82, w: 3.6, fontSize: 30, fontFamily: SERIF, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.essay.paragraphs.join("\n\n"), x: 0.6, y: 2.2, w: 3.5, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.55 }),
  credit(CONTENT.essay.credit, true),
);

// ---------- 第 7 页 · 专栏文字页
// 白底，像杂志正文页：标题、导语，下面两栏正文；右边一栏抽出一句引语，上方一条强调色粗线。
const COL_W = 2.75;
const article = createSlide({ slideKey: "article", background: { color: C.paper } });
article.add(
  createText({ content: CONTENT.article.kicker, role: "label", x: 0.6, y: 0.45, fontSize: 12, fontFamily: LATIN, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.article.title, x: 0.6, y: 0.72, w: 8.6, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.article.dek, x: 0.6, y: 1.42, w: 8.6, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createShape({ x: 0.7, y: 1.98, w: 8.7, h: 0.012, fill: C.rule }),
  createShape({ x: 0.7 + COL_W + 0.15, y: 2.2, w: 0.012, h: 2.75, fill: C.rule }),
  createShape({ x: 7.1, y: 2.2, w: 2.3, h: 0.06, fill: C.accent }),
  createText({ content: CONTENT.article.quote, x: 7.0, y: 2.38, w: 2.5, fontSize: 20, fontFamily: SERIF, color: C.ink, lineHeight: 1.3 }),
  createText({ content: CONTENT.article.who, x: 7.0, y: 4.0, w: 2.5, fontSize: 14, fontFamily: SANS, color: C.muted }),
);
CONTENT.article.columns.forEach((text, i) => {
  article.add(createText({ content: text, x: 0.6 + i * (COL_W + 0.3), y: 2.15, w: COL_W, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.55 }));
});

// ---------- 第 8 页 · 整图时间线
const TL_Y = 4.25;

const timeline = createSlide({ slideKey: "timeline", background: { color: C.night } });
timeline.add(
  createImage({ src: IMAGES.backdrop, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    x: 0, y: 1.6, w: PW, h: PH - 1.6,
    fill: {
      type: "linear", direction: "to-bottom",
      stops: [
        { color: C.night, position: 0, opacity: 0 },
        { color: C.night, position: 0.35, opacity: 0.8 },
        { color: C.night, position: 1, opacity: 0.95 },
      ],
    },
  }),
  createShape({ x: 0, y: 0, w: PW, h: 1.4, fill: { type: "linear", direction: "to-bottom", stops: [{ color: C.night, position: 0, opacity: 0.6 }, { color: C.night, position: 1, opacity: 0 }] } }),
  createText({ content: CONTENT.timeline.title, x: 0.6, y: 0.4, w: 8, fontSize: 30, fontFamily: SERIF, color: C.onDark }),
  createShape({ x: 0.6, y: TL_Y - 0.006, w: PW - 1.2, h: 0.012, fill: C.onDarkDim }),
);
CONTENT.timeline.milestones.forEach((m, i) => {
  const cx = 1.45 + i * 2.37;
  timeline.add(
    createText({ content: m.year, x: cx - 0.9, y: 3.35, w: 1.8, textAlign: "center", fontSize: 26, fontFamily: LATIN, color: C.onDark }),
    createShape({ x: cx - 0.07, y: TL_Y - 0.07, w: 0.14, h: 0.14, geometry: "ellipse", fill: C.accent }),
    createText({ content: m.text, x: cx - 1.0, y: 4.45, w: 2.0, textAlign: "center", fontSize: 14, fontFamily: SANS, color: C.onDarkDim }),
  );
});
timeline.add(credit(CONTENT.timeline.credit, true));

// ---------- 第 9 页 · 大数字 + 引语
const numbers = createSlide({ slideKey: "numbers", background: { color: C.paper } });
numbers.add(
  createText({ content: CONTENT.numbers.kicker, role: "label", x: 0.6, y: 0.45, fontSize: 12, fontFamily: LATIN, color: C.accent, letterSpacing: 3 }),
  createShape({ x: 5.0, y: 0.95, w: 0.012, h: 3.9, fill: C.rule }),
);
CONTENT.numbers.stats.forEach((stat, i) => {
  const y = 0.95 + i * 2.0;
  numbers.add(
    createText({
      content: [
        { text: stat.value, style: { fontSize: 66, fontFamily: LATIN, color: C.accent } },
        { text: " " + stat.unit, style: { fontSize: 20, fontFamily: SANS, color: C.ink } },
      ],
      x: 0.6, y: y, w: 4.2,
    }),
    createText({ content: stat.label, x: 0.6, y: y + 1.12, w: 4.1, fontSize: 14, fontFamily: SANS, color: C.muted }),
  );
});
numbers.add(
  createText({ content: "“", role: "decoration", x: 5.35, y: 0.55, fontSize: 120, fontFamily: LATIN, color: C.accent, opacity: 0.25, lineHeight: 1 }),
  createText({ content: CONTENT.numbers.quote, x: 5.45, y: 1.55, w: 4.05, fontSize: 22, fontFamily: SERIF, color: C.ink, lineHeight: 1.3 }),
  createText({ content: CONTENT.numbers.who, x: 5.45, y: 3.75, w: 3.95, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.numbers.source, role: "source", x: 0.6, y: 5.2, w: 6, fontSize: 9, fontFamily: SANS, color: C.muted }),
);

compose({
  title: "灵感 · 纪实特刊",
  slides: [cover, coverVeil, chapter, chapterPhoto, cases, essay, article, timeline, numbers],
  theme: {
    colors: { accent1: C.accent, accent2: C.muted, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SERIF, minor: SANS },
    chart: { palette: [C.accent, C.ink, C.muted, C.rule] },
    reading: "present",
    direction,
  },
});
