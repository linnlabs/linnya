import type { CanvasCard, CanvasContentNode, CanvasTextDocument } from '@plugin/canvas/shared';
import type {
  CanvasConversionBlock,
  CanvasFolderChoice,
  CanvasProjectFolder,
  CanvasTextCard,
} from '../definitions/canvasDocumentConversion';

/** 预填名称的长度上限：取首段做标题，太长的整段话不适合当文件名。 */
const TITLE_LIMIT = 60;

function walk(nodes: readonly CanvasContentNode[], visit: (node: CanvasContentNode) => void) {
  for (const node of nodes) {
    visit(node);
    if (node.content) walk(node.content, visit);
  }
}

/** 只选中一张文字卡时它就是可以存为文档的卡；多选或其他类型没有这个动作。 */
export function readCanvasConvertibleCard(selected: readonly CanvasCard[]): CanvasTextCard | null {
  const only = selected.length === 1 ? selected[0] : undefined;
  return only?.type === 'text' ? only : null;
}

/** 锁定卡不改；图片与文档引用需要另行搬运归属，第一版不支持。 */
export function readCanvasConversionBlock(card: CanvasTextCard): CanvasConversionBlock | null {
  if (card.locked) return 'locked';
  let block: CanvasConversionBlock | null = null;
  walk(card.data.content.content, node => {
    if (node.type === 'image') block = 'image';
    else if (node.type === 'documentReference' && block === null) block = 'reference';
  });
  return block;
}

function plainText(node: CanvasContentNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content ?? []).map(plainText).join('');
}

/** 名称预填为第一段有字的文本（标题或首段），空白压成一个空格。 */
export function suggestCanvasDocumentTitle(content: CanvasTextDocument): string {
  for (const block of content.content) {
    const text = plainText(block).replace(/\s+/gu, ' ').trim();
    if (text) return [...text].slice(0, TITLE_LIMIT).join('').trim();
  }
  return '';
}

/** 文件夹按完整路径显示并排序，根目录排第一；同名文件夹靠路径区分。 */
export function canvasFolderChoices(
  folders: readonly CanvasProjectFolder[],
  rootLabel: string
): readonly CanvasFolderChoice[] {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const path = (folder: CanvasProjectFolder): string => {
    const names: string[] = [];
    // 父链不会成环：宿主移动文件夹时已拒绝把它放进自己的子孙。
    for (let current: CanvasProjectFolder | undefined = folder; current; ) {
      names.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return names.join(' / ');
  };
  return [
    { id: null, label: rootLabel },
    ...folders
      .map(folder => ({ id: folder.id, label: path(folder) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}
