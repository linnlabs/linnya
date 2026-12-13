import { extended, quick, quickPaths } from '../definitions/scenarios.mjs';

function checkPlugin(name, scenarios) {
  const mapped = scenarios.some(item => item.plugins.includes(name));
  const exception = quickPaths.withoutQuick.get(name);
  if (!mapped && !exception) throw new Error(`插件目录 ${name} 未登记快速场景`);
  if (mapped && exception) throw new Error(`插件 ${name} 已有快速场景，请移除豁免`);
  return exception ? `${name}（${exception}）` : name;
}

/** 即使本次只改了文档，也要发现仓内新增但未登记的插件和验收脚本。 */
export function checkScenarioMappings(directories, scripts, scenarios = quick) {
  const plugins = new Set(directories.filter(name => !quickPaths.support.includes(name)));
  for (const item of scenarios) {
    if (!Array.isArray(item.plugins) || (item.plugins.length === 0) !== (item.sharedOnly === true)) {
      throw new Error(`快速场景 ${item.id} 需要登记关联插件或明确标记 sharedOnly`);
    }
    for (const plugin of item.plugins) {
      if (!plugins.has(plugin)) throw new Error(`快速场景 ${item.id} 引用了不存在的插件目录 ${plugin}`);
    }
  }
  for (const name of plugins) checkPlugin(name, scenarios);
  const registered = new Set([...scenarios, ...extended].map(item => item.file));
  const missing = scripts.filter(file => !registered.has(file));
  if (missing.length) throw new Error(`验收脚本未登记场景：${missing.join('、')}`);
}

function isDocumentation(file) {
  if (file.startsWith(quickPaths.plugins) && quickPaths.pluginResources.test(file.slice(quickPaths.plugins.length))) return false;
  return quickPaths.documentation.test(file);
}

export function selectChangedQuick(files) {
  const paths = files.filter(file => !isDocumentation(file));
  if (!paths.length) return { selected: [], reason: files.length ? '仅文档改动' : '没有改动' };
  const plugins = new Set();
  for (const file of paths) {
    if (quickPaths.shared.some(prefix => file.startsWith(prefix))) {
      return { selected: quick, reason: `共享路径 ${file}` };
    }
    if (!file.startsWith(quickPaths.plugins)) continue;
    const [name, child] = file.slice(quickPaths.plugins.length).split('/');
    if (!child || quickPaths.support.includes(name)) return { selected: quick, reason: `插件公共文件 ${file}` };
    plugins.add(name);
  }
  const notes = [...plugins].map(name => checkPlugin(name, quick));
  const selected = quick.filter(item => paths.includes(item.file) || item.plugins.some(name => plugins.has(name)));
  const reason = notes.length ? `插件 ${notes.join('、')}` : selected.length ? '快速场景脚本改动' : '没有关联的前端改动';
  return { selected, reason };
}
