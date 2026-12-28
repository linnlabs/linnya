// @vitest-environment jsdom

import { createApp, defineComponent, h, nextTick, ref, type App, type PropType } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import emphasisCases from '../../../../../../../../packages/parser-wasm/fixtures/cjk-emphasis.json';
import ConversationMarkdownRenderer from './ConversationMarkdownRenderer';

// 公式与代码块组件换成只显示原文的替身：这里验证的是“哪些文字成了公式、哪些保持原文”，
// 不验证 KaTeX 排版本身。
const { mathStub, codeStub, resourceLinkStub, emptyStub } = vi.hoisted(() => {
  const nodeProp = { type: Object as PropType<{ content?: string, code?: string }>, required: true };
  return {
    mathStub: {
      name: 'MathStub',
      props: { node: nodeProp },
      render(this: { node: { content?: string } }) {
        return h('span', { 'data-math': '' }, this.node.content ?? '');
      },
    },
    codeStub: {
      name: 'CodeStub',
      props: { node: nodeProp },
      render(this: { node: { code?: string } }) {
        return h('pre', { 'data-code': '' }, this.node.code ?? '');
      },
    },
    resourceLinkStub: {
      name: 'ResourceLinkStub',
      props: { href: { type: String, required: true } },
      render(this: { href: string }) {
        return h('span', { 'data-resource-link': this.href });
      },
    },
    emptyStub: { name: 'EmptyStub', render: () => null },
  };
});

// 公式组件经 defineAsyncComponent 动态加载：Vue 会探测模块对象的字段，替身模块要声明成 ES 模块。
vi.mock('./ConversationMathInlineNode.vue', () => ({ __esModule: true, default: mathStub }));
vi.mock('./ConversationMathBlockNode.vue', () => ({ __esModule: true, default: mathStub }));
vi.mock('../markstream/ConversationCodeBlockNode.vue', () => ({ default: codeStub }));
vi.mock('../markstream/ConversationReferenceNode.vue', () => ({ default: emptyStub }));
vi.mock('../citation/ConversationCitationNode.vue', () => ({ default: emptyStub }));
vi.mock('../../../../features/resource-link/ui/ConversationResourceLinkNode.vue', () => ({ default: resourceLinkStub }));

/**
 * 对话正文的文字保真：用户在回答里看到的字，必须是模型写出的字减去正式的 Markdown 标记。
 * 这里走对话的真实渲染入口，覆盖曾经出过事的写法：中文加粗、带代码或跨行的链接、
 * 价格里的 `$`、泛型尖括号、中文标点前的网址，以及逐字流式时已显示的文字不能闪掉。
 */
describe('ConversationMarkdownRenderer text fidelity', () => {
  let app: App<Element> | null = null;
  let mountPoint: HTMLElement | null = null;

  afterEach(() => {
    app?.unmount();
    app = null;
    mountPoint?.remove();
    mountPoint = null;
    vi.useRealTimers();
  });

  function mountRenderer(initialContent: string, initiallyStreaming: boolean) {
    const content = ref(initialContent);
    const isStreaming = ref(initiallyStreaming);
    const Host = defineComponent({
      setup() {
        return () => h(ConversationMarkdownRenderer, { content: content.value, isStreaming: isStreaming.value });
      },
    });
    mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    app = createApp(Host);
    app.mount(mountPoint);
    return { content, isStreaming, root: mountPoint };
  }

  /** 公式组件是异步加载的，等它解析完再读 DOM。 */
  async function settle(): Promise<void> {
    await vi.dynamicImportSettled();
    await nextTick();
  }

  async function renderFinished(markdown: string): Promise<HTMLElement> {
    const { root } = mountRenderer(markdown, false);
    await settle();
    return root;
  }

  it.each([false, true])('晚到的链接定义能更新前文且保留无关段落，分批显示 %s', async (streamed) => {
    vi.useFakeTimers();
    const before = '查阅[实地记录][lake]。\n\n下周复核。\n\n';
    const after = before + '[lake]: https://example.org/field';
    const { content, isStreaming, root } = mountRenderer(streamed ? before : after, streamed);
    await settle();
    if (streamed) {
      vi.advanceTimersByTime(100);
      await settle();
      const stable = root.querySelectorAll('.md-paragraph')[1];
      expect(stable?.textContent).toBe('下周复核。');
      expect(root.querySelector('a.md-link')).toBeNull();
      content.value = after;
      await nextTick();
      vi.advanceTimersByTime(120);
      await settle();
      expect(root.querySelector('a.md-link')?.getAttribute('href')).toBe('https://example.org/field');
      expect(root.querySelectorAll('.md-paragraph')[1]).toBe(stable);
      isStreaming.value = false;
      await settle();
    }
    expect(root.textContent).toBe('查阅实地记录。下周复核。');
    expect(root.querySelector('a.md-link')?.getAttribute('href')).toBe('https://example.org/field');
  });

  // stream-markdown-parser 1.2.40 额外识别了这三处强调。仍按共用表断言，上游修正时由 fails 提醒移除对应记录。
  const upstreamDifferences = new Set(['**“好”**ok', '**“好”\ufe0e**ok', 'foo**🙂**bar']);
  for (const { markdown, text, ranges } of emphasisCases) {
    it(`强调范围 ${markdown}`, { fails: upstreamDifferences.has(markdown) }, async () => {
      const root = await renderFinished(markdown);
      expect(root.textContent).toBe(text);
      // 用 DOM Range 的文本长度定位，避免同字重复或强调内嵌链接、代码时误判。
      for (const [mark, selector] of Object.entries({ bold: 'strong', italic: 'em', strike: 's, del' })) {
        const actual = [...root.querySelectorAll(selector)].map(element => {
          const prefix = document.createRange();
          prefix.selectNodeContents(root);
          prefix.setEndBefore(element);
          const start = prefix.toString().length;
          return { mark, start, end: start + (element.textContent ?? '').length };
        });
        expect(actual).toEqual(ranges.filter(range => range.mark === mark));
      }
    });
  }

  it('shows CJK bold and strikethrough next to full-width punctuation without leftover markers', async () => {
    const root = await renderFinished('**注意：**请先备份；缺乏**多跳推理（A）**与**隐性发现（B）**的痛点；~~旧价：~~新价');

    expect([...root.querySelectorAll('strong')].map(el => el.textContent)).toEqual(['注意：', '多跳推理（A）', '隐性发现（B）']);
    expect(root.querySelector('s, del')?.textContent).toBe('旧价：');
    expect(root.textContent).toBe('注意：请先备份；缺乏多跳推理（A）与隐性发现（B）的痛点；旧价：新价');
  });

  it('keeps link text with code, bold or a line break and everything after the link', async () => {
    const root = await renderFinished([
      '配置见 [the `config.ts` file](https://e.com/c) 里的说明。',
      '[**粗** 文字](https://e.com/b) 后文，[跨',
      '行](https://e.com/m) 也在。',
    ].join('\n'));

    const links = [...root.querySelectorAll('a.md-link')];
    expect(links.map(link => link.getAttribute('href'))).toEqual(['https://e.com/c', 'https://e.com/b', 'https://e.com/m']);
    expect(links[0]?.querySelector('code')?.textContent).toBe('config.ts');
    expect(links[1]?.querySelector('strong')?.textContent).toBe('粗');
    expect(root.textContent?.replace(/\s/g, '')).toBe('配置见theconfig.tsfile里的说明。粗文字后文，跨行也在。');
  });

  it('keeps prices and shell variables as text while real formulas become math', async () => {
    const root = await renderFinished('价格 $5 到 $10 之间；用 $HOME 和 $PATH；`$B` 照常；设$x$为变量，$E=mc^2$ 成立。');

    expect([...root.querySelectorAll('[data-math]')].map(el => el.textContent)).toEqual(['x', 'E=mc^2']);
    expect(root.querySelector('code')?.textContent).toBe('$B');
    expect(root.textContent).toBe('价格 $5 到 $10 之间；用 $HOME 和 $PATH；$B 照常；设x为变量，E=mc^2 成立。');
  });

  it('recognizes \\( \\) inline formulas on a line that also has $$ formulas', async () => {
    const root = await renderFinished('公式 \\(a+b\\) 与 $$c$$ 成立');

    expect([...root.querySelectorAll('[data-math]')].map(el => el.textContent)).toEqual(['a+b', 'c']);
    expect(root.textContent).toBe('公式 a+b 与 c 成立');
  });

  it('shows every single line break as a line break', async () => {
    const root = await renderFinished([
      '段落第一行',
      '段落第二行',
      '',
      '- 列表项',
      '  续行',
      '',
      '> 引用第一行',
      '> 引用第二行',
      '',
      '链接 [跨',
      '行](https://e.com) 加粗 **跨',
      '行** 公式 $x$',
      '紧跟一行',
    ].join('\n'));

    const html = [...root.querySelectorAll('p, li')].map(el => el.innerHTML.replace(/<!--[\s\S]*?-->/g, ''));
    expect(html).toContain('段落第一行<br>段落第二行');
    expect(root.querySelector('li')?.textContent).toBe('列表项续行');
    expect(root.querySelector('li br')).not.toBeNull();
    expect(root.querySelector('blockquote')?.innerHTML).toContain('引用第一行<br>引用第二行');
    expect(root.querySelector('a')?.innerHTML).toBe('跨<br>行');
    expect(root.querySelector('strong')?.innerHTML).toBe('跨<br>行');
    expect(root.querySelector('[data-math]')?.nextElementSibling?.tagName).toBe('BR');
  });

  it('shows generic type brackets and comparisons as written', async () => {
    const root = await renderFinished('类型 Promise<string> 和 Array<number>，当 a<b 时。\n\n后面一段照常显示。');

    expect(root.textContent?.replace(/\s/g, '')).toBe('类型Promise<string>和Array<number>，当a<b时。后面一段照常显示。');
  });

  it('keeps punctuation exactly as the model wrote it', async () => {
    const written = `第(c)项，参数 a--b，He said "hi" and it's fine... +-5 (tm)`;
    expect((await renderFinished(written)).textContent).toContain(written);
  });

  it('ends a bare URL before Chinese punctuation', async () => {
    const root = await renderFinished('网址 https://e.com/a_b?c=1。后文，另见 https://e.com/x，完。');

    expect([...root.querySelectorAll('a.md-link')].map(link => link.getAttribute('href'))).toEqual([
      'https://e.com/a_b?c=1',
      'https://e.com/x',
    ]);
    expect(root.textContent).toBe('网址 https://e.com/a_b?c=1。后文，另见 https://e.com/x，完。');
  });

  it('keeps escaped pipes inside table cells and inline code', async () => {
    const root = await renderFinished('| 名称 | 说明 |\n| --- | --- |\n| a\\|b | `x\\|y` |\n| **粗** | 尾\\| |');

    expect([...root.querySelectorAll('th')].map(cell => cell.textContent)).toEqual(['名称', '说明']);
    expect([...root.querySelectorAll('td')].map(cell => cell.textContent)).toEqual(['a|b', 'x|y', '粗', '尾|']);
    expect(root.querySelector('td code')?.textContent).toBe('x|y');
  });

  it('never turns dangerous addresses or raw HTML into live elements', async () => {
    const root = await renderFinished([
      '- [脚本](javascript:alert(1))、[大写](JAVASCRIPT:alert(1))、[数据](data:text/html,x)、[vb](vbscript:x)',
      '- [文件](file:///opt/docs/b.md)、[工作区](workspace:/docs/a.md)',
      '- <img src="x" onerror="alert(1)"> 与 <span style="color:red" onclick="alert(1)">红字</span>',
      '- 前 <a href="JaVaScRiPt:alert(1)">内联 a 标签</a> 后，<a href="data:text/html,x">数据</a>',
      '',
      '<iframe src="https://example.com"></iframe>',
      '',
      '<script>alert(1)</script>',
    ].join('\n'));

    const hrefs = [...root.querySelectorAll('a')].map(anchor => anchor.getAttribute('href') ?? '');
    expect(hrefs.filter(href => /^\s*(javascript|vbscript|data):/i.test(href))).toEqual([]);
    expect(root.querySelectorAll('img, iframe, script, [style], [onclick], [onerror]')).toHaveLength(0);
    // 文件与工作区链接交给 resource-link owner 校验，不当成普通外链打开。
    expect([...root.querySelectorAll('[data-resource-link]')].map(el => el.getAttribute('data-resource-link'))).toEqual([
      'file:///opt/docs/b.md',
      'workspace:/docs/a.md',
    ]);
    expect(root.textContent).toContain('内联 a 标签');
  });

  it('never drops text that is already on screen while an answer streams in character by character', async () => {
    vi.useFakeTimers();
    const source = [
      // 链接文字里带代码或加粗时，上游在网址写完前会先显示原文语法，所以这里用普通链接文字。
      '配置见 [项目配置说明文件](https://e.com/c)，**注意：**请先备份。',
      '',
      '价格 $5 到 $10 之间，设$x$为变量，类型 Promise<string> 和 a<b，网址 https://e.com/a。后文',
    ].join('\n');
    const { content, isStreaming, root } = mountRenderer('', true);
    let shown = '';
    for (let length = 1; length <= source.length; length += 1) {
      content.value = source.slice(0, length);
      await nextTick();
      vi.advanceTimersByTime(50);
      await settle();
      // 打字过程中 `[`、`**` 这类标记会先按原文出现，认出语法后再收起，所以比较时去掉标记字符；
      // 去掉标记后，已经显示过的字只能往后追加，不能消失或改变。
      const visible = (root.textContent ?? '').replace(/[\s[\]()*`$]/g, '');
      expect(visible.startsWith(shown), `prefix=${JSON.stringify(content.value)} shown=${shown} visible=${visible}`).toBe(true);
      shown = visible;
    }

    isStreaming.value = false;
    await settle();
    expect(root.textContent?.replace(/\s/g, '')).toBe(
      '配置见项目配置说明文件，注意：请先备份。价格$5到$10之间，设x为变量，类型Promise<string>和a<b，网址https://e.com/a。后文',
    );
  });
});
