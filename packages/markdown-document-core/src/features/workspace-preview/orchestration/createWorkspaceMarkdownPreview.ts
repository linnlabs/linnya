import { assertMarkdownDocument } from '../../../functions/assertMarkdownDocument';
import { workspaceMarkdownSchemaLite } from '../../workspace-schema';
import type { WorkspaceMarkdownPreviewInput, WorkspaceMarkdownPreviewSurface } from '../definitions/workspacePreview';
import { createWorkspacePreviewSerializer } from '../functions/createWorkspacePreviewSerializer';
import { workspaceListNumbers } from '../functions/workspaceListNumbers';
import { nextWorkspacePreviewBatchSize, WORKSPACE_PREVIEW_FIRST_BATCH_BLOCKS } from '../functions/workspacePreviewBatchSize';
import { createWorkspacePreviewImageLoading } from './createWorkspacePreviewImageLoading';
import { prepareWorkspacePreviewBlock, waitForPreviewResource, type PendingWorkspacePreviewImage } from './prepareWorkspacePreviewBlock';
import { fitStaticWorkspaceTable, WORKSPACE_TABLE_CLASS } from '../../workspace-table';

/**
 * 让出主线程到下一个任务，期间浏览器可以出帧、处理输入。
 * 不用 setTimeout：连续嵌套的定时器有 4ms 下限，窗口隐藏时还会被降到每秒一次，续排会拖到几十秒。
 */
function nextTask(): Promise<void> {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/**
 * 首屏与详情使用同一渲染；按真实块高逐步准备，到相交块停止，绝不先渲染全部图表再裁切。
 * 临时测量节点只存在于本次调用，成功后移交结果，失败/取消立即释放。
 *
 * 三种排法：传 maxHeight 排首屏；传 deliverAtPx 排到这个高度就交付、其余交付后分批续排；都不传则一次排完。
 */
export async function createWorkspaceMarkdownPreview(input: WorkspaceMarkdownPreviewInput): Promise<WorkspaceMarkdownPreviewSurface> {
  input.signal.throwIfAborted();
  const json = input.content.document;
  // Pending 可以删除最后一个块；此空投影不回写、不放宽正式保存的 rootBlock+ 合同。
  const emptyProjection = json !== null && typeof json === 'object' && !Array.isArray(json)
    && json.type === 'doc' && Array.isArray(json.content) && json.content.length === 0
    && Object.keys(json).every(key => key === 'type' || key === 'content');
  if (!emptyProjection) assertMarkdownDocument(json, workspaceMarkdownSchemaLite);
  const node = emptyProjection ? workspaceMarkdownSchemaLite.topNodeType.create() : workspaceMarkdownSchemaLite.nodeFromJSON(json);
  const element = input.document.createElement('div');
  element.className = 'workspace-markdown-preview';
  element.setAttribute('data-linnya-ui-theme', input.theme);
  element.style.width = `${input.widthPx}px`;
  // 正文只读；链接保留外观和可复制目标，实际打开文档由统一预览外壳负责。
  element.addEventListener('click', event => event.preventDefault());
  const stage = input.document.createElement('div');
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;contain:layout style;';
  stage.append(element);
  input.document.body.append(stage);
  let disposed = false;
  // 交付后的续排和屏下图片比构建信号活得久：它们跟随这份正文，释放时一起取消。
  const lifetime = new AbortController();
  const images = createWorkspacePreviewImageLoading({ document: input.document, loadImage: input.loadImage, signal: lifetime.signal });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lifetime.abort(input.signal.aborted ? input.signal.reason : undefined);
    images.dispose();
    element.replaceChildren();
    element.remove();
    stage.remove();
    input.signal.removeEventListener('abort', dispose);
  };
  input.signal.addEventListener('abort', dispose, { once: true });
  // 每读一次已就绪的 fonts.ready，Chromium 都会同步完成当前文档里待做的样式和布局
  // （third_party/blink/renderer/core/css/font_face_set_document.cc 的 ready()），所以读取次数必须有界。
  const fontsReady = async () => {
    if (input.document.fonts) await waitForPreviewResource(input.document.fonts.ready, lifetime.signal);
  };
  // 字体就绪后按本次宽度给表格定级；与编辑器同一套退让规则。定级只看表格自身与外层滚动容器，和后续块无关。
  const fitTables = (scope: HTMLElement) => {
    for (const table of Array.from(scope.querySelectorAll<HTMLElement>(`table.${WORKSPACE_TABLE_CLASS}`))) {
      const scroller = table.parentElement;
      if (scroller) fitStaticWorkspaceTable(table, scroller);
    }
  };
  try {
    const serializer = createWorkspacePreviewSerializer({ ...input, node, locale: input.locale ?? 'zh-CN' });
    const numbers = new Map(workspaceListNumbers(node).map(item => [item.rootPosition, item]));
    const scoped = { ...input, signal: lifetime.signal };
    let next = 0, position = 0;
    /** 把下一个根块排到正文末尾，返回块元素和块里等字节的图片。 */
    const appendNextBlock = async () => {
      lifetime.signal.throwIfAborted();
      const block = node.child(next);
      const rendered = serializer.serializeNode(block, { document: input.document });
      if (rendered.nodeType !== 1) throw new Error('preview_root_block_not_element');
      // serializeNode 已由本模块的根节点工厂保证 HTMLElement，跨 realm 用 ownerDocument 的类型检查。
      const blockElement = input.document.createElement('div');
      blockElement.className = 'workspace-preview-block';
      blockElement.append(rendered);
      const numbering = numbers.get(position);
      if (numbering) {
        const list = blockElement.querySelector('.list-item-block');
        list?.setAttribute('data-ordered-index', String(numbering.value));
      }
      element.append(blockElement);
      const pending = await prepareWorkspacePreviewBlock(block, blockElement, scoped);
      position += block.nodeSize;
      next += 1;
      return { blockElement, pending };
    };
    /** 首屏只排到相交块为止，排出来的图片都在首屏里：等它们到了再交付，屏下的图片一张也不取。 */
    const buildFirstScreen = async (maxHeight: number) => {
      while (next < node.childCount) {
        const { blockElement, pending } = await appendNextBlock();
        await Promise.all(pending.map(images.load));
        // 首屏必须逐块量真实高度才能停在相交块，所以逐块等字体；块数受 maxHeight 限制，不会随文档长度增长。
        await fontsReady();
        fitTables(blockElement);
        if (element.getBoundingClientRect().height < maxHeight) continue;
        element.style.maxHeight = `${maxHeight}px`;
        element.style.overflow = 'hidden';
        element.setAttribute('data-preview-clipped', String(next < node.childCount || element.scrollHeight > maxHeight));
        return;
      }
    };
    /** 一次排完：不逐块量高，字体只等一次再统一给表格定级，全部图片到齐才交付。 */
    const buildAll = async () => {
      const pending: PendingWorkspacePreviewImage[] = [];
      while (next < node.childCount) pending.push(...(await appendNextBlock()).pending);
      await fontsReady();
      fitTables(element);
      await Promise.all(pending.map(images.load));
    };
    let batchBlocks = WORKSPACE_PREVIEW_FIRST_BATCH_BLOCKS;
    /**
     * 排一批根块，并在批内完成排版和表格定级，使这一批的开销全部落在本批、可以计时。
     * 每批只读一次字体状态：读取会强制排版，新排的块之外都是已排好的，开销只随本批增长。
     */
    const buildBatch = async () => {
      const started = performance.now(), from = next, added: HTMLElement[] = [], pending: PendingWorkspacePreviewImage[] = [];
      while (next < node.childCount && next - from < batchBlocks) {
        const block = await appendNextBlock();
        added.push(block.blockElement);
        pending.push(...block.pending);
      }
      await fontsReady();
      for (const blockElement of added) fitTables(blockElement);
      batchBlocks = nextWorkspacePreviewBatchSize(added.length, performance.now() - started);
      return pending;
    };
    /** 排到 deliverAtPx 就交付；返回交付后续排的过程。 */
    const buildUntil = async (deliverAtPx: number) => {
      const pending: PendingWorkspacePreviewImage[] = [];
      for (;;) {
        pending.push(...(await buildBatch()));
        if (next >= node.childCount || element.getBoundingClientRect().height >= deliverAtPx) break;
        await nextTask();
      }
      // 图片都已占位，这里量一次位置即可分出“一交付就看得见”的和屏下的。
      const top = element.getBoundingClientRect().top;
      const visible = pending.filter(item => item.image.getBoundingClientRect().top - top < deliverAtPx);
      await Promise.all(visible.map(images.load));
      images.loadWhenNear(pending.filter(item => !visible.includes(item)));
      return async () => {
        while (next < node.childCount) {
          await nextTask();
          if (disposed) return;
          // 续排的块都在交付高度以下，图片一律滚到附近再取。
          images.loadWhenNear(await buildBatch());
        }
      };
    };
    let completed = Promise.resolve();
    if (input.maxHeight !== undefined) await buildFirstScreen(input.maxHeight);
    else if (input.deliverAtPx === undefined) await buildAll();
    else {
      const continueBuilding = await buildUntil(input.deliverAtPx);
      input.signal.throwIfAborted();
      // 释放之后中断的那一批不算失败；真正排不出来才让消费方撤下这份预览。
      completed = continueBuilding().catch((failure: unknown) => {
        if (!disposed) throw failure;
      });
    }
    input.signal.throwIfAborted();
    element.remove();
    stage.remove();
    return { element, completed, dispose };
  } catch (failure) {
    dispose();
    throw failure;
  }
}
