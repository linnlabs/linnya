import { normalizeWorkspaceNodeName } from '@app/schemas';
import { baseFileType } from '../../../shared/manifest/basePlugin';

/**
 * 用户填的表名换成宿主会写入的文件名；没有可用名称时返回空串。
 * 先处理名称再补扩展名：否则只填“/”会建出只有扩展名的“.base”。
 */
export function projectTableFileName(input: string): string {
  const name = normalizeWorkspaceNodeName(input);
  if (!name || name.endsWith(baseFileType.extension)) return name;
  return name + baseFileType.extension;
}
