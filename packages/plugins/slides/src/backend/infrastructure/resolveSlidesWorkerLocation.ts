import path from 'node:path';

/** 两个隐藏窗口都必须从当前入口所属的插件目录取资源，不能混用不同版本。 */
export function resolveSlidesWorkerLocation() {
  const loadingMode = process.env.LINNYA_PLUGIN_BACKEND_LOADING;
  if (loadingMode === 'disk' || loadingMode === 'disk-only') {
    return {
      mode: 'artifact-runtime',
      packageRoot: path.resolve(__dirname, '../..'),
      rootSource: 'backend-bundle',
    } as const;
  }

  return {
    mode: 'source-development',
    packageRoot: path.resolve(process.cwd(), 'packages/plugins/slides'),
    rootSource: 'workspace',
  } as const;
}
