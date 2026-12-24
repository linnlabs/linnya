import path from 'node:path';
import type { Options } from 'tsup';

/** 监听构建是单文件，全部 SDK 都随入口加载。明确标出来，门禁才能区分它和漏了来源的发布产物。 */
export const backendWatchMarkerPlugin: NonNullable<Options['plugins']>[number] = {
  name: 'backend-watch-marker',
  renderChunk: code => ({ code: code + '// backend-watch-build\n' }),
};

/**
 * 内联后 SDK 名还会出现在工厂的版本清单里，不能靠搜字符串判断是否加载。
 * 仅给分块附上实际贡献了代码的 SDK 来源，避免将带本机路径的 metafile 打进安装包。
 */
export function createBackendModuleInputs() {
  const sources = new Map<string, string[]>();
  const capture: NonNullable<Options['esbuildPlugins']>[number] = {
    name: 'backend-module-inputs',
    setup(build) {
      build.onEnd(({ metafile }) => {
        if (!metafile) return;
        sources.clear();
        for (const [file, output] of Object.entries(metafile.outputs)) {
          const modules = new Set<string>();
          for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
            if (bytesInOutput === 0) continue;
            const source = input.split('node_modules/').at(-1);
            if (source && /^(?:ai|ai-sdk-ollama|@ai-sdk|@openrouter|parse5|linkedom)\//u.test(source)) {
              modules.add(source);
            }
          }
          sources.set(path.resolve(file), [...modules].sort());
        }
      });
    },
  };
  const annotate: NonNullable<Options['plugins']>[number] = {
    name: 'backend-module-sources',
    renderChunk(code, chunk) {
      const modules = sources.get(chunk.path);
      if (!modules) throw new Error(`缺少后端分块来源：${chunk.path}`);
      return { code: code + '// backend-sdk-inputs ' + JSON.stringify(modules) + '\n' };
    },
  };
  return { capture, annotate };
}
