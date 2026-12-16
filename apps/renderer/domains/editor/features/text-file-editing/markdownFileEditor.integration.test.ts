// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/vue-3';
import { createMarkdownFileEditor } from './functions/createMarkdownFileEditor';

let editor: Editor | undefined;
beforeEach(() => { setActivePinia(createPinia()); });
afterEach(() => { editor?.destroy(); vi.unstubAllGlobals(); });

describe('独立 Markdown 文件编辑', () => {
  it('渲染并编辑标题、列表、表格、任务、图片和正式 CodeBlock，保存保留语义与元数据', () => {
    const prefix = '\uFEFF---\r\nname: report\r\ndescription: |\r\n  多行描述\r\n---\r\n';
    const body = '# 周报\n\n**成果** 与 [来源](https://example.com)\n\n- 事项\n\n- [x] 完成\n\n| 项目 | 状态 |\n| --- | --- |\n| 研发 | 完成 |\n\n![流程](https://example.com/image.png)\n\n```typescript\nconst title = "周报";\n```\n';
    const content = prefix + body.replace(/\n/g, '\r\n');
    const onChange = vi.fn();
    const session = createMarkdownFileEditor({ content, label: 'SKILL.md', readonly: false, onChange });
    editor = session.editor;
    expect(editor.view.dom.querySelector('h1')?.textContent).toBe('周报');
    expect(editor.view.dom.querySelector('strong')?.textContent).toBe('成果');
    expect(editor.view.dom.querySelector('table')?.textContent).toContain('研发');
    expect(editor.view.dom.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(true);
    expect(editor.view.dom.querySelector('img')).toBeNull();
    expect(editor.view.dom.querySelector('[role=link]')?.textContent).toBe('流程');
    expect(editor.view.dom.querySelector('.hljs-keyword')?.textContent).toBe('const');
    expect(editor.state.doc.textContent).not.toContain('name: report');
    expect(session.readContent()).toBe(content);
    expect(onChange).not.toHaveBeenCalled();
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: '新增' }] });
    const saved = session.readContent();
    expect(saved.startsWith(prefix)).toBe(true);
    expect(saved).toMatch(/\| 研发\s+\| 完成\s+\|/);
    expect(saved).toContain('- [x] 完成');
    expect(saved).toContain('![流程](https://example.com/image.png)');
    expect(saved).toContain('```typescript\r\nconst title = "周报";\r\n```');
    expect(saved).toContain('新增');
    // v-model 回传不重建文档；撤销可以回到原文件的精确字节。
    session.replaceContent(saved);
    editor.commands.undo();
    expect(session.readContent()).toBe(content);
    expect(onChange).toHaveBeenLastCalledWith(content);
  });

  it('远程图片和徽章不挂载 img，复制粘贴保留两层地址，内嵌图片正常显示', () => {
    const badge = '[![状态](https://example.com/build.svg "构建")](https://example.com/ci)';
    const content = `${badge}\n\n![](//example.com/icon.png)\n\n![内嵌](data:image/png;base64,AAAA)`;
    const session = createMarkdownFileEditor({ content, label: 'notes.md', readonly: false, onChange: () => {} });
    editor = session.editor;
    const { view } = editor;
    expect(Array.from(view.dom.querySelectorAll('[role=link]'), link => link.textContent)).toEqual(['状态', '远程图片']);
    expect(Array.from(view.dom.querySelectorAll('img'), image => image.src)).toEqual(['data:image/png;base64,AAAA']);
    expect(session.readContent()).toBe(content);
    // jsdom 没有 ClipboardEvent，粘贴的 HTML 仍走 ProseMirror 自己的剪贴板解析。
    vi.stubGlobal('ClipboardEvent', Event);
    const original = editor.state.doc;
    original.forEach((node, pos) => {
      if (node.type.name !== 'image') return;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      const copy = view.serializeForClipboard(view.state.selection.content());
      expect(view.pasteHTML(copy.dom.innerHTML)).toBe(true);
      expect(view.state.doc.nodeAt(pos)?.eq(node)).toBe(true);
    });
    expect(editor.getMarkdown()).toContain(badge);
    expect(session.readContent()).toBe(content);
  });

  it('编辑相邻段落时保留原生 HTML 与注释，显示时过滤脚本', () => {
    const html = '<div>说明<script>unsafe()</script></div>';
    const comment = '<!-- 保留这个隐藏说明 -->';
    const session = createMarkdownFileEditor({ content: `${comment}\n\n${html}\n\n正文`, label: 'notes.md', readonly: false, onChange: () => {} });
    editor = session.editor;
    expect(editor.view.dom.querySelector('script')).toBeNull();
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: '新增' }] });
    expect(session.readContent()).toContain(comment);
    expect(session.readContent()).toContain(html);
  });

  it('只读文件不可输入；外部刷新替换内容不触发编辑事件', () => {
    const onChange = vi.fn();
    const session = createMarkdownFileEditor({
      content: '# 只读\n\n- [ ] 待办\n- [x] 已完成\n',
      label: 'SKILL.md',
      readonly: true,
      onChange,
    });
    editor = session.editor;
    expect(editor.view.dom.getAttribute('contenteditable')).toBe('false');
    const boxes = Array.from(editor.view.dom.querySelectorAll<HTMLInputElement>("ul[data-type='taskList'] input[type='checkbox']"));
    expect(boxes).toHaveLength(2);
    expect(boxes[0].checked).toBe(false);
    expect(boxes[1].checked).toBe(true);
    for (const box of boxes) {
      expect(box.disabled).toBe(false);
      expect(box.getAttribute('tabindex')).toBe('-1');
      expect(box.getAttribute('aria-readonly')).toBe('true');
    }
    boxes[0].click();
    expect(boxes[0].checked).toBe(false);
    expect(onChange).not.toHaveBeenCalled();

    session.replaceContent('# 外部更新\n');
    expect(editor.view.dom.querySelector('h1')?.textContent).toBe('外部更新');
    expect(session.readContent()).toBe('# 外部更新\n');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('代码围栏内 Enter 换行和 Tab 缩进，退出围栏后继续编辑正文', () => {
    const session = createMarkdownFileEditor({ content: '```typescript\nconst a = 1;\n```', label: 'notes.md', readonly: false, onChange: () => {} });
    editor = session.editor;
    editor.commands.setTextSelection(1);
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.state.doc.firstChild?.textContent).toBe('  \nconst a = 1;');
    expect(editor.state.doc.firstChild?.type.name).toBe('codeBlock');
    expect(editor.commands.exitCode()).toBe(true);
    expect(editor.state.doc.lastChild?.type.name).toBe('paragraph');
  });

  it('打开含混合图片、链接徽章与行内 HTML 图片的文件时保留原始字节，修改别处后不丢图片与链接', () => {
    const prefix = '---\nname: badge-skill\ndescription: 图片测试\n---\n';
    const body = [
      '# 指南 ![头图](https://example.com/head.png)',
      '',
      '状态：[![构建](https://example.com/build.svg)](https://example.com/ci) [![版本](https://example.com/ver.svg)](https://example.com/release)',
      '',
      '- ![列表图](https://example.com/item.png)',
      '- [x] [![任务徽章](https://example.com/task.svg)](https://example.com/task) 已完成',
      '',
      '| 徽章 | 说明 |',
      '| --- | --- |',
      '| [![表内徽章](https://example.com/t.svg)](https://example.com/t) | 正常 |',
      '',
      '<img src="https://example.com/standalone.png" width="200">',
      '',
      '说明 <img src="https://example.com/inline.png" alt="内联图"> 与 <a href="https://example.com/a"><img src="https://example.com/a.svg" alt="内联徽章"></a> 结束',
      '',
    ].join('\n');
    const content = prefix + body;
    const onChange = vi.fn();
    const session = createMarkdownFileEditor({ content, label: 'SKILL.md', readonly: false, onChange });
    editor = session.editor;

    // 不修改时逐字节保留原文件，不触发脏状态。
    expect(session.readContent()).toBe(content);
    expect(onChange).not.toHaveBeenCalled();

    // 在文末修改别处后保存，原有图片、链接徽章与独立/行内 HTML 图片均不丢失。
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'paragraph',
      content: [{ type: 'text', text: '补充说明' }],
    });
    const saved = session.readContent();
    expect(saved).toContain('# 指南');
    expect(saved).toContain('![头图](https://example.com/head.png)');
    expect(saved).toContain('[![构建](https://example.com/build.svg)](https://example.com/ci)');
    expect(saved).toContain('[![版本](https://example.com/ver.svg)](https://example.com/release)');
    expect(saved).toContain('- ![列表图](https://example.com/item.png)');
    expect(saved).toContain('- [x] [![任务徽章](https://example.com/task.svg)](https://example.com/task)');
    expect(saved).toContain('[![表内徽章](https://example.com/t.svg)](https://example.com/t)');
    expect(saved).toContain('<img src="https://example.com/standalone.png" width="200">');
    expect(saved).toContain('![内联图](https://example.com/inline.png)');
    expect(saved).toContain('[![内联徽章](https://example.com/a.svg)](https://example.com/a)');
    expect(saved).toContain('补充说明');

    // 撤销回初始态应恢复精确原始字节。
    session.replaceContent(saved);
    editor.commands.undo();
    expect(session.readContent()).toBe(content);
  });

  it('连续三次修改无关文字并保存时，列表代码块不丢失且缩进与行内 $$ 空格零漂移', () => {
    const F = '```';
    const prefix = '---\nname: list-code-skill\ndescription: 列表代码块无损验证\n---\n';
    const body = [
      '# 运维步骤',
      '',
      '说明段落：尾部标记 V0',
      '',
      '1. 编号步骤带代码块',
      `   ${F}sh`,
      '   git pull',
      '     two-space-indent',
      `   ${F}`,
      '   - 编号下圆点子项带代码块',
      `     ${F}sh`,
      '     pnpm test',
      `     ${F}`,
      '',
      '- 圆点项后接四格缩进代码块',
      `    ${F}json`,
      '    { "ok": true }',
      `    ${F}`,
      '',
      '正文与独立 `$$` 公式块及 `` `code` `` 示例。',
      '',
    ].join('\n');

    let current = prefix + body;
    for (let round = 1; round <= 3; round += 1) {
      const session = createMarkdownFileEditor({
        content: current,
        label: 'SKILL.md',
        readonly: false,
        onChange: () => {},
      });
      editor = session.editor;
      expect(session.readContent()).toBe(current);
      // 仅改首段无关字样，模拟用户反复打开编辑保存三次。
      const docText = editor.state.doc.textContent;
      expect(docText).toContain('git pull');
      expect(docText).toContain('pnpm test');
      expect(docText).toContain('{ "ok": true }');
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'paragraph',
        content: [{ type: 'text', text: `第${round}次修订` }],
      });
      const saved = session.readContent();
      expect(saved).toContain(`1. 编号步骤带代码块\n   ${F}sh\n   git pull\n     two-space-indent\n   ${F}`);
      expect(saved).toContain(`   - 编号下圆点子项带代码块\n     ${F}sh\n     pnpm test\n     ${F}`);
      expect(saved).toContain(`- 圆点项后接四格缩进代码块\n  ${F}json\n  { "ok": true }\n  ${F}`);
      expect(saved).toContain('正文与独立 `$$` 公式块及 `` `code` `` 示例。');
      editor.destroy();
      editor = undefined;
      current = saved;
    }
  });
});
