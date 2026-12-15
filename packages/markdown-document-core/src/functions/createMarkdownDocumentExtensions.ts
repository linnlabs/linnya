import type { AnyExtension, Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import CodeBlock from '@tiptap/extension-code-block';
import { Markdown } from '@tiptap/markdown';
import { ManagedImage } from '../definitions/managedImage';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { PortableTableKit } from '../definitions/portableTable';
import { configurePortableImageBlocks } from '../definitions/portableImageBlocks';
import { configurePortableNestedMarks, PortableSubscript, PortableSuperscript, PortableTextStyle, PortableColor, PortableHighlight } from '../definitions/portableMarks';
import { PortableInlineMath, PortableBlockMath } from '../definitions/portableMathematics';
import { DocumentReferenceNode } from '../definitions/documentReference';
import { createIsolatedMarked } from './createIsolatedMarked';
import { guardExtensionMarkInputRules } from './inputRuleRange';
import { MarkdownHtmlBlock } from '../definitions/htmlBlock';

/**
 * 调整上游 StarterKit 自带的 Code mark：
 * - 上游默认 `excludes: '_'` 会排斥 link/bold/italic/strike，解析 `` [`foo`](url) `` 或 `` **`foo`** `` 时抛 RangeError；
 *   改为仅排斥自身重复（`excludes: 'code'`），使便携 schema 与 Workspace schema 对同一段行内代码产生一致的 marks。
 * - `@tiptap/markdown` 按扩展 rank 从外到内套标记（priority 越低越靠内）；默认 `code` 在 `italic`/`strike` 之前，
 *   把 priority 降到 50 可保证反引号始终位于最内层，不把外层语法包进反引号。
 */
function configurePortableInlineCode(extension: AnyExtension): AnyExtension {
  if (extension.type === 'mark' && extension.name === 'code') {
    return extension.configure().extend({
      excludes: 'code',
      priority: 50,
    });
  }
  if (extension.type === 'extension' && typeof extension.config.addExtensions === 'function') {
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => configurePortableInlineCode(child));
      },
    });
  }
  return extension;
}

/**
 * overrides 只替换同名呈现扩展，正文节点与 Markdown handler 由本包唯一拥有。
 * 每个编辑器各调用一次：返回的扩展带着这个编辑器自己的 marked，复用同一份数组的编辑器会共用它、分词函数又会越积越多。
 */
export function createMarkdownDocumentExtensions(overrides: Extensions = []): Extensions {
  const replacements = new Map(overrides.map(extension => [extension.name, extension]));
  const base: Extensions = [
    guardExtensionMarkInputRules(
      configurePortableImageBlocks(
        configurePortableInlineCode(
          StarterKit.configure({ codeBlock: false, trailingNode: false, link: { openOnClick: false } }),
        ),
      ),
    ),
    PortableSubscript, PortableSuperscript, PortableTextStyle, PortableColor, guardExtensionMarkInputRules(PortableHighlight), PortableInlineMath, PortableBlockMath,
    CodeBlock, PortableTableKit, ManagedImage, TaskList, configurePortableImageBlocks(TaskItem.configure({ nested: true })), MarkdownHtmlBlock, DocumentReferenceNode,
    // 不用全局 marked：编辑器销毁后它登记的分词函数会永久留在全局单例上，连带整个编辑器回收不了（见 createIsolatedMarked）。
    Markdown.configure({ marked: createIsolatedMarked(), markedOptions: { gfm: true } }),
  ];
  const names = new Set(base.map(extension => extension.name));
  return [...base.map(extension => replacements.get(extension.name) ?? configurePortableNestedMarks(extension)), ...overrides.filter(extension => !names.has(extension.name))];
}
