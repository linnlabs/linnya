import type { Attributes } from '@tiptap/core';
import { generateBlockId } from '../../../../shared/utils/idUtils';

// 段落和引用的 HTML 属性遵循同一份规则；各节点自己决定接收哪些外部标签。
export function createTextBlockAttributes(blockType: 'base' | 'quote'): Attributes {
  return {
    id: {
      default: generateBlockId,
      parseHTML: element => element.getAttribute('data-block-id') || generateBlockId(),
      renderHTML: attrs => ({ 'data-block-id': attrs.id }),
    },
    blockType: {
      default: blockType,
      parseHTML: element => element.getAttribute('data-block-type') || blockType,
      renderHTML: attrs => ({ 'data-block-type': attrs.blockType }),
    },
    textAlign: {
      default: 'left',
      parseHTML: element => element.style.textAlign || 'left',
      renderHTML: attrs =>
        attrs.textAlign === 'left' ? {} : { style: `text-align: ${attrs.textAlign}` },
    },
    indent: {
      default: 0,
      parseHTML: element => parseInt(element.getAttribute('data-indent') || '0', 10),
    },
    isEmpty: {
      default: true,
      parseHTML: element => element.getAttribute('data-is-empty') === 'true',
      renderHTML: attrs => ({ 'data-is-empty': attrs.isEmpty ? 'true' : 'false' }),
    },
    backgroundColor: {
      default: null,
      parseHTML: element => element.getAttribute('data-bg-color') || null,
      renderHTML: attrs =>
        attrs.backgroundColor ? { 'data-bg-color': attrs.backgroundColor } : {},
    },
    textColor: {
      default: null,
      parseHTML: element => element.getAttribute('data-text-color') || null,
      renderHTML: attrs => (attrs.textColor ? { 'data-text-color': attrs.textColor } : {}),
    },
  };
}
