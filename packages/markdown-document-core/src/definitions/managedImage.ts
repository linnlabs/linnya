import type { Attributes, JSONContent } from '@tiptap/core';
import Image from '@tiptap/extension-image';

/**
 * 受管图片身份由调用方接管，src 只是展示来源；复制 DOM 时不丢掉独立身份与外层链接。
 * `linkHref` / `linkTitle` 为可选属性（默认 null），保证旧 JSON 无需迁移即可通过校验，
 * 同时在 Markdown 往返中无损保留 `[![alt](src)](href)` 这类带链接的图片与徽章。
 */
export const ManagedImage = Image.extend({
  addAttributes() {
    const attributes: Attributes = this.parent?.() ?? {};
    return {
      ...attributes,
      assetId: {
        default: null,
        validate: 'string|null',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-asset-id'),
        renderHTML: (value: Record<string, unknown>) =>
          typeof value.assetId === 'string' ? { 'data-asset-id': value.assetId } : {},
      },
      linkHref: {
        default: null,
        validate: 'string|null',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-link-href'),
        renderHTML: (value: Record<string, unknown>) =>
          typeof value.linkHref === 'string' ? { 'data-link-href': value.linkHref } : {},
      },
      linkTitle: {
        default: null,
        validate: 'string|null',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-link-title'),
        renderHTML: (value: Record<string, unknown>) =>
          typeof value.linkTitle === 'string' ? { 'data-link-title': value.linkTitle } : {},
      },
    };
  },
  renderMarkdown(node: JSONContent) {
    const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
    const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : '';
    const title = typeof node.attrs?.title === 'string' ? node.attrs.title : '';
    const imageMarkdown = title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
    const linkHref = typeof node.attrs?.linkHref === 'string' ? node.attrs.linkHref : '';
    if (!linkHref) return imageMarkdown;
    const linkTitle = typeof node.attrs?.linkTitle === 'string' ? node.attrs.linkTitle : '';
    return linkTitle
      ? `[${imageMarkdown}](${linkHref} "${linkTitle}")`
      : `[${imageMarkdown}](${linkHref})`;
  },
});
