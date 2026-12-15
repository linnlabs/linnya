import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ProbeError } from '../definitions/probeContract.mjs';
import { evaluate } from '../infrastructure/cdpClient.mjs';
import { bandPngBytes } from './probeSyntheticImages.mjs';
import { openSeedCommandClient } from './probeSyntheticSeed.mjs';
import { tsImport } from 'tsx/esm/api';
import Database from 'better-sqlite3';
import { copySeedAppData } from './probeOverviewFixture.mjs';

const agentBoard = '巡查建议.canvas';
const files = {
  note: ['北岸记录.md', '# 北岸潮位\n\n本轮观测覆盖清晨与黄昏。\n\n潮位计每隔一小时读数。'],
  slides: ['测站简报.slides', 'const cover = createSlide();\ncover.add(createText("北岸 · 潮位与风浪"));\ncompose({ title: "测站简报", slides: [cover] });'],
  archive: ['资料/旧记录.md', '历史观测'],
  close: ['观测手记.canvas'], map: ['测站分区.canvas'], media: ['图文资料.canvas'],
  agent: [agentBoard], dense: ['巡查点位.canvas'], readonly: ['待恢复数据.canvas'], blank: ['新建练习.canvas'],
};

// 按现有受管图片验收走正式插件通道。先关掉写入视图，探索从无撤销栈、没有打开过编辑器的副本开始。
async function populate(ids, bytesBase64) {
  const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const card = (text, x, y, fields = {}) => ({ op: 'addText', width: 215, height: 120, x, y,
    content: { type: 'doc', content: [paragraph(text)] }, ...fields });
  const reference = (documentId, x, y) => ({ op: 'addDocument', x, y, width: 290, height: 215, data: { documentId } });
  async function commit(documentId, operations) {
    const viewId = crypto.randomUUID();
    const call = async (channel, args = {}) => {
      const result = await window.electronAPI['plugin:invoke']('canvas', `canvas:${channel}`, { documentId, ...args });
      if (!result.success) throw new Error(`${channel} ${result.error}`);
      return result.data;
    };
    await call('read', { viewId });
    try {
      const batch = await operations(call);
      const receipt = await call('commit', { viewId, requestId: crypto.randomUUID(), operations: batch });
      if (receipt.results.some(row => row.status !== 'applied')) throw new Error(JSON.stringify(receipt.results));
    } finally {
      await call('close', { viewId });
    }
  }
  await commit(ids.close, () => [card('北岸观测原文，退潮时复测。', 0, 20, { width: 240, height: 155 }), reference(ids.note, 340, 0)]);
  // 前两张卡等高同排，线段中点与标签可从两端边界精确定位。分区只能包含卡，不允许再放入分区。
  await commit(ids.map, () => [
    card('北岸站', 0, 0, { ref: '$north' }), card('南岸站', 435, 0, { ref: '$south' }),
    card('河口站', 120, 246, { ref: '$river', color: 'yellow' }), card('风向标', 440, 278),
    { op: 'addSection', members: ['$river'], x: 85, y: 210, width: 280, height: 200, title: '内湾' },
    { op: 'connect', from: '$north', to: '$south', label: '潮流方向', lineStyle: 'straight' },
  ]);
  await commit(ids.media, async call => {
    const { assetId } = await call('prepare-image', { bytesBase64 });
    const row = (cells, type) => ({ type: 'tableRow', content: cells.map(text => ({ type, content: [paragraph(text)] })) });
    return [
      { op: 'addImage', x: 0, y: 0, width: 270, height: 160, data: { assetId, caption: '潮间带', alt: '三色分区', crop: null } },
      card('观测日志', 310, 0, { locked: true, width: 300, height: 205, heightMode: 'fixed', content: { type: 'doc', content: [
        paragraph('潮间带观测日志'), { type: 'image', attrs: { assetId, src: `asset:${assetId}`, alt: '潮间带示意' } },
        ...Array.from({ length: 28 }, (_, i) => paragraph(`第 ${i + 1} 日记录潮位，留意风向与浪高。`)),
      ] } }),
      card('潮差', 0, 214, { width: 275, height: 217, content: { type: 'doc', content: [
        { type: 'table', content: [row(['测站', '高度'], 'tableHeader'), row(['南岸', '2.5 m'], 'tableCell')] },
        { type: 'blockMath', attrs: { latex: 'h = a + b' } },
      ] } }),
      reference(ids.slides, 312, 230), reference(ids.archive, 640, 12),
    ];
  });
  await commit(ids.dense, () => Array.from({ length: 120 }, (_, i) => card(`潮位观测点 ${i + 1}`, i % 12 * 250, Math.floor(i / 12) * 165)));
  await commit(ids.readonly, () => [card('保留的观测记录', 0, 0), card('隔离样本', 300, 0)]);
}

export async function createCanvasSeed(cli, session, project, cdp) {
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    const ids = {};
    for (const [key, [name, content = '']] of Object.entries(files)) {
      await cli('tools', 'call', 'write_file', '--project', project, '--args-json', JSON.stringify({ locator: `workspace:/${name}`, content }));
      ids[key] = db.prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ?').get(project, name.split('/').at(-1)).id;
    }
    await evaluate(cdp, `(${populate})(${JSON.stringify(ids)},"${bandPngBytes().toString('base64')}")`);
    // 外部 CLI 走插件自身的写入和审阅分组，不需要发消息或运行模型。
    await applyBatch(cli, session, project, agentBoard, 'observations', [{ op: 'add', ref: '$first', text: '检查北岸仪器' },
      { op: 'add', text: '补记南岸读数', after: '$first' }]);
    if (db.prepare('SELECT count(*) AS n FROM canvas_elements WHERE node_id = ?').get(ids.agent).n !== 2) {
      throw new ProbeError('FIXTURE_FAILED', '未写入两张待审阅的卡');
    }
    return ids;
  } finally { db.close(); }
}

async function applyBatch(cli, session, project, board, requestId, operations) {
  const batch = `${requestId}.json`;
  const path = join(session.root, batch);
  writeFileSync(path, JSON.stringify(operations), { mode: 0o600 });
  const argv = ['apply', `workspace:/${board}`, '--ops-file', `conversation:/inputs/${batch}`, '--request-id', requestId];
  await cli('tools', 'call', 'plugin_cli', '--project', project, '--input-file', path, '--args-json', JSON.stringify({ plugin_id: 'canvas', argv }));
}

// 在画布已经打开后发起，才能看到本视图收到的删除框。批次按当前版本号提交，不借用任何用户数据。
export async function requestCanvasDeletes(session, project, requestId, cards) {
  const cli = await openSeedCommandClient(session);
  await applyBatch(cli, session, project, files.dense[0], requestId, cards.map(({ id, revision }) => ({ op: 'delete', id, revision })));
}

export async function prepareCanvasClone(clone, ids) {
  copySeedAppData(clone);
  // 只有启动前的合成副本才允许制造历史坏数据。未知类型必须被隔离，失效引用则仍应以文档卡出现。
  const { createHostSemanticLayer } = await tsImport('../../../../../src/app-hosts/linnya/application/semantic-schema/index.ts', import.meta.url);
  const db = new Database(clone.workspaceDb, { fileMustExist: true });
  try {
    createHostSemanticLayer(db).defineTag({ name: '复核' });
    db.prepare(`UPDATE canvas_elements SET element_json = json_set(element_json,'$.type','future-card') WHERE node_id = ? AND element_id = 'c2'`).run(ids.readonly);
    db.prepare('UPDATE workspace_nodes SET deleted_at = ? WHERE id = ?').run(Date.now(), ids.archive);
  } finally { db.close(); }
}
