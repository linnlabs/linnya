import assert from 'node:assert/strict';
import { customModelExpression } from '../functions/customModelExpression.mjs';
import { rendererStore } from '../functions/rendererStore.mjs';
import { checkSuggestionEntrance } from '../functions/suggestionEntrance.mjs';
import { openFixtureReport } from './fixtureDocument.mjs';

const COMPOSER = '.ai-assistant-tiptap-editor';
const EDITOR = `.ProseMirror[contenteditable="true"]:not(${COMPOSER})`;
const LAST_BLOCK = `${EDITOR} .root-block-outer:last-child .base-block`;

/**
 * 页面内等菜单出现并逐帧（rAF）采样，结果留在 globalThis，由下一条命令取回；必须在敲触发字符之前启动。
 * 记录启动后新挂到 body 上的整棵弹层里每个元素的透明度与位移，不只看菜单面板：
 * 多出来的一层动画通常在外壳上，而且可能在候选返回之前就已经开始。
 */
const startSampling = `(() => {
  const before = new Set(document.body.children);
  const layers = new Map();
  const shells = [];
  const box = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const listbox = () => [...document.querySelectorAll('[role="listbox"]')].find(element => element.checkVisibility({ visibilityProperty: true }));
  globalThis.__suggestionSampling = new Promise(resolve => {
    const started = performance.now();
    let shownAt = null;
    const frame = now => {
      const panel = listbox();
      if (panel && shownAt === null) shownAt = now;
      if (shownAt === null && now - started > 5000) { resolve(null); return; }
      for (const root of document.body.children) {
        if (before.has(root)) continue;
        for (const element of [root, ...root.querySelectorAll('*')]) {
          if (!(element instanceof HTMLElement)) continue;
          const style = getComputedStyle(element);
          const value = [style.opacity, style.transform, style.translate, style.scale].join(' ');
          if (!layers.has(element)) layers.set(element, []);
          layers.get(element).push(value);
        }
      }
      if (panel) {
        // 外壳是摆位置的那一层：从面板往上最外面一个脱离文档流的元素。
        let shell = panel;
        for (let node = panel; node && node !== document.body; node = node.parentElement) {
          if (['fixed', 'absolute'].includes(getComputedStyle(node).position)) shell = node;
        }
        shells.push(box(shell));
      }
      if (shownAt !== null && now - shownAt > 500) {
        const trigger = document.querySelector('.suggestion');
        resolve(panel && trigger ? {
          layers: [...layers].map(([element, values]) => ({ name: element.className.toString().trim() || element.tagName, values })),
          shells, trigger: box(trigger), panel: box(panel),
        } : null);
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return true;
})()`;

const menuState = input => `(() => {
  const menu = [...document.querySelectorAll('[role="listbox"]')].find(element => element.checkVisibility({ visibilityProperty: true }));
  const options = menu ? [...menu.querySelectorAll('[role="option"]')] : [];
  return {
    open: Boolean(menu),
    options: options.map(option => option.innerText.split('\\n')[0]),
    highlighted: options.findIndex(option => option.classList.contains('linnya-ui-is-keyboard-selected')),
    inInput: Boolean(document.activeElement?.closest(${JSON.stringify(input)})),
    focus: document.activeElement?.className ?? null,
    text: document.querySelector(${JSON.stringify(input)}).innerText.trim(),
  };
})()`;

/** 三处入口。query 用真实按键逐个敲：insertText 直接写进文档选区，发现不了焦点被菜单拿走。 */
const editorSurface = {
  input: EDITOR,
  // 每次都另起一个空段落：上一项的文字、引用或块类型不影响这一项。
  async prepare(run) {
    await run('click', '--selector', `${EDITOR} .root-block-outer:last-child .editor-block`);
    await run('press', 'End');
    await run('press', 'Enter');
    await run('wait', '--settle');
  },
  outside: ['--selector', `${EDITOR} .root-block-outer:first-child .content`],
};
const editorSurfaces = [
  {
    ...editorSurface, name: '编辑器 @ 文档引用', trigger: '@', query: ['S', 'L'], match: '演示稿.slides',
    picked: `document.querySelector('${EDITOR} .root-block-outer:last-child .markdown-document-reference')?.innerText.includes('演示稿') === true`,
  },
  {
    ...editorSurface, name: '编辑器斜杠菜单', trigger: '/', query: ['Q', 'U', 'O'], match: '引用块',
    picked: `Boolean(document.querySelector('${EDITOR} .root-block-outer:last-child .quote-block'))`,
  },
];
const conversationSurface = {
  name: '对话 @ 引用', input: COMPOSER, trigger: '@', query: ['S', 'L'], match: '演示稿.slides',
  async prepare(run) {
    await run('click', '--selector', COMPOSER);
    await run('press', 'Meta+A');
    await run('press', 'Backspace');
    await run('wait', '--settle');
  },
  // 对话区空白处。
  outside: ['--selector', '.conversation-chat-surface'],
  picked: `[...document.querySelectorAll('.ai-assistant-quote-preview__pill')].some(pill => pill.innerText.includes('演示稿'))`,
};

async function openMenu(run, { input, trigger, prepare }) {
  await prepare(run);
  await run('eval', startSampling);
  await run('type', trigger);
  const { value: sample } = await run('eval', 'globalThis.__suggestionSampling');
  assert.ok(sample, `敲 ${trigger} 后没有出现候选菜单`);
  return { sample, state: (await run('eval', menuState(input))).value };
}

async function checkSurface(run, evidence, surface) {
  const { name, input, trigger, query, match, outside, picked } = surface;
  const read = async () => (await run('eval', menuState(input))).value;
  const closed = () => run('wait', '--expr', `!(${menuState(input)}).open`);

  await evidence.check(`${name}：只有一层进场效果，贴着触发文字出现`, async () => {
    const { sample } = await openMenu(run, surface);
    evidence.json(`${name}-进场采样`, sample);
    await run('shot');
    assert.deepEqual(checkSuggestionEntrance(sample), []);
    await run('press', 'Escape');
  });
  await evidence.check(`${name}：焦点留在输入处，方向键移动高亮，接着敲字筛选，回车选中`, async () => {
    const { state } = await openMenu(run, surface);
    assert.ok(state.inInput, `菜单出现后焦点落到了 ${state.focus}`);
    assert.equal(state.highlighted, 0, '菜单出现时没有高亮第一项');
    await run('press', 'ArrowDown');
    assert.equal((await read()).highlighted, 1, '向下键没有移到第二项');
    await run('press', 'ArrowUp');
    assert.equal((await read()).highlighted, 0, '向上键没有回到第一项');
    for (const key of query) await run('press', key);
    await run('wait', '--expr', `(${menuState(input)}).options.join() === ${JSON.stringify(match)}`);
    await run('press', 'Enter');
    await closed();
    await run('wait', '--expr', picked);
    const after = await read();
    assert.ok(after.inInput, `选中后焦点落到了 ${after.focus}`);
    assert.ok(!after.text.includes(`${trigger}${query.join('').toLowerCase()}`), `触发文字没有清掉：${after.text}`);
  });
  await evidence.check(`${name}：Esc 关闭，文字和焦点留在原处，接着敲字不再弹出`, async () => {
    await openMenu(run, surface);
    await run('press', 'Escape');
    await closed();
    await run('press', query[0]);
    const after = await read();
    assert.ok(after.inInput, `关闭后焦点落到了 ${after.focus}`);
    assert.ok(after.text.endsWith(`${trigger}${query[0].toLowerCase()}`), `关闭后接着敲的字没有落在原处：${after.text}`);
    assert.equal(after.open, false, '关闭后接着敲字又弹出了菜单');
  });
  await evidence.check(`${name}：点别处关闭`, async () => {
    await openMenu(run, surface);
    await run('click', ...outside);
    await closed();
  });
}

/** 判定本身也要验：在外壳上叠一层淡入，必须判失败；否则“只有一层”通过说明不了什么。 */
async function checkSecondLayerIsCaught(run, evidence, surface) {
  await evidence.check(`${surface.name}：外壳叠加第二层淡入时判为失败`, async () => {
    await run('eval', `(() => {
      const style = document.createElement('style');
      style.id = 'probe-second-entrance';
      style.textContent = '@keyframes probe-second-entrance { from { opacity: 0 } } body > :has([role="listbox"]):not(#app) { animation: probe-second-entrance 180ms }';
      document.head.append(style);
      return true;
    })()`);
    try {
      const { sample } = await openMenu(run, surface);
      const violations = checkSuggestionEntrance(sample);
      assert.ok(violations.some(violation => violation.includes('实际 2 层')), `没有认出叠加的第二层：${JSON.stringify(violations)}`);
    } finally {
      await run('eval', `document.getElementById('probe-second-entrance').remove()`);
      await run('press', 'Escape');
    }
  });
}

/** 随输入弹出的建议菜单：编辑器 @、斜杠菜单和对话 @ 的进场、键盘、焦点、关闭与锚点。 */
export async function suggestionMenuScenario({ run }, evidence) {
  const fixture = await run('fixture', 'project-overview');
  // 没有模型时输入框被“添加模型”盖住。端口 1 没有服务，场景也不发送消息。
  await run('eval', customModelExpression({
    api_format: 'openai_compatible', provider_name: 'Synthetic', base_url: 'http://127.0.0.1:1/v1', api_key: 'fixture-key',
    endpoint_model_id: 'synthetic', display_name: 'Synthetic', context_window_tokens: 64000, max_output_tokens: 2048,
    supports_image_input: false,
  }));
  await run('reload');
  await run('eval', `${rendererStore('localization')}.setCurrentLocale('zh-CN')`);

  // 先验对话：项目还没有打开文档时对话在主区，输入框可见。
  await run('open', fixture.projectId);
  await run('wait', '--selector', COMPOSER, '--state', 'visible');
  await run('wait', '--settle');
  await checkSurface(run, evidence, conversationSurface);
  await checkSecondLayerIsCaught(run, evidence, conversationSurface);

  await openFixtureReport(run, fixture);
  await run('wait', '--selector', LAST_BLOCK, '--state', 'visible');
  await run('wait', '--settle');
  for (const surface of editorSurfaces) {
    await checkSurface(run, evidence, surface);
    await checkSecondLayerIsCaught(run, evidence, surface);
  }
}
