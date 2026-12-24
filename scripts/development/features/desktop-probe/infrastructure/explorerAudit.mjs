import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateAuditManifest } from '../functions/stateAuditManifest.mjs';
import { auditStateId } from '../functions/probeExplorerRules.mjs';
import { writeArtifact } from './instanceStore.mjs';

const groups = { finding: '规则报警', checkpoint: '专项检查', layer: '弹窗和菜单', view: '页面和表单' };

function auditIndex(pilot, states) {
  const lines = [`# ${pilot} · ${states.length} 个界面状态`, ''];
  for (const [group, title] of Object.entries(groups)) {
    const entries = states.filter(state => state.group === group);
    if (!entries.length) continue;
    lines.push(`## ${title}（${entries.length}）`, '');
    for (const { label, checkpoints, file, width, height, branch, actionIndex } of entries) {
      const title = checkpoints.length ? checkpoints.join(' / ') : label;
      const text = title.replace(/\s+/gu, ' ').replace(/[\\[\]<>*_`]/gu, '\\$&');
      const step = actionIndex === null ? '初始' : `动作 ${actionIndex + 1}`;
      lines.push(`- [${text}](${file}) · ${width}×${height} · 首见分叉 ${branch} · ${step}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function createExplorerAudit(root, pilot) {
  const states = new Map();
  // 分叉会在危险动作后立刻销毁。所有原图写进首个实例的独立子目录，避免内存积压和普通附件的 200 文件轮换。
  const folder = join(root, 'artifacts', 'states');
  return {
    async capture(scene, { label, branch, actionIndex, finding, checkpoint }, takePhoto) {
      const id = auditStateId(scene, pilot);
      if (!states.has(id)) {
        const { buffer, width, height } = await takePhoto();
        const file = `states/${String(states.size + 1).padStart(4, '0')}-${id}.png`;
        if (!states.size) mkdirSync(folder, { mode: 0o700 });
        writeFileSync(join(root, 'artifacts', file), buffer, { mode: 0o600 });
        states.set(id, { id, file, width, height, bytes: buffer.length, branch, actionIndex, label,
          theme: scene.theme, screen: scene.screen,
          group: scene.layers.length ? 'layer' : 'view', checkpoints: [] });
      }
      const state = states.get(id);
      if (checkpoint && !state.checkpoints.includes(label)) state.checkpoints.push(label);
      if (finding) state.group = 'finding';
      else if (checkpoint && state.group !== 'finding') state.group = 'checkpoint';
      return id;
    },
    screenshots: () => [...states.values()],
    artifacts(actions) {
      const images = [...states.values()];
      if (['editor', 'chat', 'slides', 'canvas', 'base'].includes(pilot) && images.length) {
        const manifest = stateAuditManifest(images, actions);
        writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
      }
      return [
        writeArtifact(root, 'audit', 'md', auditIndex(pilot, images)),
        ...images.map(({ file, width, height, bytes }) => ({ path: join(root, 'artifacts', file), width, height, bytes })),
      ];
    },
  };
}
