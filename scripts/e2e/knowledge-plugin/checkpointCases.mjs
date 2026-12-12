// 完整套件和单脚本共用写入断点。这里只声明输入，不启动 catalog、探针或数据库。
export const lifecycleCheckpoints = [
  'uninstall-before-intent', 'uninstall-before-marker', 'uninstall-after-marker',
  'cleanup-before-commit', 'cleanup-after-commit',
];
export const importStages = ['ingestion', 'ocr', 'graph', 'rebuild'];
export const uncommittedInstall = ['after-stage', 'after-install-record', 'during-migration', 'before-commit'];
const pointer = ['before-pointer', 'after-pointer'];
export const installationCheckpoints = {
  install: [...uncommittedInstall, ...pointer],
  // 保留资料重装不会再执行迁移，另需核对移除标记的清理时机。
  reinstall: [...uncommittedInstall.filter(name => name !== 'during-migration'), ...pointer, 'before-removal-marker', 'after-removal-marker'],
};
export const preciseUpgrades = ['during-migration', 'before-commit', ...pointer];
export const artifactFaults = {
  'artifact-missing': 'missing', 'artifact-digest-mismatch': 'digest-mismatch', 'artifact-truncated': 'truncated',
};
export const upgradeCases = [
  ...preciseUpgrades, 'store-update', 'rejected-migration', 'removed-before-upgrade', ...Object.keys(artifactFaults),
];
