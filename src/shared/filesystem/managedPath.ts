import path from 'node:path';

/**
 * candidate 必须是 root 的后代，root 自身不代表一个可读取内容文件。
 * 判断另一个平台的路径时传入对应的 pathApi；默认按当前平台。
 */
export function isPathInsideRoot(root: string, candidate: string, pathApi: path.PlatformPath = path): boolean {
  const relative = pathApi.relative(root, candidate);
  return relative !== ''
    && !relative.startsWith(`..${pathApi.sep}`)
    && relative !== '..'
    && !pathApi.isAbsolute(relative);
}
