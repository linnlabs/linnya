import type { PluginMeta } from '@app/schemas';
import { listBundledPluginMetas } from '../../../electron-main/plugins/loader/pluginRuntimeBootstrap';
import { listPluginDeclarationMetas } from '../../../features/plugins/install/infrastructure/readPluginDeclarations';

let packaged: { readonly bundledRoot: string | null; readonly declarationRoot: string | undefined; readonly metas: readonly PluginMeta[] } | null = null;

/**
 * 安装包里带着的插件清单，不管用户装没装。插件卸载并重启后不再加载，只有从这里还能认出它的文件类型。
 * 列目录时逐行查归属，所以读一次就留着；安装包的内容在进程运行期间不会变。
 */
export function listPackagedPluginMetas(): readonly PluginMeta[] {
  const bundledRoot = process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT ?? process.env.LINNYA_BUNDLED_PLUGIN_ROOT ?? null;
  const declarationRoot = process.env.LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT;
  if (packaged?.bundledRoot !== bundledRoot || packaged.declarationRoot !== declarationRoot) {
    packaged = { bundledRoot, declarationRoot,
      metas: [...listBundledPluginMetas(bundledRoot), ...listPluginDeclarationMetas(declarationRoot)] };
  }
  return packaged.metas;
}
