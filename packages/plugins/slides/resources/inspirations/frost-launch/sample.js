// 灵感「雾面发布」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值；强调色 C.accent 换成从照片取的颜色（命令见说明的“可变项”），其余不动。
// 页型按本稿内容挑，不必每种都用，也可以重复用同一种。前两页是两种封面写法，ppt_direction 指定用哪一页。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件。
// 磨砂页的底图是 `linnya image frost` 的结果：卡片背后那块已经模糊，每页注释写了对应的命令参数。

const PW = 10;
const PH = 5.625;

// ---------- 视觉系统 ----------
// 满版风景照做底，文字放在磨砂卡上；数字和规格放在白页上。强调色从照片里取一种。
const C = {
  paper: "#FFFFFF",
  ink: "#16191D",
  muted: "#5C636B",
  rule: "#DDE1E5",
  glass: "#FFFFFF",     // 磨砂卡上的半透明白层
  accent: "#C2611F",    // 从照片取色后替换：小标签、编号、大数字、短线
};
const SANS = "Microsoft YaHei";
const LATIN = "Arial";      // 编号、数字、日期
const GLASS_FILL = { color: C.glass, transparency: 35 };  // 照片很暗时调到 25，卡上的字要读得清
const RADIUS = 0.14;        // 卡片圆角（英寸）；frost 的 --radius = RADIUS / 卡片短边

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
// C.accent 从照片取色后，imagePalette 换成选中那一套的 { id, excludedHues }。
const direction = {
  drawId: "sample",
  inspiration: { id: "frost-launch", version: 1, cover: "frost-card" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.accent],
    chart: [C.accent, C.ink, C.muted, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SANS, LATIN],
};

// <images>
// 磨砂底图都先 `linnya image frost <照片> --aspect 16:9 --region 左,上,宽,高 --radius <比例>`，
// region 是卡片的 x/10、y/5.625、w/10、h/5.625；改了卡片位置就重算。
const IMAGES = {
  cover: "conversation:/assets/REPLACE-cover-frost.jpg",       // --region 0.06,0.1422,0.46,0.5778 --radius 0.043
  coverBand: "conversation:/assets/REPLACE-band-frost.jpg",    // --region 0,0.64,1,0.36
  chapter: "conversation:/assets/REPLACE-chapter-frost.jpg",   // --region 0.64,0.1778,0.3,0.64 --radius 0.047
  features: "conversation:/assets/REPLACE-features-frost.jpg", // --region 0.06,0.3644,0.88,0.5244 --radius 0.047
  essay: "conversation:/assets/REPLACE-essay-frost.jpg",       // --region 0.41,0.1067,0.53,0.7867 --radius 0.032
  closing: "conversation:/assets/REPLACE-closing-frost.jpg",   // --region 0.24,0.2667,0.52,0.4356 --radius 0.057
  side: "conversation:/assets/REPLACE-side.jpg",               // 数字页右侧竖条，原照片即可
  header: "conversation:/assets/REPLACE-header.jpg",           // 规格页顶部横条，原照片即可
};
// </images>

// <content>
const CONTENT = {
  cover: {
    kicker: "〈品牌 · 发布会〉",
    title: "〈产品名〉",  // 8 字内
    subtitle: "〈一句话说清它是什么〉",  // 两行内，每行 17 字
    date: "〈日期 · 地点〉",
  },
  coverBand: {
    kicker: "〈品牌 · 发布会〉",
    title: "〈产品名〉",  // 12 字内
    subtitle: "〈一句话说清它是什么〉",  // 24 字内
    date: "〈日期〉",  // 如 2027.04.18
    place: "〈地点〉",
  },
  chapter: {
    number: "01",
    title: "〈章节名〉",  // 两行内，每行 7 字
    note: "〈这一部分讲什么〉",  // 两行内，每行 10 字
  },
  features: {
    title: "〈这一页讲什么〉",  // 16 字内，写在照片上方的天空里
    note: "〈一句话补充〉",  // 30 字内
    items: [
      { name: "〈特性一〉", body: "〈三四行说明〉" },  // name 8 字内；body 45 字内
      { name: "〈特性二〉", body: "〈三四行说明〉" },
      { name: "〈特性三〉", body: "〈三四行说明〉" },
    ],
  },
  numbers: {
    title: "〈数字说明了什么〉",  // 18 字内
    note: "〈一句话补充〉",  // 30 字内
    stats: [
      { value: "〈数〉", unit: "〈单位〉", label: "〈这个数是什么〉" },  // value 4 位内；label 两行内，每行 9 字
      { value: "〈数〉", unit: "〈单位〉", label: "〈这个数是什么〉" },
      { value: "〈数〉", unit: "〈单位〉", label: "〈这个数是什么〉" },
    ],
    source: "〈数据来源〉",
  },
  essay: {
    kicker: "〈小标签〉",
    title: "〈这一页的论点〉",  // 两行内，每行 12 字
    paragraphs: ["〈第一段〉", "〈第二段〉"],  // 合计 160 字内，放不下就拆页
  },
  spec: {
    title: "〈规格与上市时间〉",  // 16 字内
    note: "〈一句话补充〉",  // 30 字内
    rows: [
      { label: "〈项目〉", value: "〈取值〉" },  // 三到五行；label 6 字内；value 16 字内
      { label: "〈项目〉", value: "〈取值〉" },
      { label: "〈项目〉", value: "〈取值〉" },
      { label: "〈项目〉", value: "〈取值〉" },
    ],
    milestones: [
      { date: "〈日期〉", text: "〈事件〉" },  // 二到四个；date 如 04.18；text 12 字内
      { date: "〈日期〉", text: "〈事件〉" },
      { date: "〈日期〉", text: "〈事件〉" },
    ],
  },
  closing: {
    line: "〈收尾一句话〉",  // 两行内，每行 10 字
    contact: "〈网址或联系方式〉",
  },
};
// </content>

// ---------- 通用几何 ----------

// 磨砂卡：底图里同一位置已经模糊，这里叠半透明白层和一圈白色细边。
function glass(box, radius) {
  return createShape({ role: "decoration", x: box.x, y: box.y, w: box.w, h: box.h, fill: GLASS_FILL, border: { color: C.glass, width: 0.75 }, borderRadius: radius });
}

// 底图：frost 的结果已经裁成 16:9，铺满页面，不写 focus。
function frostBackground(src) {
  return createImage({ src: src, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" });
}

function pageNumber(n) {
  return createText({ content: String(n).padStart(2, "0"), role: "page-number", right: 0.5, y: 5.17, fontSize: 10, fontFamily: LATIN, color: C.muted });
}

// ---------- 第 1 页 · 封面写法「磨砂卡」
// 一张风景照铺满，左边一张磨砂卡写品牌、产品名、一句话和日期。选照片：主体在右半边，左边是天空、雾或平缓的地面。
const COVER_CARD = { x: 0.6, y: 0.8, w: 4.6, h: 3.25 };
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  frostBackground(IMAGES.cover),
  glass(COVER_CARD, RADIUS),
  createText({ content: CONTENT.cover.kicker, role: "label", x: 1.0, y: 1.2, w: 3.8, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 2 }),
  createText({ content: CONTENT.cover.title, x: 1.0, y: 1.5, w: 3.8, fontSize: 40, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.cover.subtitle, x: 1.0, y: 2.45, w: 3.8, fontSize: 16, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  createShape({ x: 1.0, y: 3.3, w: 0.5, h: 0.04, fill: C.accent }),
  createText({ content: CONTENT.cover.date, x: 1.0, y: 3.45, w: 3.8, fontSize: 14, fontFamily: SANS, color: C.ink }),
);

// ---------- 第 2 页 · 封面写法「底部磨砂带」
// 照片铺满，下方一条通栏磨砂带：左边产品名和一句话，右边日期和地点。选照片：主体在上半部分。
const BAND = { x: 0, y: 3.6, w: PW, h: PH - 3.6 };
const coverBand = createSlide({ slideKey: "cover-band", background: { color: C.paper } });
coverBand.add(
  frostBackground(IMAGES.coverBand),
  createShape({ role: "decoration", x: BAND.x, y: BAND.y, w: BAND.w, h: BAND.h, fill: GLASS_FILL }),
  createShape({ role: "decoration", x: 0, y: BAND.y, w: PW, h: 0.012, fill: C.glass }),
  createText({ content: CONTENT.coverBand.kicker, role: "label", x: 0.6, y: 3.88, w: 5.6, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 2 }),
  createText({ content: CONTENT.coverBand.title, x: 0.6, y: 4.13, w: 5.8, fontSize: 36, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.coverBand.subtitle, x: 0.6, y: 4.88, w: 5.8, fontSize: 16, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.coverBand.date, x: 6.6, y: 4.2, w: 2.8, textAlign: "right", fontSize: 20, fontWeight: "bold", fontFamily: LATIN, color: C.ink }),
  createText({ content: CONTENT.coverBand.place, x: 6.6, y: 4.62, w: 2.8, textAlign: "right", fontSize: 16, fontFamily: SANS, color: C.muted }),
);

// ---------- 第 3 页 · 章节页
// 照片铺满，右边一张竖向磨砂卡：大编号、强调色短线、章节名和一句话。
const CH_CARD = { x: 6.4, y: 1.0, w: 3.0, h: 3.6 };
const chapter = createSlide({ slideKey: "chapter", background: { color: C.paper } });
chapter.add(
  frostBackground(IMAGES.chapter),
  glass(CH_CARD, RADIUS),
  createText({ content: CONTENT.chapter.number, x: 6.8, y: 1.3, fontSize: 66, fontFamily: LATIN, color: C.accent, lineHeight: 1 }),
  createShape({ x: 6.85, y: 2.45, w: 0.5, h: 0.04, fill: C.accent }),
  createText({ content: CONTENT.chapter.title, x: 6.8, y: 2.62, w: 2.3, fontSize: 26, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.chapter.note, x: 6.8, y: 3.7, w: 2.3, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
);

// ---------- 第 4 页 · 三项特性
// 标题写在照片上方的天空里；下方一整条磨砂板分成三栏，栏间一条细线。选照片：上方三分之一是浅色天空或雾。
const FEAT = { x: 0.6, y: 2.05, w: 8.8, h: 2.95 };
const FEAT_PAD = 0.35;
const FEAT_COL = (FEAT.w - FEAT_PAD * 2) / 3;
const features = createSlide({ slideKey: "features", background: { color: C.paper } });
features.add(
  frostBackground(IMAGES.features),
  createText({ content: CONTENT.features.title, x: 0.6, y: 0.55, w: 8.8, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.features.note, x: 0.6, y: 1.15, w: 8.8, fontSize: 14, fontFamily: SANS, color: C.ink }),
  glass(FEAT, RADIUS),
);
CONTENT.features.items.forEach((item, i) => {
  const x = FEAT.x + FEAT_PAD + i * FEAT_COL + (i > 0 ? 0.2 : 0);
  if (i > 0) {
    features.add(createShape({ role: "decoration", x: FEAT.x + FEAT_PAD + i * FEAT_COL, y: FEAT.y + 0.35, w: 0.01, h: FEAT.h - 0.7, fill: { color: C.ink, transparency: 85 } }));
  }
  features.add(
    createText({ content: String(i + 1).padStart(2, "0"), role: "label", x: x, y: FEAT.y + 0.35, fontSize: 12, fontWeight: "bold", fontFamily: LATIN, color: C.accent, letterSpacing: 1 }),
    createText({ content: item.name, x: x, y: FEAT.y + 0.65, w: FEAT_COL - 0.4, fontSize: 18, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createText({ content: item.body, x: x, y: FEAT.y + 1.15, w: FEAT_COL - 0.4, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.35 }),
  );
});

// ---------- 第 5 页 · 大数字（白页）
// 左边标题和三个大数字（数字和单位是同一个 Text 的两段 run），右边一条照片竖条把白页和照片页连起来。
const STAT_W = 2.2;
const numbers = createSlide({ slideKey: "numbers", background: { color: C.paper } });
numbers.add(
  createImage({ src: IMAGES.side, x: 7.3, y: 0, w: PW - 7.3, h: PH, fitMode: "cover" }),
  createText({ content: CONTENT.numbers.title, x: 0.6, y: 0.55, w: 6.3, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.numbers.note, x: 0.6, y: 1.15, w: 6.3, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.numbers.source, role: "source", x: 0.6, y: 5.15, w: 6.3, fontSize: 9, fontFamily: SANS, color: C.muted }),
);
CONTENT.numbers.stats.forEach((stat, i) => {
  const x = 0.6 + i * STAT_W;
  numbers.add(
    createShape({ x: x + 0.05, y: 2.2, w: STAT_W - 0.3, h: 0.012, fill: C.ink }),
    createText({
      content: [
        { text: stat.value, style: { fontSize: 54, fontFamily: LATIN, color: C.accent } },
        { text: " " + stat.unit, style: { fontSize: 18, fontFamily: SANS, color: C.ink } },
      ],
      x: x, y: 2.35, w: STAT_W - 0.1,
    }),
    createText({ content: stat.label, x: x, y: 3.4, w: STAT_W - 0.3, fontSize: 14, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  );
});
numbers.add(pageNumber(5));

// ---------- 第 6 页 · 长文磨砂卡
// 文字多的那几页：照片铺满，右边一张大磨砂卡写标题和两段话，左边露出照片。
const ESSAY_CARD = { x: 4.1, y: 0.6, w: 5.3, h: 4.425 };
const essay = createSlide({ slideKey: "essay", background: { color: C.paper } });
essay.add(
  frostBackground(IMAGES.essay),
  glass(ESSAY_CARD, RADIUS),
  createText({ content: CONTENT.essay.kicker, role: "label", x: 4.5, y: 0.95, w: 4.5, fontSize: 12, fontFamily: SANS, color: C.accent, letterSpacing: 2 }),
  createText({ content: CONTENT.essay.title, x: 4.5, y: 1.25, w: 4.5, fontSize: 26, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.essay.paragraphs.join("\n\n"), x: 4.5, y: 2.2, w: 4.5, fontSize: 14, fontFamily: SANS, color: C.ink, lineHeight: 1.55 }),
);

// ---------- 第 7 页 · 规格与时间（白页）
// 顶部一条照片横条；左边规格表（项目 / 取值，行间细线），右边一条竖线串起上市时间。
const ROW_H = 0.4;
const spec = createSlide({ slideKey: "spec", background: { color: C.paper } });
spec.add(
  createImage({ src: IMAGES.header, x: 0, y: 0, w: PW, h: 1.35, fitMode: "cover" }),
  createText({ content: CONTENT.spec.title, x: 0.6, y: 1.6, w: 8.8, fontSize: 26, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  createText({ content: CONTENT.spec.note, x: 0.6, y: 2.15, w: 8.8, fontSize: 14, fontFamily: SANS, color: C.muted }),
  createText({ content: "规格", role: "label", x: 0.6, y: 2.75, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.accent, letterSpacing: 2 }),
  createText({ content: "时间", role: "label", x: 5.4, y: 2.75, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.accent, letterSpacing: 2 }),
);
CONTENT.spec.rows.forEach((row, i) => {
  const y = 3.08 + i * ROW_H;
  spec.add(
    createText({ content: row.label, x: 0.6, y: y + 0.05, w: 1.3, fontSize: 14, fontFamily: SANS, color: C.muted }),
    createText({ content: row.value, x: 1.95, y: y + 0.05, w: 2.9, fontSize: 14, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
    createShape({ x: 0.6, y: y + ROW_H - 0.01, w: 4.25, h: 0.01, fill: C.rule }),
  );
});
const MILE_PITCH = 0.5;
spec.add(createShape({ x: 5.48, y: 3.2, w: 0.012, h: MILE_PITCH * (CONTENT.spec.milestones.length - 1), fill: C.rule }));
CONTENT.spec.milestones.forEach((item, i) => {
  const y = 3.08 + i * MILE_PITCH;
  spec.add(
    createShape({ x: 5.42, y: y + 0.06, w: 0.13, h: 0.13, geometry: "ellipse", fill: C.accent }),
    createText({ content: item.date, x: 5.75, y: y, w: 1.1, fontSize: 14, fontWeight: "bold", fontFamily: LATIN, color: C.accent }),
    createText({ content: item.text, x: 6.9, y: y, w: 2.5, fontSize: 14, fontFamily: SANS, color: C.ink }),
  );
});
spec.add(pageNumber(7));

// ---------- 第 8 页 · 结尾
// 照片铺满，正中一张磨砂卡：一句话、一条短线和联系方式。
const CLOSE_CARD = { x: 2.4, y: 1.5, w: 5.2, h: 2.45 };
const closing = createSlide({ slideKey: "closing", background: { color: C.paper } });
closing.add(
  frostBackground(IMAGES.closing),
  glass(CLOSE_CARD, RADIUS),
  createText({ content: CONTENT.closing.line, x: 2.8, y: 1.85, w: 4.4, textAlign: "center", fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.25 }),
  createShape({ x: 4.75, y: 3.25, w: 0.5, h: 0.04, fill: C.accent }),
  createText({ content: CONTENT.closing.contact, x: 2.8, y: 3.4, w: 4.4, textAlign: "center", fontSize: 14, fontFamily: SANS, color: C.muted }),
);

compose({
  title: "灵感 · 雾面发布",
  slides: [cover, coverBand, chapter, features, numbers, essay, spec, closing],
  theme: {
    colors: { accent1: C.accent, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.accent, C.ink, C.muted, C.rule] },
    reading: "present",
    direction,
  },
});
