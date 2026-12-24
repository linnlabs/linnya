import assert from 'node:assert/strict';
import { customModelExpression } from '../functions/customModelExpression.mjs';
import { rendererStore } from '../functions/rendererStore.mjs';
import { checkSuggestionEntrance } from '../functions/suggestionEntrance.mjs';
import { openFixtureReport } from './fixtureDocument.mjs';

const COMPOSER = '.ai-assistant-tiptap-editor';
const EDITOR = `.ProseMirror[contenteditable="true"]:not(${COMPOSER})`;
const POPUP = '.editor-suggestion-popup, .conversation-reference-suggestion';
/** 侧栏空白处：在编辑器和输入框以外，点它不会改动编辑器选区。 */
const SIDEBAR_BLANK = ['--at', '130,700'];
/** 三处候选都不会匹配的字母，用来看“没有匹配”。 */
const NO_MATCH_KEYS = ['Z', 'X', 'Q'];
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

/** 接着敲字期间逐帧记录候选数量、菜单高度和透明度；与进场采样一样在动作之前启动。 */
const startTypingSampling = `(() => {
  const frames = [];
  globalThis.__suggestionTyping = new Promise(resolve => {
    const started = performance.now();
    const frame = now => {
      const popup = document.querySelector('${POPUP}');
      const menu = popup?.querySelector('[role="listbox"]');
      frames.push({
        options: menu ? menu.querySelectorAll('[role="option"]').length : 0,
        height: popup ? Math.round(popup.getBoundingClientRect().height) : 0,
        opacity: menu ? Number(getComputedStyle(menu).opacity) : 0,
      });
      if (now - started > 1500) resolve(frames);
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return true;
})()`;

const menuState = input => `(() => {
  const popup = document.querySelector('${POPUP}');
  const shown = Boolean(popup?.checkVisibility({ visibilityProperty: true }));
  const options = shown ? [...popup.querySelectorAll('[role="option"]')] : [];
  return {
    open: shown,
    hint: shown && !options.length ? popup.innerText.trim() : null,
    options: options.map(option => option.innerText.split('\\n')[0]),
    highlighted: options.findIndex(option => option.classList.contains('linnya-ui-is-keyboard-selected')),
    hovered: options.findIndex(option => option.matches(':hover')),
    // 画了底色的行：高亮和悬停用同一种底色，多于一行就看不出回车会选哪一行。
    tinted: options.flatMap((option, index) => (getComputedStyle(option).backgroundColor === 'rgba(0, 0, 0, 0)' ? [] : [index])),
    inInput: Boolean(document.activeElement?.closest(${JSON.stringify(input)})),
    focus: document.activeElement?.className ?? null,
    text: document.querySelector(${JSON.stringify(input)}).innerText.trim(),
  };
})()`;

/**
 * 三处入口。query 用真实按键逐个敲：insertText 直接写进文档选区，发现不了焦点被菜单拿走；它的每个前缀都有匹配。
 * outside 是点了应当关闭的几个地方。
 */
const editorSurface = {
  input: EDITOR,
  // 每次都另起一个空段落：上一项的文字、引用或块类型不影响这一项。
  async prepare(run) {
    await run('click', '--selector', `${EDITOR} .root-block-outer:last-child .editor-block`);
    await run('press', 'End');
    await run('press', 'Enter');
    await run('wait', '--settle');
  },
  outside: [
    ['正文别的段落', '--selector', `${EDITOR} .root-block-outer:first-child .content`],
    ['侧栏空白处', ...SIDEBAR_BLANK],
  ],
  blocks: `document.querySelectorAll('${EDITOR} .root-block-outer').length`,
};
const editorSurfaces = [
  {
    ...editorSurface, name: '编辑器 @ 文档引用', trigger: '@', query: ['S', 'L'], match: '演示稿.slides',
    picked: `document.querySelector('${EDITOR} .root-block-outer:last-child .markdown-document-reference')?.innerText.includes('演示稿') === true`,
    pickedFirst: label => `document.querySelector('${EDITOR} .root-block-outer:last-child .markdown-document-reference')?.innerText.includes(${JSON.stringify(label)}) === true`,
  },
  {
    ...editorSurface, name: '编辑器斜杠菜单', trigger: '/', query: ['Y', 'Y', 'K'], match: '引用块',
    picked: `Boolean(document.querySelector('${EDITOR} .root-block-outer:last-child .quote-block'))`,
    // 斜杠菜单第一项是一级标题。
    pickedFirst: () => `document.querySelector('${EDITOR} .root-block-outer:last-child').dataset.headingLevel === '1'`,
  },
];
const conversationSurface = {
  name: '对话 @ 引用', input: COMPOSER, trigger: '@', query: ['S', 'L'], match: '演示稿.slides',
  // 每次先清掉上一项留下的引用：否则“选中后出现引用”会被旧的引用顶替，判定落空。
  async prepare(run) {
    await run('eval', `document.querySelector('.ai-assistant-quote-preview__clear-button')?.click()`);
    await run('click', '--selector', COMPOSER);
    await run('press', 'Meta+A');
    await run('press', 'Backspace');
    await run('wait', '--settle');
  },
  outside: [['对话区空白处', '--selector', '.conversation-chat-surface']],
  picked: `[...document.querySelectorAll('.ai-assistant-quote-preview__pill')].some(pill => pill.innerText.includes('演示稿'))`,
  pickedFirst: label => `[...document.querySelectorAll('.ai-assistant-quote-preview__pill')].some(pill => pill.innerText.includes(${JSON.stringify(label)}))`,
};

async function openMenu(run, { input, trigger, prepare }) {
  await prepare(run);
  await run('eval', startSampling);
  await run('type', trigger);
  const { value: sample } = await run('eval', 'globalThis.__suggestionSampling');
  assert.ok(sample, `敲 ${trigger} 后没有出现候选菜单`);
  return { sample, state: (await run('eval', menuState(input))).value };
}

/**
 * 把鼠标停在菜单将要出现的位置再打开：先开一次记下第 index 项在哪，关掉、清掉触发文字，把鼠标移过去，在原处重新触发。
 * 浏览器会给不动的指针补发 mouseenter，回车选哪一项不能被它改掉。返回停着的坐标。
 */
async function openMenuUnderRestingPointer(run, surface, index) {
  await openMenu(run, surface);
  const { value: point } = await run('eval', `(() => {
    const rect = document.querySelectorAll('${POPUP}')[0].querySelectorAll('[role="option"]')[${index}].getBoundingClientRect();
    return [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)];
  })()`);
  await run('press', 'Escape');
  for (let typed = surface.trigger.length; typed > 0; typed -= 1) await run('press', 'Backspace');
  await run('hover', '--at', point.join(','));
  await run('type', surface.trigger);
  await run('wait', '--expr', `(${menuState(surface.input)}).hovered === ${index}`);
  await run('wait', '--settle');
  return point;
}

async function checkRestingPointer(run, evidence, surface) {
  const { name, input, pickedFirst } = surface;
  const read = async () => (await run('eval', menuState(input))).value;
  await evidence.check(`${name}：开在停着的鼠标下面时仍高亮第一项，方向键不受它影响，回车选中第一项`, async () => {
    const point = await openMenuUnderRestingPointer(run, surface, 1);
    const opened = await read();
    await run('shot');
    assert.equal(opened.highlighted, 0, '高亮跑到了停着的鼠标下面');
    assert.deepEqual(opened.tinted, [0], '除了高亮的一行，还有别的行画了底色');

    // 一直按到最后一项：列表长时会滚动，停着的鼠标下面不断换行。
    const last = opened.options.length - 1;
    for (let index = 0; index < last; index += 1) await run('press', 'ArrowDown');
    await run('wait', '--settle');
    const scrolled = await read();
    evidence.json(`${name}-停着的鼠标`, { point, opened, scrolled });
    assert.equal(scrolled.highlighted, last, '方向键移动后高亮被停着的鼠标带走');
    assert.deepEqual(scrolled.tinted, [last], '滚动后除了高亮的一行，还有别的行画了底色');

    await run('hover', '--at', `${point[0] + 2},${point[1]}`);
    const moved = await read();
    assert.ok(moved.hovered >= 0 && moved.highlighted === moved.hovered, '鼠标真的移动后高亮没有立刻跟上');
    await run('press', 'Escape');

    await openMenuUnderRestingPointer(run, surface, 1);
    await run('press', 'Enter');
    await run('wait', '--expr', pickedFirst(opened.options[0]));
  });
}

async function checkSurface(run, evidence, surface) {
  const { name, input, trigger, query, match, outside, picked, blocks } = surface;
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
  await checkRestingPointer(run, evidence, surface);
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
  await evidence.check(`${name}：连续敲字时菜单不塌缩，也不重播进场`, async () => {
    await openMenu(run, surface);
    await run('eval', startTypingSampling);
    for (const key of query) await run('press', key);
    const { value: frames } = await run('eval', 'globalThis.__suggestionTyping');
    evidence.json(`${name}-连续敲字采样`, frames);
    const final = frames.at(-1);
    assert.equal(final.options, 1, `敲完后应只剩 ${match}`);
    assert.ok(frames[0].options > 1, '采样开始时菜单还没有显示全部候选');
    assert.equal(frames.filter(frame => frame.options === 0).length, 0, '敲字途中候选被清空过');
    assert.ok(Math.min(...frames.map(frame => frame.height)) >= final.height - 1, '敲字途中菜单比最终结果还矮');
    assert.ok(frames.every(frame => frame.opacity === 1), '敲字途中重播了进场');
    await run('press', 'Escape');
  });
  await evidence.check(`${name}：没有匹配时给出提示${blocks ? '，回车照常换行' : ''}`, async () => {
    await openMenu(run, surface);
    for (const key of NO_MATCH_KEYS) await run('press', key);
    await run('wait', '--expr', `(${menuState(input)}).options.length === 0`);
    await run('wait', '--settle');
    const state = await read();
    await run('shot');
    assert.match(state.hint ?? '', /没有匹配/, '没有匹配时没有提示文字');
    // 对话里回车会把消息发出去，由对话候选的集成用例检查。
    if (blocks) {
      const before = (await run('eval', blocks)).value;
      await run('press', 'Enter');
      await closed();
      assert.equal((await run('eval', blocks)).value, before + 1, '回车没有换行');
      assert.ok((await read()).text.includes(`${trigger}${NO_MATCH_KEYS.join('').toLowerCase()}`), '敲下的文字没有保留');
    } else {
      await run('press', 'Escape');
    }
  });
  for (const [place, ...target] of outside) {
    await evidence.check(`${name}：点${place}关闭`, async () => {
      await openMenu(run, surface);
      await run('click', ...target);
      await closed();
    });
  }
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

/** 文献引用的菜单只有一项，继续输入就退出，没有筛选和“没有匹配”；验它与斜杠菜单共用的进场和关闭。 */
async function checkCitationTrigger(run, evidence, trigger) {
  const surface = { ...editorSurface, trigger };
  const closed = () => run('wait', '--expr', `!(${menuState(EDITOR)}).open`);
  await evidence.check(`文献引用 ${trigger}：只有一层进场效果，继续输入、点编辑器以外都会关闭`, async () => {
    const { sample, state } = await openMenu(run, surface);
    assert.deepEqual(checkSuggestionEntrance(sample), []);
    assert.equal(state.options.length, 1);
    await run('press', 'X');
    await closed();
    await openMenu(run, surface);
    await run('click', ...SIDEBAR_BLANK);
    await closed();
  });
  await evidence.check(`文献引用 ${trigger}：开在停着的鼠标下面时高亮这一项，回车打开引用面板`, async () => {
    await openMenuUnderRestingPointer(run, surface, 0);
    assert.equal((await run('eval', menuState(EDITOR))).value.highlighted, 0);
    await run('press', 'Enter');
    await run('wait', '--selector', '.citation-panel', '--state', 'visible');
    await run('press', 'Escape');
    await run('wait', '--selector', '.citation-panel', '--state', 'hidden');
  });
}

/** 随输入弹出的建议菜单：编辑器 @、斜杠菜单和对话 @ 的进场、键盘、焦点、关闭与锚点。 */
export async function suggestionMenuScenario({ run }, evidence) {
  const fixture = await run('fixture', 'project-overview');
  // 没有模型时输入框被“配置你的模型”盖住。端口 1 没有服务，场景也不发送消息。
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
  for (const trigger of ['[@', '[^', '\\cite']) await checkCitationTrigger(run, evidence, trigger);
}
