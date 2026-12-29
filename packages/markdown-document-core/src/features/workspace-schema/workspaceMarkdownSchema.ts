/**
 * Workspace rootBlock 正文的唯一非交互 schema，Backend 保存校验与用户只读预览共用。
 * Editor 的 Tiptap 注册表通过 conformance 测试与此合同核对；不能另建预览近似 schema。
 */

import { Schema, type MarkSpec, type NodeSpec } from '@tiptap/pm/model';
import { createWorkspaceMarkdownSchemaContract } from './definitions/workspaceMarkdownSchemaContract';
import { assertMarkdownDocument as assertProseMirrorJsonMatchesSchema } from '../../functions/assertMarkdownDocument';
import type { MarkdownDocJson } from './definitions/workspaceDocument';
import { isWorkspaceTableStyle } from '../workspace-table/functions/workspaceTableStyle';
import {
  MARKDOWN_CHART_FENCE_LANGUAGE,
  MarkdownAnnotationsSchema,
  InlineDocumentReferenceAttrsSchema,
  MarkdownChartSpecSchema,
  MarkdownImageCaptionSchema,
} from '@app/schemas';

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: 'rootBlock+',
  },
  text: {
    group: 'inline',
  },
  hardBreak: {
    inline: true,
    group: 'inline',
    selectable: false,
  },
  inlineLatex: {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      latexSource: { default: '' },
    },
  },
  documentReference: { inline: true, group: 'inline', atom: true, selectable: true, marks: '_', attrs: { documentId: { validate: (value: unknown) => { InlineDocumentReferenceAttrsSchema.shape.documentId.parse(value); } }, referenceId: { validate: (value: unknown) => { InlineDocumentReferenceAttrsSchema.shape.referenceId.parse(value); } }, blockId: { default: null, validate: (value: unknown) => { InlineDocumentReferenceAttrsSchema.shape.blockId.parse(value); } } } },
  citationNode: {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    marks: '_',
    attrs: {
      citationId: { default: '' },
      ref: { default: null },
      sourceType: { default: 'manual' },
      sourceId: { default: '' },
      kbId: { default: null },
      blockId: { default: null },
      title: { default: '' },
      snippet: { default: '' },
      snippets: { default: null },
      authors: { default: null },
      date: { default: null },
      url: { default: null },
      containerTitle: { default: null },
    },
  },
  rootBlock: {
    group: 'block',
    content:
      '(baseBlock | headingBlock | horizontalRuleBlock | listItemBlock | quoteBlock | codeBlock | htmlBlock | latexBlock | chartBlock | table | imageBlock | bibliographyBlock){1}',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      annotations: {
        default: [],
        validate: (value: unknown) => {
          // 这里只验证，不消费解析副本。无批注是常态，数组没有最少条数约束。
          if (Array.isArray(value) && value.length === 0) return;
          MarkdownAnnotationsSchema.parse(value);
        },
      },
      position: { default: null },
      isDragging: { default: false },
      backgroundColor: { default: null },
      textColor: { default: null },
    },
  },
  baseBlock: {
    group: 'blockContent',
    content: 'inline*',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'base' },
      textAlign: { default: 'left' },
      indent: { default: 0 },
      isEmpty: { default: true },
      backgroundColor: { default: null },
      textColor: { default: null },
    },
  },
  headingBlock: {
    group: 'blockContent',
    content: 'inline*',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'heading' },
      level: { default: 1 },
      textAlign: { default: 'left' },
      indent: { default: 0 },
      collapsible: { default: false },
      collapsed: { default: false },
      backgroundColor: { default: null },
      textColor: { default: null },
    },
  },
  horizontalRuleBlock: {
    group: 'blockContent',
    atom: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'horizontalRule' },
    },
  },
  listItemBlock: {
    group: 'blockContent',
    content: 'inline*',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'listItem' },
      listType: { default: 'bullet' },
      level: { default: 0 },
      start: { default: null },
      marker: { default: null },
      separatorBefore: { default: null },
      textAlign: { default: 'left' },
      backgroundColor: { default: null },
      textColor: { default: null },
    },
  },
  quoteBlock: {
    group: 'blockContent',
    content: 'inline*',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'quote' },
      textAlign: { default: 'left' },
      indent: { default: 0 },
      isEmpty: { default: true },
      backgroundColor: { default: null },
      textColor: { default: null },
    },
  },
  codeBlock: {
    group: 'blockContent',
    content: 'text*',
    defining: true,
    selectable: true,
    marks: 'revisionMark',
    attrs: {
      id: { default: '' },
      blockType: { default: 'code' },
      language: {
        default: '',
        // 专属图表语言只属于 chartBlock：保存闸门不允许它以普通代码的形态留在正文中。
        validate: (value: unknown) => {
          if (value === MARKDOWN_CHART_FENCE_LANGUAGE) {
            throw new RangeError(`codeBlock language "${MARKDOWN_CHART_FENCE_LANGUAGE}" is reserved for chartBlock`);
          }
        },
      },
      isEmpty: { default: true },
    },
  },
  htmlBlock: {
    group: 'blockContent',
    atom: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'html' },
      source: { validate: 'string' },
    },
  },
  latexBlock: {
    group: 'blockContent',
    atom: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'latex' },
      latexSource: { default: '' },
    },
  },
  chartBlock: {
    group: 'blockContent',
    atom: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'chart' },
      // spec 是图表的唯一持久化事实，没有默认值：缺失即非法，不生成空图表。
      spec: {
        validate: (value: unknown) => {
          MarkdownChartSpecSchema.parse(value);
        },
      },
    },
  },
  imageBlock: {
    group: 'blockContent',
    atom: true,
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'image' },
      src: { default: '' },
      alt: { default: '' },
      title: { default: '' },
      width: { default: null },
      height: { default: null },
      alignment: { default: 'center' },
      uploadedAt: { default: null },
      caption: { default: '', validate: value => { MarkdownImageCaptionSchema.parse(value); } },
      assetId: { default: null },
    },
  },
  bibliographyBlock: {
    group: 'block blockContent',
    atom: true,
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'bibliography' },
      styleId: { default: 'numeric' },
    },
  },
  table: {
    group: 'blockContent',
    content: 'tableRow+',
    isolating: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'table' },
      withHeaderRow: { default: true },
      // 表格样式预设：用户在编辑器选择的呈现事实，Markdown 不表达，Agent 改表时由编辑保真继承。
      tableStyle: {
        default: 'default',
        validate: (value: unknown) => {
          if (!isWorkspaceTableStyle(value)) throw new RangeError(`table tableStyle "${String(value)}" is not a known preset`);
        },
      },
      tableWide: {
        default: false,
        validate: (value: unknown) => {
          if (typeof value !== 'boolean') throw new RangeError(`table tableWide "${String(value)}" must be a boolean`);
        },
      },
    },
  },
  tableRow: {
    content: '(tableHeader | tableCell)+',
  },
  tableCell: {
    content: 'tableCellContentBlock+',
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
      align: { default: null },
      style: { default: null },
    },
  },
  tableHeader: {
    content: 'tableCellContentBlock+',
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
      align: { default: null },
      style: { default: null },
    },
  },
  tableCellContentBlock: {
    group: 'block',
    content: 'inline*',
    defining: true,
    selectable: true,
    attrs: {
      id: { default: '' },
      blockType: { default: 'tableCellContent' },
    },
  },
  columnReference: {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    attrs: {
      refKey: { default: '' },
      label: { default: '' },
      color: { default: '#888888' },
    },
  },
};

const marks: Record<string, MarkSpec> = {
  bold: {},
  italic: {},
  strike: {},
  code: {
    // 行内代码允许与外层链接、强调和修订标记共存，但排斥自身重复以及文字颜色/高亮。
    excludes: 'code textColor textHighlight',
  },
  link: {
    attrs: {
      href: { default: '' },
      title: { default: null },
    },
  },
  revisionMark: {
    attrs: {
      revisionId: { default: null },
      changeType: { default: 'insert' },
      source: { default: 'ai' },
    },
  },
  textColor: {
    attrs: {
      color: { default: null },
    },
  },
  textHighlight: {
    attrs: {
      color: { default: null },
    },
  },
};

export const workspaceMarkdownSchemaLite = new Schema({
  nodes,
  marks,
});

export const workspaceMarkdownSchemaContract = createWorkspaceMarkdownSchemaContract(
  workspaceMarkdownSchemaLite
);

/**
 * 使用轻量 Schema 校验并规范化 doc JSON。
 */
export function validateMarkdownDocJson(docJson: MarkdownDocJson): MarkdownDocJson {
  const node = assertProseMirrorJsonMatchesSchema(docJson, workspaceMarkdownSchemaLite);
  return node.toJSON() as MarkdownDocJson;
}
