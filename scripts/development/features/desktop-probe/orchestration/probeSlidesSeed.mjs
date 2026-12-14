import { DatabaseSync } from 'node:sqlite';
import { deflateSync, crc32 } from 'node:zlib';
import { ProbeError } from '../definitions/probeContract.mjs';
import { evaluate, waitFor } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';
import { openWorkspaceObject } from './probeOpen.mjs';

// 与文档和对话共用同一组色带，三块纯色便于在截图里认出合成图，不依赖外部图片。
export function bandPngBytes(width = 480, height = 216) {
  const bands = [[0xde, 0xef, 0xd9], [0x72, 0xb8, 0xba], [0x33, 0x63, 0x8a]];
  const rows = [];
  for (let y = 0; y < height; y++) {
    const [r, g, b] = bands[Math.min(2, Math.floor(y * 3 / height))];
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const text = (name, content, fields) => `const ${name} = createText(${JSON.stringify(content)});\n` +
  Object.entries(fields).map(([key, value]) => `${name}.${key} = ${JSON.stringify(value)};`).join('\n');
const title = (name, content) => text(name, content, { fontSize: 24, fontWeight: 'bold', color: '#12233F', position: 'absolute', x: 0.6, y: 0.4, w: 8.8, h: 0.7 });

// 每页一个顶层 createSlide 声明，页面增删和拖动重排要求可证明的静态 compose 列表。
const deckSource = image => `
const cover = createSlide({ background: { color: "#FFFFFF" } });
${title('coverTitle', '海岸潮位观测汇报')}
${text('coverSubtitle', '合成样例 · 北岸与南岸两组测站', { fontSize: 14, color: '#475569', position: 'absolute', x: 0.6, y: 1.3, w: 6, h: 0.45 })}
const coverBar = createShape({ fill: "#1F6F5C", position: "absolute", x: 0.6, y: 2.1, w: 2.4, h: 0.08 });
cover.add(coverTitle, coverSubtitle, coverBar);

const shapes = createSlide({ background: { color: "#FFFFFF" } });
${title('shapesTitle', '测站分布')}
const northStation = createShape({ fill: "#72B8BA", position: "absolute", x: 0.8, y: 1.6, w: 2.2, h: 1.4, content: "北岸" });
const southStation = createShape({ geometry: "ellipse", fill: "#DEEFD9", position: "absolute", x: 3.8, y: 1.6, w: 1.8, h: 1.4 });
const flowArrow = createShape({ geometry: "rightArrow", fill: "#33638A", position: "absolute", x: 6.3, y: 1.9, w: 1.6, h: 0.8 });
const markStar = createShape({ geometry: "star5", fill: "#EAB308", position: "absolute", x: 8.2, y: 1.8, w: 1, h: 1 });
shapes.add(shapesTitle, northStation, southStation, flowArrow, markStar);

const photo = createSlide({ background: { color: "#FFFFFF" } });
${title('photoTitle', '样区示意')}
const sampleImage = createImage({ src: ${JSON.stringify(image)}, position: "absolute", x: 1, y: 1.4, w: 4.8, h: 2.16 });
${text('photoCaption', '三段色带代表潮间带分区。', { fontSize: 12, color: '#475569', position: 'absolute', x: 6.2, y: 1.6, w: 3, h: 0.5 })}
photo.add(photoTitle, sampleImage, photoCaption);

const tableSlide = createSlide({ background: { color: "#FFFFFF" } });
${title('tableTitle', '采样记录')}
const records = createTable();
records.position = "absolute";
records.x = 0.6;
records.y = 1.4;
records.w = 8.8;
records.h = 2.4;
records.headers = ["测站", "温度", "日期"];
records.rows = [["北岸", "23", "周一"], ["南岸", "21", "周二"], ["河口", "19", "周三"]];
records.border = { color: "#CBD5E1", width: 0.75 };
tableSlide.add(tableTitle, records);

const chartSlide = createSlide({ background: { color: "#FFFFFF" } });
${title('chartTitle', '各月采样点')}
const monthly = createChart("clean-column");
monthly.position = "absolute";
monthly.x = 0.6;
monthly.y = 1.3;
monthly.w = 8.8;
monthly.h = 3.8;
monthly.categories = ["五月", "六月", "七月"];
monthly.series = [{ name: "北岸", values: [7, 14, 9] }, { name: "南岸", values: [12, 5, 8] }];
chartSlide.add(chartTitle, monthly);

const formulaSlide = createSlide({ background: { color: "#FFFFFF" } });
${title('formulaTitle', '平均潮位')}
const mean = createFormula({ latex: "\\\\bar{h} = \\\\frac{h_1 + h_2}{2}", fontSize: 30, color: "#12233F", align: "center", altText: "两次潮位的平均值", position: "absolute", x: 1, y: 1.5, w: 8, h: 1.2 });
const inline = createText([{ text: "按 " }, { formula: { latex: "a+b", altText: "两次读数之和" }, style: { fontSize: 18 } }, { text: " 求和后取半。" }]);
inline.fontSize = 18;
inline.position = "absolute";
inline.x = 1;
inline.y = 3.2;
inline.w = 8;
inline.h = 0.6;
formulaSlide.add(formulaTitle, mean, inline);

const longSlide = createSlide({ background: { color: "#FFFFFF" } });
${title('longTitle', '观测说明')}
${text('longBody', Array.from({ length: 14 }, (_, index) => `第 ${index + 1} 段：清晨与午后各测一次潮位，记录风向与浪高，并与上一轮读数核对。`).join('\n'), { fontSize: 14, color: '#1E293B', position: 'absolute', x: 0.6, y: 1.3, w: 4.2, h: 1.6 })}
longSlide.add(longTitle, longBody);

compose({ title: "海岸潮位观测汇报", slides: [cover, shapes, photo, tableSlide, chartSlide, formulaSlide, longSlide] });
`;

// 字体只有常规字面时，加粗依赖浏览器合成。拉丁文本用系统自带的单字面字体，中文正文用默认字体。
const emphasisSource = `
const page = createSlide({ background: { color: "#FFFFFF" } });
const headline = createText("Tide Notes");
headline.fontFamily = "Chalkduster";
headline.fontSize = 40;
headline.color = "#12233F";
headline.position = "absolute";
headline.x = 0.8;
headline.y = 1;
headline.w = 6;
headline.h = 1;
const body = createText("潮位记录需要逐日核对。");
body.fontSize = 20;
body.color = "#1E293B";
body.position = "absolute";
body.x = 0.8;
body.y = 2.6;
body.w = 6;
body.h = 0.6;
page.add(headline, body);
compose({ title: "强调样式", slides: [page] });
`;

const numberedSource = labels => `${labels.map((label, index) => `
const page${index + 1} = createSlide({ background: { color: "#FFFFFF" } });
${text(`label${index + 1}`, label, { fontSize: 54, fontWeight: 'bold', color: '#12233F', position: 'absolute', x: 1, y: 1.8, w: 8, h: 1.4 })}
page${index + 1}.add(label${index + 1});`).join('\n')}
compose({ title: "页面顺序", slides: [${labels.map((_, index) => `page${index + 1}`).join(', ')}] });
`;

const historySource = heading => `
const page = createSlide({ background: { color: "#FFFFFF" } });
${title('heading', heading)}
${text('note', '每次保存生成一个源码修订。', { fontSize: 14, color: '#475569', position: 'absolute', x: 0.6, y: 1.4, w: 6, h: 0.5 })}
page.add(heading, note);
compose({ title: "修订记录", slides: [page] });
`;

const documents = {
  deck: ['潮位汇报', [deckSource(`data:image/png;base64,${bandPngBytes().toString('base64')}`)]],
  emphasis: ['强调样式', [emphasisSource]],
  order: ['页面顺序', [numberedSource(['甲', '乙', '丙'])]],
  history: ['修订记录', ['一稿', '二稿', '三稿'].map(label => historySource(`潮位修订 · ${label}`))],
  // compose 拒绝零页文稿，界面新建的演示稿同样只有一张空白页；这就是用户能得到的空文稿。
  empty: ['空白文稿', ['const blank = createSlide();\ncompose({ title: "空白文稿", slides: [blank] });\n']],
  // 首次写入就无法编译，界面应停在未解决草稿，而不是空白画布或旧预览。
  draft: ['未完成草稿', ['const broken = createSlide();\nbroken.add(createText("缺少收尾"));\ncompose({ title: "未完成草稿", slides: [broken] ']],
};

async function writeSlidesDocuments(cli, session, project) {
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    const lookup = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?');
    const ids = {};
    const writes = [];
    for (const [key, [name, revisions]] of Object.entries(documents)) {
      for (const content of revisions) {
        try {
          const result = await cli('tools', 'call', 'write_file', '--project', project,
            '--args-json', JSON.stringify({ locator: `workspace:/${name}.slides`, content }));
          writes.push({ key, outcome: 'written', status: result.status ?? null });
        } catch (error) {
          // 草稿写入按工具合同报告编译失败，但源码仍要落盘；其他文稿写失败说明种子本身有误。
          if (key !== 'draft' || error.code !== 'FIXTURE_FAILED') throw error;
          writes.push({ key, outcome: 'rejected', message: error.message.slice(0, 400) });
        }
      }
      const row = lookup.get(project, `${name}.slides`);
      if (!row) throw new ProbeError('FIXTURE_FAILED', `合成演示稿 ${name} 未写入`);
      ids[key] = row.id;
    }
    return { ids, writes };
  } finally {
    db.close();
  }
}

// 被引用面板需要另一篇文档真正引用这份演示稿。引用节点只能经编辑器候选写入，按用户的 @ 输入生成。
async function referenceDeck(cli, session, project, cdp, deckId) {
  await cli('tools', 'call', 'write_file', '--project', project,
    '--args-json', JSON.stringify({ locator: 'workspace:/汇报引用.md', content: '本周汇报见下方演示稿。' }));
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  let id;
  try {
    id = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?').get(project, '汇报引用.md').id;
  } finally {
    db.close();
  }
  const input = (command, selector, fields) => performAction(cdp, { command, target: selector && { selector }, isolatedClipboard: true, ...fields });
  await openWorkspaceObject(cdp, session, id);
  await input('click', '.editor-main-content .root-block-outer:first-child .content');
  await input('press', null, { key: 'End' });
  await input('press', null, { key: 'Enter' });
  await input('type', null, { text: '@潮位汇报' });
  await waitFor(() => evaluate(cdp, `document.querySelector('[data-linnya-probe-menu-option="${deckId}"]') !== null`), '演示稿引用候选', 5000);
  await input('press', null, { key: 'Enter' });
  await waitFor(() => evaluate(cdp, `!!document.querySelector('.markdown-document-reference')`), '引用入文', 5000);
  return id;
}

export async function createSlidesSeed(cli, session, project, cdp) {
  const { ids, writes } = await writeSlidesDocuments(cli, session, project);
  ids.reference = await referenceDeck(cli, session, project, cdp, ids.deck);
  // 先在界面完整打开一次多页文稿，让缩略图和字体目录走正式加载，再切到别的文稿收尾。
  await openWorkspaceObject(cdp, session, ids.deck);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.deck-navigator [draggable=true]').length === 7`), '七页缩略图', 15_000);
  await openWorkspaceObject(cdp, session, ids.order);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.deck-navigator [draggable=true]').length === 3`), '三页缩略图', 10_000);
  return { ids, writes };
}
