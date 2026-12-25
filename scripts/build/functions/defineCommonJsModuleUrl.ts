import type { BuildOptions } from 'esbuild';

/** 沙箱运行时加载时即解析模块路径。App Server 分块和命令执行器都以 CommonJS 文件启动。 */
export function defineCommonJsModuleUrl(options: BuildOptions): void {
  options.define = { ...options.define, 'import.meta.url': '__linnyaModuleUrl' };
  options.banner = {
    ...options.banner,
    js: "const __linnyaModuleUrl = require('node:url').pathToFileURL(__filename).href;",
  };
}
