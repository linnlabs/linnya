import { createHash } from 'node:crypto';
import { coverageIds } from './probeCoverage.mjs';
import { ProbeError } from '../definitions/probeContract.mjs';

export function targetUnavailable(error) {
  return ['NOT_FOUND', 'NOT_VISIBLE', 'STALE_REF', 'HIT_TEST_BLOCKED'].includes(error.code);
}

export function createExplorationBudget(maxActions, maxSeconds, now = () => performance.now()) {
  const started = now();
  let actions = 0;
  let exhausted;
  return {
    consume(count) {
      if (now() - started >= maxSeconds * 1000) exhausted = 'time';
      else if (actions + count > maxActions) exhausted = 'actions';
      if (exhausted) throw new ProbeError('ACTION_BUDGET', exhausted === 'time' ? '试点达到时间上限' : '试点达到最大动作数');
      actions += count;
    },
    snapshot: () => ({ actions, maxActions, maxSeconds, exhausted, wallMs: Math.round(now() - started) }),
  };
}

export function formSubmissionResolved({ applied, editorOpen, unchanged, feedback }) {
  return applied || (!editorOpen && unchanged) || feedback;
}

const normalizeFixtureUrl = value => typeof value === 'string'
  ? value.replace(/http:\/\/127\.0\.0\.1:\d+/gu, 'http://127.0.0.1:<probe-port>') : value;

export function sceneFingerprint(scene, scope, ignoredText = []) {
  const controls = scene.entries.filter(entry => entry.visible && (entry.listeners.length || entry.nativeControl))
    .map(entry => JSON.stringify([coverageIds(entry, scope), entry.name, entry.role, entry.disabled])).sort();
  const text = normalizeFixtureUrl(scene.text).split('\n').map(line => line.trim())
    .filter(line => line && !ignoredText.some(pattern => pattern.test(line))).join('\n');
  return {
    text, controls, fields: scene.fields.map(field => ({ ...field, value: normalizeFixtureUrl(field.value) })),
    layers: scene.layers, route: scene.route, ...(scene.chat && { chat: scene.chat }), ...(scene.editor && { editor: scene.editor }),
    ...(scene.slides && { slides: scene.slides }), ...(scene.canvas && { canvas: scene.canvas }), ...(scene.base && { base: scene.base }),
  };
}

// 同一页面的字段、可见菜单项、滚动后可见的控件和裁剪结果会改变审阅内容。光标闪烁、动作名和分叉号都不区分状态。
export function auditStateId(scene, pilot) {
  const visible = scene.entries.filter(entry => entry.inView).map(entry =>
    [entry.name, entry.menuValue, entry.selectedTab, entry.selectedRadio]);
  return createHash('sha256').update(JSON.stringify([
    sceneFingerprint(scene, pilot), visible, scene.activeTab, scene.geometry, scene.alerts,
    ...(scene.chat || scene.editor || scene.slides || scene.canvas || scene.base ? [scene.documentName, scene.theme, scene.focus] : []),
  ])).digest('hex').slice(0, 16);
}

export function compareExplorerScenes(before, after, scope, ignoredText) {
  const a = sceneFingerprint(before, scope, ignoredText);
  const b = sceneFingerprint(after, scope, ignoredText);
  return Object.keys(a).filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

export function judgeExplorerAction(before, after, {
  scope, settled, errors, effects, network, click, closing, target,
}) {
  const changes = compareExplorerScenes(before, after, scope);
  const focusChanged = JSON.stringify(before.focus) !== JSON.stringify(after.focus);
  const expectedRepeat = scope === 'editor' && target?.role === 'option' && target.context?.selected ? 'option-already-selected' :
    target?.selectedRadio ? 'radio-already-selected' :
    target?.selectedTab ? 'tab-already-selected' :
    target?.hitFocusedEditor ? 'inline-editor-already-focused' :
    // 数据没变时重新读取历史、被引用或草稿诊断，界面理应保持原样，是否真的重新请求由业务专项判断。
    target?.role === 'button' && /^(?:刷新列表|重新检查)$/u.test(target.name) ? 'reload-without-change' : undefined;
  return [
    { rule: 'errors', outcome: errors.length ? 'finding' : 'pass', errors },
    { rule: 'dead-control', outcome: !click || expectedRepeat ? 'skipped'
      : (changes.length || focusChanged || effects.length || network) ? 'pass' : 'finding', reason: expectedRepeat },
    { rule: 'geometry', outcome: after.geometry.length ? 'finding' : 'pass', issues: after.geometry },
    { rule: 'timeout', outcome: !settled || after.pending ||
        (closing && (after.layers.length >= before.layers.length || !after.focusIsVisible))
      ? 'finding' : 'pass', settled, pending: after.pending, closing },
  ];
}

export const formBoundaries = Object.freeze({
  empty: '', whitespace: '   ', long: '边界 A😀'.repeat(100), invalidPath: '/\\:*?"<>|',
  invalidUrl: 'invalid url', invalidNumber: '-1e999',
});
