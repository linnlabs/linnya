import { transformWithEsbuild, type Plugin } from 'vite';

import { escapeNonAsciiRegExpLiterals } from '../functions/escapeNonAsciiRegExpLiterals';

/**
 * 界面脚本只要含一个宽字符，V8 就用双字节常驻整份源码，界面文案会让大脚本的内存翻倍。
 * 所以在分块定稿后用 esbuild 再输出一遍 ASCII，不改语句结构。变量名仍要压缩，否则 esbuild 会给内层变量加编号；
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
