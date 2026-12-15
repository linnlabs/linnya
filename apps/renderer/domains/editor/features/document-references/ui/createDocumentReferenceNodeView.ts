import { createVNode, render, watch } from 'vue';
import { renderMiddleTruncateText } from '@linnya/renderer-ui';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import type { DocumentReferencePresentation } from '@app/schemas';
import { useLocalizationStore } from '@app/localization';
import { documentReferenceGenericLabel, documentReferenceLabel } from '@linnya/markdown-document-core/references';
import type { DocumentReferenceBlockState, DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import type { RegisterEditorFocusPortal } from '@/domains/editor/shared/focus';
import { createHoverPreviewSchedule } from '@shared/hover-preview';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { positionDocumentReferencePreview } from './positionDocumentReferencePreview';

export interface DocumentReferenceNodeViewAttrs {
  readonly documentId: string;
  readonly referenceId: string;
  /** 引用一节或一段时的目标根块；整篇引用为 null。 */
  readonly blockId: string | null;
}
export interface DocumentReferenceNodeViewOptions {
  readonly registerFocusPortal?: RegisterEditorFocusPortal;
  /** 引用所在的文档；点小节引用跳走后据此给出“回到来源”。内嵌编辑器没有，返回 null。 */
  readonly readSourceDocumentId: () => string | null;
}

/** DOM 仅展示与转发交互；身份和正文始终通过只读 port 解析。 */
export function createDocumentReferenceNodeView(
  { documentId, referenceId, blockId }: DocumentReferenceNodeViewAttrs,
  port: DocumentReferenceUiPort,
  { registerFocusPortal, readSourceDocumentId }: DocumentReferenceNodeViewOptions
) {
  const dom = document.createElement('span');
  dom.className = 'markdown-document-reference';
  dom.contentEditable = 'false';
  dom.tabIndex = 0;
  dom.setAttribute('role', 'link');
  dom.dataset.documentId = documentId;
  dom.dataset.referenceId = referenceId;
  if (blockId) dom.dataset.blockId = blockId;
  const icon = document.createElement('span');
  icon.className = 'markdown-document-reference-icon';
  icon.dataset.documentReferenceIcon = '';
  icon.setAttribute('aria-hidden', 'true');
  render(createVNode(DocumentIcon), icon);
  const label = document.createElement('span');
  label.className = 'markdown-document-reference-label';
  label.dataset.documentReferenceLabel = '';
  dom.append(icon, label);
  let iconType: string | null = null;
  let presentation: DocumentReferencePresentation | null = null;
  let block: DocumentReferenceBlockState | null = null;
  let destroyed = false;
  let refreshGeneration = 0;
  let popup: HTMLElement | null = null;
  // 浮层在准备阶段就挂进页面排首屏，但到露出时间且位置算好之前不可见（不可见的元素也不接收指针）。
  let revealed = false,
    positioned = false;
  let disposeDetail: (() => void) | undefined;
  let cancellation: AbortController | undefined;
  let releaseFocus: (() => void) | undefined;
  let stopPosition: (() => void) | undefined;
  function syncVisibility() {
    if (popup) popup.style.visibility = revealed && positioned ? 'visible' : 'hidden';
  }
  function close() {
    revealed = false;
    positioned = false;
    cancellation?.abort();
    cancellation = undefined;
    const release = releaseFocus,
      panel = popup,
      detail = disposeDetail,
      stop = stopPosition;
    releaseFocus = undefined;
    popup = null;
    disposeDetail = undefined;
    stopPosition = undefined;
    // 保存回调可以同步销毁NodeView；先交出资源，不能重入释放同一详情。
    stop?.();
    release?.();
    panel?.remove();
    detail?.();
  }
  // 标签文字取自 markdown-document-core，与只读预览、画布卡片同一份，不在编辑器词条里另写一套；
  // 还没查到目标时先显示通用的“文档”。按当前界面语言显示，切换语言时重画。
  // 引用一节时写成“文档 › 小节”；目标文档本身已删除或越界时只显示文档状态，块是否还在无从谈起。
  function paintLabel() {
    const locale = useLocalizationStore().currentLocale;
    const documentLabel = presentation ? documentReferenceLabel(presentation, locale) : documentReferenceGenericLabel(locale);
    const reachable = presentation?.status === 'available' || presentation?.status === 'plugin_unavailable';
    const blockLabel = !reachable || !block
      ? ''
      : block.status === 'missing'
        ? resolveCurrentEditorMessage('editor.documentReference.block.missing')
        : block.label;
    const text = blockLabel ? `${documentLabel} › ${blockLabel}` : documentLabel;
    // 段落引用与带段首摘录的标签属于句段摘要（且末尾可能已带“…”），走末尾省略以避免与中间截断叠加成两处省略号；
    // 整篇文档名、纯小节标题与缺失状态仍使用中间截断，保留结尾的版本号或小节名；读屏用完整的 aria-label。
    const useEndEllipsis =
      reachable &&
      block?.status === 'found' &&
      blockLabel.length > 0 &&
      (block.kind === 'block' || /…[）)]?$/u.test(blockLabel));
    if (useEndEllipsis) {
      label.textContent = text;
    } else {
      renderMiddleTruncateText(label, text);
    }
    dom.setAttribute('aria-label', text);
    if (reachable && block?.status === 'missing') dom.dataset.blockStatus = 'missing';
    else delete dom.dataset.blockStatus;
  }
  async function refresh() {
    const generation = ++refreshGeneration;
    const [result, blockState] = await Promise.all([
      port.resolve(documentId),
      blockId ? port.resolveBlock(documentId, blockId) : null,
    ]);
    if (destroyed || generation !== refreshGeneration) return null;
    presentation = result;
    block = blockState;
    paintLabel();
    dom.dataset.status = result.status;
    // 与文件树同一类型图标；目标失效后不再声称类型，回到通用文档图标。
    const nodeType = result.status === 'deleted' || result.status === 'outside_project' ? null : result.nodeType;
    if (nodeType !== iconType) {
      iconType = nodeType;
      if (nodeType) port.renderIcon(nodeType, icon);
      else render(createVNode(DocumentIcon), icon);
    }
    return result;
  }
  // 准备阶段：读目标、建浮层、挂共用预览。此时浮层不可见，露出时机由 hover 时序决定。
  async function prepare() {
    const active = new AbortController();
    cancellation = active;
    // 这里只借 refresh 更新标签；它被目标变化触发的另一次刷新顶替（返回 null）时浮层照常准备，
    // 否则正好在读目标的瞬间收到变更，这次悬停就什么也不显示。
    await refresh();
    if (destroyed || active.signal.aborted) return;
    const panel = document.createElement('section');
    panel.className = 'document-reference-preview';
    panel.setAttribute('aria-label', resolveCurrentEditorMessage('editor.documentReference.preview.label'));
    // 预览正文不是可编辑区；点击段落/空白也要把焦点落在所属浮层，不能退到body。
    panel.tabIndex = -1;
    panel.style.visibility = 'hidden';
    panel.addEventListener('mouseenter', hover.stay);
    panel.addEventListener('mouseleave', hover.leave);
    document.body.append(panel);
    popup = panel;
    stopPosition = positionDocumentReferencePreview({
      reference: dom,
      panel,
      report: port.report,
      positioned() {
        positioned = true;
        syncVisibility();
      },
    });
    releaseFocus = registerFocusPortal?.(panel);
    try {
      // 浮层只管理定位与编辑焦点；首屏、全文、恢复和打开由共用预览拥有。
      const dispose = await port.mountPreview(documentId, blockId, panel, active.signal, hover.ready);
      if (destroyed || popup !== panel || active.signal.aborted) {
        dispose();
        return;
      }
      disposeDetail = dispose;
    } catch (failure) {
      if (active.signal.aborted) return;
      // 内部原因只进日志；浮层里给用户一句可读的提示，不显示原始报错。
      port.report(failure);
      if (popup === panel) {
        const notice = document.createElement('p');
        notice.className = 'document-reference-preview-notice';
        notice.setAttribute('role', 'status');
        notice.textContent = resolveCurrentEditorMessage('editor.documentReference.preview.failed');
        panel.append(notice);
        hover.ready();
      }
    }
  }
  const hover = createHoverPreviewSchedule({
    prepare() {
      void prepare().catch(port.report);
    },
    reveal() {
      revealed = true;
      syncVisibility();
    },
    close,
  });
  dom.addEventListener('mouseenter', () => hover.enter());
  dom.addEventListener('mouseleave', hover.leave);
  const open = () => {
    void refresh()
      .then(info => {
        if (!info) return;
        if (info.status === 'plugin_unavailable') return hover.enter(true);
        return port.open(info, { blockId, sourceDocumentId: readSourceDocumentId() });
      })
      .catch(port.report);
  };
  dom.addEventListener('click', event => {
    event.preventDefault();
    open();
  });
  dom.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      open();
    }
  });
  // 目标被修改、改名、删除或类型插件停用时只刷新标签，不关闭正在看的浮层：
  // 共用预览自己订阅同一批变更，读到新内容后原地替换（已删除等状态也在原处显示）。
  const unsubscribe = port.subscribe(documentId, () => {
    void refresh().catch(port.report);
  });
  paintLabel();
  const stopLocaleWatch = watch(() => useLocalizationStore().currentLocale, paintLabel);
  void refresh().catch(port.report);
  return {
    dom,
    stopEvent: () => true,
    destroy() {
      destroyed = true;
      unsubscribe();
      stopLocaleWatch();
      hover.close();
      render(null, icon);
    },
  };
}
