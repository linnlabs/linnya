import fs from 'node:fs';
import path from 'node:path';
import { isRecord } from '@plugin/slides/shared/valueRecord';

const SLIDES_PACKAGE_NAME = '@plugin/slides';

/** 目录是不是 Slides 插件包根：看 package.json 的 name，读不到就不是。 */
export function isSlidesPackageDirectory(directory: string): boolean {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    return isRecord(parsed) && parsed.name === SLIDES_PACKAGE_NAME;
  } catch {
    return false;
  }
}

/**
 * Slides 插件包根目录（含 `dist/` 与 `resources/`）。
 *
 * 磁盘安装态（`LINNYA_PLUGIN_BACKEND_LOADING=disk|disk-only`）的 backend 入口位于 `<包根>/dist/backend/`；
 * 打包后的插件制品带着整个 `resources/`，相对位置一致。
 * 源码态 inline 插件被 host 打进自己的进程，`__dirname` 不指向插件，只能按 cwd 找：Desktop 以仓库根为 cwd；
 * 在插件包目录里单独跑测试或 CLI 时 cwd 就是包根。
 */
export function resolveSlidesPackageRoot(): string {
  const loadingMode = process.env.LINNYA_PLUGIN_BACKEND_LOADING;
  if (loadingMode === 'disk' || loadingMode === 'disk-only') {
    return path.resolve(__dirname, '../..');
  }
  const cwd = process.cwd();
  return isSlidesPackageDirectory(cwd) ? cwd : path.resolve(cwd, 'packages/plugins/slides');
}
