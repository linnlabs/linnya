import type { AnyExtension, Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { ManagedImage } from '../definitions/managedImage';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { PortableTableKit } from '../definitions/portableTable';
import { configurePortableImageBlocks } from '../definitions/portableImageBlocks';
import { configurePortableLists } from '../definitions/portableLists';
import { PortableCodeBlock, configurePortableCodeBlock, configurePortableInlineCode } from '../definitions/portableCode';
import { configurePortableNestedMarks, PortableSubscript, PortableSuperscript, PortableTextStyle, PortableColor, PortableHighlight } from '../definitions/portableMarks';
import { PortableInlineMath, PortableBlockMath } from '../definitions/portableMathematics';
import { DocumentReferenceNode } from '../definitions/documentReference';
import { createIsolatedMarked } from './createIsolatedMarked';
import { guardExtensionMarkInputRules } from './inputRuleRange';
import { MarkdownHtmlBlock } from '../definitions/htmlBlock';

function applyPortableOverrides(extension: AnyExtension): AnyExtension {
  return configurePortableCodeBlock(configurePortableNestedMarks(extension));
}

/**
 * overrides 只替换同名呈现扩展，正文节点与 Markdown handler 由本包唯一拥有。
 * 每个编辑器各调用一次：返回的扩展带着这个编辑器自己的 marked，复用同一份数组的编辑器会共用它、分词函数又会越积越多。
 */
export function createMarkdownDocumentExtensions(overrides: Extensions = []): Extensions {
  const replacements = new Map(overrides.map(extension => [extension.name, extension]));
  const base: Extensions = [
    guardExtensionMarkInputRules(
      configurePortableLists(
        configurePortableImageBlocks(
          configurePortableInlineCode(
            StarterKit.configure({ codeBlock: false, trailingNode: false, link: { openOnClick: false } }),
          ),
        ),
      ),
    ),
    PortableSubscript, PortableSuperscript, PortableTextStyle, PortableColor, guardExtensionMarkInputRules(PortableHighlight), PortableInlineMath, PortableBlockMath,
    PortableCodeBlock, PortableTableKit, ManagedImage,
    configurePortableLists(TaskList),
    configurePortableLists(TaskItem.configure({ nested: true })),
    MarkdownHtmlBlock, DocumentReferenceNode,
    // 不用全局 marked：编辑器销毁后它登记的分词函数会永久留在全局单例上，连带整个编辑器回收不了（见 createIsolatedMarked）。
    Markdown.configure({ marked: createIsolatedMarked(), markedOptions: { gfm: true } }),
  ];
  const names = new Set(base.map(extension => extension.name));
  return [
    ...base.map(extension => {
      const replacement = replacements.get(extension.name);
      return replacement ? applyPortableOverrides(replacement) : configurePortableNestedMarks(extension);
    }),
    ...overrides.filter(extension => !names.has(extension.name)),
  ];
}
