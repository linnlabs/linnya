/**
 * @ 文档引用候选的显示规则：每行只显示文档名，所在文件夹放在名字后面淡色显示；
 * 放在项目根目录的文档没有文件夹可显示，就只有名字——不再把与名字相同的路径再写一遍。
 */
export function readDocumentReferenceCandidateFolder(rawPath: string): string | null {
  const segments = rawPath.replace(/^workspace:\/*/i, '').split('/').filter(segment => segment.length > 0);
  return segments.length > 1 ? segments.slice(0, -1).join('/') : null;
}
