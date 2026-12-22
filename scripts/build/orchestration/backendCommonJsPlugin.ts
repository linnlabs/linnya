import { mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { transform } from 'esbuild';
import type { Options } from 'tsup';

const backendChunkPrefix = 'app-server-chunk-';

/**
 * esbuild 按 ESM 拆分时，把第三方 CommonJS 包里的 `require` 都换成共用的 `__require`。
 * 转回 CommonJS 后两者等价，但按产物核对外部依赖的门禁只认识 `require("包名")`，不还原就会漏看。
 * 压缩后括号紧贴前面的关键字，写成 `return(0,x.__require)("async_hooks")`；去掉括号必须补回空格，
 * 否则粘成 `returnrequire`，而这类引用常包在 try 里，只会悄悄走到“没有这个模块”的分支。
 */
function restoreDirectRequires(code: string): string {
  return code.replace(
    /([\w$]?)\(0,import_[\w$]+\.__require\)\(|(?<![\w$.])__require\(/gu,
    (_match, keywordEnd: string | undefined) => (keywordEnd ? `${keywordEnd} require(` : 'require(')
  );
}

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
      // 带源码映射的调试构建保留原坐标，也不进安装包。
      if (this.options.sourcemap) return { code: result.code, map: result.map };
      return { code: restoreDirectRequires(result.code) };
    },
  };
}
