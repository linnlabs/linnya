// 灵感「号外头版」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *Aspect 改成真实原图的宽高比（像素宽 / 高）。坐标照用，只改参数。

const PW = 10;
const PH = 5.625;
const L = 0.6;          // 左边距：报头、标题、各栏的左边缘都落在这条线上
const R = 9.4;          // 右边缘
const CW = R - L;
const GUTTER = 0.3;     // 栏间距，中间一条细栏线

// ---------- 视觉系统 ----------
// 白报纸、黑字、一种报头红。红只用在副题、栏目名、年份和引语上，不铺色块；
// 灰底只用在数据框。版面靠报头双线、栏线和大小悬殊的标题撑起来。
const C = {
  paper: "#FFFFFF",
  ink: "#151515",
  muted: "#5B5B5B",
  rule: "#CFCFCF",
  red: "#9F1F1F",       // 报头红：副题、栏目名、年份、引语
  screen: "#F1F1F1",    // 网点灰：只用在数据框
};
const HEAD = "Microsoft YaHei";  // 标题、副题、栏目名
const BODY = "SimSun";           // 正文、导语：报纸正文用宋体
const NUM = "Georgia";           // 年份、数字

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "front-page", version: 1, cover: "lede" },
  palette: {
    backgrounds: [C.paper],
    ink: C.ink,
    muted: C.muted,
    accents: [C.red, C.screen, C.rule],
    chart: [C.red, C.ink, C.rule],
  },
  imagePalette: { source: "inspiration" },
  fonts: [HEAD, BODY, NUM],
};

// <images>
const IMAGES = {
  strip: "conversation:/assets/REPLACE-strip.jpg",   // 导语头版右侧竖幅：拓片、器物局部或竖构图的照片
  stripAspect: 0.5,
  lead: "conversation:/assets/REPLACE-lead.jpg",     // 大图头版：一张横幅主图
  leadAspect: 1.6,
  inline: "conversation:/assets/REPLACE-inline.jpg", // 长文页第三栏的小图
  inlineAspect: 1.5,
  story: "conversation:/assets/REPLACE-story.jpg",   // 图片报道页的大图
  storyAspect: 1.4,
};
// </images>

// <content>
const CONTENT = {
  paper: "〈刊名或讲座名〉",  // 报头左侧，12 字内
  date: "〈二〇二六年十一月〉",  // 报头右侧，和版次写在一起
  cover: {
    issue: "〈第 1 期〉",
    column: "〈栏目〉",  // 6 字内
    headline: "〈四字标题〉",  // 一行，4–6 字
    subtitle: "〈副题：这一期讲什么〉",  // 一行，20 字内
    lede: ["〈导语第一段：为什么值得读〉", "〈导语第二段：这一期从哪几处讲起〉"],  // 每段 120 字内
    stripCaption: "〈竖幅图注 · 来源〉",  // 18 字内
    index: [["第 3 版", "〈导读一〉"], ["第 4 版", "〈导读二〉"], ["第 5 版", "〈导读三〉"]],  // 导读 9 字内
  },
  coverPhoto: {
    issue: "〈第 1 期〉",
    column: "〈栏目〉",
    caption: "〈主图图注：拍的是什么 · 来源〉",  // 40 字内
    headline: "〈主标题〉",  // 一行，8 字内
    subtitle: "〈副题：这一期讲什么〉",  // 一行，18 字内
    lede: "〈导语：一段完整的话〉",  // 70 字内
  },
  feature: {
    section: "〈一 · 栏目〉",  // 报头上的栏目名，8 字内
    headline: "〈通栏标题：一句话〉",  // 一行，22 字内
    deck: "〈副题：补一句〉",  // 一行，40 字内
    columns: ["〈第一栏正文〉", "〈第二栏正文〉", "〈第三栏正文〉"],  // 一篇文章按句子切成三段；前两栏 230 字内，第三栏有图，110 字内
    caption: "〈小图图注〉",  // 18 字内
  },
  chronicle: {
    section: "〈二 · 大事记〉",
    headline: "〈通栏标题：一句话〉",
    deck: "〈副题：时间跨度与线索〉",
    entries: [
      { year: "〈前 1600〉", title: "〈事件〉", body: "〈一两句说明〉" },  // year 8 个字符内；title 10 字内；body 40 字内
      { year: "〈前 1046〉", title: "〈事件〉", body: "〈一两句说明〉" },
      { year: "〈前 771〉", title: "〈事件〉", body: "〈一两句说明〉" },
      { year: "〈前 475〉", title: "〈事件〉", body: "〈一两句说明〉" },
      { year: "〈前 221〉", title: "〈事件〉", body: "〈一两句说明〉" },
      { year: "〈1939〉", title: "〈事件〉", body: "〈一两句说明〉" },
    ],
  },
  story: {
    section: "〈三 · 图片报道〉",
    kicker: "图片报道",
    headline: "〈标题：说图里\n最要紧的事〉",  // 两行，每行 7 字内
    body: "〈一段说明：图里是什么、看哪里、为什么重要〉",  // 120 字内
    caption: "〈大图图注：名称、年代、收藏地 · 来源与许可〉",  // 44 字内
  },
  figures: {
    section: "〈四 · 数字〉",
    headline: "〈通栏标题：几个数说明什么〉",
    deck: "〈副题：口径〉",
    items: [
      { value: "〈875〉", unit: "〈千克〉", note: "〈这个数是什么〉" },  // value 5 个字符内；unit 3 字内；note 24 字内
      { value: "〈500〉", unit: "〈字〉", note: "〈这个数是什么〉" },
      { value: "〈20〉", unit: "〈余块〉", note: "〈这个数是什么〉" },
      { value: "〈3〉", unit: "〈百年〉", note: "〈这个数是什么〉" },
    ],
    source: "〈注：口径与来源〉",
  },
  quote: {
    section: "〈五 · 访谈〉",
    headline: "〈访谈标题：受访者说的一句话〉",  // 一行，22 字内
    quote: "〈引语：受访者最有分量的一句话〉",  // 50 字内
    by: "〈—— 受访者 · 身份〉",
    qa: [
      { q: "〈问题一〉", a: "〈回答一〉" },  // q 24 字内；a 70 字内
      { q: "〈问题二〉", a: "〈回答二〉" },
    ],
  },
  closing: {
    section: "〈六 · 编后〉",
    headline: "〈编后标题：一句话收束〉",
    note: "〈编后：这一期想让读者带走什么〉",  // 140 字内
    readingLabel: "延伸阅读",
    reading: ["〈书目或展览一〉", "〈书目或展览二〉", "〈书目或展览三〉"],  // 每条 26 字内
    creditsLabel: "图片来源",
    credits: ["〈图一：作者，许可〉", "〈图二：作者，许可〉", "〈图三：作者，许可〉", "〈图四：作者，许可〉"],  // 每条 26 字内
  },
};
// </content>

// ---------- 通用件 ----------

// 报头：左边刊名和栏目名，右边日期和版次；下面一粗一细两道线。所有页同一位置。
// 页码写成“第 N 版”，就在报头右边。
function masthead(section, edition) {
  return [
    createText({
      content: [
        { text: CONTENT.paper, style: { bold: true, color: C.ink } },
        { text: "　" + section, style: { bold: true, color: C.red } },
      ],
      role: "label", x: L - 0.1, y: 0.2, fontSize: 10.5, fontFamily: HEAD,
    }),
    createText({ content: CONTENT.date + "　" + edition, role: "page-number", right: PW - R - 0.1, y: 0.2, fontSize: 10.5, fontFamily: HEAD, color: C.muted }),
    createShape({ x: L, y: 0.5, w: CW, h: 0.035, fill: C.ink }),
    createShape({ x: L, y: 0.58, w: CW, h: 0.01, fill: C.ink }),
  ];
}

// 通栏标题加红色副题；一行放不下就改短，不缩字号。
function headline(title, deck) {
  const nodes = [createText({ content: title, x: L - 0.1, y: 0.72, w: CW + 0.2, fontSize: 26, fontWeight: "bold", fontFamily: HEAD, color: C.ink })];
  if (deck) nodes.push(createText({ content: deck, x: L - 0.1, y: 1.28, w: CW + 0.2, fontSize: 13, fontWeight: "bold", fontFamily: HEAD, color: C.red }));
  return nodes;
}

// n 栏的左边缘与栏宽；栏线画在栏间距正中。
function columns(n, left, right) {
  const w = (right - left - GUTTER * (n - 1)) / n;
  return Array.from({ length: n }, function (_, i) { return { x: left + i * (w + GUTTER), w: w }; });
}
function columnRule(x, y, h) {
  return createShape({ x: x - GUTTER / 2 - 0.005, y: y, w: 0.01, h: h, fill: C.rule });
}

// 宋体正文：报纸正文的字号和行距。
function bodyText(content, x, y, w, extra) {
  return createText(Object.assign({ content: content, x: x - 0.1, y: y, w: w + 0.2, fontSize: 11, fontFamily: BODY, color: C.ink, lineHeight: 1.5 }, extra || {}));
}

// ======================================================================
// 第 1 页 · 封面写法「导语头版」：报头之下一个超大黑色标题、一行红色副题、两栏导语；
// 右侧一条竖幅图（拓片、器物局部），和正文之间一条栏线；底部“本期导读”指向后面几版。
// ======================================================================
const STRIP = { x: 7.35, y: 0.82, w: R - 7.35, h: 4.12 };
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(...masthead(CONTENT.cover.column, CONTENT.cover.issue));
cover.add(
  createText({ content: CONTENT.cover.headline, x: L - 0.12, y: 0.68, w: 6.6, fontSize: 72, fontWeight: "bold", fontFamily: HEAD, color: C.ink }),
  createText({ content: CONTENT.cover.subtitle, x: L - 0.1, y: 2.02, w: 6.5, fontSize: 18, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
  createImage({ src: IMAGES.strip, x: STRIP.x, y: STRIP.y, w: STRIP.w, h: STRIP.h, fitMode: "cover" }),
  createText({ content: CONTENT.cover.stripCaption, role: "caption", x: STRIP.x - 0.1, y: STRIP.y + STRIP.h + 0.04, w: STRIP.w + 0.2, fontSize: 9.5, fontFamily: HEAD, color: C.muted }),
  columnRule(STRIP.x, 0.82, 4.4),
);
columns(2, L, 7.05).forEach(function (col, i) {
  cover.add(bodyText(CONTENT.cover.lede[i], col.x, 2.65, col.w));
  if (i > 0) cover.add(columnRule(col.x, 2.72, 1.4));
});
cover.add(
  createShape({ x: L, y: 4.35, w: 7.05 - L, h: 0.01, fill: C.ink }),
  createText({ content: "本期导读", role: "label", x: L - 0.1, y: 4.45, fontSize: 10.5, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
);
columns(3, L, 7.05).forEach(function (col, i) {
  const item = CONTENT.cover.index[i];
  cover.add(createText({
    content: [
      { text: item[0] + "　", style: { bold: true, color: C.red } },
      { text: item[1], style: { color: C.ink } },
    ],
    x: col.x - 0.1, y: 4.75, w: col.w + 0.2, fontSize: 11, fontFamily: HEAD,
  }));
});

// ======================================================================
// 第 2 页 · 封面写法「大图头版」：报头之下一张通栏主图和一行图注；图下左边主标题和红色副题，
// 右边一段导语，中间一条栏线。主图换成本稿最有分量的那张。
// ======================================================================
const coverPhoto = createSlide({ slideKey: "cover-photo", background: { color: C.paper } });
coverPhoto.add(...masthead(CONTENT.coverPhoto.column, CONTENT.coverPhoto.issue));
coverPhoto.add(
  createImage({ src: IMAGES.lead, x: L, y: 0.8, w: CW, h: 2.75, fitMode: "cover" }),
  createText({ content: CONTENT.coverPhoto.caption, role: "caption", x: L - 0.1, y: 3.58, w: CW + 0.2, fontSize: 9.5, fontFamily: HEAD, color: C.muted }),
  createText({ content: CONTENT.coverPhoto.headline, x: L - 0.12, y: 3.88, w: 5.6, fontSize: 40, fontWeight: "bold", fontFamily: HEAD, color: C.ink }),
  createText({ content: CONTENT.coverPhoto.subtitle, x: L - 0.1, y: 4.68, w: 5.5, fontSize: 16, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
  columnRule(6.35, 3.95, 1.15),
  bodyText(CONTENT.coverPhoto.lede, 6.35, 3.92, R - 6.35),
);

// ======================================================================
// 第 3 页 · 长文：通栏标题加副题，正文分三栏，栏间细线；第三栏顶上一张小图配图注。
// 一篇文章按句子切开放进三栏，每栏都是完整的句子；放不下就拆成两版。
// ======================================================================
const feature = createSlide({ background: { color: C.paper } });
feature.add(...masthead(CONTENT.feature.section, "第 3 版"), ...headline(CONTENT.feature.headline, CONTENT.feature.deck));
const featureCols = columns(3, L, R);
featureCols.forEach(function (col, i) {
  if (i > 0) feature.add(columnRule(col.x, 1.82, 3.2));
  if (i === 2) {
    feature.add(
      createImage({ src: IMAGES.inline, x: col.x, y: 1.82, w: col.w, h: 1.55, fitMode: "cover" }),
      createText({ content: CONTENT.feature.caption, role: "caption", x: col.x - 0.1, y: 3.4, w: col.w + 0.2, fontSize: 9.5, fontFamily: HEAD, color: C.muted }),
      bodyText(CONTENT.feature.columns[i], col.x, 3.72, col.w),
    );
  } else {
    feature.add(bodyText(CONTENT.feature.columns[i], col.x, 1.78, col.w));
  }
});

// ======================================================================
// 第 4 页 · 大事记：两栏，每条一个红色年份、一个粗体事件和一两句说明，条与条之间一道细线。
// 条数按内容来，四到八条；超过八条拆版。
// ======================================================================
const chronicle = createSlide({ background: { color: C.paper } });
chronicle.add(...masthead(CONTENT.chronicle.section, "第 4 版"), ...headline(CONTENT.chronicle.headline, CONTENT.chronicle.deck));
const chronCols = columns(2, L, R);
const perCol = Math.ceil(CONTENT.chronicle.entries.length / 2);
CONTENT.chronicle.entries.forEach(function (entry, i) {
  const col = chronCols[Math.floor(i / perCol)];
  const row = i % perCol;
  const y = 1.85 + row * 1.05;
  chronicle.add(
    createText({ content: entry.year, x: col.x - 0.1, y: y, w: 1.2, fontSize: 13, fontWeight: "bold", fontFamily: NUM, color: C.red }),
    createText({ content: entry.title, x: col.x + 1.15, y: y + 0.02, w: col.w - 1.15, fontSize: 11, fontWeight: "bold", fontFamily: HEAD, color: C.ink }),
    bodyText(entry.body, col.x + 1.25, y + 0.32, col.w - 1.25),
  );
  if (row < perCol - 1) chronicle.add(createShape({ x: col.x, y: y + 0.95, w: col.w, h: 0.01, fill: C.rule }));
});
chronicle.add(columnRule(chronCols[1].x, 1.85, 3.0));

// ======================================================================
// 第 5 页 · 图片报道：左边一张大图配图注；右边一栏：红色栏目名、两行标题、一段说明。
// ======================================================================
const STORY = { x: L, y: 0.82, w: 5.9, h: 3.95 };
const story = createSlide({ background: { color: C.paper } });
story.add(...masthead(CONTENT.story.section, "第 5 版"));
story.add(
  createImage({ src: IMAGES.story, x: STORY.x, y: STORY.y, w: STORY.w, h: STORY.h, fitMode: "cover" }),
  createText({ content: CONTENT.story.caption, role: "caption", x: STORY.x - 0.1, y: STORY.y + STORY.h + 0.05, w: STORY.w + 0.2, fontSize: 9.5, fontFamily: HEAD, color: C.muted }),
  columnRule(6.8, 0.82, 4.3),
  createText({ content: CONTENT.story.kicker, role: "label", x: 6.7, y: 0.78, fontSize: 10.5, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
  createText({ content: CONTENT.story.headline, x: 6.7, y: 1.08, w: R - 6.6, fontSize: 26, fontWeight: "bold", fontFamily: HEAD, color: C.ink, lineHeight: 1.2 }),
  bodyText(CONTENT.story.body, 6.8, 2.5, R - 6.8),
);

// ======================================================================
// 第 6 页 · 数字：一个数据框，上沿一道红色粗线，网点灰底；四个数，数字大、单位小，下面一句说明。
// 框下一行注明口径和来源。
// ======================================================================
const figures = createSlide({ background: { color: C.paper } });
figures.add(...masthead(CONTENT.figures.section, "第 6 版"), ...headline(CONTENT.figures.headline, CONTENT.figures.deck));
figures.add(
  createShape({ role: "background", x: L, y: 1.88, w: CW, h: 2.2, fill: C.screen }),
  createShape({ x: L, y: 1.88, w: CW, h: 0.06, fill: C.red }),
);
const figureCols = columns(CONTENT.figures.items.length, L + 0.25, R - 0.25);
CONTENT.figures.items.forEach(function (item, i) {
  const col = figureCols[i];
  if (i > 0) figures.add(columnRule(col.x, 2.25, 1.55));
  figures.add(
    createText({
      content: [
        { text: item.value, style: { fontSize: 36, fontFamily: NUM, bold: true, color: C.red } },
        { text: " " + item.unit, style: { fontSize: 13, fontFamily: HEAD, bold: true, color: C.red } },
      ],
      x: col.x - 0.1, y: 2.2, w: col.w + 0.2,
    }),
    bodyText(item.note, col.x, 3.1, col.w),
  );
});
figures.add(createText({ content: CONTENT.figures.source, role: "source", x: L - 0.1, y: 4.2, w: CW + 0.2, fontSize: 9, fontFamily: HEAD, color: C.muted }));

// ======================================================================
// 第 7 页 · 访谈：左边一段红色引语，上下各一道红线，下面署名；右边两组问答，问题粗体、回答宋体。
// ======================================================================
const quote = createSlide({ background: { color: C.paper } });
quote.add(...masthead(CONTENT.quote.section, "第 7 版"), ...headline(CONTENT.quote.headline));
quote.add(
  createShape({ x: L, y: 1.6, w: 3.9, h: 0.04, fill: C.red }),
  createText({ content: CONTENT.quote.quote, x: L - 0.1, y: 1.78, w: 4.1, fontSize: 20, fontWeight: "bold", fontFamily: HEAD, color: C.red, lineHeight: 1.4 }),
  createShape({ x: L, y: 3.75, w: 3.9, h: 0.04, fill: C.red }),
  createText({ content: CONTENT.quote.by, x: L - 0.1, y: 3.88, w: 4.1, fontSize: 11, fontFamily: HEAD, color: C.muted }),
  columnRule(5.0, 1.6, 3.4),
);
CONTENT.quote.qa.forEach(function (pair, i) {
  const y = 1.6 + i * 1.65;
  quote.add(
    createText({
      content: [
        { text: "问　", style: { bold: true, color: C.red } },
        { text: pair.q, style: { bold: true, color: C.ink } },
      ],
      x: 5.0 - 0.1, y: y, w: R - 5.0 + 0.2, fontSize: 11, fontFamily: HEAD,
    }),
    bodyText(pair.a, 5.0, y + 0.34, R - 5.0),
  );
});

// ======================================================================
// 第 8 页 · 编后：左边两栏宽写编后和延伸阅读，右边一栏写图片来源。来源每张图都写，许可写清。
// ======================================================================
const closing = createSlide({ background: { color: C.paper } });
closing.add(...masthead(CONTENT.closing.section, "第 8 版"), ...headline(CONTENT.closing.headline));
closing.add(
  bodyText(CONTENT.closing.note, L, 1.55, 5.4),
  createText({ content: CONTENT.closing.readingLabel, role: "label", x: L - 0.1, y: 3.45, fontSize: 10.5, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
  columnRule(6.6, 1.6, 3.5),
  createText({ content: CONTENT.closing.creditsLabel, role: "label", x: 6.5, y: 1.55, fontSize: 10.5, fontWeight: "bold", fontFamily: HEAD, color: C.red }),
);
CONTENT.closing.reading.forEach(function (line, i) {
  closing.add(bodyText(line, L, 3.75 + i * 0.36, 5.4));
});
CONTENT.closing.credits.forEach(function (line, i) {
  closing.add(createText({ content: line, role: "source", x: 6.5, y: 1.88 + i * 0.36, w: R - 6.4, fontSize: 9, fontFamily: HEAD, color: C.muted }));
});

compose({
  title: "灵感 · 号外头版",
  slides: [cover, coverPhoto, feature, chronicle, story, figures, quote, closing],
  theme: {
    colors: { accent1: C.red, accent2: C.ink, accent3: C.rule, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: HEAD, minor: BODY },
    chart: { palette: [C.red, C.ink, C.rule] },
    reading: "read",
    direction,
  },
});
