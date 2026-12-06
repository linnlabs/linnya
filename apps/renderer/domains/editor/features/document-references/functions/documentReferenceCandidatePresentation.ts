/**
 * @ 文档引用候选的显示规则：每行只显示文档名，所在文件夹放在名字后面淡色显示；
 * 放在项目根目录的文档没有文件夹可显示，就只有名字——不再把与名字相同的路径再写一遍。
 */
export function readDocumentReferenceCandidateFolder(rawPath: string): string | null {
  const segments = rawPath.replace(/^workspace:\/*/i, '').split('/').filter(segment => segment.length > 0);
  return segments.length > 1 ? segments.slice(0, -1).join('/') : null;
}

// 小节行里的文档名最多显示这么多字：完整文档名就在上面的文档行里，小节行要把位置让给能区分同名小节的路径。
const SECTION_ROW_TITLE_MAX_CHARS = 14;

/**
 * 小节候选写成“文档 › 上级小节 › 小节”。同名小节（例如两节下都有“对比”）靠末尾区分，
 * 菜单放不下时末尾会被截掉，所以先把过长的文档名截短，路径完整保留。
 */
export function formatSectionSuggestionLabel(documentTitle: string, path: readonly string[]): string {
  const characters = Array.from(documentTitle);
  const title = characters.length > SECTION_ROW_TITLE_MAX_CHARS
    ? `${characters.slice(0, SECTION_ROW_TITLE_MAX_CHARS - 1).join('')}…`
    : documentTitle;
  return [title, ...path].join(' › ');
}
