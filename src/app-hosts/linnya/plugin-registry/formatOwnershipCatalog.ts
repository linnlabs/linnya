import type { PluginId, PluginMeta } from '@app/schemas';
import { listPackagedPluginMetas } from './packagedPluginMetas';
import { getPluginRuntimeState, type PluginRuntimeState } from './pluginRuntimeState';
import { backendPluginRegistry } from './registry';

export interface FormatOwnershipRecord {
  readonly pluginId: PluginId;
  readonly pluginName: string;
  readonly nodeType: string;
  readonly extension: string;
  readonly label: string;
}

function normalizeExtension(extension: string): string {
  return extension.trim().toLowerCase();
}

function normalizeFileName(fileName: string): string {
  return fileName.trim().toLowerCase();
}

/** 已加载的插件在前；卸载或未安装的由安装包清单补上，这样重启前后对同一种文件的说法一致。 */
function listOwnershipMetas(): readonly PluginMeta[] {
  const registered = backendPluginRegistry.listMeta();
  const known = new Set(registered.map(meta => meta.id));
  return [...registered, ...listPackagedPluginMetas().filter(meta => !known.has(meta.id))];
}

export function listFormatOwnershipRecords(
  metas: readonly PluginMeta[] = listOwnershipMetas()
): FormatOwnershipRecord[] {
  const records: FormatOwnershipRecord[] = [];
  for (const meta of metas) {
    for (const ownedType of meta.ownedFileTypes ?? []) {
      records.push({
        pluginId: meta.id,
        pluginName: meta.name,
        nodeType: ownedType.nodeType,
        extension: normalizeExtension(ownedType.extension),
        label: ownedType.label,
      });
    }
  }
  return records;
}

export interface InactiveWorkItemFormat {
  readonly pluginName: string;
  readonly installed: boolean;
  readonly nodeType: string;
}

/** 带有项目任务、但插件没启用或没安装的文件类型。这时工作项来源不在场，只能从清单声明认出来。 */
export function listInactiveWorkItemFormats(
  metas: readonly PluginMeta[] = listOwnershipMetas(),
  stateOf: (pluginId: PluginId) => PluginRuntimeState = getPluginRuntimeState,
): InactiveWorkItemFormat[] {
  return metas.flatMap(meta => {
    const formats = (meta.ownedFileTypes ?? []).filter(type => type.workItems);
    const state = formats.length ? stateOf(meta.id) : 'enabled';
    return state === 'enabled' ? []
      : formats.map(type => ({ pluginName: meta.name, installed: state === 'disabled', nodeType: type.nodeType }));
  });
}

export function findFormatOwnershipByNodeType(
  nodeType: string,
  metas?: readonly PluginMeta[]
): FormatOwnershipRecord | null {
  return listFormatOwnershipRecords(metas).find((record) => record.nodeType === nodeType) ?? null;
}

export function findFormatOwnershipByExtension(
  fileName: string,
  metas?: readonly PluginMeta[]
): FormatOwnershipRecord | null {
  const normalizedFileName = normalizeFileName(fileName);
  return listFormatOwnershipRecords(metas)
    .find((record) => normalizedFileName.endsWith(record.extension)) ?? null;
}
