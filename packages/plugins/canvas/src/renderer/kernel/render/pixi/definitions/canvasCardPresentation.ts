import type { Container, Texture } from 'pixi.js';
import type { CanvasCamera, CanvasCard, CanvasCardId } from '../../../../../shared';
import type { CanvasAppearance } from '../../../definitions/canvasKernel';
import type { CanvasKernelText } from '../../../definitions/canvasKernelText';
import type { CanvasBitmapCache } from '../CanvasBitmapCache';
import type { CanvasIdentityAtlas } from '../CanvasIdentityAtlas';
import type { CanvasMapLabels } from '../CanvasMapLabels';
import type { CanvasMotionView } from '../CanvasSceneMotion';
import type { CanvasSpatialProjection } from '../../../geometry/CanvasSpatialProjection';
import type { CanvasCardView } from './canvasCardView';
import type { CanvasIdentityTextStyle } from './canvasIdentityText';

/** 同步投影读取的实时事实；构造时绑定一次，不为每卡/每帧创建上下文快照。 */
export interface CanvasCardPresentationContext {
  readCamera(): CanvasCamera;
  readWidth(): number;
  readHeight(): number;
  readAppearance(): CanvasAppearance;
  readonly selected: ReadonlySet<CanvasCardId>;
  readEditingCard(): CanvasCardId | null;
  /** 改尺寸中或松手后新排版未到的卡：旧排版正文盖不满新纸面，但不能因此补画占位标题。 */
  showsOldLayout(id: CanvasCardId): boolean;
  /** 拖动中提到最上层的卡，排在同层其他卡之后。 */
  isLifted(id: CanvasCardId): boolean;
  readRenders(): number;
  /** 画布输出的设备像素比，标记文字按它采样。 */
  readResolution(): number;
  readContextLost(): boolean;
  readDestroyed(): boolean;
}
export interface CanvasCardPresentationOptions {
  readonly text: Pick<
    CanvasKernelText,
    'imageTitle' | 'blankTitle' | 'documentTitle' | 'sectionTitle'
  >;
  readonly backgrounds: {
    readonly section: Texture;
    readonly sectionBorderLight: Texture;
    readonly sectionBorderDark: Texture;
    readonly paper: Texture;
    readonly paperBorderLight: Texture;
    readonly paperBorderDark: Texture;
    readonly paperShadow: Texture;
    readonly paperShadowDark: Texture;
    readonly card: Texture;
    readonly cardBorderLight: Texture;
    readonly cardBorderDark: Texture;
    readonly shadow: Texture;
    readonly shadowDark: Texture;
  };
  /** 身份牌截短用的整串宽度，字样与图集栅格同源。 */
  readonly measureIdentity: (style: CanvasIdentityTextStyle, text: string) => number;
  readonly context: CanvasCardPresentationContext;
  /** 软件绘图的交互模式（与 CanvasLines 同一开关）：远景卡片只画纸面，不画投影与发丝边框。 */
  readonly reduced: boolean;
  readonly layer: Container;
  /** 分区画在连线与卡片之下的独立底层。 */
  readonly sectionLayer: Container;
  readonly bitmaps: CanvasBitmapCache;
  readonly identities: CanvasIdentityAtlas;
  readonly mapLabels: CanvasMapLabels;
  readonly views: ReadonlyMap<CanvasCardId, CanvasCardView>;
  readonly retiringViews: ReadonlyMap<CanvasCardId, CanvasCardView>;
  readonly cards: ReadonlyMap<CanvasCardId, CanvasCard>;
  readonly spatial: CanvasSpatialProjection;
  readonly readOrdered: () => readonly CanvasCard[];
  readonly maskChanged: () => void;
  readonly hasMotion: (id: CanvasCardId) => boolean;
  readonly applyMotion: (view: CanvasMotionView) => void;
  readonly refreshTitleOrder: () => void;
  readonly updateLabels: () => void;
  readonly schedule: () => void;
}
