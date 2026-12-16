//src/renderer/extensions/plugins/UniqueIdsPlugin.js

/**
 * 确保所有带节点 ID 的块与行内节点（rootBlock、contentBlock、tableCellContentBlock、inlineLatex）
 * 在文档内拥有唯一且合法的 ID。
 *
 * - 粘贴前通过 transformPasted 给原件仍在文档里的副本分配新 ID，避免粘到原节点之前时由全局去重反而改掉原节点身份；
 * - 剪切后粘贴时原件已不在，保留原 ID，指向该段的引用继续有效；
 * - 同编辑器内的拖动移动（view.dragging.move）保留原 ID；
 * - appendTransaction 作为兜底，补齐缺失/非法 ID 并去重任何通过命令直接插入产生的重复 ID。
 */

import { Extension } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { DocumentBlockIdSchema } from '@app/schemas';
import { generateBlockId, generateRootBlockId } from '../../../../shared/utils/idUtils';
import { NODE_GROUPS } from './schema';

export const ensureUniqueIdsPluginKey = new PluginKey('ensureUniqueIds');

const CONTENT_BLOCK_TYPES = new Set(NODE_GROUPS.BLOCK_CONTENT.split('|'));
const NESTED_ID_NODE_TYPES = new Set(['tableCellContentBlock', 'inlineLatex']);
// 这些块内部不含需要分配独立 ID 的子节点，遍历时可直接剪枝。
const NO_CHILD_ID_BLOCK_TYPES = new Set([
  'codeBlock',
  'latexBlock',
  'htmlBlock', 'chartBlock',
  'imageBlock',
  'horizontalRuleBlock',
  'bibliographyBlock',
]);

/** 节点带编号时返回编号类别，否则返回 null。每次按键都会逐节点调用，所以只判断、不生成编号。 */
function nodeIdKind(node) {
  const name = node.type.name;
  if (name === 'rootBlock') return 'root';
  if (node.attrs.id === undefined) return null;
  if (CONTENT_BLOCK_TYPES.has(name)) return 'root';
  if (NESTED_ID_NODE_TYPES.has(name)) return 'nested';
  return null;
}

function generateNodeId(kind) {
  // 内容块去重沿用 generateRootBlockId，保持与现有补发格式契约一致。
  return kind === 'root' ? generateRootBlockId() : generateBlockId();
}

function remapPastedNodeIds(node, shouldReplace) {
  if (node.isText) return node;
  const kind = nodeIdKind(node);
  const nextId = kind && shouldReplace(node.attrs.id) ? generateNodeId(kind) : null;
  if (node.isLeaf) {
    return nextId ? node.type.create({ ...node.attrs, id: nextId }, null, node.marks) : node;
  }
  const shouldDescend = !NO_CHILD_ID_BLOCK_TYPES.has(node.type.name);
  let nextContent = node.content;
  if (shouldDescend && node.childCount > 0) {
    let changed = false;
    const children = [];
    node.content.forEach((child) => {
      const remapped = remapPastedNodeIds(child, shouldReplace);
      if (remapped !== child) changed = true;
      children.push(remapped);
    });
    if (changed) {
      nextContent = Fragment.fromArray(children);
    }
  }
  if (nextId) {
    return node.type.create({ ...node.attrs, id: nextId }, nextContent, node.marks);
  }
  return nextContent === node.content ? node : node.copy(nextContent);
}

/**
 * 给粘贴切片里的节点换新编号。existingIds 是目标文档里仍在的编号：只有原件还在时副本才换号，
 * 剪切后粘贴是移动，编号要保留，否则别的文档指向这一段的引用会断开。
 */
export function remapPastedNodeIdentities(slice, existingIds) {
  const shouldReplace = (id) => existingIds.has(id);
  let changed = false;
  const children = [];
  slice.content.forEach((node) => {
    const remapped = remapPastedNodeIds(node, shouldReplace);
    if (remapped !== node) changed = true;
    children.push(remapped);
  });
  if (!changed) return slice;
  return new Slice(Fragment.fromArray(children), slice.openStart, slice.openEnd);
}

function collectNodeIds(doc) {
  const ids = new Set();
  doc.descendants((node) => {
    if (node.isText) return false;
    if (nodeIdKind(node)) ids.add(node.attrs.id);
    return !node.isLeaf && !NO_CHILD_ID_BLOCK_TYPES.has(node.type.name);
  });
  return ids;
}

export const UniqueIdsExtension = Extension.create({
  name: 'uniqueIdsExtension',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: ensureUniqueIdsPluginKey,
        props: {
          transformPasted(slice, view) {
            // 同编辑器内拖拽移动会经过 handleDrop -> transformPasted，此时原节点还在文档里；移动保留原编号。
            if (view?.dragging?.move) {
              return slice;
            }
            return remapPastedNodeIdentities(slice, collectNodeIds(view.state.doc));
          },
        },
        appendTransaction(transactions, oldState, newState) {
          // 只在文档实际改变时才检查
          const docChanged = transactions.some(tr => tr.docChanged);
          if (!docChanged) {
            return null;
          }

          // pending 注入的块已有后端分配的唯一 ID，无需在注入期间重复检查，
          // 避免 M 次 dispatch × O(N) 全文档扫描的 O(MN) 开销。
          const isPendingApply = transactions.some(tr => tr.getMeta('pendingRevisionApply'));
          if (isPendingApply) {
            return null;
          }

          let fixTr = null;
          const ids = new Set();

          newState.doc.descendants((node, pos) => {
            if (node.isText) return false;

            const kind = nodeIdKind(node);
            if (kind) {
              const currentId = node.attrs.id;
              // 只补缺失或后端不认的 id，不按格式改名：后端写入准入用同一条 DocumentBlockIdSchema，
              // 已存进去的 id（手写夹具 root-table-a、旧版占位块 <uuid>-inner）一旦在首次编辑时被换新，
              // 按旧 id 记录的待定修订、投影账本与 Accept 基线就都找不到这个块。
              const needsFix = !DocumentBlockIdSchema.safeParse(currentId).success || ids.has(currentId);

              if (needsFix) {
                if (!fixTr) {
                  fixTr = newState.tr;
                }
                const replacementId = generateNodeId(kind);
                try {
                  fixTr.setNodeMarkup(pos, null, { ...node.attrs, id: replacementId });
                  ids.add(replacementId);
                } catch (e) {
                  console.error(`[EnsureUniqueIdsPlugin] setNodeMarkup failed for ${node.type.name} at pos ${pos}:`, e);
                }
              } else {
                ids.add(currentId);
              }
            }

            return !node.isLeaf && !NO_CHILD_ID_BLOCK_TYPES.has(node.type.name);
          });

          return fixTr;
        },
      })
    ];
  },
});

export default UniqueIdsExtension;
