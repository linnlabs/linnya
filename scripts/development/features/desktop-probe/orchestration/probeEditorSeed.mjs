import { DatabaseSync } from 'node:sqlite';
import { evaluate, evaluatePromise, waitFor } from '../infrastructure/cdpClient.mjs';
import { performAction } from './probeActions.mjs';
import { openWorkspaceObject } from './probeOpen.mjs';

const chart = {
  chartType: 'bar', title: '各月采样点', description: '北岸和南岸的合成记录', categories: ['五月', '六月', '七月'],
  series: [{ name: '北岸', values: [7, 14, 9] }, { name: '南岸', values: [12, 5, 8] }],
};

// 分开保存，避免修改表格或插入新块以后挤走其他场景的入口。每份都走正式 Markdown 准入。
const documents = {
  article: ['观测手记', `# 海岸观测\n\n清晨记录潮位，午后再测一次潮位。\n\n## 近岸样本\n\n样本 A 有 **三个** 标记。\n\n<!-- 核对采样日期与批次 -->\n\n- 北岸\n- 南岸\n\n### 随访\n\n1. 取样\n2. 登记\n\n> 所有数据均为合成样例。\n\n---\n\n## 下一轮\n\n整理记录。`],
  sources: ['参考来源', '对照观测手记。\n\n参考文献来自内部简报。'],
  blocks: ['计算过程', '行内计算 $a+b$。\n\n$$\nx = \\frac{a+b}{2}\n$$\n\n```js\nconst samples = [3, 5, 8]\n```\n\n记录结果。'],
  table: ['采样表格', '| 测站 | 温度 | 日期 |\n| --- | --- | --- |\n| 北岸 | 23 | 周一 |\n| 南岸 | 21 | 周二 |\n\n汇总结果。'],
  image: ['样区照片', '样区示意图。'],
  chart: ['观测图表', '```linnya-chart\n' + JSON.stringify(chart) + '\n```'],
  revision: ['待核数据', '测站原记录。\n\n保留说明。'],
  scratch: ['插入练习', '插入练习。'],
  // 生产阈值按根块数量判定。逐段写独立样本，覆盖虚拟渲染时独立挂载的块工具区。
  long: ['长期观测', Array.from({ length: 1500 }, (_, index) => `第 ${index + 1} 天的采样记录。`).join('\n\n')],
};

async function writeEditorDocuments(cli, session, project) {
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    const lookup = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?');
    const ids = {};
    for (const [key, [name, content]] of Object.entries(documents)) {
      const write = text => cli('tools', 'call', 'write_file', '--project', project,
        '--args-json', JSON.stringify({ locator: `workspace:/${name}.md`, content: text }));
      await write(content);
      ids[key] = lookup.get(project, `${name}.md`).id;
      if (key === 'revision') await write('测站更正记录。\n\n保留说明。');
      if (key === 'long') await write(content.replace('第 1 天', '第一天'));
    }
    return ids;
  } finally {
    db.close();
  }
}

// 必须经过探索模式的内存剪贴板和产品图片接纳，副本才能在自己的 DocumentMedia 中读到图片。
async function pasteSampleImage() {
  if (!window.__linnyaProbeClipboardReady) throw new Error('合成图片需要探针剪贴板');
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 216;
  const context = canvas.getContext('2d');
  for (const [color, y] of [['#deefd9', 0], ['#72b8ba', 72], ['#33638a', 144]]) {
    context.fillStyle = color;
    context.fillRect(0, y, 480, 72);
  }
  const image = await new Promise(resolve => canvas.toBlob(resolve));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
  document.execCommand('paste');
}

export async function createEditorSeed(cli, session, project, cdp) {
  const ids = await writeEditorDocuments(cli, session, project);
  const open = key => openWorkspaceObject(cdp, session, ids[key]);
  const input = (command, selector, fields) => performAction(cdp, {
    command, target: selector && { selector }, isolatedClipboard: true, ...fields,
  });
  const wait = (expression, label) => waitFor(() => evaluate(cdp, expression), label, 5000);
  const second = '.editor-main-content .root-block-outer:nth-child(2)';
  await open('article');
  await wait('document.querySelector(".annotation-panel")?.innerText.includes("核对采样日期")', '正文批注');
  for (const suffix of ['', '第二次采样。']) {
    if (suffix) {
      await input('click', `${second} .content`);
      await input('type', null, { text: suffix });
    }
    await input('hover', `${second} .content`);
    await input('click', `${second} .drag-handle`);
    await input('click', '[data-linnya-probe-menu-option=create-version]');
    await wait(`document.querySelector('${second} .block-version-handle')?.title.includes('${suffix ? 2 : 1}')`, '块版本落盘');
  }
  await open('sources');
  await input('click', '.root-block-outer:first-child .content');
  await input('press', null, { key: 'Enter' });
  await input('type', null, { text: '@观测手记' });
  await wait(`document.querySelector('[data-linnya-probe-menu-option="${ids.article}"]') !== null`, '文档引用候选');
  await input('press', null, { key: 'Enter' });
  await input('click', '.root-block-outer:nth-child(3) .content');
  await input('press', null, { key: 'Enter' });
  await input('type', null, { text: '/引用' });
  await input('click', '[data-linnya-probe-menu-option=citation]');
  await input('click', '.citation-tab:last-child');
  await input('click', '.source-type-section label:last-child');
  await input('type', '.citation-web-manual-tab .form-group:first-child input', { text: '合成潮汐年鉴' });
  await input('click', '.citation-web-manual-tab .action-section button:last-child');
  await wait('!!document.querySelector(".citation-mark") && !!document.querySelector(".markdown-document-reference")', '引用入文');
  await open('image');
  await input('click', '.root-block-outer:first-child .content');
  await evaluatePromise(cdp, `(${pasteSampleImage})()`);
  await wait('document.querySelector(".image-block-vue-node-view img")?.naturalWidth === 480', '合成图片解码');
  // 切换走正式的会话保存，不能在图片刚插入而正文还没提交时停止种子。
  await open('scratch');
  return ids;
}
