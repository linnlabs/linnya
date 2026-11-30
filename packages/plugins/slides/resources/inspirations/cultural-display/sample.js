// 灵感「人文展示」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值；强调色 C.accent 换成从主器物照片取的颜色（命令见说明的“可变项”），其余不动。
// 页型按本稿内容挑，不必每种都用，也可以重复用同一种。前两页是两种封面写法，ppt_direction 指定用哪一页。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *Aspect 改成真实文件的宽高比（像素宽 / 高）。几何函数直接复制，改参数，不改公式。

const PW = 10;
const PH = 5.625;

// ---------- 视觉系统 ----------
// 白底，一块冷灰浅色块托住去背主体；一种强调色从主器物取；朱印一页最多一处。
const C = {
  paper: "#FFFFFF",
  field: "#EEF1F4",     // 托住主体的浅色块
  ink: "#1D2024",
  muted: "#5E636A",
  rule: "#D9DDE2",
  accent: "#2B4C7E",    // 从主器物照片取色后替换：小标签、编号、西文大字、单字概括
  seal: "#A8322A",      // 朱印，一页最多一处
};
const SERIF = "SimSun";          // 标题、器名、单字概括
const SANS = "Microsoft YaHei";  // 正文、标签、图注
const LATIN = "Georgia";         // 编号、年份、西文大字

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
// C.accent 从照片取色后，imagePalette 换成选中那一套的 { id, excludedHues }。
const direction = {
  drawId: "sample",
  inspiration: { id: "cultural-display", version: 1, cover: "calligraphy" },
  palette: {
    backgrounds: [C.paper, C.field],
    ink: C.ink,
    muted: C.muted,
    accents: [C.accent, C.seal],
    chart: [C.accent, C.seal, C.muted, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SERIF, SANS, LATIN],
};

// <images>
const IMAGES = {
  title: "conversation:/assets/REPLACE-title.png",        // 封面书法大字：`linnya image title <字体> --text 两个字 --vertical`
  titleAspect: 0.375,
  hero: "conversation:/assets/REPLACE-hero-cutout.png",   // 封面主器物，`linnya image cutout` 去背
  heroAspect: 1.09,
  painting: "conversation:/assets/REPLACE-painting.jpg",  // 画作封面：一幅画（立轴、手卷局部都行）
  paintingCrop: { left: 0, right: 0, top: 0, bottom: 0 },  // 画作带裱边时写四边裱边占的比例（`linnya image grid` 量），没有就全写 0
  wordObject: "conversation:/assets/REPLACE-word-cutout.png", // 西文大字章节页：去背主体
  wordObjectAspect: 2.03,
  object: "conversation:/assets/REPLACE-object-cutout.png", // 器物页：去背器物，两处局部也从这张裁
  objectAspect: 1.24,
  trio: [                                                  // 三件对照：三张去背器物
    { src: "conversation:/assets/REPLACE-trio-1.png", aspect: 1.0 },
    { src: "conversation:/assets/REPLACE-trio-2.png", aspect: 1.0 },
    { src: "conversation:/assets/REPLACE-trio-3.png", aspect: 1.0 },
  ],
  script: "conversation:/assets/REPLACE-script.jpg",      // 释读页：书法、题跋或古籍书影
  strips: "conversation:/assets/REPLACE-strips.jpg",      // 竖条章节页：一幅浅色画面，切成六条
  stripsAspect: 1.5,
  stripsCrop: { left: 0, right: 0, top: 0, bottom: 0 },    // 同 paintingCrop
};
// </images>

// <content>
const CONTENT = {
  cover: {
    subtitle: "〈竖排副题〉",  // 8–12 字，竖排，不加标点
    kicker: "〈场合 · 第几讲〉",
    caption: "〈封面器物名 · 年代 · 藏地〉",
    seal: "印",  // 一个字，占位也只写一个字
  },
  coverPainting: {
    kicker: "〈场合 · 第几讲〉",
    title: "〈主题〉",  // 4–6 字
    subtitle: "〈一句话副题〉",  // 16 字内
    seal: "印",
    caption: "〈画作名 · 作者 · 年代 · 藏地〉",
  },
  word: {
    label: "〈第几部分〉",
    word: "〈WORD〉",  // 一个西文词，全大写，9 个字母内
    title: "〈章节名〉",  // 4–8 字
    note: "〈这一部分讲什么〉",  // 28 字内
  },
  object: {
    number: "〈No. 01〉",
    name: "〈器物名〉",  // 10 字内
    meta: "〈年代 · 窑口 · 藏地〉",  // 20 字内
    details: [
      { name: "〈局部一〉", note: "〈一句看点〉", region: { x: 0.3, y: 0.15, w: 0.3 } },  // name 6 字内；note 两行内，每行 12 字；region 是局部在去背图上的左上角和宽（0–1）
      { name: "〈局部二〉", note: "〈一句看点〉", region: { x: 0.45, y: 0.55, w: 0.3 } },
    ],
  },
  trio: {
    title: "〈三件器物讲什么〉",  // 14 字内
    note: "〈一句话补充〉",  // 30 字内
    items: [
      { glyph: "字", name: "〈器物名〉", meta: "〈年代 · 做法〉" },  // glyph 一个字概括做法，占位也只写一个字；name 10 字内；meta 12 字内
      { glyph: "字", name: "〈器物名〉", meta: "〈年代 · 做法〉" },
      { glyph: "字", name: "〈器物名〉", meta: "〈年代 · 做法〉" },
    ],
  },
  reading: {
    label: "〈小标签〉",
    title: "〈这一页的论点〉",  // 两行内，每行 8 字
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 合计 110 字内
    caption: "〈作品名 · 作者 · 年代 · 藏地与编号〉",
    focusX: 0.75,  // 照片横向取景的中心（0–1），对准字迹
  },
  points: {
    title: "〈这一页讲什么〉",  // 14 字内
    note: "〈一句话补充〉",  // 30 字内
    items: [
      { name: "〈要点一〉", body: "〈两三行说明〉" },  // name 8 字内；body 42 字内
      { name: "〈要点二〉", body: "〈两三行说明〉" },
      { name: "〈要点三〉", body: "〈两三行说明〉" },
    ],
    years: [{ year: "〈年份〉", text: "〈事件〉" }, { year: "〈年份〉", text: "〈事件〉" }],  // 两到四个；text 12 字内
  },
  strips: {
    label: "〈第几部分〉",
    word: "〈WORD〉",  // 一个西文词，全大写，9 个字母内
    title: "〈章节名〉",
    note: "〈这一部分讲什么〉",  // 28 字内
  },
};
// </content>

// ---------- 通用几何 ----------

// 照片按 cover 铺满一个“虚拟画框”时，画框里任意一块 box 露出原图的哪一部分；几块共用一个画框，拼起来画面连续。
// inset 是先裁掉的四边（裱边、扫描黑边），画框只铺在剩下的画心上。
function frameCrop(imageAspect, frame, box, inset) {
  const iw = 1 - inset.left - inset.right;
  const ih = 1 - inset.top - inset.bottom;
  const c = coverCrop((imageAspect * iw) / ih, frame, box);
  return { left: inset.left + iw * c.left, right: inset.right + iw * c.right, top: inset.top + ih * c.top, bottom: inset.bottom + ih * c.bottom };
}

function coverCrop(imageAspect, frame, box) {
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

// 去背图上的一块方形局部（左上角和宽，0–1），按原图宽高比算出高，放进圆形局部框不会再被裁。
function squareCrop(region, imageAspect) {
  const h = region.w * imageAspect;
  return { left: region.x, right: 1 - region.x - region.w, top: region.y, bottom: 1 - region.y - h };
}

// 朱印：一个字，一页最多一处。
function seal(text, x, y) {
  return createShape({
    x: x, y: y, w: 0.42, h: 0.42, fill: C.seal, borderRadius: 0.04,
    content: [{ text: text, style: { fontSize: 18, fontFamily: SERIF, color: "#FFFFFF", align: "center", valign: "middle" } }],
  });
}

function pageNumber(n) {
  return createText({ content: String(n).padStart(2, "0"), role: "page-number", right: 0.5, y: 5.17, fontSize: 10, fontFamily: LATIN, color: C.muted });
}

// ---------- 第 1 页 · 封面写法「书法大字 + 去背器物」
// 书法大字是图，副题竖排；器物压过浅色块的边界，造出前后层次。
const TITLE_H = 3.7;
const HERO = { y: 1.25, h: 3.3 };
HERO.w = HERO.h * IMAGES.heroAspect;
HERO.x = 6.3 - HERO.w / 2;
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  createShape({ role: "background", x: 5.3, y: 0, w: PW - 5.3, h: PH, fill: C.field }),
  createImage({ src: IMAGES.title, x: 0.6, y: 0.5, w: TITLE_H * IMAGES.titleAspect, h: TITLE_H, fitMode: "contain" }),
  createShape({ x: 0.7 + TITLE_H * IMAGES.titleAspect + 0.3, y: 0.62, w: 0.012, h: 2.6, fill: C.accent }),
  createText({ content: CONTENT.cover.subtitle, x: 0.7 + TITLE_H * IMAGES.titleAspect + 0.4, y: 0.55, fontSize: 16, fontFamily: SERIF, color: C.ink, letterSpacing: 4, writingMode: "vertical-rl" }),
  createImage({ src: IMAGES.hero, x: HERO.x, y: HERO.y, w: HERO.w, h: HERO.h, fitMode: "contain" }),
  seal(CONTENT.cover.seal, 0.6, 4.35),
  createText({ content: CONTENT.cover.kicker, role: "label", x: 1.15, y: 4.33, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.cover.caption, role: "caption", x: 1.15, y: 4.62, w: 4, fontSize: 10, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 2 页 · 封面写法「画作渐隐」
// 画作占右边，左缘向左渐隐进白底；左侧标题、副题、短线和一枚朱印，底部写完整图注。
const PAINT_X = 4.2;
const coverPainting = createSlide({ slideKey: "cover-painting", background: { color: C.paper } });
coverPainting.add(
  createImage({ src: IMAGES.painting, x: PAINT_X, y: 0, w: PW - PAINT_X, h: PH, fitMode: "cover", crop: IMAGES.paintingCrop, focus: { x: 0.5, y: 0.3 }, role: "background" }),
  createShape({
    role: "decoration", x: PAINT_X - 0.01, y: 0, w: 2.6, h: PH,
    fill: { type: "linear", direction: "to-right", stops: [{ color: C.paper, position: 0, opacity: 1 }, { color: C.paper, position: 1, opacity: 0 }] },
  }),
  createText({ content: CONTENT.coverPainting.kicker, role: "label", x: 0.6, y: 1.2, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.coverPainting.title, x: 0.6, y: 1.55, w: 4.6, fontSize: 44, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.coverPainting.subtitle, x: 0.6, y: 2.45, w: 4.2, fontSize: 16, fontFamily: SANS, color: C.muted }),
  createShape({ x: 0.7, y: 3.1, w: 0.5, h: 0.035, fill: C.accent }),
  seal(CONTENT.coverPainting.seal, 0.7, 3.35),
  createText({ content: CONTENT.coverPainting.caption, role: "caption", x: 0.6, y: 5.05, w: 5, fontSize: 10, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 3 页 · 西文大字章节页
// 浅色带里一个淡淡的西文大字，去背主体压在大字下半截前面；章节名写在色带下面。
const BAND = { y: 0.95, h: 3.65 };
const WORD_OBJ = { h: 2.15 };
WORD_OBJ.w = WORD_OBJ.h * IMAGES.wordObjectAspect;
const wordPage = createSlide({ slideKey: "word", background: { color: C.paper } });
wordPage.add(
  createText({ content: CONTENT.word.label, role: "label", x: 0.6, y: 0.45, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 3 }),
  createShape({ role: "background", x: 0, y: BAND.y, w: PW, h: BAND.h, fill: C.field }),
  createText({ content: CONTENT.word.word, role: "decoration", x: 0.3, y: BAND.y + 0.25, w: PW - 0.6, textAlign: "center", fontSize: 96, fontFamily: LATIN, color: C.accent, opacity: 0.22, letterSpacing: 4, lineHeight: 1 }),
  createImage({ src: IMAGES.wordObject, x: PW / 2 - WORD_OBJ.w / 2, y: BAND.y + BAND.h - WORD_OBJ.h - 0.2, w: WORD_OBJ.w, h: WORD_OBJ.h, fitMode: "contain" }),
  createText({ content: CONTENT.word.title, x: 0.6, y: 4.72, w: 4.4, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.word.note, x: 5.2, y: 4.85, w: 4.2, fontSize: 14, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 4 页 · 器物与局部
// 左半页浅色块托住器物；右边展签，下面两个圆形局部放大，各配一句看点。局部都从同一张去背图裁。
const OBJ = { h: 3.0 };
OBJ.w = Math.min(OBJ.h * IMAGES.objectAspect, 4.2);
OBJ.h = OBJ.w / IMAGES.objectAspect;
const LENS = 1.2;
const objectPage = createSlide({ slideKey: "object", background: { color: C.paper } });
objectPage.add(
  createShape({ role: "background", x: 0, y: 0, w: 5.0, h: PH, fill: C.field }),
  createImage({ src: IMAGES.object, x: 2.5 - OBJ.w / 2, y: 2.85 - OBJ.h / 2, w: OBJ.w, h: OBJ.h, fitMode: "contain" }),
  createText({ content: CONTENT.object.number, role: "label", x: 5.5, y: 0.55, fontSize: 12, fontFamily: LATIN, color: C.accent, letterSpacing: 2 }),
  createText({ content: CONTENT.object.name, x: 5.5, y: 0.85, w: 4, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.object.meta, x: 5.5, y: 1.5, w: 4, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createShape({ x: 5.6, y: 2.02, w: 3.8, h: 0.012, fill: C.rule }),
);
CONTENT.object.details.forEach((detail, i) => {
  const y = 2.25 + i * 1.5;
  objectPage.add(
    createImage({ src: IMAGES.object, x: 5.6, y: y, w: LENS, h: LENS, fitMode: "cover", maskShape: "circle", crop: squareCrop(detail.region, IMAGES.objectAspect) }),
    createShape({ role: "decoration", x: 5.6 - 0.06, y: y - 0.06, w: LENS + 0.12, h: LENS + 0.12, geometry: "ellipse", fill: { color: C.paper, transparency: 100 }, border: { color: C.accent, width: 0.75 } }),
    createText({ content: detail.name, x: 7.05, y: y + 0.2, w: 2.4, fontSize: 14, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: detail.note, x: 7.05, y: y + 0.52, w: 2.4, fontSize: 14, fontFamily: SANS, color: C.muted }),
  );
});
objectPage.add(pageNumber(4));

// ---------- 第 5 页 · 三件对照
// 三件器物各占一格浅色块；块下一个单字概括做法（强调色宋体），旁边写器名和年代。
const COL_W = 2.8;
const trio = createSlide({ slideKey: "trio", background: { color: C.paper } });
trio.add(
  createText({ content: CONTENT.trio.title, x: 0.6, y: 0.45, w: 8.8, fontSize: 28, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.trio.note, x: 0.6, y: 1.05, w: 8.8, fontSize: 14, fontFamily: SANS, color: C.muted }),
);
CONTENT.trio.items.forEach((item, i) => {
  const x = 0.6 + i * (COL_W + 0.2);
  const photo = IMAGES.trio[i];
  const w = Math.min(2.3, 1.85 * photo.aspect);
  const h = w / photo.aspect;
  trio.add(
    createShape({ role: "background", x: x, y: 1.6, w: COL_W, h: 2.3, fill: C.field }),
    createImage({ src: photo.src, x: x + COL_W / 2 - w / 2, y: 2.75 - h / 2, w: w, h: h, fitMode: "contain" }),
    createText({ content: item.glyph, x: x - 0.1, y: 4.02, fontSize: 36, fontFamily: SERIF, color: C.accent }),
    createText({ content: item.name, x: x + 0.62, y: 4.1, w: COL_W - 0.62, fontSize: 14, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item.meta, role: "caption", x: x + 0.62, y: 4.42, w: COL_W - 0.62, fontSize: 12, fontFamily: SANS, color: C.muted }),
  );
});
trio.add(pageNumber(5));

// ---------- 第 6 页 · 释读页
// 左半页一张书法、题跋或书影的局部出血；右边小标签、论点式标题和一两段话，底部写完整图注。
const reading = createSlide({ slideKey: "reading", background: { color: C.paper } });
reading.add(
  createImage({ src: IMAGES.script, x: 0, y: 0, w: 4.6, h: PH, fitMode: "cover", focus: { x: CONTENT.reading.focusX, y: 0.5 } }),
  createText({ content: CONTENT.reading.label, role: "label", x: 5.1, y: 0.7, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.reading.title, x: 5.1, y: 1.02, w: 4.3, fontSize: 28, fontFamily: SERIF, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.reading.paragraphs.join("\n\n"), x: 5.1, y: 2.3, w: 4.2, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.6 }),
  createText({ content: CONTENT.reading.caption, role: "caption", x: 5.1, y: 5.05, w: 3.8, fontSize: 10, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 7 页 · 编号要点 + 年份
// 三条编号要点，每条上方一道强调色短线；下面一条细线串起两到四个年份。
const CARD_W = 2.78;
const points = createSlide({ slideKey: "points", background: { color: C.paper } });
points.add(
  createText({ content: CONTENT.points.title, x: 0.6, y: 0.45, w: 8.8, fontSize: 28, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.points.note, x: 0.6, y: 1.05, w: 8.8, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createShape({ x: 0.7, y: 4.42, w: 8.7, h: 0.012, fill: C.rule }),
);
CONTENT.points.items.forEach((item, i) => {
  const x = 0.6 + i * (CARD_W + 0.23);
  points.add(
    createShape({ x: x + 0.1, y: 1.7, w: 0.5, h: 0.04, fill: C.accent }),
    createText({ content: "0" + (i + 1), x: x, y: 1.82, fontSize: 28, fontFamily: LATIN, color: C.accent }),
    createText({ content: item.name, x: x, y: 2.45, w: CARD_W, fontSize: 16, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item.body, x: x, y: 2.82, w: CARD_W - 0.1, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  );
});
const YEAR_PITCH = 8.8 / CONTENT.points.years.length;
CONTENT.points.years.forEach((item, i) => {
  const x = 0.6 + i * YEAR_PITCH;
  points.add(
    createShape({ x: x + 0.1, y: 4.36, w: 0.13, h: 0.13, geometry: "ellipse", fill: C.accent }),
    createText({ content: item.year, x: x, y: 4.55, fontSize: 16, fontWeight: "bold", fontFamily: LATIN, color: C.accent }),
    createText({ content: item.text, x: x + 0.95, y: 4.57, w: YEAR_PITCH - 1.05, fontSize: 14, fontFamily: SANS, color: C.ink }),
  );
});
points.add(pageNumber(7));

// ---------- 第 8 页 · 竖条章节页
// 一幅浅色画面（画作、书影、浅底器物照）切成六条，像一架屏风，上边错落；强调色西文大字压在条上；底部章节名和一句话。
const STRIP_FRAME = { x: 0.6, y: 0.45, w: 8.8, h: 3.45 };
const STRIP_GAP = 0.08;
const STRIP_W = (STRIP_FRAME.w - STRIP_GAP * 5) / 6;
const STRIP_TOP = [0, 0.3, 0.1, 0.4, 0.05, 0.25];
const stripsPage = createSlide({ slideKey: "strips", background: { color: C.paper } });
STRIP_TOP.forEach((top, i) => {
  const box = { x: STRIP_FRAME.x + i * (STRIP_W + STRIP_GAP), y: STRIP_FRAME.y + top, w: STRIP_W, h: STRIP_FRAME.h - top };
  stripsPage.add(createImage({ src: IMAGES.strips, x: box.x, y: box.y, w: box.w, h: box.h, fitMode: "cover", crop: frameCrop(IMAGES.stripsAspect, STRIP_FRAME, box, IMAGES.stripsCrop) }));
});
stripsPage.add(
  createText({ content: CONTENT.strips.word, role: "decoration", x: 0.6, y: 1.45, w: 8.8, textAlign: "center", fontSize: 88, fontFamily: LATIN, color: C.accent, opacity: 0.85, letterSpacing: 6, lineHeight: 1 }),
  createText({ content: CONTENT.strips.label, role: "label", x: 0.6, y: 4.12, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 3 }),
  createText({ content: CONTENT.strips.title, x: 0.6, y: 4.42, w: 4.4, fontSize: 30, fontFamily: SERIF, color: C.ink }),
  createText({ content: CONTENT.strips.note, x: 5.2, y: 4.55, w: 4.2, fontSize: 14, fontFamily: SANS, color: C.muted }),
);

compose({
  title: "灵感 · 人文展示",
  slides: [cover, coverPainting, wordPage, objectPage, trio, reading, points, stripsPage],
  theme: {
    colors: { accent1: C.accent, accent2: C.seal, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SERIF, minor: SANS },
    chart: { palette: [C.accent, C.seal, C.muted, C.rule] },
    reading: "present",
    direction,
  },
});
