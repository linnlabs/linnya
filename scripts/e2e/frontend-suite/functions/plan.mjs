import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { repoRoot } from '../../../development/features/desktop-probe/definitions/probeContract.mjs';
import { readQdrantRuntimeCatalog, resolveQdrantRuntimeTarget } from '../../../build/qdrant-runtime/definitions/qdrant-runtime-catalog.cjs';
import { resolvePreparedQdrantExecutable } from '../../../build/qdrant-runtime/functions/qdrant-runtime-integrity.cjs';
import { quick, extended } from '../definitions/scenarios.mjs';

function resolveScenario(item, options) {
  if (process.platform !== 'darwin') return { ...item, external: '需要 macOS Desktop' };
  if (item.id === 'knowledge-windows') {
    const missing = ['SSH_HOST', 'SSH_USER', 'SSH_KEY', 'INTERACTIVE_USER', 'VC_RUNTIME_DIR']
      .map(key => `LINNYA_WINDOWS_${key}`).filter(key => !process.env[key]);
    if (!options.windows || missing.length) return {
      ...item, external: `需要已登录的 Windows VM、干净检出和 --windows${missing.length ? '，缺 ' + missing.join(', ') : ''}`,
    };
  }
  if (item.id === 'knowledge-legacy-upgrade') {
    return options['legacy-data']
      ? { ...item, args: [resolve(options['legacy-data'])] }
      : { ...item, external: '需要 --legacy-data 指定同平台旧版合成资料' };
  }
  if (item.id.startsWith('qdrant-startup-fault-')) {
    // 该脚本会移走开发运行时，仅允许它自己规定的临时检出。
    const parent = dirname(repoRoot);
    if (dirname(parent) !== realpathSync(tmpdir()) || !/^linnya-knowledge-upgrade\.\w+$/u.test(basename(parent))) {
      return { ...item, external: '需要系统临时目录下的 linnya-knowledge-upgrade.* 独立检出' };
    }
  }
  if (item.id === 'qdrant-config') {
    const target = resolveQdrantRuntimeTarget(readQdrantRuntimeCatalog(), process.platform, process.arch);
    return { ...item, args: [resolvePreparedQdrantExecutable(repoRoot, target)] };
  }
  return item;
}

export function planSuite(options) {
  const { suite, plugin } = options;
  if (!['quick', 'full'].includes(suite)) throw new Error('--suite 必须为 quick 或 full');
  const scenarios = suite === 'quick' ? quick : [...quick, ...extended];
  const selected = scenarios.filter(item =>
    (plugin === undefined || item.plugins.includes(plugin)) &&
    (options.case === undefined || item.id === options.case));
  if (!selected.length) throw new Error('没有匹配场景，请用 --suite full --list 核对名称');
  return selected.map(item => resolveScenario(item, options));
}
