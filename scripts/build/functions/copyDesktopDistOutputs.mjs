import path from 'node:path';
import fs from 'fs-extra';

import { DESKTOP_DIST_PACKAGE_ENTRIES } from '../definitions/desktopDistOutputs.mjs';

/**
 * 把 dist/ 里 Desktop 自己的构建产物复制进打包目录，其余条目跳过并列出来。
 * 构建产物缺失说明构建没跑完，直接报错，不能打出缺件的安装包。
 */
export async function copyDesktopDistOutputs({ distDir, destinationDir, log = console.log }) {
  const missing = [];
  for (const entry of DESKTOP_DIST_PACKAGE_ENTRIES) {
    const source = path.join(distDir, entry);
    if (!(await fs.pathExists(source))) {
      missing.push(entry);
      continue;
    }
    await fs.copy(source, path.join(destinationDir, entry), { dereference: true });
  }
  if (missing.length > 0) {
    throw new Error(`dist/ 缺少 Desktop 构建产物：${missing.join(', ')}；请先完整构建再打包。`);
  }
  const packaged = new Set(DESKTOP_DIST_PACKAGE_ENTRIES);
  const skipped = (await fs.readdir(distDir)).filter(entry => !packaged.has(entry)).sort();
  if (skipped.length > 0) {
    log(`dist/ 里这些条目不是 Desktop 构建产物，不进安装包：${skipped.join(', ')}`);
  }
  return { copied: [...DESKTOP_DIST_PACKAGE_ENTRIES], skipped };
}
