import {
  DOMSerializer,
  Schema,
  type DOMOutputSpec,
  type MarkSpec,
  type NodeSpec,
} from '@tiptap/pm/model';
import { InlineDocumentReferenceAttrsSchema, type JsonValue } from '@app/schemas';
import { assertMarkdownDocument } from './assertMarkdownDocument';
import { renderMarkdownMathematics } from './renderMarkdownMathematics';
import {
  guardReadonlyTaskCheckbox,
  READONLY_TASK_CHECKBOX_ATTRIBUTES,
} from './readonlyTaskCheckbox';

const TABLE_CELL_MIN_WIDTH = 25;

function renderTable(node: Parameters<NonNullable<NodeSpec['toDOM']>>[0]): DOMOutputSpec {
  const row = node.firstChild;
  if (!row) return ['table', {}, ['tbody', 0]];
  let totalWidth = 0;
  let fixedWidth = true;
  const cols: DOMOutputSpec[] = [];
  for (let i = 0; i < row.childCount; i++) {
    const cell = row.child(i);
    const colspan = Number(cell.attrs.colspan) || 1;
    const colwidth = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
    for (let j = 0; j < colspan; j++) {
      const width =
        colwidth && typeof colwidth[j] === 'number' && colwidth[j] > 0 ? colwidth[j] : 0;
      totalWidth += width || TABLE_CELL_MIN_WIDTH;
      if (!width) fixedWidth = false;
      cols.push([
        'col',
        { style: width ? `width: ${width}px` : `min-width: ${TABLE_CELL_MIN_WIDTH}px` },
      ]);
    }
  }
  const style = fixedWidth ? `width: ${totalWidth}px` : `min-width: ${totalWidth}px`;
  return ['table', { style }, ['colgroup', {}, ...cols], ['tbody', 0]];
}

function renderTableCell(tag: 'td' | 'th'): NonNullable<NodeSpec['toDOM']> {
  return node => {
    const attrs: Record<string, unknown> = {
      colspan: node.attrs.colspan,
      rowspan: node.attrs.rowspan,
      colwidth: node.attrs.colwidth,
    };
    if (typeof node.attrs.align === 'string' && node.attrs.align) {
      attrs.style = `text-align: ${node.attrs.align}`;
    }
    return [tag, attrs, 0];
  };
}

function tableCellSpec(tag: 'td' | 'th', role: 'cell' | 'header_cell'): NodeSpec {
  return {
    content: 'block+',
    isolating: true,
    tableRole: role,
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
      align: { default: null },
    },
    toDOM: renderTableCell(tag),
  };
}

const readonlyNodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', {}, 0] },
  blockquote: {
    content: 'block+',
    group: 'block',
    defining: true,
    toDOM: () => ['blockquote', {}, 0],
  },
  bulletList: { content: 'listItem+', group: 'block list', toDOM: () => ['ul', {}, 0] },
  hardBreak: { group: 'inline', inline: true, selectable: false, toDOM: () => ['br', {}] },
  heading: {
    content: 'inline*',
    group: 'block',
    defining: true,
    attrs: { level: { default: 1 } },
    toDOM: node => [`h${Number(node.attrs.level) || 1}`, {}, 0],
  },
  horizontalRule: { group: 'block', toDOM: () => ['hr', {}] },
  listItem: { content: 'paragraph block*', defining: true, toDOM: () => ['li', {}, 0] },
  orderedList: {
    content: 'listItem+',
    group: 'block list',
    attrs: { start: { default: 1 }, type: { default: null } },
    toDOM: node => {
      const attrs: Record<string, unknown> = {};
      if (node.attrs.start !== 1 && node.attrs.start !== null) attrs.start = node.attrs.start;
      if (node.attrs.type !== null) attrs.type = node.attrs.type;
      return ['ol', attrs, 0];
    },
  },
  text: { group: 'inline' },
  inlineMath: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { latex: { default: '', validate: 'string' } },
    toDOM: node => ['span', { 'data-latex': node.attrs.latex, 'data-type': 'inline-math' }],
  },
  blockMath: {
    group: 'block',
    atom: true,
    attrs: { latex: { default: '', validate: 'string' } },
    toDOM: node => ['div', { 'data-latex': node.attrs.latex, 'data-type': 'block-math' }],
  },
  codeBlock: {
    content: 'text*',
    group: 'block',
    marks: '',
    defining: true,
    code: true,
    attrs: { language: { default: null } },
    toDOM: node => [
      'pre',
      {},
      [
        'code',
        { class: node.attrs.language ? `language-${String(node.attrs.language)}` : null },
        0,
      ],
    ],
  },
  table: {
    content: 'tableRow+',
    group: 'block',
    isolating: true,
    tableRole: 'table',
    toDOM: renderTable,
  },
  tableRow: { content: '(tableCell | tableHeader)*', tableRole: 'row', toDOM: () => ['tr', {}, 0] },
  tableCell: tableCellSpec('td', 'cell'),
  tableHeader: tableCellSpec('th', 'header_cell'),
  image: {
    group: 'block',
    inline: false,
    draggable: true,
    attrs: {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      width: { default: null },
      height: { default: null },
      assetId: { default: null, validate: 'string|null' },
      linkHref: { default: null, validate: 'string|null' },
      linkTitle: { default: null, validate: 'string|null' },
    },
    toDOM: node => {
      const attrs: Record<string, unknown> = {
        src: node.attrs.src,
        alt: node.attrs.alt,
        title: node.attrs.title,
        width: node.attrs.width,
        height: node.attrs.height,
      };
      if (typeof node.attrs.assetId === 'string') attrs['data-asset-id'] = node.attrs.assetId;
      if (typeof node.attrs.linkHref === 'string') attrs['data-link-href'] = node.attrs.linkHref;
      if (typeof node.attrs.linkTitle === 'string') attrs['data-link-title'] = node.attrs.linkTitle;
      return ['img', attrs];
    },
  },
  taskList: {
    content: 'taskItem+',
    group: 'block list',
    toDOM: () => ['ul', { 'data-type': 'taskList' }, 0],
  },
  taskItem: {
    content: 'paragraph block*',
    defining: true,
    attrs: { checked: { default: false } },
    toDOM: node => {
      const checked = Boolean(node.attrs.checked);
      return [
        'li',
        { 'data-checked': checked, 'data-type': 'taskItem' },
        [
          'label',
          [
            'input',
            {
              type: 'checkbox',
              checked: checked ? 'checked' : null,
              ...READONLY_TASK_CHECKBOX_ATTRIBUTES,
            },
          ],
          ['span'],
        ],
        ['div', 0],
      ];
    },
  },
  fileHtmlBlock: {
    group: 'block',
    atom: true,
    attrs: { source: { default: '' } },
    toDOM: node => [
      'pre',
      { 'data-markdown-html': '' },
      typeof node.attrs.source === 'string' ? node.attrs.source : '',
    ],
  },
  documentReference: {
    group: 'inline',
    inline: true,
    atom: true,
    marks: '_',
    selectable: true,
    draggable: false,
    attrs: {
      documentId: {
        default: null,
        validate: (value: unknown) => {
          InlineDocumentReferenceAttrsSchema.shape.documentId.parse(value);
        },
      },
      referenceId: {
        default: null,
        validate: (value: unknown) => {
          InlineDocumentReferenceAttrsSchema.shape.referenceId.parse(value);
        },
      },
      blockId: {
        default: null,
        validate: (value: unknown) => {
          InlineDocumentReferenceAttrsSchema.shape.blockId.parse(value);
        },
      },
    },
    toDOM: node => {
      const attrs: Record<string, unknown> = {
        'data-document-id': node.attrs.documentId,
        'data-reference-id': node.attrs.referenceId,
        ...(node.attrs.blockId ? { 'data-block-id': node.attrs.blockId } : {}),
        class: 'markdown-document-reference',
      };
      return [
        'span',
        attrs,
        [
          'span',
          {
            class: 'markdown-document-reference-icon',
            'data-document-reference-icon': '',
            'aria-hidden': 'true',
          },
        ],
        [
          'span',
          { class: 'markdown-document-reference-label', 'data-document-reference-label': '' },
          '文档',
        ],
      ];
    },
  },
};

const readonlyMarks: Record<string, MarkSpec> = {
  link: {
    inclusive: true,
    attrs: {
      href: { default: null },
      target: { default: '_blank' },
      rel: { default: 'noopener noreferrer nofollow' },
      class: { default: null },
      title: { default: null },
    },
    toDOM: mark => [
      'a',
      {
        target: mark.attrs.target,
        rel: mark.attrs.rel,
        class: mark.attrs.class,
        href: mark.attrs.href,
        title: mark.attrs.title,
      },
      0,
    ],
  },
  textStyle: {
    attrs: { color: { default: null, validate: 'string|null' } },
    toDOM: (mark): DOMOutputSpec =>
      mark.attrs.color
        ? ['span', { style: `color: ${String(mark.attrs.color)}` }, 0]
        : ['span', {}, 0],
  },
  bold: { toDOM: () => ['strong', {}, 0] },
  italic: { toDOM: () => ['em', {}, 0] },
  strike: { toDOM: () => ['s', {}, 0] },
  underline: { toDOM: () => ['u', {}, 0] },
  subscript: { toDOM: () => ['sub', {}, 0] },
  superscript: { toDOM: () => ['sup', {}, 0] },
  highlight: {
    attrs: { color: { default: null, validate: 'string|null' } },
    toDOM: (mark): DOMOutputSpec =>
      mark.attrs.color
        ? [
            'mark',
            {
              'data-color': mark.attrs.color,
              style: `background-color: ${String(mark.attrs.color)}; color: inherit`,
            },
            0,
          ]
        : ['mark', {}, 0],
  },
  // 与 createMarkdownDocumentExtensions 中 priority: 50 的 code 保持同序，确保只读 DOM 嵌套与完整 schema 一致。
  code: { excludes: 'code', toDOM: () => ['code', {}, 0] },
};

/**
 * 纯 prosemirror-model 只读 Schema：与 createMarkdownDocumentExtensions() 保持逐节点/逐属性/逐 DOM 输出一致
 * （由 readonlySchemaParity.test.ts 强校验），但完全不引入 @tiptap/core、prosemirror-view、marked 或 linkifyjs。
 */
export const readonlyMarkdownSchema = new Schema({
  nodes: readonlyNodes,
  marks: readonlyMarks,
});

const readonlyDomSerializer = DOMSerializer.fromSchema(readonlyMarkdownSchema);

/** 只读 DOM 渲染入口：供画布与只读表面直接消费，避免把整套编辑器扩展打入只读渲染 chunk。 */
export function createMarkdownDocumentFragment(
  content: JsonValue,
  document: Document
): DocumentFragment {
  const node = assertMarkdownDocument(content, readonlyMarkdownSchema);
  if (node.type !== readonlyMarkdownSchema.topNodeType) {
    throw new Error('Markdown content must be a document');
  }
  const fragment = document.createDocumentFragment();
  readonlyDomSerializer.serializeFragment(node.content, { document }, fragment);
  for (const checkbox of fragment.querySelectorAll<HTMLInputElement>(
    "ul[data-type='taskList'] input[type='checkbox'][aria-readonly='true']"
  )) {
    guardReadonlyTaskCheckbox(checkbox, () => true);
  }
  renderMarkdownMathematics(fragment);
  return fragment;
}
