import type { Plugin } from 'esbuild';

/**
 * zod 把 64 种语言的报错文案都挂在 `z.locales` 上，仓库通用的 `import { z } from 'zod'`
 * 会让 esbuild 把它们全部留下，每个产物多带约 360 KB 源码，由各进程常驻。
 *
 * Linnya 只用 zod 默认的英文文案，打包时只保留这一份。以后要用别的语言，先在这里加上，
 * 否则 `z.locales.xx` 能通过类型检查，运行时却是 undefined。
 */
export function zodLocalePlugin(): Plugin {
  return {
    name: 'zod-english-locale',
    setup(build) {
      build.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({
        contents: "export { default as en } from './en.js';",
        loader: 'js',
      }));
    },
  };
}
