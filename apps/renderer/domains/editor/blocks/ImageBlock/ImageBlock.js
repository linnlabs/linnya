import { renderWorkspaceImageBlock } from '@linnya/markdown-document-core/workspace-presentation'
import { Node } from '@tiptap/core'
import { Plugin, PluginKey, NodeSelection } from 'prosemirror-state'
import { generateBlockId } from '../../../../shared/utils/idUtils'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import ImageBlockView from './ui/ImageBlockView.vue'
import { selectInsertedImageNode } from './imageSelection'
import { resolveCurrentEditorMessage } from '../../functions/resolveCurrentEditorMessage'
import { estimateImageBlockHeight } from './functions/estimateImageBlockHeight'
import {
  isManagedImageBlockSrc,
  parsePositiveImageDimension,
  transformPastedHtmlImages,
} from './functions/pastedHtmlImages'
import { remapPastedImageIdentities } from './functions/remapPastedImageIdentities'

function resolveInnerImageElement(element) {
  return element?.tagName === 'IMG' ? element : element?.querySelector?.('img') ?? null;
}

function readParsedImageSrc(element) {
  const img = resolveInnerImageElement(element);
  return (img?.getAttribute('src') || element?.getAttribute?.('data-src') || '').trim();
}

/**
 * ImageBlock 扩展
 * 用于在编辑器中插入和显示图片
 */
export const ImageBlock = Node.create({
  name: 'imageBlock',

  // 图片块是原子节点，不包含可编辑内容
  atom: true,

  // 定义特性
  defining: true,
  selectable: true,
  draggable: false,

  extendNodeSchema(extension) {
    return extension.name === 'imageBlock' ? { estimateBlockHeight: estimateImageBlockHeight } : {};
  },

  // 添加选项
  addOptions() {
    return {
      HTMLAttributes: {
        class: 'image-block',
      },
    }
  },

  // 添加属性
  addAttributes() {
    return {
      // 块的唯一ID
      id: {
        default: () => generateBlockId(),
        parseHTML: (element) => element.getAttribute('data-block-id') || generateBlockId(),
        renderHTML: attributes => ({
          'data-block-id': attributes.id,
        })
      },
      // 块的类型标识
      blockType: {
        default: 'image',
        parseHTML: element => element.getAttribute('data-block-type') || 'image',
        renderHTML: attributes => ({
          'data-block-type': attributes.blockType,
        })
      },
      // 图片源地址
      src: {
        default: '',
        parseHTML: element => readParsedImageSrc(element),
        renderHTML: attributes => ({
          'data-src': attributes.src,
        })
      },
      // 替代文本
      alt: {
        default: '',
        parseHTML: element => {
          const img = resolveInnerImageElement(element);
          return img?.getAttribute('alt') || element.getAttribute('data-alt') || '';
        },
        renderHTML: attributes => ({
          'data-alt': attributes.alt,
        })
      },
      // 图片标题
      caption: {
        default: '',
        parseHTML: element =>
          element.getAttribute('data-caption') ||
          element.querySelector?.('figcaption')?.textContent?.trim() ||
          '',
        renderHTML: attributes => ({ 'data-caption': attributes.caption }),
      },
      assetId: {
        default: null,
        parseHTML: element => element.getAttribute('data-asset-id'),
        renderHTML: attributes => attributes.assetId ? { 'data-asset-id': attributes.assetId } : {},
      },
      title: {
        default: '',
        parseHTML: element => {
          const img = resolveInnerImageElement(element);
          return img?.getAttribute('title') || element.getAttribute('data-title') || '';
        },
        renderHTML: attributes => ({
          'data-title': attributes.title,
        })
      },
      // 图片宽度
      width: {
        default: null,
        parseHTML: element => {
          const img = resolveInnerImageElement(element);
          return parsePositiveImageDimension(img?.getAttribute('width') ?? element.getAttribute('data-width'));
        },
        renderHTML: attributes => attributes.width ? { 'data-width': attributes.width } : {}
      },
      // 图片高度
      height: {
        default: null,
        parseHTML: element => {
          const img = resolveInnerImageElement(element);
          return parsePositiveImageDimension(img?.getAttribute('height') ?? element.getAttribute('data-height'));
        },
        renderHTML: attributes => attributes.height ? { 'data-height': attributes.height } : {}
      },
      // 对齐方式
      alignment: {
        default: 'center',
        parseHTML: element => element.getAttribute('data-alignment') || 'center',
        renderHTML: attributes => ({
          'data-alignment': attributes.alignment,
        })
      },
      // 上传时间
      uploadedAt: {
        default: () => Date.now(),
        parseHTML: element => {
          const timestamp = element.getAttribute('data-uploaded-at');
          return timestamp ? parseInt(timestamp, 10) : Date.now();
        },
        renderHTML: attributes => ({
          'data-uploaded-at': attributes.uploadedAt,
        })
      }
    }
  },

  renderText({ node }) { return node.attrs.caption || node.attrs.alt || ''; },

  // 定义节点的HTML结构 - 使用两层DOM结构，类似其他块
  renderHTML({ node }) {
    return renderWorkspaceImageBlock(node, document, {
      emptyImageLabel: resolveCurrentEditorMessage('editor.imageBlock.empty'),
    })
  },

  // 从HTML解析节点：仅允许已受管的 Linnya 图片地址生成 imageBlock，避免外部/空地址产生空图块
  parseHTML() {
    const matchManagedImage = (dom) => (isManagedImageBlockSrc(readParsedImageSrc(dom)) ? {} : false);
    return [
      { tag: 'figure[data-type="image-block"]', getAttrs: matchManagedImage, priority: 52 },
      { tag: 'div[data-node-type="imageBlock"]', getAttrs: matchManagedImage, priority: 51 },
      { tag: 'div[data-type="image-block"]', getAttrs: matchManagedImage, priority: 51 },
      {
        tag: 'img',
        getAttrs: (dom) => {
          if (dom.closest?.('figure[data-type="image-block"], div[data-node-type="imageBlock"], div[data-type="image-block"]')) {
            return false;
          }
          return matchManagedImage(dom);
        },
        priority: 50,
      },
    ];
  },

  // 添加命令
  addCommands() {
    return {
      // 插入图片块命令
      insertImage: (options = {}) => ({ tr, dispatch, editor }) => {
        const insertFrom = tr.selection.from;

        // 创建图片块节点
        const node = editor.schema.nodes.imageBlock.create({
          src: options.src || '',
          alt: options.alt || '',
          title: options.title || '',
          caption: options.caption || '',
          assetId: options.assetId || null,
          width: options.width || null,
          height: options.height || null,
          alignment: options.alignment || 'center'
        });

        if (dispatch) {
          tr.replaceSelectionWith(node);
          selectInsertedImageNode(tr, insertFrom);
          tr.scrollIntoView();
        }

        return true;
      },

      // 更新图片属性命令
      updateImage: (options = {}) => ({ tr, dispatch, state }) => {
        const { selection } = state;
        const { from, to } = selection;

        if (!dispatch) return true;

        // 查找选中的图片块
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name === 'imageBlock') {
            const newAttrs = {};

            // 只更新有值的属性
            if (options.src !== undefined) newAttrs.src = options.src;
            if (options.alt !== undefined) newAttrs.alt = options.alt;
            if (options.title !== undefined) newAttrs.title = options.title;
            if (options.caption !== undefined) newAttrs.caption = options.caption;
            if (options.assetId !== undefined) newAttrs.assetId = options.assetId;
            if (options.width !== undefined) newAttrs.width = options.width;
            if (options.height !== undefined) newAttrs.height = options.height;
            if (options.alignment !== undefined) newAttrs.alignment = options.alignment;

            tr.setNodeMarkup(pos, null, { ...node.attrs, ...newAttrs });
            return false; // 停止遍历
          }
        });

        dispatch(tr);
        return true;
      }
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('imageBlockClickHandler'),
        props: {
          transformPastedHTML: transformPastedHtmlImages,
          transformPasted: remapPastedImageIdentities,
          handleClickOn: (view, pos, node, nodePos) => {
            if (node.type.name !== this.name) {
              return false;
            }

            // 检查是否已经选中这个节点
            const currentSelection = view.state.selection;
            if (currentSelection instanceof NodeSelection && currentSelection.from === nodePos) {
              return true;
            }

            // 选中图片块
            const tr = view.state.tr.setSelection(
              NodeSelection.create(view.state.doc, nodePos)
            );

            view.dispatch(tr);
            return true;
          },
        },
      }),
    ];
  },

  addNodeView() {
    // 原生输入事件由 Tiptap 隔离，不能覆盖其工具栏与拖拽处理。
    return VueNodeViewRenderer(ImageBlockView)
  }
})

export default ImageBlock
