import { baseFileType } from '../../../shared/manifest/basePlugin';

/** 表在文档树里带扩展名才能按路径访问，界面上只给人看名字。 */
export function tableDisplayName(name: string) {
  const { extension } = baseFileType;
  return name.endsWith(extension) && name.length > extension.length
    ? name.slice(0, -extension.length)
    : name;
}
