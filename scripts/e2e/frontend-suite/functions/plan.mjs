import { globSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { readWorkingCopyChanges } from '../../../development/orchestration/readWorkingCopyChanges.ts';
import { repoRoot } from '../../../development/features/desktop-probe/definitions/probeContract.mjs';
import { readQdrantRuntimeCatalog, resolveQdrantRuntimeTarget } from '../../../build/qdrant-runtime/definitions/qdrant-runtime-catalog.cjs';
import { resolvePreparedQdrantExecutable } from '../../../build/qdrant-runtime/functions/qdrant-runtime-integrity.cjs';
import { quick, extended, quickPaths } from '../definitions/scenarios.mjs';
import { checkScenarioMappings, selectChangedQuick } from './quickChanges.mjs';
import { startupFaultRestriction } from '../../knowledge-plugin/qdrantFaultEnvironment.mjs';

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
    return { ...item, external: startupFaultRestriction(repoRoot, item.args[0]) };
  }
  if (item.id === 'qdrant-config') {
    const target = resolveQdrantRuntimeTarget(readQdrantRuntimeCatalog(), process.platform, process.arch);
    return { ...item, args: [resolvePreparedQdrantExecutable(repoRoot, target)] };
  }
  return item;
}

function checkRegistration() {
  const directories = readdirSync(resolve(repoRoot, quickPaths.plugins), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name);
  const scripts = globSync('scripts/e2e/**/*.acceptance.{mjs,ts}', { cwd: repoRoot })
    .map(file => file.replaceAll('\\', '/'));
  checkScenarioMappings(directories, scripts);
}

export function planChangedQuick() {
  checkRegistration();
  const { base, files } = readWorkingCopyChanges(repoRoot, 'origin/main');
  return { base, ...selectChangedQuick(files) };
}

export function planSuite(options) {
  const { suite, plugin } = options;
  if (!['quick', 'full'].includes(suite)) throw new Error('--suite 必须为 quick 或 full');
  if (options.reason !== undefined && !options['update-baseline']) throw new Error('--reason 只能与 --update-baseline 一起使用');
  if (options.changed) {
    if (suite !== 'quick' || plugin !== undefined || options.case !== undefined || options['update-baseline']) {
      throw new Error('--changed 只用于快速验收，不能组合 --suite full、--plugin、--case 或 --update-baseline');
    }
    const { base, selected, reason } = planChangedQuick();
    console.log(`与 origin/main 的共同祖先 ${base.slice(0, 9)} 比较：${reason}，${selected.length ? `选中 ${selected.length} 项` : '跳过快速验收'}`);
    return selected.map(item => resolveScenario(item, options));
  }
  checkRegistration();
  const scenarios = suite === 'quick' ? quick : [...quick, ...extended];
  const available = scenarios.filter(item => plugin === undefined || item.plugins.includes(plugin));
  const selected = available.filter(item => options.case === undefined || options.case.includes(item.id));
  // 点名的场景少跑一个也要报错，否则结果会被当成全部通过。
  const missing = options.case?.filter(id => !selected.some(item => item.id === id)) ?? [];
  if (missing.length || !selected.length) throw new Error(`没有匹配场景 ${missing.join('、')}，请用 --suite full --list 核对名称`);
  return selected.map(item => resolveScenario(item, options));
}
