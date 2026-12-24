import type { CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import type {
  CanvasRasterDemand,
  CanvasRasterIdentity,
  CanvasRasterPresentationOptions,
} from '../definitions/canvasRasterPresentation';

/** 记住的卡面用的位图键；正式出图的键都以出图环境开头，不会与它相同，所以总会重新出图。 */
const REMEMBERED_KEY = 'remembered';

interface CanvasRememberedFace {
  readonly portable: string;
  readonly scale: number;
}

type CanvasRememberedFacesOptions = Pick<
  CanvasRasterPresentationOptions,
  'kernel' | 'memory' | 'readReferencesVisible' | 'readReferences' | 'readContentLoading'
>;

/**
 * 无外部文档引用的自包含卡（文字/图片卡）：内容、环境、采样档均已核验完全一致时直接复用为正式位图，
 * 跳过切回画布时的重复 HTML 光栅；带文档引用的卡仍保留正式预览复核与无缝替换合同。
 */
function isVerifiedReusable(
  options: CanvasRememberedFacesOptions,
  identity: CanvasRasterIdentity,
  remembered: CanvasRememberedFace
): boolean {
  const { card } = identity;
  if (card.type === 'document' || identity.precise) return false;
  if ((options.readReferences?.(card).length ?? 0) > 0) return false;
  if (options.readContentLoading?.(card)) return false;
  return remembered.portable === identity.portable && remembered.scale >= identity.scale;
}

/**
 * 打开或切回画布时先画上次记住的卡面，正式图到了再换下来。
 * 哪张卡现在出图、怎么排队由 createCanvasRasterPresentation 决定；这里只管一张卡的旧画面何时给出、怎样交接。
 */
export function createCanvasRememberedFaces(
  options: CanvasRememberedFacesOptions,
  changed: () => void
) {
  const { kernel, memory } = options;
  // 正显示着上次记住的卡面、还没等到正式图的卡。
  const recalled = new Map<CanvasCardId, CanvasRememberedFace>();
  // 记住的卡面还在读盘、解码或等确认可见的卡；内核据此先不显示身份牌。
  const awaiting = new Set<CanvasCardId>();
  let awaited = '';
  memory?.connect({
    readSettled: id => kernel.readSettledRaster(id),
    closeSource: id => kernel.closeRasterSource(id),
    hasCard: id => kernel.readCard(id) !== null,
    changed,
  });
  return {
    /**
     * 先画上次记住的卡面；引用了外部文档的卡，正式内容照常重新出图。记住的画面只在引用的文档都确认仍可见后才给出，
     * 所以已删除、移出项目或插件停用的文档不会闪出旧内容。
     */
    recall(identity: CanvasRasterIdentity): void {
      const { card } = identity;
      awaiting.delete(card.id);
      if (!memory?.remembers(card.id)) return;
      const visible = options.readReferencesVisible?.(card) ?? null;
      if (visible === false) {
        memory.forget(card.id);
        return;
      }
      const remembered = memory.recall(card.id, identity.base, visible === true);
      if (remembered === 'pending') awaiting.add(card.id);
      if (!remembered || remembered === 'pending') return;
      const reusable = isVerifiedReusable(options, identity, remembered);
      const face = { x: 0, y: 0, width: card.width, height: card.height, scale: remembered.scale };
      const installed = kernel.setRasterTiles(
        card.id,
        card.revision,
        reusable ? identity.key : REMEMBERED_KEY,
        [{ ...face, bitmap: remembered.bitmap }]
      );
      if (!installed) return;
      // 直接当正式图用的卡面本来就是读出来的记录，不会再读回。
      if (reusable) kernel.closeRasterSource(card.id);
      else recalled.set(card.id, remembered);
    },
    publishAwaiting(visible: readonly CanvasCard[]): void {
      if (!memory) return;
      const ids = new Set(visible.map(card => card.id));
      for (const id of awaiting) if (!ids.has(id) || !memory.remembers(id)) awaiting.delete(id);
      const next = [...awaiting].sort().join();
      if (next === awaited) return;
      awaited = next;
      kernel.setRasterAwaited(new Set(awaiting));
    },
    /** 正式图已装入：换下旧画面，并把这张卡交给记忆去读回。 */
    settle(demand: CanvasRasterDemand): void {
      const { card } = demand,
        previous = recalled.get(card.id);
      recalled.delete(card.id);
      // 正式图与记住的卡面内容、采样都相同时直接替换：两张相同的画面叠化，中途会整体变淡一下。
      // 内容或采样变了才保留淡入。
      if (previous?.portable === demand.portable && previous.scale === demand.scale)
        kernel.finishRasterFade(card.id);
      if (memory)
        memory.settled(card.id, {
          key: demand.key,
          base: demand.base,
          portable: demand.portable,
          scale: demand.scale,
          pixels: card.width * card.height * demand.scale ** 2,
          references: options.readReferences?.(card) ?? [],
        });
      else kernel.closeRasterSource(card.id);
    },
    /** 出图失败的卡不再等旧画面，让身份牌回来说明这是哪张卡。 */
    dismiss(id: CanvasCardId): void {
      memory?.dismiss(id);
    },
    dispose(): void {
      // 趁内核还在，把还没写盘的卡面读回来。
      memory?.disconnect();
      recalled.clear();
    },
  };
}
