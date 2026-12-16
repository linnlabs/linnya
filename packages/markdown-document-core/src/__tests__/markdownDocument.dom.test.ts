// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { createMarkdownDocumentFragment, parseMarkdownDocument } from '../index';

type JsonDocumentNode = {
  type: string;
  attrs?: Record<string, JsonValue>;
  content?: JsonDocumentNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, JsonValue> }>;
};

// Tiptap 的 getJSON 类型允许 undefined attrs；进入严格 JSON API 前按正式 schema 收敛。
const readEditorJson = (value: unknown): JsonValue => JsonValueSchema.parse(value);

describe('portable Markdown DOM projection', () => {
  it('正文使用调用方 Document 生成同源结构，不创建交互编辑器', () => {
    const content = parseMarkdownDocument('# 标题\n\n**重点**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |');
    const host = document.createElement('article');
    host.append(createMarkdownDocumentFragment(content, document));
    expect(host.querySelector('h1')?.textContent).toBe('标题');
    expect(host.querySelector('strong')?.textContent).toBe('重点');
    expect(host.querySelectorAll('table')).toHaveLength(1);
    expect(host.querySelectorAll('[contenteditable]')).toHaveLength(0);
  });

  it('HTML 原文不会作为可执行 DOM 被投影', () => {
    const host = document.createElement('article');
    host.append(createMarkdownDocumentFragment(parseMarkdownDocument('<script>alert(1)</script>'), document));
    expect(host.querySelector('script')).toBeNull();
    expect(host.textContent).toContain('<script>alert(1)</script>');
  });
});

it('交互编辑和只读 DOM 都渲染公式墨迹并保持同样的正式文档', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');
  const source = '++强调++ ~下标~ ^上标^ [textStyle color="#C00"]红字[/textStyle] $x^2$\n\n$$\n\\frac{a}{b}\n$$';
  const content = parseMarkdownDocument(source);
  const element = document.createElement('div'); document.body.append(element);
  const editor = new Editor({ element, extensions: createMarkdownDocumentExtensions(), content: source, contentType: 'markdown' });
  try {
    const alternateDocument = document.implementation.createHTMLDocument('readonly');
    const host = alternateDocument.createElement('article'); host.append(createMarkdownDocumentFragment(content, alternateDocument));
    expect(host.querySelectorAll('.katex')).toHaveLength(2); expect(element.querySelectorAll('.katex')).toHaveLength(2);
    expect(host.querySelectorAll('.katex-display')).toHaveLength(1); expect(element.querySelectorAll('.katex-display')).toHaveLength(1);
    expect(host.querySelector('.katex .mord')).not.toBeNull(); expect(host.querySelector('u')?.textContent).toBe('强调'); expect(host.querySelector('sub')?.textContent).toBe('下标'); expect(host.querySelector('sup')?.textContent).toBe('上标');
    expect(host.querySelector('span[style]')?.getAttribute('style')).toContain('color:'); expect(parseMarkdownDocument(serializeMarkdownDocument(readEditorJson(editor.getJSON())))).toEqual(content);
  } finally { editor.destroy(); element.remove(); }
});

it('无效 TeX 保留源文，公式命令不获得 HTML 或链接信任', () => {
  const content = parseMarkdownDocument('$\\notARealCommand{x}$ $\\href{javascript:alert(1)}{click}$');
  const host = document.createElement('article'); host.append(createMarkdownDocumentFragment(content, document));
  expect(host.textContent).toContain('notARealCommand');
  expect(host.querySelector('a')).toBeNull(); expect(host.querySelector('script')).toBeNull();
});


it('受管图片的 JSON 与 DOM 携带独立资产身份，不把 src 当身份', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions } = await import('../index');
  const content = { type: 'doc', content: [{ type: 'image', attrs: { assetId: 'asset-id', src: 'asset:asset-id', alt: '说明' } }] };
  const host = document.createElement('article'); host.append(createMarkdownDocumentFragment(content, document));
  const image = host.querySelector('img'); expect(image?.getAttribute('data-asset-id')).toBe('asset-id'); expect(image?.getAttribute('src')).toBe('asset:asset-id');
  const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: host.innerHTML });
  try { expect(editor.getJSON().content?.[0]?.attrs?.assetId).toBe('asset-id'); } finally { editor.destroy(); }
});

it('an empty Markdown document can be projected, reopened in the editor and cleared again', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');
  const content = parseMarkdownDocument(''), host = document.createElement('article');
  host.append(createMarkdownDocumentFragment(content, document));
  expect(host.textContent).toBe('');
  const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: host.innerHTML });
  try { expect(serializeMarkdownDocument(readEditorJson(editor.getJSON()))).toBe(''); expect(parseMarkdownDocument(editor.getMarkdown())).toEqual(content); }
  finally { editor.destroy(); }
});

it('每个编辑器用自己的 Markdown 分词：建了又销毁的编辑器不在全局 marked 上留登记，扩展自带的语法照常解析和写回', async () => {
  const { Editor } = await import('@tiptap/core');
  const { marked } = await import('marked');
  const { createMarkdownDocumentExtensions } = await import('../index');
  // 下划线、下标、公式和任务列表都靠扩展自带的分词函数；注入的实例没接上它们时，这些会原样留成文字。
  const source = '++强调++ ~下标~ $x^2$\n\n- [x] 完成';
  const expected = parseMarkdownDocument(source);
  for (let round = 0; round < 3; round += 1) {
    const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: source, contentType: 'markdown' });
    try {
      expect(editor.getJSON()).toEqual(expected);
      expect(parseMarkdownDocument(editor.getMarkdown())).toEqual(expected);
    } finally { editor.destroy(); }
  }
  // 原先每建一个编辑器，全局单例上就多一批分词函数，并经它们永久留住整个编辑器和它所在的界面。
  expect(marked.defaults.extensions).toBeNull();
});

it('含图片与多段换行的表格在浏览器编辑器和只读 DOM 间往返一致且与 Node 解析同源', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');
  const source = [
    '| 图示 | 说明 |',
    '| --- | --- |',
    '| 单元格1<br>![图 A \\| B](asset:img-1 "标 \\| 题") | 第一行<br>第二行 |',
  ].join('\n');
  const parsed = parseMarkdownDocument(source);
  const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: source, contentType: 'markdown' });
  try {
    expect(editor.getJSON()).toEqual(parsed);
    const exported = editor.getMarkdown();
    expect(parseMarkdownDocument(exported)).toEqual(parsed);
    expect(serializeMarkdownDocument(readEditorJson(editor.getJSON()))).toBe(exported);

    const host = document.createElement('article');
    host.append(createMarkdownDocumentFragment(parsed, document));
    const img = host.querySelector('td img');
    expect(img?.getAttribute('src')).toBe('asset:img-1');
    expect(img?.getAttribute('alt')).toBe('图 A | B');
    expect(img?.getAttribute('title')).toBe('标 | 题');
    expect(host.querySelectorAll('td')[1]?.querySelectorAll('p')).toHaveLength(2);
  } finally {
    editor.destroy();
  }
});

it('浏览器端解析图文混排、链接徽章、标题/列表/任务内图片与行内 HTML 图片不丢内容且往返稳定', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');
  const source = [
    '## 标题 ![头图](https://example.com/h.png)',
    '',
    '前文 [![徽章A](https://example.com/a.svg)](https://example.com/ci) [![徽章B](https://example.com/b.svg "图题")](https://example.com/docs "链题") 后文',
    '',
    '- ![列表纯图](https://example.com/li.png)',
    '- 列表图文 ![列表图](https://example.com/li2.png)',
    '',
    '1. [![有序徽章](https://example.com/ol.svg)](https://example.com/ol)',
    '',
    '- [x] [![任务徽章](https://example.com/t.svg)](https://example.com/task) 说明',
    '',
    '文字 <img src="https://example.com/inline.png" alt="行内图"> 与 <a href="https://example.com/link"><img src="https://example.com/inline-badge.svg" alt="行内徽章"></a> 结尾',
  ].join('\n');

  const parsed = parseMarkdownDocument(source);
  const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: source, contentType: 'markdown' });
  try {
    expect(editor.getJSON()).toEqual(parsed);
    const exported = editor.getMarkdown();
    expect(exported).toContain('## 标题');
    expect(exported).toContain('[![徽章A](https://example.com/a.svg)](https://example.com/ci)');
    expect(exported).toContain('[![徽章B](https://example.com/b.svg "图题")](https://example.com/docs "链题")');
    expect(exported).toContain('![行内图](https://example.com/inline.png)');
    expect(exported).toContain('[![行内徽章](https://example.com/inline-badge.svg)](https://example.com/link)');
    expect(parseMarkdownDocument(exported)).toEqual(parsed);
    expect(serializeMarkdownDocument(parseMarkdownDocument(exported))).toBe(exported);

    const host = document.createElement('article');
    host.append(createMarkdownDocumentFragment(parsed, document));
    expect(host.querySelectorAll('img')).toHaveLength(9);
    // 预览只读 DOM 用 data-link-href 保存身份，不直接渲染可跳转的 <a> 包裹图片。
    expect(host.querySelector('img[data-link-href="https://example.com/ci"]')).not.toBeNull();
    expect(host.querySelector('a img')).toBeNull();
  } finally {
    editor.destroy();
  }
});

it('浏览器与 Node 对列表代码块、缩进围栏、含美元反引号代码与行内成对 HTML 产生一致正文且多次读写稳定', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');
  const F = '```';
  const source = [
    `1. 步骤一`,
    `   ${F}sh`,
    `   git pull`,
    `     two`,
    `   ${F}`,
    `   - 子项`,
    `     ${F}sh`,
    `     echo ok`,
    `     ${F}`,
    ``,
    `- 四格缩进代码`,
    `    ${F}json`,
    `    { "id": 1 }`,
    `    ${F}`,
    ``,
    '正文含 `$$`、`` `code` ``、loading===true、Visual C++ 与 `C++`、$merge and $patch、Node@^12.0.0 || ^14.0.0。',
    '',
    '由 <b><a href="https://example.com">组织</a></b> 与 <picture><img src="https://example.com/logo.svg" alt="徽标"></picture> 维护。',
  ].join('\n');

  const parsed = parseMarkdownDocument(source);
  const editor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: source, contentType: 'markdown' });
  try {
    expect(editor.getJSON()).toEqual(parsed);
    const s1 = editor.getMarkdown();
    expect(s1).toContain('git pull\n     two');
    expect(s1).toContain('echo ok');
    expect(s1).toContain('{ "id": 1 }');
    expect(s1).toContain('`$$`');
    expect(s1).toContain('`` `code` ``');
    expect(s1).toContain('loading===true');
    expect(s1).toContain('Visual C++');
    expect(s1).toContain('$merge and $patch');
    expect(s1).toContain('[**组织**](https://example.com)');
    expect(s1).toContain('![徽标](https://example.com/logo.svg)');
    expect(parseMarkdownDocument(s1)).toEqual(parsed);
    expect(serializeMarkdownDocument(parseMarkdownDocument(s1))).toBe(s1);
  } finally {
    editor.destroy();
  }
});

it('浏览器编辑器创建的边界行内格式与非 1 起始编号列表写出再读回后格式与结构仍在，且与 Node 一致', async () => {
  const { Editor } = await import('@tiptap/core');
  const { createMarkdownDocumentExtensions, serializeMarkdownDocument } = await import('../index');

  const mark = (type: string): NonNullable<JsonDocumentNode['marks']>[number] =>
    type === 'highlight' ? { type, attrs: { color: null } } : { type };
  const t = (text: string, ...markNames: string[]): JsonDocumentNode => {
    if (markNames.length === 0) return { type: 'text', text };
    return { type: 'text', text, marks: markNames.map(mark) };
  };
  const m = (latex: string): JsonDocumentNode => ({ type: 'inlineMath', attrs: { latex } });
  const trickyInline = [
    t('foo'),
    t('bar', 'underline'),
    t('baz 10'),
    t('2', 'underline'),
    t('3 '),
    t('a=b', 'highlight'),
    t(' x '),
    t('a b', 'superscript'),
    t('c y '),
    t('a b', 'subscript'),
    t('d '),
    m('n'),
    t('th '),
    m('x'),
    t('2 '),
    m('a'),
    m('b'),
    t(' '),
    m(' a '),
    t(' 价 $'),
    m('k'),
    t(' 前文'),
    t('短写', 'underline'),
    t('后文'),
  ];

  const doc: JsonDocumentNode = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: trickyInline },
      { type: 'paragraph', content: trickyInline },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [t('列')] }] }],
          },
          {
            type: 'tableRow',
            content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: trickyInline }] }],
          },
        ],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [t('foo'), t('bar', 'underline')] },
              { type: 'blockquote', content: [{ type: 'paragraph', content: [t('引文')] }] },
              {
                type: 'orderedList',
                attrs: { start: 10, type: null },
                content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [m('n'), t('th')] }] }],
              },
            ],
          },
        ],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [
              { type: 'paragraph', content: [t('待办 '), t('a=b', 'highlight')] },
              {
                type: 'orderedList',
                attrs: { start: 3, type: null },
                content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [t('子步骤')] }] }],
              },
            ],
          },
        ],
      },
      {
        type: 'blockquote',
        content: [
          { type: 'paragraph', content: [t('引段')] },
          {
            type: 'orderedList',
            attrs: { start: 10, type: null },
            content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [t('条目')] }] }],
          },
        ],
      },
    ],
  };

  const sourceEditor = new Editor({ extensions: createMarkdownDocumentExtensions(), content: doc });
  try {
    const exported = sourceEditor.getMarkdown();
    expect(exported).toBe(serializeMarkdownDocument(doc));
    expect(exported).toContain('++短写++');
    expect(exported).toContain('foo<u>bar</u>baz');
    expect(exported).toContain('[highlight]a=b[/highlight]');
    expect(exported).toContain('<sup>a b</sup>c');
    expect(exported).toContain('<sub>a b</sub>d');
    expect(exported).toContain('[inlineMath latex="n"]th');
    expect(exported).toContain('$a$[inlineMath latex="b"]');
    expect(exported).toContain('[inlineMath latex="%20a%20"]');
    expect(exported).toContain('价 $[inlineMath latex="k"]');
    expect(exported).toContain('> 引文\n\n  10. [inlineMath latex="n"]th');
    expect(exported).toContain('- [x] 待办 [highlight]a=b[/highlight]\n\n  3. 子步骤');
    expect(exported).toContain('> 引段\n>\n> 10. 条目');

    const nodeReparsed = parseMarkdownDocument(exported);
    const reopenedEditor = new Editor({
      extensions: createMarkdownDocumentExtensions(),
      content: exported,
      contentType: 'markdown',
    });
    try {
      expect(reopenedEditor.getJSON()).toEqual(nodeReparsed);
      expect(reopenedEditor.getJSON()).toEqual(sourceEditor.getJSON());
      expect(reopenedEditor.getMarkdown()).toBe(exported);

      const host = document.createElement('article');
      host.append(createMarkdownDocumentFragment(readEditorJson(reopenedEditor.getJSON()), document));
      expect(host.querySelectorAll('ol[start="10"]')).toHaveLength(2);
      expect(host.querySelectorAll('ol[start="3"]')).toHaveLength(1);
      expect(host.querySelectorAll('u').length).toBeGreaterThanOrEqual(4);
      expect(host.querySelectorAll('sub').length).toBeGreaterThanOrEqual(3);
      expect(host.querySelectorAll('sup').length).toBeGreaterThanOrEqual(3);
      expect(host.querySelectorAll('s, del')).toHaveLength(0);
    } finally {
      reopenedEditor.destroy();
    }
  } finally {
    sourceEditor.destroy();
  }
});

describe('read-only task list checkboxes', () => {
  it('marks read-only fragment task checkboxes non-focusable and non-toggleable while preserving checked state without disabled', () => {
    const content = parseMarkdownDocument('- [ ] 待办任务\n- [x] 已完成任务');
    const host = document.createElement('div');
    host.className = 'markdown-document-content';
    host.append(createMarkdownDocumentFragment(content, document));
    document.body.append(host);
    try {
      const checkboxes = Array.from(host.querySelectorAll<HTMLInputElement>("ul[data-type='taskList'] input[type='checkbox']"));
      expect(checkboxes).toHaveLength(2);
      expect(checkboxes[0].checked).toBe(false);
      expect(checkboxes[1].checked).toBe(true);
      for (const box of checkboxes) {
        expect(box.disabled).toBe(false);
        expect(box.getAttribute('tabindex')).toBe('-1');
        expect(box.getAttribute('aria-readonly')).toBe('true');
      }

      checkboxes[0].click();
      checkboxes[1].click();
      expect(checkboxes[0].checked).toBe(false);
      expect(checkboxes[1].checked).toBe(true);

      const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      checkboxes[0].dispatchEvent(spaceEvent);
      expect(spaceEvent.defaultPrevented).toBe(true);
      expect(checkboxes[0].checked).toBe(false);
    } finally {
      host.remove();
    }
  });

  it('syncs task checkbox read-only attributes with Tiptap editable state without breaking editable toggles', async () => {
    const { Editor } = await import('@tiptap/core');
    const { createMarkdownDocumentExtensions } = await import('../index');
    const source = '- [ ] 第一项\n- [x] 第二项';
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: createMarkdownDocumentExtensions(),
      content: source,
      contentType: 'markdown',
      editable: false,
    });
    try {
      const boxes = () =>
        Array.from(element.querySelectorAll<HTMLInputElement>("ul[data-type='taskList'] input[type='checkbox']"));
      expect(boxes()).toHaveLength(2);
      expect(boxes()[0].disabled).toBe(false);
      expect(boxes()[0].getAttribute('tabindex')).toBe('-1');
      expect(boxes()[0].getAttribute('aria-readonly')).toBe('true');
      expect(boxes()[0].checked).toBe(false);
      expect(boxes()[1].checked).toBe(true);

      boxes()[0].click();
      expect(boxes()[0].checked).toBe(false);

      // 切回可编辑态后恢复原生聚焦与勾选能力，再切回只读态重新锁定。
      editor.setEditable(true, false);
      await Promise.resolve();
      expect(boxes()[0].hasAttribute('tabindex')).toBe(false);
      expect(boxes()[0].hasAttribute('aria-readonly')).toBe(false);
      boxes()[0].click();
      expect(boxes()[0].checked).toBe(true);

      editor.setEditable(false, false);
      await Promise.resolve();
      expect(boxes()[0].getAttribute('tabindex')).toBe('-1');
      expect(boxes()[0].getAttribute('aria-readonly')).toBe('true');
      boxes()[0].click();
      expect(boxes()[0].checked).toBe(true);
    } finally {
      editor.destroy();
      element.remove();
    }
  });
});
