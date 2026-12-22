import { basename } from 'node:path';
import type { Options } from 'tsup';

/** 只收窄常驻进程加载的源码。监听构建不增加语法分析，调试构建保留原有映射。 */
export function backendSourcePlugin(options: {
  readonly entry?: string;
  readonly encodeLeadingComments: boolean;
}): NonNullable<Options['plugins']>[number] {
  return {
    name: 'backend-source',
    async renderChunk(code, chunk) {
      if (this.options.watch || this.options.sourcemap || (options.entry && basename(chunk.path) !== options.entry)) return;
      const { encodeBackendRegExpLiterals } = await import('../functions/encodeBackendRegExpLiterals');
      return { code: encodeBackendRegExpLiterals(code, options) };
    },
  };
}
