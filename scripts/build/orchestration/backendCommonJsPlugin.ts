import { mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { transform } from 'esbuild';
import type { Options } from 'tsup';

const backendChunkPrefix = 'app-server-chunk-';

/** tsup 自带的 CJS 拆分会用另一套转换器改写语法。这里让 esbuild 同时负责拆分和逐文件转码。 */
export function backendCommonJsPlugin(): NonNullable<Options['plugins']>[number] {
  return {
    name: 'backend-commonjs',
    async buildStart() {
      // 监听期间旧进程仍可能按原文件名首次加载模块，不替换它依赖的分块。
      if (this.options.watch) return;
      const { outDir } = this.options;
      await mkdir(outDir, { recursive: true });
      for (const file of await readdir(outDir, { withFileTypes: true })) {
        if (file.isFile() && file.name.startsWith(backendChunkPrefix) && file.name.endsWith('.cjs')) {
          await unlink(path.join(outDir, file.name));
        }
      }
    },
    esbuildOptions(options) {
      // Desktop 构建会话在导入配置后才传入 watch，必须读本次构建的实际选项。
      if (this.options.watch) {
        options.format = 'cjs';
        options.splitting = false;
      } else {
        options.chunkNames = backendChunkPrefix + '[name]-[hash]';
      }
    },
    async renderChunk(code, chunk) {
      if (this.options.watch) return;
      const result = await transform(code, {
        format: 'cjs',
        platform: 'node',
        target: 'node24',
        minifyWhitespace: true,
        minifySyntax: true,
        // Node 原生 import(CJS) 会给仅有 default 的分块多套一层。内部用异步 require，
        // pdfjs 等外部 ESM 仍交给 Node 原生 import，以支持顶层 await。
        supported: {
          'dynamic-import': !chunk.imports?.some(item => item.kind === 'dynamic-import' && !item.external),
        },
        sourcefile: chunk.path,
        sourcemap: this.options.sourcemap ? 'external' : false,
        logLevel: 'warning',
      });
      return { code: result.code, map: result.map };
    },
  };
}
