// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import SmartCodeBlock from './SmartCodeBlock.vue';

const apps: App[] = [];

async function mount(props: { code: string; language: string; isStreaming: boolean }) {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(SmartCodeBlock, props) });
  app.use(createPinia());
  app.mount(host);
  apps.push(app);
  await nextTick();
  return host;
}
const runButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-label="运行"]');

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount());
  document.body.innerHTML = '';
});

describe('正文里的代码块运行', () => {
  it('HTML 写完后才能运行；在独立来源里执行，联网策略排在代码前面，可以切回代码', async () => {
    const props = reactive({ code: '<!DOCTYPE html><h1>两档定价</h1><script src="https://cdn.example.com/a.js"></script>', language: 'html', isStreaming: true });
    const host = await mount(props);
    expect(runButton(host)).toBeNull();
    props.isStreaming = false;
    await nextTick();
    expect(host.querySelector('iframe')).toBeNull();

    runButton(host)?.click();
    await nextTick();
    const frame = host.querySelector('iframe');
    // 多给一项权限（尤其 allow-same-origin）就能读到应用页面，所以逐字核对。
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
    const source = frame?.getAttribute('srcdoc') ?? '';
    // 外层只有策略，代码在里层；两层各自的策略都排在内容前面，里层才跳不到外部网站。
    const outer = new DOMParser().parseFromString(source, 'text/html');
    const inner = new DOMParser().parseFromString(outer.querySelector('iframe')?.getAttribute('srcdoc') ?? '', 'text/html');
    expect(outer.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(outer.querySelectorAll('script')).toHaveLength(0);
    expect(inner.querySelector('h1')?.textContent).toBe('两档定价');
    for (const layer of [outer, inner]) {
      expect(layer.compatMode).toBe('CSS1Compat');
      expect(layer.head.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain("default-src 'none'");
    }
    expect(host.textContent).toContain('不联网');

    host.querySelector<HTMLButtonElement>('button[aria-label="查看代码"]')?.click();
    await nextTick();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.textContent).toContain('两档定价');
  });

  it('需要解释器的语言不提供运行', async () => {
    const host = await mount({ code: 'print(1)', language: 'python', isStreaming: false });
    expect(runButton(host)).toBeNull();
  });
});
