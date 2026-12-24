import { transformWithEsbuild, type Plugin } from 'vite';

import { escapeNonAsciiRegExpLiterals } from '../functions/escapeNonAsciiRegExpLiterals';

/**
 * 界面文案可能让 V8 用双字节存储整份源码。分块定稿后统一转义非 ASCII 字符，
 * 保留许可证注释和带标签模板的原文。变量名仍要压缩，否则 esbuild 会给内层变量加编号。
 * 插件是库构建，Vite 会留下空白供下游摇树，而它们由 Host 直接加载，不会再打包，所以一并去掉。
 * 监听构建和带源码映射的构建用于调试，保持原样。
 */
export function rendererSourcePlugin(): Plugin {
  return {
    name: 'linnya-renderer-source',
    apply: 'build',
    renderChunk: {
      order: 'post',
      async handler(code, chunk, output) {
        if (this.meta.watchMode || output.sourcemap) return null;
        const printed = await transformWithEsbuild(code, chunk.fileName, {
          loader: 'js',
          format: 'esm',
          target: 'esnext',
          charset: 'ascii',
          minifyIdentifiers: true,
          minifyWhitespace: true,
          sourcemap: false,
        });
        return { code: escapeNonAsciiRegExpLiterals(printed.code), map: null };
      },
    },
  };
}
