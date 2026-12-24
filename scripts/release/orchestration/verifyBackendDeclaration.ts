import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parsePluginManifest, type PluginManifest } from '@app/schemas';
import { readBackendPluginEntries } from '../../../src/electron-main/plugins/loader/diskPluginLoader';
import { readJsonFile } from '../../../src/electron-main/plugins/loader/pluginLayout';
import { assertBackendDeclarationMatches } from '../functions/assertBackendDeclarationMatches';

/** 打包前与隔离制品冒烟都经正式 SDK 解析窗口读取原始导出，不执行插件业务。 */
export function verifyBackendDeclaration(pluginDir: string, manifest: PluginManifest): void {
  const { declaration, loadBackend } = readBackendPluginEntries(pluginDir, manifest);
  if (declaration) assertBackendDeclarationMatches(declaration.contribution, loadBackend());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pluginDir = process.argv[2];
  verifyBackendDeclaration(
    pluginDir,
    parsePluginManifest(readJsonFile(path.join(pluginDir, 'plugin.json')))
  );
}
