// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { CustomSelect, MiddleTruncateText, renderMiddleTruncateText, splitMiddleTruncateText } from '../src';

const mounted: { app: App; host: HTMLElement }[] = [];

function mount(render: () => ReturnType<typeof h>): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render });
  app.mount(host);
  mounted.push({ app, host });
  return host;
}

afterEach(() => {
  for (const { app, host } of mounted.splice(0)) {
    app.unmount();
    host.remove();
  }
});

describe('splitMiddleTruncateText', () => {
  it('同一批文件只在末尾不同：尾段保留版本号与扩展名，两段拼回原文', () => {
    const names = ['Q4-board-deck-final-v3.pdf', 'Q4-board-deck-final-v4.pdf', 'Q4-board-deck-final-v4-notes.pdf'];
    const tails = names.map(name => splitMiddleTruncateText(name).tail);
    expect(tails).toEqual(['final-v3.pdf', 'final-v4.pdf', 'v4-notes.pdf']);
    for (const name of names) {
      const { head, tail } = splitMiddleTruncateText(name);
      expect(head + tail).toBe(name);
    }
  });

  it('汉字按两个半角宽计，没有扩展名的文档名也保留结尾', () => {
    expect(splitMiddleTruncateText('2026年第四季度董事会汇报材料（终版）')).toEqual({
      head: '2026年第四季度董事会汇报材料',
      tail: '（终版）',
    });
  });

  it('主体整个放得进尾段时不拆主体，长度不够的名字照常显示', () => {
    expect(splitMiddleTruncateText('notes.md')).toEqual({ head: 'notes', tail: '.md' });
    expect(splitMiddleTruncateText('周报')).toEqual({ head: '周报', tail: '' });
    // 以点开头的整串是名字本身，不当扩展名整段保留。
    expect(splitMiddleTruncateText('.env')).toEqual({ head: '.env', tail: '' });
  });

  it('中文里的点号和版本号不当扩展名', () => {
    expect(splitMiddleTruncateText('市场调研报告.终版草稿').tail).toBe('终版草稿');
    expect(splitMiddleTruncateText('Linnya release notes v1.2').tail).toBe('tes v1.2');
  });

  it('切口不落在组合表情或带附加符的字中间', () => {
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
    const { head, tail } = splitMiddleTruncateText(`Family album ${family}${family}`);
    expect(head + tail).toBe(`Family album ${family}${family}`);
    expect(tail.startsWith('‍')).toBe(false);
    expect(head.endsWith('‍')).toBe(false);
  });
});

describe('MiddleTruncateText / renderMiddleTruncateText', () => {
  it('组件与 DOM 构建函数产出同一结构：只有一个完整原文文字节点，两段放在属性上', () => {
    const host = mount(() => h('div', [h(MiddleTruncateText, { text: 'Q4-board-deck-final-v3.pdf' })]));
    const target = document.createElement('span');
    renderMiddleTruncateText(target, 'Q4-board-deck-final-v3.pdf');
    const fromVue = host.querySelector('.linnya-ui-middle-truncate');
    expect(target.innerHTML).toBe(fromVue?.outerHTML);
    // 文字只在一个节点里：复制、读屏、按文字查找拿到的都是完整名称，中间不会被拆开。
    expect(fromVue?.childNodes).toHaveLength(1);
    expect(fromVue?.textContent).toBe('Q4-board-deck-final-v3.pdf');
    expect(fromVue?.getAttribute('data-head')).toBe('Q4-board-deck-');
    expect(fromVue?.getAttribute('data-tail')).toBe('final-v3.pdf');
  });

  it('文字更新时两段跟着重新拆分', async () => {
    const text = ref('周报');
    const host = mount(() => h(MiddleTruncateText, { text: text.value }));
    expect(host.querySelector('.linnya-ui-middle-truncate')?.getAttribute('data-tail')).toBe('');
    text.value = '2026年第四季度董事会汇报材料（终版）';
    await nextTick();
    const root = host.querySelector('.linnya-ui-middle-truncate');
    expect(root?.getAttribute('data-tail')).toBe('（终版）');
    expect(root?.textContent).toBe('2026年第四季度董事会汇报材料（终版）');
  });
});

describe('CustomSelect middle-ellipsis', () => {
  it('选项标签按中间截断渲染，完整文字不变', () => {
    const host = mount(() => h(CustomSelect, {
      modelValue: null,
      options: [{ value: 'a', text: 'Q4-board-deck-final-v3.pdf' }],
      manualMode: true,
      optionLabelOverflow: 'middle-ellipsis',
    }));
    const label = host.querySelector('.linnya-ui-select-menu-option-label-text');
    expect(label?.querySelector('.linnya-ui-middle-truncate')?.getAttribute('data-tail')).toBe('final-v3.pdf');
    expect(label?.textContent?.trim()).toBe('Q4-board-deck-final-v3.pdf');
  });
});
