import documentPreviewStyles from '@linnya/document-preview/style.css?inline';
import cardInkStyles from '../styles/canvasCardInk.css?inline';
import cardMediaStyles from '../styles/canvasMediaContent.css?inline';

/** FNV-1a 32 位：只用来判断样式文本变没变，不做安全用途。 */
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * 卡面位图是按这几份样式排出来的（文档预览连同它引入的 Markdown 正文样式、卡片墨色、卡片正文排版）。
 * 位图会记在本机并在切回画布时直接复用，所以出图身份必须随样式内容变化；
 * 这里取样式内容的摘要，改了任何一份样式旧位图自动作废，不靠人记得改版本号。
 * 新增影响卡面排版的样式文件时，要同时加进这里（与隐藏出图 worker 的样式清单一致）。
 */
export const CANVAS_CARD_FACE_STYLE_VERSION = digest(
  [documentPreviewStyles, cardInkStyles, cardMediaStyles].join('\n')
);
