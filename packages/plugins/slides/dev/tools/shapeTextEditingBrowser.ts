import { useSlidesManualSelectionStore } from '../../src/renderer/features/manualEditing/selection';
import { useSlidesDocumentRuntime } from '../../src/renderer/features/documentRuntime';
import { createElementClipboard, provideElementClipboard } from '../../src/renderer/features/elementClipboard';
import { createEditingCommands, provideEditingCommands } from '../../src/renderer/features/editingCommands';
import { preparePreviewFixture } from './preparedPreviewFixture';
import { projectIndependentTextWidth } from '../../src/shared/generatedLayoutConstraints';
import { isSlideRenderModel } from '../../src/shared/renderModel';
import { layoutTextNode, resolveTextLayoutContractFromNode } from '../../src/shared/textLayout';
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import VueKonva from 'vue-konva';
import Konva from 'konva';
import { patchWholeTextContent, editableTextString, type SlidesEditableTextContent, type SlidesAuthoringEditProjection, type SlidesManualEditCommand, type SlidesManualEditCommandResult } from '../../src/shared/authoringEditing';
import { useManualEditQueue, provideManualEditSubmission, useSlidesManualSubmissionStore } from '../../src/renderer/features/manualEditing/submission';
import { useSlidesEditingInteractionStore } from '../../src/renderer/features/editingInteraction';
import { useSlidesStore } from '../../src/renderer/features/documentRuntime';
import { useSlidesRenderStore } from '../../src/renderer/store/slidesRenderStore';
import { useSlidesUiStore } from '../../src/renderer/store/slidesUiStore';
import SlideStage from '../../src/renderer/ui/preview/SlideStage.vue';
import type { PresentationRenderModel, SlideRenderModel, ShapeRenderNode, TextRenderNode } from '../../src/renderer/types/render';
import '../../src/renderer/features/textEditing/ui/InlineTextEditor.css';
import '../../src/renderer/ui/preview/SlideStage.css';
import SlideEditingCommandBar from '../../src/renderer/features/editingCommands/ui/SlideEditingCommandBar.vue';
import '../../src/renderer/features/editingCommands/ui/SlideEditingCommandBar.css';

/** 完整生产 Stage + 输入/选择/提交队列。只替换 IPC 与文稿读取，不模拟交互或结算。 */
export function mountShapeTextEditingSmoke(withCommands = false, textWidthMode?: 'fixed' | 'auto' | 'flow', flowFrames?: unknown, withGradient = false) {
  let compiledFrames: SlideRenderModel[] | undefined;
  if (flowFrames !== undefined) {
    if (!Array.isArray(flowFrames) || !flowFrames.every(isSlideRenderModel)) throw new Error('Invalid compiled flow frames');
    compiledFrames = flowFrames;
  }
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:720px;height:420px';
  document.body.append(host);
  const commands: { command: SlidesManualEditCommand; resolve: (result: SlidesManualEditCommandResult) => void }[] = [];
  const initialSlide: SlideRenderModel = {
    slideId: 'shape-text', index: 0, layoutKey: 'freeform', background: { paint: { type: 'solid', color: '#FFFFFF' } },
    elements: [{
      id: 'badge', kind: 'shape', zIndex: 0, sourceSpan: { startLine: 3, endLine: 3 },
      box: { x: 0.5, y: 0.5, w: 2.5, h: 1, unit: 'in' },
      geometry: { type: 'preset', name: 'rect' }, fill: { type: 'solid', color: '#2563EB' },
      authoringRef: { slideKey: 'overview', editKey: 'badge', targetKind: 'shape' },
      authoringEdit: { capabilities: ['delete', 'translate', 'set_text_content', 'set_visual_size', 'set_fill_color'], fill: { kind: 'solid', color: '#2563EB' }, text: { kind: 'plain_text', content: 'Shape text' } },
      innerText: {
        id: 'badge-inner', kind: 'text', zIndex: 0,
        box: { x: 0.5, y: 0.5, w: 2.5, h: 1, unit: 'in' }, verticalAlign: 'middle',
        paragraphs: [{ align: 'center', runs: [{ text: 'Shape text', fontSize: 14, color: '#FFFFFF' }] }],
        layout: { contentHeightInches: 0.2, appliedFontScale: 1, appliedLineSpacingReduction: 0,
          advanceSource: 'harfbuzz', overflow: { horizontal: false, vertical: false, hiddenLineCount: 0 },
          lines: [{ paragraphIndex: 0, align: 'center', y: 0.4, height: 0.2, baseline: 0.15, width: 1,
            slices: [{ paragraphIndex: 0, runIndex: 0, text: 'Shape text', x: 1, textY: 0.4, width: 1 }] }],
        },
      },
    }],
  };

  const first = initialSlide.elements[0];
  if (first?.kind !== 'shape') throw new Error('Missing fixture Shape');
  const second: ShapeRenderNode = {
    ...first, id: 'second', box: { ...first.box, x: 3.5, w: 2 },
    authoringRef: { slideKey: 'overview', editKey: 'second', targetKind: 'shape' },
    authoringEdit: { capabilities: ['delete', 'translate', 'set_text_content', 'set_visual_size', 'set_fill_color'], fill: { kind: 'solid', color: '#2563EB' }, text: { kind: 'plain_text', content: 'Second shape' } },
    innerText: first.innerText ? { ...first.innerText, id: 'second-inner', box: { ...first.innerText.box, x: 3.5, w: 2 } } : undefined,
  };
  if (!first.innerText) throw new Error('Missing fixture text');
  const standalone: TextRenderNode = {
    ...first.innerText, id: 'standalone', box: { ...first.innerText.box, x: 0.5, y: 2, w: 2.5, h: 1 },
    authoringRef: { slideKey: 'overview', editKey: 'standalone', targetKind: 'text' },
    authoringEdit: { capabilities: ['delete', 'translate', 'set_text_content', 'set_text_style'], text: { kind: 'plain_text', content: 'Plain text', fontSizePt: 14, color: '#111827' } },
  };
  if (withGradient) {
    standalone.textEffects = { fill: { type: 'linear', angle: 0, stops: [
      { position: 0, color: '#111827' }, { position: 1, color: '#2563EB' },
    ] } };
  }
  const widthContent = 'Width preview wraps immediately while saving the text box.';
  if (textWidthMode && textWidthMode !== 'flow') {
    standalone.autoFitPolicy = 'resize-shape';
    standalone.wrap = 'word';
    standalone.layoutConstraintEvidence = {
      layoutNodeId: 'standalone', positionMode: 'absolute', clipSemantics: 'visible',
      declared: { leftInches: 0.5, topInches: 2, widthInches: 2.5, ...(textWidthMode === 'fixed' ? { heightInches: 1 } : { minHeightInches: 0.35 }) },
      finalBox: standalone.box, computedRatios: { widthToDeclared: 1 },
      parent: { nodeId: 'page', kind: 'slide', label: 'page', finalBox: { x: 0, y: 0, w: 6.5, h: 3.5, unit: 'in' }, zIndex: -1 },
      ...(textWidthMode === 'auto' ? { textHeightMeasurement: { source: 'heuristic', fontSizePt: 14, lineSpacingMultiple: 1 } } : {}),
    };
    const initialBox = projectIndependentTextWidth(standalone.layoutConstraintEvidence, 2.5, widthContent);
    if (!initialBox) throw new Error('Invalid width fixture');
    standalone.box = initialBox;
  }
  const slide = { ...initialSlide, elements: [first, second, standalone] };
  const pinia = createPinia();
  const slides = useSlidesStore(pinia);
  const render = useSlidesRenderStore(pinia);
  const manual = useSlidesManualSubmissionStore(pinia);
  const selection = useSlidesManualSelectionStore(pinia);
  const interaction = useSlidesEditingInteractionStore(pinia);
  const ui = useSlidesUiStore(pinia);
  const content = new Map<string, SlidesEditableTextContent>([['badge', 'Shape text'], ['second', 'Second shape'], ['standalone', 'Plain text']]);
  if (textWidthMode) content.set('standalone', widthContent);
  let savedRevision = 1;
  const before = new Set(Konva.stages);

  function buildState(version: number) {
    return { state: 'ready' as const, presentationId: 'interaction-fixture', versionId: `v${version}`,
      versionNumber: version, sourceHash: 'a'.repeat(64) };
  }
  function present(version: number) {
    const flowFrame = compiledFrames?.[version - 1];
    if (compiledFrames && !flowFrame) throw new Error('Missing compiled flow revision');
    const renderModel: PresentationRenderModel = {
      presentationId: 'interaction-fixture', title: 'Editing interaction', version, sourceKind: 'generated',
      slideSize: { width: 6.5, height: 3.5, unit: 'in' },
      capabilities: { hasSemanticRender: true, hasReferencePreview: false, hasHitTest: true, hasSelection: true, canEditSourceSelection: true },
      slides: flowFrame ? [flowFrame] : [{ ...slide, elements: slide.elements.map(node => {
        const text = node.kind === 'shape' ? node.innerText : node;
        if (!text || !node.authoringEdit) throw new Error('Invalid text fixture');
        const value = content.get(node.id) ?? '';
        const plain = editableTextString(value);
        const projectedText: TextRenderNode = { ...text,
          paragraphs: [{ align: 'center' as const, runs: [{ text: plain, fontSize: 14, color: node.kind === 'text' ? '#111827' : '#FFFFFF' }] }],
          layout: text.layout ? { ...text.layout,
            lines: text.layout.lines.map(line => ({ ...line,
              slices: line.slices.map(slice => ({ ...slice, text: plain })) })),
          } : undefined,
        };
        const authoringEdit: SlidesAuthoringEditProjection = typeof value === 'string'
          ? { ...node.authoringEdit, text: { ...node.authoringEdit.text, kind: 'plain_text', content: value } }
          : { capabilities: ['translate', 'delete', 'set_text_content', 'set_text_style'], text: { kind: 'rich_text', content: value, baseStyle: { fontSize: 14, color: '#111827' } } };
        if (Array.isArray(value)) {
          projectedText.paragraphs = [{ align: 'center', runs: value.map(run => ({ text: run.text,
            fontSize: run.style?.fontSize ?? 14, color: run.style?.color ?? '#111827' })) }];
          projectedText.layout = layoutTextNode({ paragraphs: projectedText.paragraphs, defaultFontFamily: 'Arial',
            contract: resolveTextLayoutContractFromNode(projectedText, { sourceKind: 'generated', profile: 'plain-textbox' }) },
          { getClusterAdvances: clusters => ({ advances: clusters.map(() => 0.08), source: 'heuristic' }) });
        }
        const finalized = preparePreviewFixture(projectedText, node.kind === 'shape' ? 'shape-inner-text' : 'plain-textbox');
        return node.kind === 'shape' ? { ...node, authoringEdit, innerText: finalized }
          : { ...node, ...finalized, authoringEdit };
      }) }],
    };
    slides.installSnapshot({ snapshotId: `fixture-${version}`, buildState: buildState(version), preview: null, renderModel }, 0);
  }
  slides.beginDocument('interaction-fixture');
  present(1);
  const app = createApp({ setup() {
    const submission = useManualEditQueue({
      readPresentedRevision: () => useSlidesDocumentRuntime().presentedRevision.value,
      readSnapshot: () => ({ documentId: slides.currentDeckId, presentationError: render.renderError?.detail ?? null, buildState: slides.documentBuildState, renderVersion: render.renderModel?.version ?? null }),
      createCommandId: () => crypto.randomUUID(), message: key => key,
      submit: command => new Promise(resolve => commands.push({ command, resolve })),
      // 测试驱动器显式调用 present 控制完整快照到达，刷新不伪造部分已加载状态。
      refreshDocument: async () => {},
    });
    provideManualEditSubmission(submission);
    provideElementClipboard(createElementClipboard(submission));
    provideEditingCommands(createEditingCommands(submission));
    manual.setHistory({ revisionId: 'v1', undoDepth: 0, redoDepth: 0 });
    ui.setZoom(1);
    return () => withCommands ? h('div', { style: 'display:flex;flex-direction:column;height:100%;' }, [h(SlideEditingCommandBar), h('div', { style: 'flex:1;min-height:0;position:relative;' }, [h(SlideStage)])]) : h(SlideStage);
  } });
  app.use(pinia); app.use(VueKonva); app.mount(host);

  function input(): HTMLTextAreaElement {
    const editor = host.querySelector('textarea');
    if (!editor) throw new Error('Stage did not open the inline editor');
    return editor;
  }
  function assertInput(value: string) {
    const rich = host.querySelector<HTMLElement>('.slides-rich-text-surface');
    if (rich) {
      const session = interaction.textSession;
      if (session.phase !== 'editing' || editableTextString(session.draft) !== value || document.activeElement !== rich) throw new Error('Rich input ownership/value mismatch');
      return;
    }
    const editor = input();
    if (editor.value !== value || editor.disabled || document.activeElement !== editor) {
      throw new Error(`Input ownership mismatch: ${JSON.stringify({ value: editor.value, expected: value, disabled: editor.disabled, focused: document.activeElement === editor })}`);
    }
  }
  // 属性菜单都移到了 body；关闭的菜单播退场时还留在 DOM 里（inert）。查菜单只认还能交互的那一个。
  function live<T extends Element = HTMLElement>(selector: string): T | null {
    return Array.from(document.querySelectorAll<T>(selector)).find(element => !element.closest('[inert]')) ?? null;
  }
  // 菜单与工具条一样以窗口为界（与 Markdown、画布一致），不再以 Slides 窗格为界。
  function insideWindow(rect: DOMRect): boolean {
    return rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
  }
  // 入场动效放在菜单表面（面板的祖先）上；这里等所有落在面板或其祖先上的动画结束。
  function panelAnimations(panel: Element): Animation[] {
    return document.getAnimations().filter(animation => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      return target instanceof Element && (target.contains(panel) || panel.contains(target));
    });
  }
  function arrangeMenu() {
    const trigger = host.querySelector<HTMLElement>('[data-property="arrange"] > button');
    const layer = document.getElementById(trigger?.getAttribute('aria-controls') ?? '');
    const menu = layer?.querySelector<HTMLElement>('[role="menu"]');
    if (!trigger || !layer || !menu) throw new Error('Arrange menu did not open');
    return { trigger, layer, menu };
  }
  return {
    async ready() { await nextTick(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); },
    point(which = 'badge', offsetX = 0, offsetY = 0) {
      if (which === 'gutter') {
        const bounds = host.getBoundingClientRect();
        return { x: Math.round(bounds.left + 12), y: Math.round(bounds.top + bounds.height / 2) };
      }
      // 使用真实画布坐标点击对象，工具条不参与画布 fit 或命中。
      const wrapper = host.querySelector('.stage-canvas-wrapper');
      if (!wrapper) throw new Error('Stage canvas missing');
      const box = wrapper.getBoundingClientRect();
      const point = { x: Math.round(box.x + box.width * ((which === 'second' ? 3.8 : 1.5) + offsetX) / 6.5), y: Math.round(box.y + box.height * ((which === 'standalone' ? 2.5 : 1) + offsetY) / 3.5) };
      // 点画布上的对象：这一点必须真的落在画布上，不能被工具条或打开的菜单盖住。
      const hit = document.elementFromPoint(point.x, point.y);
      if (!hit || !wrapper.contains(hit)) throw new Error(`Canvas point ${which} is occluded: ${JSON.stringify(point)} hit=${hit?.outerHTML.slice(0, 300)}`);
      return point;
    },
    controlPoint(selector: string) {
      const element = live(selector);
      if (!element || getComputedStyle(element).visibility === 'hidden') throw new Error(`Missing visible control: ${selector}`);
      const box = element.getBoundingClientRect();
      const point = { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      const hit = document.elementFromPoint(point.x, point.y);
      if (!hit || !element.contains(hit)) throw new Error(`Control is occluded: ${selector} ${JSON.stringify(point)} hit=${hit?.outerHTML.slice(0, 350)}`);
      return point;
    },
    textWidthSnapshot() {
      const stage = Konva.stages.find(candidate => !before.has(candidate));
      const group = stage?.getLayers()[1]?.find('Group').find(candidate => candidate instanceof Konva.Group
        && candidate.getChildren().filter((child): child is Konva.Text => child instanceof Konva.Text).map(child => child.text()).join('').startsWith('Width'));
      if (!(group instanceof Konva.Group)) throw new Error('Missing standalone text canvas');
      const text = group.getChildren().filter((child): child is Konva.Text => child instanceof Konva.Text);
      return { x: group.x() - group.offsetX(), y: group.y() - group.offsetY(), width: group.width(), height: group.height(),
        lines: new Set(text.map(line => line.y())).size,
        paint: text.map(line => ({ text: line.text(), x: line.x(), y: line.y(), width: line.width(), height: line.height() })),
        selection: stage?.getLayers()[2]?.find('Line').filter(node => node.isVisible()).map(node => node.attrs),
        following: textWidthMode === 'flow' ? stage?.getLayers()[1]?.find('Rect').map(node => node.getAbsolutePosition()) : undefined,
      };
    },
    textWidthPoint() {
      const node = render.renderModel?.slides[0]?.elements.find(candidate => candidate.id === 'standalone');
      const wrapper = host.querySelector('.stage-canvas-wrapper');
      if (!node || !wrapper) throw new Error('Missing width fixture');
      const box = wrapper.getBoundingClientRect();
      return { x: Math.round(box.x + box.width * (node.box.x + node.box.w / 2) / 6.5),
        y: Math.round(box.y + box.height * (node.box.y + node.box.h / 2) / 3.5) };
    },
    assertWidthCommands(sent: number, queued: number) {
      if (commands.length !== sent || manual.queue.length !== queued) throw new Error(`Wrong width commands: ${commands.length}/${manual.queue.length}, expected ${sent}/${queued}`);
    },
    assertToolbar(id: string, visible = true) {
      const toolbar = host.querySelector<HTMLElement>('.slides-element-property-toolbar');
      const showing = toolbar !== null && getComputedStyle(toolbar).visibility === 'visible';
      if (selection.selectedTarget?.elementId !== id || showing !== visible) throw new Error(`Toolbar owner/visibility mismatch: ${selection.selectedTarget?.elementId}/${showing}`);
      if (toolbar && showing) {
        const box = toolbar.getBoundingClientRect();
        const bounds = host.getBoundingClientRect();
        if (box.left < bounds.left || box.right > bounds.right || box.top < bounds.top || box.bottom > bounds.bottom) throw new Error('Toolbar escaped its pane');
      }
    },
    prepareNumberInput(selector: string) {
      const input = live(selector);
      if (!(input instanceof HTMLInputElement) || document.activeElement !== input) throw new Error('Number input did not receive native pointer focus');
      input.select();
    },
    assertFontSize(value: number) {
      const input = host.querySelector<HTMLInputElement>('.slides-element-property-toolbar__font input');
      const fontIntents = manual.queuedIntents.filter(intent => intent.operation.op === 'set_text_style' && intent.operation.target.editKey === 'standalone');
      const operation = fontIntents[fontIntents.length - 1]?.operation;
      if (!input || Number(input.value) !== value || !input.checkValidity()
        || operation?.op !== 'set_text_style' || operation.fontSizePt !== value) {
        throw new Error(`Font size input/queue mismatch: expected ${value}, got ${input?.value}/${JSON.stringify(fontIntents)}; focus=${document.activeElement?.outerHTML}`);
      }
    },
    async assertFontMenu(selected: number | null) {
      const menu = live('.slides-element-font-menu');
      const list = menu?.querySelector<HTMLElement>('[role="listbox"]');
      if (!menu || !list) throw new Error('Font size list did not open');
      await Promise.allSettled(list.getAnimations().map(animation => animation.finished));
      const selectedOption = list.querySelector('[aria-selected="true"]');
      if ((selectedOption?.textContent?.trim() ?? null) !== (selected === null ? null : String(selected))) throw new Error('Font size list has stale selection');
      if (!list.contains(document.activeElement)) throw new Error('Font list did not receive keyboard focus');
      if (!insideWindow(list.getBoundingClientRect())) throw new Error('Font list escaped the window');
    },
    fontOptionPoint(value: number) {
      const option = Array.from(document.querySelectorAll<HTMLElement>('.slides-element-font-menu [role="option"]'))
        .find(element => !element.closest('[inert]') && element.textContent?.trim() === String(value));
      if (!option) throw new Error(`Missing font size option ${value}`);
      option.scrollIntoView({ block: 'nearest' });
      const rect = option.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    },
    async arrangeParentPoint() {
      const { menu } = arrangeMenu();
      const row = menu.querySelector<HTMLElement>('[aria-haspopup="menu"]');
      if (!row) throw new Error('Arrange menu has no align-to-slide submenu');
      // 与真实指针一致：主菜单入场结束后才移到父项。
      await Promise.allSettled(panelAnimations(menu).map(animation => animation.finished));
      const box = row.getBoundingClientRect();
      return { x: Math.round(box.left + 24), y: Math.round(box.top + box.height / 2) };
    },
    async assertArrangeSubmenu() {
      // 子菜单以窗口为界：贴着父项、完整可见，不能被舞台的 contain/overflow 平移或裁切。
      const { trigger, layer, menu } = arrangeMenu();
      const row = menu.querySelector<HTMLElement>('[aria-haspopup="menu"]');
      const submenu = live('.select-submenu');
      if (!row || !submenu || getComputedStyle(submenu).visibility !== 'visible') throw new Error('Arrange submenu did not open');
      await Promise.allSettled(panelAnimations(submenu).map(animation => animation.finished));
      const t = trigger.getBoundingClientRect(), m = layer.getBoundingClientRect(), r = row.getBoundingClientRect(), s = submenu.getBoundingClientRect();
      // 工具条菜单离按钮 8px（放不下时翻到上方，同样 8px），起始边与按钮对齐。
      const gap = m.top >= t.bottom ? m.top - t.bottom : t.top - m.bottom;
      if (Math.abs(m.left - t.left) > 1 || Math.abs(gap - 8) > 1) throw new Error(`Arrange menu is not anchored to its trigger: ${JSON.stringify({ t, m })}`);
      if (s.top > r.top + 1 || s.bottom < r.bottom - 1 || (s.left < m.right && s.right > m.left)) throw new Error(`Arrange submenu is detached from its row: ${JSON.stringify({ r, s })}`);
      if (s.top < 0 || s.left < 0 || s.bottom > window.innerHeight || s.right > window.innerWidth) throw new Error('Arrange submenu was clipped by the window');
      if (submenu.querySelectorAll('[role="menuitem"]').length !== 6) throw new Error('Arrange submenu lost alignment actions');
    },
    assertFontFocus() {
      if (document.activeElement !== host.querySelector('[data-property="fontSize"]')) throw new Error('Font list did not return focus to its trigger');
    },
    assertPropertyIntents() {
      const first = commands[0]?.command.operation;
      if (commands.length !== 1 || first?.op !== 'set_fill_color' || first.target.editKey !== 'badge' || first.color !== '#16A34A') throw new Error('Unexpected initial fill command');
      const intents = manual.queuedIntents.map(intent => intent.operation);
      if (!intents.some(op => op.op === 'set_visual_size' && op.target.editKey === 'badge' && op.visualSize.width === 3)) throw new Error('Blur lost A size or sent it to B');
      if (intents.some(op => op.op === 'set_visual_size' && op.target.editKey === 'second')) throw new Error('A size was written to B');
      if (!intents.some(op => op.op === 'set_fill_color' && op.target.editKey === 'second' && op.color === '#DC2626')) throw new Error('B fill was blocked while saving A');
      if (!intents.some(op => op.op === 'set_text_style' && op.target.editKey === 'standalone' && op.fontSizePt === 24)
        || !intents.some(op => op.op === 'set_text_style' && op.target.editKey === 'standalone' && op.color === '#9333EA')) throw new Error('Text style edits were lost');
    },
    assertDeleted(id: string) {
      if (selection.selectedTarget || host.querySelector('.slides-element-property-toolbar')) throw new Error('Delete did not clear the selection toolbar');
      if (manual.queuedIntents.filter(intent => intent.operation.op === 'delete_target' && intent.operation.target.editKey === id).length !== 1) throw new Error('Delete action was blocked or duplicated');
    },
    assertPopupPlacement() {
      const toolbar = host.querySelector('.slides-element-property-toolbar')?.getBoundingClientRect();
      const panel = live('.slides-element-property-popover')?.getBoundingClientRect();
      if (!toolbar || !panel || !insideWindow(panel)
        || (panel.top < toolbar.bottom && panel.bottom > toolbar.top)) throw new Error('Property popup obscures its toolbar or escapes the window');
    },
    async assertCustomPlacement() {
      const panel = live('.slides-element-color__submenu');
      if (!panel) throw new Error('Missing custom submenu');
      await Promise.allSettled(panelAnimations(panel).map(animation => animation.finished));
      if (!insideWindow(panel.getBoundingClientRect())) throw new Error('Custom submenu escaped the window');
    },
    assertPanelMotion() {
      const panel = live('.slides-element-property-popover');
      if (!panel || !panelAnimations(panel).some(animation => animation.playState === 'running')) {
        throw new Error('Property panel opened without the shared dropdown animation');
      }
    },
    async settlePanelMotion() {
      const panel = live('.slides-element-property-popover');
      if (!panel) throw new Error('Missing animated property panel');
      // Vue 清理 CSS transition class 时可能取消 Animation 对象；验收真实终态，不把清理当作交互失败。
      await Promise.allSettled(panelAnimations(panel).map(animation => animation.finished));
      const faded: string[] = [];
      for (let node: HTMLElement | null = panel; node; node = node.parentElement) {
        if (getComputedStyle(node).opacity !== '1') faded.push(node.className);
      }
      if (!panel.isConnected || panel.closest('[inert]') || faded.length > 0) {
        throw new Error(`Dropdown did not settle: ${JSON.stringify({ connected: panel.isConnected, faded, html: panel.outerHTML.slice(0, 700), expanded: [...host.querySelectorAll('[aria-expanded=true]')].map(node => node.outerHTML.slice(0, 200)) })}`);
      }
    },
    async settleDismissal() {
      const panel = document.querySelector('.slides-element-property-popover');
      if (!panel) return;
      if (!panel.closest('[inert]')) throw new Error('Closing panel still interactive');
      await Promise.allSettled(panelAnimations(panel).map(animation => animation.finished));
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      if (panel.isConnected) throw new Error('Closed dropdown survived its exit animation');
    },
    assertPopupClosed() {
      if (host.querySelector('.slides-element-property-toolbar [aria-expanded="true"]')) throw new Error('Property trigger still expanded');
      // 退场中的旧菜单仍在 DOM 里，但必须已经不可交互。
      if (live('.linnya-toolbar-menu-button__layer, .slides-element-font-menu')) throw new Error('Closed property menu still accepts interaction');
    },
    assertGeometryUnchanged() {
      if (ui.zoomLevel !== 1 || host.querySelector('.slide-stage')?.getBoundingClientRect().height !== 420) throw new Error('Toolbar changed the viewport/zoom');
    },
    toolbarRect() {
      const toolbar = host.querySelector('.slides-element-property-toolbar');
      if (!toolbar) throw new Error('Missing toolbar');
      const rect = toolbar.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    },
    resizeHost(width: number) { host.style.width = `${width}px`; },
    setZoom(value: number) { ui.setZoom(value); },
    async assertEditing() {
      await nextTick(); assertInput('Shape text');
      const style = getComputedStyle(input());
      if (style.outlineStyle !== 'none' || style.borderTopWidth !== '0px' || style.boxShadow !== 'none') throw new Error('Duplicate editing border');
      const stage = Konva.stages.find(candidate => !before.has(candidate));
      if (stage?.getLayers()[1]?.find('Text').filter(node => node.isVisible()).length !== 2) throw new Error('Editing must hide only the active Shape text');
      if (!stage?.getLayers()[1]?.find('Rect').some(node => node.isVisible())) throw new Error('Shape disappeared while editing');
      if (stage.getLayers()[2]?.find('Line').filter(node => node.isVisible()).length !== 1) throw new Error('Expected one selection outline');
    },
    assertInput,
    setInput(value: string) {
      const editor = input(); editor.value = value; editor.dispatchEvent(new Event('input', { bubbles: true }));
    },
    async verifyIme() {
      const editor = input();
      editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      editor.value = '修改形状'; editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      if (commands.length) throw new Error('Submitted during IME composition');
      editor.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      await nextTick();
    },
    assertSelected(id: string) {
      if (selection.selectedTarget?.elementId !== id || host.querySelector('textarea')) throw new Error(`Outside selection blocked: ${selection.selectedTarget?.elementId}`);
      const previews = host.querySelectorAll('.slides-inline-text-editor--preview');
      if (!previews.length || [...previews].some(node => getComputedStyle(node).pointerEvents !== 'none')) throw new Error('Missing passive text preview');
    },
    assertSelectionCleared() {
      if (selection.selectedTarget || host.querySelector('.slides-element-property-toolbar')
        || host.querySelector('textarea, .slides-rich-text-surface')) {
        throw new Error('Stage gutter did not clear selection and finish inline editing');
      }
    },
    assertSelection(ids: readonly string[]) {
      const actual = selection.selectedTargets.map(target => target.elementId).sort();
      if (JSON.stringify(actual) !== JSON.stringify([...ids].sort())) throw new Error(`Selection mismatch ${JSON.stringify(actual)}`);
    },
    assertCanvasCommands(count: number, dx?: number) {
      if (commands.length !== count || manual.queue.length !== 0) throw new Error(`Unexpected canvas commands ${commands.length}/${manual.queue.length}`);
      if (dx === undefined) return;
      const operation = commands[commands.length - 1]?.command.operation;
      if (operation?.op !== 'batch' || operation.operations.length !== 2
        || operation.operations.some(op => op.op !== 'translate_by' || Math.abs(op.delta.dx - dx) > 1e-8 || op.delta.dy !== 0)) throw new Error('Keyboard repeats must become one exact group translation');
    },
    assertAiPrompt(open: boolean) {
      const prompt = document.querySelector('.source-selection-prompt');
      if ((prompt !== null) !== open) throw new Error(`AI prompt should be ${open ? 'open' : 'closed'}`);
    },
    assertCanvasFocused() {
      if (document.activeElement !== host.querySelector('.slide-stage')) throw new Error(`Canvas lost focus to ${document.activeElement?.tagName ?? 'nothing'}`);
    },
    assertAxisLockedTranslation(count: number) {
      const operation = commands[count - 1]?.command.operation;
      if (commands.length !== count || operation?.op !== 'translate_by' || operation.delta.dy !== 0 || operation.delta.dx <= 0) {
        throw new Error(`Shift drag must lock to one axis: ${JSON.stringify(operation)}`);
      }
    },
    assertEditingCommand(index: number, op: string) {
      if (commands.length !== index + 1 || commands[index]?.command.operation.op !== op) throw new Error(`Wrong editing command ${JSON.stringify(commands.map(item => item.command.operation))}`);
      if (op === 'insert_objects') {
        const insert = host.querySelector('[data-insert="text"]');
        if (!(insert instanceof HTMLButtonElement) || !insert.disabled) throw new Error('Insertion must wait for page-index settlement');
      }
    },
    assertSubmitted(count = 1) {
      if (commands.length !== count) throw new Error(`Expected ${count} commands, got ${commands.length}`);
      const operation = commands[0]?.command.operation;
      if (operation?.op !== 'set_text_content' || operation.targetKind !== 'shape' || operation.content !== '修改形状') throw new Error('Wrong Shape command');
    },
    resolve(index: number, success: boolean) {
      const item = commands[index];
      if (!item) throw new Error('Missing queued command');
      if (success) {
        const operation = item.command.operation;
        if (textWidthMode && textWidthMode !== 'flow') {
          for (const edit of operation.op === 'batch' ? operation.operations : [operation]) {
            const evidence = standalone.layoutConstraintEvidence;
            if (!evidence) throw new Error('Missing width fixture facts');
            if (edit.op === 'translate_by') {
              standalone.box = { ...standalone.box, x: standalone.box.x + edit.delta.dx, y: standalone.box.y + edit.delta.dy };
              standalone.layoutConstraintEvidence = { ...evidence, finalBox: standalone.box };
            } else if (edit.op === 'set_text_width') {
              const box = projectIndependentTextWidth(evidence, edit.width, widthContent);
              if (!box) throw new Error('Invalid committed width');
              standalone.box = box;
              standalone.layoutConstraintEvidence = { ...evidence, finalBox: box, declared: { ...evidence.declared, widthInches: edit.width } };
            }
          }
        }
        if (operation.op === 'set_text_content') content.set(operation.target.editKey, operation.content);
        if (operation.op === 'set_text_style') content.set(operation.target.editKey,
          patchWholeTextContent(content.get(operation.target.editKey) ?? '', operation));
        savedRevision += 1;
        item.resolve({ status: 'committed', commandId: item.command.commandId, documentId: item.command.documentId, revisionId: `v${savedRevision}`, revision: savedRevision, history: { revisionId: `v${savedRevision}`, undoDepth: savedRevision - 1, redoDepth: 0 } });
      } else item.resolve({ status: 'validation_failed', commandId: item.command.commandId, documentId: item.command.documentId, code: 'operation_invalid', message: 'Fixture compile failure' });
    },
    present() { present(savedRevision); },
    assertFailedDraft(value: string) {
      if (!interaction.textDrafts.some(draft => draft.content === value && draft.status === 'failed')) throw new Error('Failed draft was lost');
    },
    assertTextCommand(index: number, text: string) {
      const operation = commands[index]?.command.operation;
      if (operation?.op !== 'set_text_content' || operation.targetKind !== 'text' || operation.content !== text) throw new Error('Wrong standalone text command');
    },
    resizePoint() {
      const handle = host.querySelector<HTMLButtonElement>('[data-resize-handle="bottom-right"]');
      if (!handle) throw new Error('Stage resize handle missing');
      const box = handle.getBoundingClientRect();
      const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      const hit = document.elementFromPoint(point.x, point.y);
      if (!hit || !handle.contains(hit)) throw new Error(`Resize handle is occluded: ${JSON.stringify(point)} hit=${hit?.outerHTML.slice(0, 300)}`);
      return point;
    },
    assertPendingSize(width: number, height: number) {
      const preview = host.querySelector<HTMLElement>('.slides-inline-text-editor--preview');
      // 单行 14pt 文字，单倍行距按 PowerPoint 取字号的 1.2 倍；垂直居中时上留白是剩余高度的一半。
      const lineHeight = 14 * 1.2 / 72;
      if (!preview || Math.abs(parseFloat(preview.style.width) - width * 96) > 1
        || Math.abs(parseFloat(preview.style.height) - height * 96) > 1
        || Math.abs(parseFloat(preview.style.paddingTop) - (height - lineHeight) / 2 * 96) > 1) {
        throw new Error(`Pending text did not follow the live resize geometry and vertical alignment: ${JSON.stringify({ width: preview?.style.width, height: preview?.style.height, paddingTop: preview?.style.paddingTop })}`);
      }
    },
    richComposition(type: 'compositionstart' | 'compositionend') {
      const surface = host.querySelector<HTMLElement>('.slides-rich-text-surface');
      if (!surface) throw new Error('Missing rich text editor');
      surface.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
    },
    richSnapshot() {
      const session = interaction.textSession;
      return { phase: session.phase, draft: session.phase === 'editing' ? session.draft : null,
        commands: commands.map(item => item.command.operation), selected: selection.selectedTarget?.elementId,
        font: host.querySelector<HTMLInputElement>('.slides-element-property-toolbar__font input')?.value,
        hasColor: !!host.querySelector('[data-property="text"]'),
        hasDelete: !!host.querySelector('[data-property="delete"]'),
        focusedRich: document.activeElement?.classList.contains('slides-rich-text-surface') === true };
    },
    assertSettled() {
      if (interaction.textDrafts.length || manual.submission.phase !== 'idle') throw new Error('Formal Stage frame did not settle receipts');
    },
    dispose() { app.unmount(); host.remove(); },
  };
}
