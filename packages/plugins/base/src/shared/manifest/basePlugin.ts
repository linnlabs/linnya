import {
  parsePluginManifest,
  pluginMetaFromManifest,
  readSingleOwnedFileType,
} from '@app/schemas/plugins/manifest';
import json from '../../../plugin.json';

export const baseManifest = parsePluginManifest(json);
export const baseFileType = readSingleOwnedFileType(baseManifest);
export const basePluginMeta = pluginMetaFromManifest(baseManifest, {
  builtin: true,
  required: false,
});
