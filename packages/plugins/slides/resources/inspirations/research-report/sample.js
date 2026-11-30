// 灵感「研究报告」样张：8 页，可直接运行的独立 source，不与其他示例拼接。
//
// 颜色、字体、版面骨架就是这个灵感的取值，照用；页型按本稿内容挑，不必每种都用，也可以重复用同一种。
// 前两页是两种封面写法，ppt_direction 指定用哪一页，另一页不用。
// CONTENT 里是带长度提示的占位文字，换成本稿内容；IMAGES 是占位 locator，换成本稿的真实文件，
// 并把 *_ASPECT 改成真实原图的宽高比（像素宽 / 高）。坐标换算函数照用，只改参数。

const PW = 10;
const PH = 5.625;
const L = 0.6;          // 左边距：标题、正文、图表、表格的左边缘都落在这条线上
const R = 9.4;          // 右边缘
const CW = R - L;

// ---------- 视觉系统 ----------
// 一条深色、一种琥珀色。琥珀像分析师的荧光笔：只划结论那一项（图表里唯一上色的柱、矩阵里该先做的象限、
// 要记住的数字），别处一律灰。大面积琥珀只用 amber；写成文字时用 amberText，白底上对比度才够。
const C = {
  paper: "#FFFFFF",
  night: "#1D2125",     // 深色封面底，内页不用
  panel: "#F2F4F6",     // 浅灰面板：数字带、反证行、矩阵其余象限
  rule: "#D5DAE0",
  ink: "#161B22",
  muted: "#59636E",
  amber: "#E3A21A",     // 荧光笔：柱、色块、圆点
  amberTint: "#FBEFD2", // 荧光笔的浅底：重点象限
  amberText: "#8F6200", // 琥珀写成文字时用
  slate: "#3A4048",     // 次要深色：非重点圆点、阶段头
  gray: "#B8C0C9",      // 图表里不是结论的那些柱
  nightInk: "#F4F5F6",
  nightMuted: "#A9B1BA",
};
const SANS = "Microsoft YaHei";
const NUM = "Arial";    // 数字、编号、页码

// 本稿方向声明：照抄进 deck.js，drawId、inspiration.cover 按 ppt_direction 给的写；颜色和字体都从上面的常量取。
const direction = {
  drawId: "sample",
  inspiration: { id: "research-report", version: 1, cover: "assertion" },
  palette: {
    backgrounds: [C.paper, C.night],
    ink: C.ink,
    muted: C.muted,
    accents: [C.amber, C.slate, C.amberText, C.gray, C.panel, C.amberTint],
    chart: [C.amber, C.gray, C.slate],
  },
  imagePalette: { source: "inspiration" },
  fonts: [SANS, NUM],
};

// <images>
const IMAGES = {
  cover: "conversation:/assets/REPLACE-cover.jpg",   // 封面：研究对象的现场或实物，两种封面写法共用
  coverAspect: 1.5,
  field: "conversation:/assets/REPLACE-field.jpg",   // 说明页：一张现场或实物照片，能说明论点
  fieldAspect: 1.333,
};
// </images>

// <content>
const CONTENT = {
  report: "〈报告简称〉",  // 内页页眉左侧，12 字内
  cover: {
    kicker: "〈行业 · 报告类型 · 日期〉",
    title: "〈一句话结论：读者只读这一句也知道答案〉",  // 两行，每行 11 字内
    subtitle: "〈怎么得出这个结论：口径与方法〉",  // 26 字内
    keyNumber: "〈38%〉",  // 最想让读者记住的一个数，6 个字符内
    keyNote: "〈这个数是什么：指标、期间、口径〉",  // 一行，28 字内
    meta: [
      ["研究对象", "〈研究什么〉"],  // 每格一行，14 字内
      ["读者", "〈写给谁〉"],
      ["核心建议", "〈建议做什么〉"],
      ["依据", "〈数据来源与样本〉"],
    ],
    footer: "〈机构 · 作者〉",
  },
  coverBand: {
    kicker: "〈行业 · 报告类型 · 日期〉",
    title: "〈一句话结论：读者只读这一句也知道答案〉",  // 两行，每行 11 字内
    subtitle: "〈怎么得出这个结论：口径与方法〉",  // 28 字内
    numbers: [["〈52%〉", "〈指标一〉"], ["〈3.1 倍〉", "〈指标二〉"], ["〈-18%〉", "〈指标三〉"]],  // 说明 12 字内
    footer: "〈机构 · 作者〉",
  },
  summary: {
    section: "执行摘要",
    title: "〈总论断：一句话〉",  // 26 字内，一行
    subtitle: "〈读完这页该记住什么〉",  // 36 字内
    rows: [
      { lead: "〈问题〉", body: "〈一两句说明，带数字和期间〉" },  // lead 8 字内；body 44 字内
      { lead: "〈原因〉", body: "〈一两句说明，带数字和期间〉" },
      { lead: "〈证据〉", numbers: [["〈52%〉", "〈指标一〉"], ["〈34%〉", "〈指标二〉"], ["〈28%〉", "〈指标三〉"]] },  // 说明 10 字内
      { lead: "〈建议〉", body: "〈一两句说明：谁、做什么、何时〉" },
    ],
    source: "来源：〈数据来源、期间与口径〉",
  },
  chart: {
    section: "〈章节〉",
    title: "〈论断：图表说明了什么〉",  // 26 字内，一行
    subtitle: "〈补一句：比较的是什么〉",  // 36 字内
    label: "图表 1　〈指标（单位）〉",
    categories: ["〈甲〉", "〈乙〉", "〈丙〉", "〈丁〉", "〈戊〉", "〈己〉"],  // 每项 4 字内
    values: [12.4, 18.9, 15.2, 31.6, 9.8, 14.1],
    highlight: 3,  // 结论落在第几项（从 0 数），只有它上琥珀色
    readings: [
      "〈第一条读法：结论那一项为什么突出〉",  // 每条 36 字内
      "〈第二条读法：其余各项说明什么〉",
      "〈第三条读法：这对读者意味着什么〉",
    ],
    source: "来源：〈数据来源、期间与口径〉",
  },
  field: {
    section: "〈章节〉",
    title: "〈论断：现场看到的情况〉",  // 两行，每行 13 字内
    body: "〈一段说明：这张图拍的是什么、它怎样支撑论断、还有哪些限定条件。写完整的句子，不写成要点。〉",  // 120 字内
    evidenceLabel: "关键证据",
    evidence: ["〈证据一：带数字〉", "〈证据二：带来源〉"],  // 每条 28 字内
    caption: "图 2　〈拍的是什么 · 来源与许可〉",  // 28 字内
    source: "来源：〈数据来源、期间与口径〉",
  },
  evidence: {
    section: "〈章节〉",
    title: "〈论断：几条证据指向同一个结论〉",  // 26 字内，一行
    subtitle: "〈补一句：证据的范围〉",  // 36 字内
    heads: ["论点", "证据", "来源"],
    rows: [
      { claim: "〈论点一〉", proof: "〈支持它的数据或事实，带期间〉", source: "〈来源一〉" },  // claim 18 字内，proof 50 字内，source 10 字内
      { claim: "〈论点二〉", proof: "〈支持它的数据或事实，带期间〉", source: "〈来源二〉" },
      { claim: "〈反证〉", proof: "〈与结论相反的证据，以及为什么不改变结论〉", source: "〈来源三〉", counter: true },
    ],
    implication: "〈所以：一句话说明这对读者意味着什么〉",  // 36 字内
    source: "来源：〈数据来源、期间与口径〉",
  },
  matrix: {
    section: "〈章节〉",
    title: "〈论断：先做哪几件〉",  // 26 字内，一行
    subtitle: "〈补一句：按什么排序〉",  // 36 字内
    yAxis: "〈纵轴：影响〉",
    xAxis: "〈横轴：可行性〉",
    quadrants: ["〈先做〉", "〈规划〉", "〈顺手做〉", "〈暂缓〉"],  // 右上、左上、右下、左下，6 字内
    items: [
      { name: "〈事项一〉", x: 0.78, y: 0.82 },  // x、y 取 0–1：越靠右越可行，越靠上影响越大；名称 16 字内
      { name: "〈事项二〉", x: 0.62, y: 0.66 },
      { name: "〈事项三〉", x: 0.28, y: 0.74 },
      { name: "〈事项四〉", x: 0.82, y: 0.3 },
      { name: "〈事项五〉", x: 0.36, y: 0.38 },
      { name: "〈事项六〉", x: 0.18, y: 0.16 },
    ],
    source: "来源：〈评估方法与打分口径〉",
  },
  roadmap: {
    section: "〈章节〉",
    title: "〈论断：分几步做到〉",  // 26 字内，一行
    subtitle: "〈补一句：每一步的验收标准〉",  // 36 字内
    phases: [
      { when: "〈第 1–30 天〉", name: "〈稳住〉", goal: "〈这一步要达到什么〉", actions: ["〈行动一〉", "〈行动二〉", "〈行动三〉"] },  // name 6 字内，goal 20 字内，行动 22 字内
      { when: "〈第 31–60 天〉", name: "〈推行〉", goal: "〈这一步要达到什么〉", actions: ["〈行动一〉", "〈行动二〉", "〈行动三〉"] },
      { when: "〈第 61–90 天〉", name: "〈验证〉", goal: "〈这一步要达到什么〉", actions: ["〈行动一〉", "〈行动二〉"] },
    ],
    source: "来源：〈计划依据〉",
  },
};
// </content>

// ---------- 通用件 ----------

// 页眉：左边报告简称，右边章节，一条细线；所有内页同一位置。
function header(section) {
  return [
    createText({ content: CONTENT.report, role: "label", x: L - 0.1, y: 0.2, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
    createText({ content: section, role: "label", right: PW - R - 0.1, y: 0.2, fontSize: 9.5, fontWeight: "bold", fontFamily: SANS, color: C.amberText }),
    createShape({ x: L, y: 0.5, w: CW, h: 0.012, fill: C.rule }),
  ];
}

// 标题写结论，副题补一句；一行放不下就改短，不缩字号。
function titleBlock(title, subtitle) {
  const nodes = [createText({ content: title, x: L - 0.1, y: 0.62, w: CW + 0.2, fontSize: 21, fontWeight: "bold", fontFamily: SANS, color: C.ink })];
  if (subtitle) nodes.push(createText({ content: subtitle, x: L - 0.1, y: 1.1, w: CW + 0.2, fontSize: 12, fontFamily: SANS, color: C.muted }));
  return nodes;
}

// 页脚：左边来源，右边两位页码。来源是固定件，每页都写。
function footer(source, n) {
  return [
    createText({ content: source, role: "source", x: L - 0.1, y: 5.2, w: 7.6, fontSize: 8, fontFamily: SANS, color: C.muted }),
    createText({ content: String(n).padStart(2, "0"), role: "page-number", right: PW - R - 0.1, y: 5.2, fontSize: 9, fontFamily: NUM, color: C.muted }),
  ];
}

// 编号圆点：矩阵上的事项和右侧清单用同一个编号。数字写在圆形里（形状自带文字，居中）；
// 琥珀圆点上用深色字，白字压在琥珀上对比度不够。
function dot(n, cx, cy, fill, size) {
  const d = size || 0.3;
  return createShape({
    x: cx - d / 2, y: cy - d / 2, w: d, h: d, geometry: "ellipse", fill: fill,
    content: [{ text: String(n), style: { fontSize: 10, fontFamily: NUM, bold: true, color: fill === C.amber ? C.ink : "#FFFFFF", align: "center", valign: "middle" } }],
  });
}

// 阶段头：自己画的箭头段，缺口固定 0.2in（预设 chevron 在窄长条上缺口太深）。
function arrowBand(x, y, w, h, fill) {
  const d = 0.2 / w;
  return createShape({
    x: x, y: y, w: w, h: h, fill: fill,
    geometry: { type: "polygon", points: [{ x: 0, y: 0 }, { x: 1 - d, y: 0 }, { x: 1, y: 0.5 }, { x: 1 - d, y: 1 }, { x: 0, y: 1 }, { x: d, y: 0.5 }] },
  });
}

// ======================================================================
// 第 1 页 · 封面写法「结论封面」：右边一栏满高照片；左边论断式标题，下面一个要记住的数，
// 压在一道荧光笔色块上；底部四格写清研究对象、读者、建议和依据。
// ======================================================================
const COVER_TEXT_W = 5.3;   // 左栏宽：照片从 6.15 开始
const cover = createSlide({ slideKey: "cover", background: { color: C.paper } });
cover.add(
  createImage({ src: IMAGES.cover, x: 6.15, y: 0, w: PW - 6.15, h: PH, fitMode: "cover" }),
  createText({ content: CONTENT.cover.kicker, role: "label", x: L - 0.1, y: 0.5, w: COVER_TEXT_W + 0.2, fontSize: 10, fontWeight: "bold", fontFamily: SANS, color: C.amberText, letterSpacing: 1.5 }),
  createText({ content: CONTENT.cover.title, x: L - 0.1, y: 0.85, w: COVER_TEXT_W + 0.2, fontSize: 28, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.2 }),
  createText({ content: CONTENT.cover.subtitle, x: L - 0.1, y: 2.15, w: COVER_TEXT_W + 0.2, fontSize: 12, fontFamily: SANS, color: C.muted }),
  // 荧光笔只划数字的下半截：色块比数字矮，数字压在它上面。色块宽度跟数字长度走（48pt 时每个字符约 0.35in）。
  createShape({ role: "decoration", x: L, y: 3.0, w: 2.0, h: 0.36, fill: C.amber }),
  createText({ content: CONTENT.cover.keyNumber, x: L - 0.1, y: 2.5, w: COVER_TEXT_W + 0.2, fontSize: 48, fontWeight: "bold", fontFamily: NUM, color: C.ink }),
  createText({ content: CONTENT.cover.keyNote, x: L - 0.1, y: 3.4, w: COVER_TEXT_W + 0.2, fontSize: 12, fontFamily: SANS, color: C.ink }),
  createShape({ x: L, y: 3.82, w: COVER_TEXT_W, h: 0.014, fill: C.ink }),
);
CONTENT.cover.meta.forEach(function (cell, i) {
  const x = L + (i % 2) * (COVER_TEXT_W / 2);
  const y = 3.93 + Math.floor(i / 2) * 0.6;
  cover.add(
    createText({ content: cell[0], role: "label", x: x - 0.1, y: y, w: COVER_TEXT_W / 2 - 0.1, fontSize: 9.5, fontWeight: "bold", fontFamily: SANS, color: C.amberText }),
    createText({ content: cell[1], x: x - 0.1, y: y + 0.24, w: COVER_TEXT_W / 2 - 0.1, fontSize: 12, fontFamily: SANS, color: C.ink }),
  );
});
cover.add(createText({ content: CONTENT.cover.footer, role: "footnote", x: L - 0.1, y: 5.2, fontSize: 9, fontFamily: SANS, color: C.muted }));

// ======================================================================
// 第 2 页 · 封面写法「深色数字封面」：满版照片压暗，白色论断标题；底部三个数，琥珀色。
// 压暗层上浅下深，数字带落在最暗的地方；深色只用在封面，内页回到白底。
// ======================================================================
const coverBand = createSlide({ slideKey: "cover-band", background: { color: C.night } });
coverBand.add(
  createImage({ src: IMAGES.cover, x: 0, y: 0, w: PW, h: PH, fitMode: "cover", role: "background" }),
  createShape({
    x: 0, y: 0, w: PW, h: PH,
    fill: { type: "linear", direction: "to-bottom", stops: [{ color: C.night, position: 0, opacity: 0.72 }, { color: C.night, position: 0.55, opacity: 0.84 }, { color: C.night, position: 1, opacity: 0.94 }] },
  }),
  createShape({ x: L, y: 0.6, w: 0.6, h: 0.06, fill: C.amber }),
  createText({ content: CONTENT.coverBand.kicker, role: "label", x: L - 0.1, y: 0.8, fontSize: 10, fontFamily: SANS, color: C.nightMuted, letterSpacing: 1.5 }),
  createText({ content: CONTENT.coverBand.title, x: L - 0.1, y: 1.15, w: 6.6, fontSize: 32, fontWeight: "bold", fontFamily: SANS, color: C.nightInk, lineHeight: 1.25 }),
  createText({ content: CONTENT.coverBand.subtitle, x: L - 0.1, y: 2.6, w: 6.4, fontSize: 12, fontFamily: SANS, color: C.nightMuted }),
  createShape({ x: L, y: 3.55, w: CW, h: 0.012, fill: C.slate }),
);
CONTENT.coverBand.numbers.forEach(function (item, i) {
  const x = L + i * (CW / 3);
  if (i > 0) coverBand.add(createShape({ x: x - 0.15, y: 3.8, w: 0.01, h: 0.9, fill: C.slate }));
  coverBand.add(
    createText({ content: item[0], x: x - 0.1, y: 3.72, w: CW / 3 - 0.2, fontSize: 30, fontWeight: "bold", fontFamily: NUM, color: C.amber }),
    createText({ content: item[1], role: "caption", x: x - 0.1, y: 4.38, w: CW / 3 - 0.3, fontSize: 10.5, fontFamily: SANS, color: C.nightMuted }),
  );
});
coverBand.add(createText({ content: CONTENT.coverBand.footer, role: "footnote", x: L - 0.1, y: 5.1, fontSize: 9, fontFamily: SANS, color: C.nightMuted }));

// ======================================================================
// 第 3 页 · 执行摘要：编号行，每行一个粗体判断接一两句说明；证据那一行嵌一条数字带。
// 行数按内容来：三到五行都行，不为凑行补内容。
// ======================================================================
const summary = createSlide({ background: { color: C.paper } });
summary.add(...header(CONTENT.summary.section), ...titleBlock(CONTENT.summary.title, CONTENT.summary.subtitle));
let rowY = 1.62;
CONTENT.summary.rows.forEach(function (row, i) {
  const h = row.numbers ? 0.95 : 0.72;
  summary.add(
    createText({ content: String(i + 1).padStart(2, "0"), x: L - 0.1, y: rowY + 0.1, w: 0.6, fontSize: 12, fontWeight: "bold", fontFamily: NUM, color: C.amberText }),
    createShape({ x: L + 0.62, y: rowY + 0.12, w: 0.012, h: h - 0.3, fill: C.rule }),
    createText({ content: row.lead, x: L + 0.75, y: rowY + 0.1, w: 1.7, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  );
  if (row.numbers) {
    summary.add(createShape({ role: "background", x: 3.3, y: rowY + 0.06, w: R - 3.3, h: h - 0.14, fill: C.panel }));
    row.numbers.forEach(function (item, j) {
      const x = 3.5 + j * ((R - 3.5) / 3);
      summary.add(
        createText({ content: item[0], x: x - 0.1, y: rowY + 0.1, w: 1.8, fontSize: 21, fontWeight: "bold", fontFamily: NUM, color: C.ink }),
        createText({ content: item[1], role: "caption", x: x - 0.1, y: rowY + 0.5, w: 1.75, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
      );
    });
  } else {
    summary.add(createText({ content: row.body, x: 3.2, y: rowY + 0.1, w: R - 3.1, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.4 }));
  }
  rowY += h;
  if (i < CONTENT.summary.rows.length - 1) summary.add(createShape({ x: L, y: rowY - 0.04, w: CW, h: 0.01, fill: C.rule }));
});
summary.add(...footer(CONTENT.summary.source, 3));

// ======================================================================
// 第 4 页 · 图表加读法：左边一张柱图，只有结论那一项上琥珀色；右边三条读法，第一条的色块和那根柱同色。
// ======================================================================
const chartPage = createSlide({ background: { color: C.paper } });
chartPage.add(...header(CONTENT.chart.section), ...titleBlock(CONTENT.chart.title, CONTENT.chart.subtitle));
chartPage.add(createText({ content: CONTENT.chart.label, x: L - 0.1, y: 1.58, w: 5.6, fontSize: 10.5, fontWeight: "bold", fontFamily: SANS, color: C.ink }));
const chart = createChart({
  preset: "clean-column",
  x: L, y: 1.92, w: 5.5, h: 3.1,
  categories: CONTENT.chart.categories,
  series: [{
    name: CONTENT.chart.label,
    values: CONTENT.chart.values,
    color: C.gray,
    pointColors: CONTENT.chart.values.map(function (_, i) { return i === CONTENT.chart.highlight ? C.amber : null; }),
  }],
  showDataLabels: true,
  legendPosition: "none",
  valueAxis: { visible: false, showGridlines: false },
  chartStyle: { fontFamily: SANS, axisLabelFontSize: 9.5, dataLabelFontSize: 9.5, axisLabelColor: C.muted, dataLabelColor: C.ink },
});
chartPage.add(chart);
chartPage.add(createText({ content: "读图", role: "label", x: 6.45, y: 1.58, fontSize: 10, fontWeight: "bold", fontFamily: SANS, color: C.amberText }));
CONTENT.chart.readings.forEach(function (reading, i) {
  const y = 1.98 + i * 0.98;
  chartPage.add(
    createShape({ x: 6.55, y: y + 0.06, w: 0.18, h: 0.18, fill: i === 0 ? C.amber : C.gray }),
    createText({ content: reading, x: 6.85, y: y, w: R - 6.75, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.4 }),
  );
});
chartPage.add(...footer(CONTENT.chart.source, 4));

// ======================================================================
// 第 5 页 · 说明页（一段话配一张图）：左边论断标题、一段完整的说明、两条关键证据；右边一张现场照片。
// 文字较多的页用这种；照片换成本稿真能说明论点的那张，与论点无关的图写“示意”。
// ======================================================================
const FIELD = { x: 5.85, y: 0.72, w: R - 5.85, h: 3.95 };
const fieldPage = createSlide({ background: { color: C.paper } });
fieldPage.add(...header(CONTENT.field.section));
fieldPage.add(
  createText({ content: CONTENT.field.title, x: L - 0.1, y: 0.68, w: 4.95, fontSize: 20, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.3 }),
  createText({ content: CONTENT.field.body, x: L - 0.1, y: 1.72, w: 4.85, fontSize: 11.5, fontFamily: SANS, color: C.ink, lineHeight: 1.6 }),
  createText({ content: CONTENT.field.evidenceLabel, role: "label", x: L - 0.1, y: 3.62, fontSize: 10, fontWeight: "bold", fontFamily: SANS, color: C.amberText }),
);
CONTENT.field.evidence.forEach(function (item, i) {
  const y = 3.95 + i * 0.45;
  fieldPage.add(
    createShape({ x: L, y: y + 0.11, w: 0.16, h: 0.04, fill: C.amber }),
    createText({ content: item, x: L + 0.22, y: y, w: 4.6, fontSize: 11, fontFamily: SANS, color: C.ink }),
  );
});
fieldPage.add(
  createImage({ src: IMAGES.field, x: FIELD.x, y: FIELD.y, w: FIELD.w, h: FIELD.h, fitMode: "cover" }),
  createText({ content: CONTENT.field.caption, role: "caption", x: FIELD.x - 0.1, y: FIELD.y + FIELD.h + 0.06, w: FIELD.w + 0.2, fontSize: 9, fontFamily: SANS, color: C.muted }),
  ...footer(CONTENT.field.source, 5),
);

// ======================================================================
// 第 6 页 · 说明页（论点对证据）：三列对照，每行一个论点、支持它的证据和来源；
// 反证单独一行，浅灰底加一个深色标签。只在真有反证时放，位置跟着内容走。
// ======================================================================
const COLS = { claim: L, proof: 3.75, source: 7.95 };
const evidence = createSlide({ background: { color: C.paper } });
evidence.add(...header(CONTENT.evidence.section), ...titleBlock(CONTENT.evidence.title, CONTENT.evidence.subtitle));
[COLS.claim, COLS.proof, COLS.source].forEach(function (x, i) {
  evidence.add(createText({ content: CONTENT.evidence.heads[i], role: "label", x: x - 0.1, y: 1.6, fontSize: 9.5, fontWeight: "bold", fontFamily: SANS, color: C.muted }));
});
evidence.add(createShape({ x: L, y: 1.9, w: CW, h: 0.014, fill: C.ink }));
CONTENT.evidence.rows.forEach(function (row, i) {
  const y = 1.98 + i * 0.86;
  let claimX = COLS.claim;
  if (row.counter) {
    evidence.add(
      createShape({ role: "background", x: L, y: y - 0.04, w: CW, h: 0.8, fill: C.panel }),
      createShape({
        x: L + 0.08, y: y + 0.1, w: 0.52, h: 0.26, fill: C.slate,
        content: [{ text: "反证", style: { fontSize: 9.5, fontFamily: SANS, bold: true, color: "#FFFFFF", align: "center", valign: "middle" } }],
      }),
    );
    claimX = L + 0.72;
  }
  evidence.add(
    createText({ content: row.claim, x: claimX - 0.1, y: y + 0.06, w: COLS.proof - claimX - 0.2, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink, lineHeight: 1.3 }),
    createText({ content: row.proof, x: COLS.proof - 0.1, y: y + 0.06, w: COLS.source - COLS.proof - 0.25, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.4 }),
    createText({ content: row.source, role: "caption", x: COLS.source - 0.1, y: y + 0.08, w: R - COLS.source + 0.05, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
  );
  if (i < CONTENT.evidence.rows.length - 1 && !CONTENT.evidence.rows[i + 1].counter) {
    evidence.add(createShape({ x: L, y: y + 0.82, w: CW, h: 0.01, fill: C.rule }));
  }
});
evidence.add(
  createShape({ x: L, y: 4.67, w: 0.06, h: 0.32, fill: C.amber }),
  createText({ content: CONTENT.evidence.implication, x: L + 0.12, y: 4.66, w: CW - 0.1, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: C.ink }),
  ...footer(CONTENT.evidence.source, 6),
);

// ======================================================================
// 第 7 页 · 二维矩阵：四个象限，“先做”那一格是荧光笔浅底；事项按 0–1 坐标落点，
// 编号和右侧清单一一对应，落在“先做”格里的点是琥珀色。
// ======================================================================
const BOX = { x: 1.0, y: 1.78, w: 4.3, h: 2.95 };
const GAP = 0.05;
const half = { w: (BOX.w - GAP) / 2, h: (BOX.h - GAP) / 2 };
// 0–1 坐标换算到矩阵：x 向右、y 向上。
function boxPoint(u, v) {
  return { x: BOX.x + u * BOX.w, y: BOX.y + (1 - v) * BOX.h };
}
const matrix = createSlide({ background: { color: C.paper } });
matrix.add(...header(CONTENT.matrix.section), ...titleBlock(CONTENT.matrix.title, CONTENT.matrix.subtitle));
const quadrantBoxes = [
  { x: BOX.x + half.w + GAP, y: BOX.y, fill: C.amberTint },
  { x: BOX.x, y: BOX.y, fill: C.panel },
  { x: BOX.x + half.w + GAP, y: BOX.y + half.h + GAP, fill: C.panel },
  { x: BOX.x, y: BOX.y + half.h + GAP, fill: C.panel },
];
quadrantBoxes.forEach(function (q, i) {
  matrix.add(
    createShape({ role: "background", x: q.x, y: q.y, w: half.w, h: half.h, fill: q.fill }),
    createText({ content: CONTENT.matrix.quadrants[i], role: "label", x: q.x + 0.02, y: q.y + 0.04, fontSize: 9.5, fontWeight: "bold", fontFamily: SANS, color: i === 0 ? C.amberText : C.muted }),
  );
});
matrix.add(
  createText({ content: CONTENT.matrix.yAxis + " ↑", role: "label", x: BOX.x - 0.1, y: BOX.y - 0.3, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
  createText({ content: CONTENT.matrix.xAxis + " →", role: "label", right: PW - BOX.x - BOX.w - 0.1, y: BOX.y + BOX.h + 0.05, fontSize: 9.5, fontFamily: SANS, color: C.muted }),
);
CONTENT.matrix.items.forEach(function (item, i) {
  const p = boxPoint(item.x, item.y);
  const first = item.x > 0.5 && item.y > 0.5;
  matrix.add(dot(i + 1, p.x, p.y, first ? C.amber : C.slate));
  const y = 1.72 + i * 0.5;
  matrix.add(
    dot(i + 1, 6.05, y + 0.16, first ? C.amber : C.slate, 0.26),
    createText({ content: item.name, x: 6.3, y: y, w: R - 6.2, fontSize: 11, fontFamily: SANS, color: C.ink }),
  );
});
matrix.add(...footer(CONTENT.matrix.source, 7));

// ======================================================================
// 第 8 页 · 分阶段计划：三段箭头头，下面是可以勾掉的行动项；最后一段用琥珀色，是验收那一步。
// ======================================================================
const roadmap = createSlide({ background: { color: C.paper } });
roadmap.add(...header(CONTENT.roadmap.section), ...titleBlock(CONTENT.roadmap.title, CONTENT.roadmap.subtitle));
const PHASE_W = (CW + 0.1) / CONTENT.roadmap.phases.length;
CONTENT.roadmap.phases.forEach(function (phase, i) {
  const x = L + i * PHASE_W;
  const last = i === CONTENT.roadmap.phases.length - 1;
  roadmap.add(
    arrowBand(x, 1.62, PHASE_W - 0.04, 0.58, last ? C.amber : C.slate),
    createText({ content: phase.when, role: "label", x: x + 0.18, y: 1.66, w: PHASE_W - 0.5, fontSize: 9.5, fontFamily: NUM, color: last ? C.ink : C.nightMuted }),
    createText({ content: phase.name, x: x + 0.18, y: 1.86, w: PHASE_W - 0.5, fontSize: 12, fontWeight: "bold", fontFamily: SANS, color: last ? C.ink : "#FFFFFF" }),
    createText({ content: phase.goal, x: x - 0.1, y: 2.32, w: PHASE_W - 0.15, fontSize: 11, fontFamily: SANS, color: C.muted, lineHeight: 1.35 }),
  );
  phase.actions.forEach(function (action, j) {
    const y = 2.95 + j * 0.56;
    roadmap.add(
      createShape({ x: x + 0.02, y: y + 0.06, w: 0.16, h: 0.16, fill: C.paper, border: { color: C.muted, width: 1 } }),
      createText({ content: action, x: x + 0.22, y: y, w: PHASE_W - 0.45, fontSize: 11, fontFamily: SANS, color: C.ink, lineHeight: 1.3 }),
    );
  });
  if (!last) roadmap.add(createShape({ x: x + PHASE_W - 0.12, y: 2.95, w: 0.01, h: 1.6, fill: C.rule }));
});
roadmap.add(...footer(CONTENT.roadmap.source, 8));

compose({
  title: "灵感 · 研究报告",
  slides: [cover, coverBand, summary, chartPage, fieldPage, evidence, matrix, roadmap],
  theme: {
    colors: { accent1: C.amber, accent2: C.slate, accent3: C.gray, background: C.paper, text: C.ink, muted: C.muted },
    fonts: { major: SANS, minor: SANS },
    chart: { palette: [C.amber, C.gray, C.slate] },
    reading: "read",
    direction,
  },
});
