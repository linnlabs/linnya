/**
 * 文档选择器里每一行的位置说明：只留文档所在的文件夹。
 * 内部定位前缀（如 workspace:/）对用户没有意义，文件名与标题重复，都不显示；根目录下的文档返回空串。
 */
export function canvasDocumentFolder(path: string): string {
  return path
    .replace(/^[a-z][a-z0-9+.-]*:/iu, '')
    .split('/')
    .filter(Boolean)
    .slice(0, -1)
    .join(' / ');
}
