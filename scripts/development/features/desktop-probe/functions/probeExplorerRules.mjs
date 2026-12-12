import { coverageIds } from './probeCoverage.mjs';

const normalizeFixtureUrl = value => typeof value === 'string'
  ? value.replace(/http:\/\/127\.0\.0\.1:\d+/gu, 'http://127.0.0.1:<probe-port>') : value;

export function sceneFingerprint(scene, scope, ignoredText = []) {
  const controls = scene.entries.filter(entry => entry.visible && (entry.listeners.length || entry.nativeControl))
    .map(entry => JSON.stringify([coverageIds(entry, scope), entry.name, entry.role, entry.disabled])).sort();
  const text = normalizeFixtureUrl(scene.text).split('\n').map(line => line.trim())
    .filter(line => line && !ignoredText.some(pattern => pattern.test(line))).join('\n');
  return {
    text, controls, fields: scene.fields.map(field => ({ ...field, value: normalizeFixtureUrl(field.value) })),
    layers: scene.layers, route: scene.route,
  };
}

export function compareExplorerScenes(before, after, scope, ignoredText) {
  const a = sceneFingerprint(before, scope, ignoredText);
  const b = sceneFingerprint(after, scope, ignoredText);
  return Object.keys(a).filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

export function judgeExplorerAction(before, after, {
  scope, settled, errors, effects, network, click, closing,
}) {
  const changes = compareExplorerScenes(before, after, scope);
  const focusChanged = JSON.stringify(before.focus) !== JSON.stringify(after.focus);
  return [
    { rule: 'errors', outcome: errors.length ? 'finding' : 'pass', errors },
    { rule: 'dead-control', outcome: !click ? 'skipped'
      : (changes.length || focusChanged || effects.length || network) ? 'pass' : 'finding' },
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
