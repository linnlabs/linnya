import type { CanvasCard, CanvasCardId, CanvasRectangle } from '../../shared';
import type { CanvasAppearance, CanvasKernel } from '../kernel';
import type { CanvasCardContentIdentity } from '../features/cardMedia';
import type { CanvasRasterMemory } from '../features/rasterMemory';

/** 出图编排用到的内核能力；只依赖这一部分，离屏验证与测试不必提供整个内核。 */
export type CanvasRasterKernel = Pick<
  CanvasKernel,
  | 'canvas'
  | 'readCamera'
  | 'readResolution'
  | 'isMoving'
  | 'readRenderStatus'
  | 'rasterCards'
  | 'readCard'
  | 'readVisibleCardRegions'
  | 'readUnoccludedCardRegions'
  | 'readPrefetchCards'
  | 'readMissingBitmapRegions'
  | 'readRasterReceipt'
  | 'readSettledRaster'
  | 'closeRasterSource'
  | 'setRasterTiles'
  | 'setRasterScope'
  | 'setRasterAwaited'
  | 'finishRasterFade'
  | 'screenToWorld'
>;

export interface CanvasRasterPresentationOptions {
  readonly host: HTMLElement;
  readonly kernel: CanvasRasterKernel;
  readonly readAppearance: () => CanvasAppearance;
  readonly reportFailure: (message: string) => void;
  readonly createContent?: (
    card: CanvasCard,
    signal: AbortSignal,
    scale: number
  ) => Promise<HTMLElement>;
  readonly readContentIdentity?: (card: CanvasCard) => CanvasCardContentIdentity;
  /** 见 CanvasCardContent.referencesVisible；不提供时不使用记住的卡面。 */
  readonly readReferencesVisible?: (card: CanvasCard) => boolean | null;
  /** 这张卡引用的文档；随卡面一起记住，下次打开时可以提前确认它们是否仍可见。 */
  readonly readReferences?: (card: CanvasCard) => readonly string[];
  /** 上次打开时记住的卡面；不提供时每次打开都从占位开始。 */
  readonly memory?: CanvasRasterMemory;
  /** 内容还在读取的卡不进普通出图队列；调用方在读取结束（成功或失败）后必须再调 refresh。 */
  readonly readContentLoading?: (card: CanvasCard) => boolean;
  /** 离屏验证器有独立paint时钟；正式可见表面跟随Page Visibility暂停。 */
  readonly suspendWhenHidden?: boolean;
}
export interface CanvasRasterDemand {
  readonly card: CanvasCard;
  readonly key: string;
  readonly jobKey: string;
  readonly content: string;
  /** 出图环境与卡片自身，不含引用文档的身份；重新打开后仍相同。 */
  readonly base: string;
  /** base 加内容版本与采样档，不含只在本次打开内有效的授权世代；用来和上次记住的卡面比对。 */
  readonly portable: string;
  readonly scale: number;
  readonly precise: boolean;
  readonly dark: boolean;
  readonly regions: readonly CanvasRectangle[];
}

export interface CanvasRasterPending {
  readonly key: string;
  readonly contentKey: string;
  readonly scale: number;
  readonly completion: Promise<boolean>;
}

export type CanvasRasterIdentity = Omit<CanvasRasterDemand, 'regions' | 'jobKey'> & {
  readonly physicalWidth: number;
};
export interface CanvasRasterFrame {
  readonly count: number;
  readonly font: string;
  readonly precise?: boolean;
}

export type CanvasRasterReadinessCard =
  | {
      readonly id: CanvasCardId;
      readonly revision: number | null;
      readonly mode: 'outside';
      readonly status: 'not_required';
    }
  | {
      readonly id: CanvasCardId;
      readonly revision: number;
      readonly mode: 'overview' | 'thumbnail';
      readonly status: 'not_required';
    }
  | {
      readonly id: CanvasCardId;
      readonly revision: number;
      readonly mode: 'body';
      readonly firstPresented: boolean;
      readonly status: 'ready' | 'awaiting_draw' | 'pending' | 'failed';
    };
export interface CanvasRasterReadiness {
  readonly cards: readonly CanvasRasterReadinessCard[];
  readonly complete: boolean;
  readonly precisionSettling: boolean;
  readonly suspended: boolean;
}
