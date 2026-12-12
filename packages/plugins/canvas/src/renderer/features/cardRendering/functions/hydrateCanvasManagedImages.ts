import { JsonValueSchema } from '@app/schemas';
import { createMarkdownDocumentFragment } from '@linnya/markdown-document-core/readonly';
import type { CanvasTextDocument } from '../../../../shared';

/** 普通文档里未挂载的 img 也会请求占位地址。先在模板的惰性文档中排好正文，图片全部替换后才能接入窗口。 */
export function createInertCanvasText(content: CanvasTextDocument, owner: Document) {
  const inertDocument = owner.createElement('template').content.ownerDocument;
  return createMarkdownDocumentFragment(JsonValueSchema.parse(content), inertDocument);
}

/** 正文只保存受管身份；运行时资源必须由已授权快照提供，不能从URL推测资产归属。 */
export function hydrateCanvasManagedImages(
  element: DocumentFragment,
  assets: Readonly<Record<string, string>>
): void {
  for (const image of element.querySelectorAll('img')) {
    const assetId = image.getAttribute('data-asset-id');
    if (assetId) {
      const source = assets[assetId];
      if (!source) throw new Error('resource_unavailable');
      image.src = source;
    } else {
      const source = image.getAttribute('src');
      if (!source || (!source.startsWith('data:') && !source.startsWith('blob:')))
        throw new Error('resource_unavailable');
    }
  }
}
