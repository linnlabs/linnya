import type { CanvasCard, CanvasCardId, CanvasEdge, CanvasElement } from '../../../../shared';
import type { CanvasSceneMotionOptions } from '../../definitions/canvasKernel';
import {
  planCanvasSceneMotion,
  resolveCanvasDisplayCard,
  canvasCardContentChanged,
  canvasCardRasterChanged,
  type CanvasSceneMotionPlan,
} from '../../motion';
import type { CanvasSpatialProjection } from '../../geometry/CanvasSpatialProjection';
import type { CanvasCardView } from './definitions/canvasCardView';
import type { CanvasBitmapCache } from './CanvasBitmapCache';
import type { CanvasIdentityAtlas } from './CanvasIdentityAtlas';
import type { CanvasCardPresentation } from './CanvasCardPresentation';
import type { CanvasCardPreview } from './CanvasCardPreview';
import type { CanvasSceneMotion } from './CanvasSceneMotion';
import type { CanvasMapLabels } from './CanvasMapLabels';
import type { CanvasMapTitleOrder } from './CanvasMapTitleOrder';
import { liftCanvasSceneCards, orderCanvasSceneCards } from './canvasSectionScene';

export interface CanvasSceneElementsContext {
  /** 以下集合由 kernel 创建、与投影/预览/标题次序共用；这里只按一代元素增删其中的条目。 */
  readonly views: Map<CanvasCardId, CanvasCardView>;
  readonly retiringViews: Map<CanvasCardId, CanvasCardView>;
  readonly retiringLabels: Set<CanvasCardId>;
  readonly cards: Map<CanvasCardId, CanvasCard>;
  readonly dragOriginals: Map<CanvasCardId, CanvasCard>;
  readonly readEditingCard: () => CanvasCardId | null;
  readonly scene: CanvasSceneMotion;
  readonly presentation: CanvasCardPresentation;
  readonly bitmaps: CanvasBitmapCache;
  readonly identities: CanvasIdentityAtlas;
  readonly mapLabels: CanvasMapLabels;
  readonly titleOrder: CanvasMapTitleOrder;
  readonly preview: CanvasCardPreview;
  readonly spatial: CanvasSpatialProjection;
  /** 装完一代后整体重投影：相机、样式与连线都要按新元素重画。 */
  readonly refresh: () => void;
}

/**
 * 把一代元素装进场景：按动效计划保留、退场或新建卡片视图，再更新目标卡、绘制顺序、空间索引与标题次序。
 * 拖动中与正在编辑的卡受保护：新快照不打断它们的显示副本，否则松手前的位置会跳回旧值。
 */
export class CanvasSceneElements {
  private targetCards = new Map<CanvasCardId, CanvasCard>();
  /** 按 order 的正常次序；orderedCards 是它加上拖动提层后的实际绘制与遮挡次序。 */
  private baseOrdered: readonly CanvasCard[] = [];
  private orderedCards: readonly CanvasCard[] = [];
  private edgeElements: readonly CanvasEdge[] = [];
  private installingElements = false;

  constructor(private readonly context: CanvasSceneElementsContext) {}

  /** 快照里的目标卡；拖动预览取消后按它恢复显示。 */
  get targets(): ReadonlyMap<CanvasCardId, CanvasCard> {
    return this.targetCards;
  }
  get ordered(): readonly CanvasCard[] {
    return this.orderedCards;
  }
  get edges(): readonly CanvasEdge[] {
    return this.edgeElements;
  }
  /** 整代安装期间：纹理失效回调不必逐张投影，安装末尾会统一投影。 */
  get installing(): boolean {
    return this.installingElements;
  }

  /**
   * 拖动开始提层或松手撤销后重排：绘制次序与遮挡次序必须一起换，
   * 否则提到上面的卡会被空间投影当成仍压在下面，正文只露出原来没被挡住的部分。
   */
  reorder(): void {
    const { presentation, spatial } = this.context;
    this.orderedCards = liftCanvasSceneCards(this.baseOrdered, this.context.preview.lifted);
    spatial.setCards(presentation.displayCards());
    presentation.orderViews();
  }

  install(elements: readonly CanvasElement[], options: CanvasSceneMotionOptions): void {
    const { scene, presentation, views } = this.context;
    const nextCards = elements.filter((element): element is CanvasCard => element.type !== 'edge');
    const protectedIds = new Set(this.context.dragOriginals.keys());
    const editing = this.context.readEditingCard();
    if (editing) protectedIds.add(editing);
    const plans = planCanvasSceneMotion({
      before: this.targetCards,
      after: nextCards,
      animateIds: options.animateIds ?? [],
      batch: options.batch,
      protectedIds,
    });
    const byId = new Map(plans.map(plan => [plan.id, plan]));
    const nextIds = new Set(nextCards.map(card => card.id));
    this.installingElements = true;
    try {
      for (const id of views.keys()) if (!nextIds.has(id)) this.removeOrRetire(id, byId.get(id));
      this.context.cards.clear();
      for (const card of nextCards) {
        if (this.context.retiringViews.has(card.id)) scene.finish([card.id]);
        this.installCard(card, byId.get(card.id));
      }
      this.targetCards = new Map(nextCards.map(card => [card.id, card]));
      this.baseOrdered = orderCanvasSceneCards(nextCards);
      this.orderedCards = liftCanvasSceneCards(this.baseOrdered, this.context.preview.lifted);
      const started = performance.now();
      for (const plan of plans) {
        if (plan.kind === 'remove') continue;
        const view = views.get(plan.id),
          target = this.targetCards.get(plan.id);
        if (view) scene.start(plan, view, target, started);
      }
      this.context.spatial.setTranslucent(scene.translucentIds());
      this.context.spatial.setCards(presentation.displayCards());
      this.context.titleOrder.setCards(nextCards);
      presentation.orderViews();
      this.edgeElements = elements.filter(
        (element): element is CanvasEdge => element.type === 'edge'
      );
      this.context.refresh();
    } finally {
      // 独立失效/预算回收仍须立即更新可见性，不能被异常留下的作用域吞掉。
      this.installingElements = false;
    }
  }

  /** 退场动效结束：释放视图与它的纹理。 */
  removeRetiringView(id: CanvasCardId): void {
    const view = this.context.retiringViews.get(id);
    if (!view) return;
    this.context.retiringViews.delete(id);
    this.context.retiringLabels.delete(id);
    this.context.titleOrder.refresh();
    this.context.bitmaps.remove(id);
    this.context.presentation.destroyView(view);
  }

  private removeView(id: CanvasCardId): void {
    this.context.scene.forget(id);
    this.context.dragOriginals.delete(id);
    this.context.bitmaps.remove(id);
    const view = this.context.views.get(id);
    if (view) this.context.presentation.destroyView(view);
    this.context.views.delete(id);
  }

  private removeOrRetire(id: CanvasCardId, plan: CanvasSceneMotionPlan | undefined): void {
    const view = this.context.views.get(id);
    if (!view || !plan) {
      this.removeView(id);
      return;
    }
    if (this.context.mapLabels.hasLabel(id)) this.context.retiringLabels.add(id);
    this.context.views.delete(id);
    this.context.dragOriginals.delete(id);
    view.card = { ...view.card };
    this.context.retiringViews.set(id, view);
    this.context.scene.start(plan, view, undefined, performance.now());
  }

  private installCard(card: CanvasCard, plan: CanvasSceneMotionPlan | undefined): void {
    const { scene, presentation, dragOriginals } = this.context;
    const previous = this.context.views.get(card.id);
    const projection = resolveCanvasDisplayCard({
      card,
      previous: previous?.card,
      target: this.targetCards.get(card.id),
      origin: dragOriginals.get(card.id),
      motion: scene.has(card.id),
      editing: this.context.readEditingCard() === card.id,
      plan,
    });
    const display = projection.display;
    if (projection.origin) dragOriginals.set(card.id, projection.origin);
    else dragOriginals.delete(card.id);
    if (!projection.keepMotion) scene.forget(card.id);
    this.context.cards.set(card.id, display);
    // 纯位置变化不重画正文；染纸会改变同色深墨，必须和尺寸/内容变化一起淘汰。
    // 改尺寸落地时旧排版仍是同一份正文：留着裁在新纸面里，等新排版原地替换，松手那一帧不空白。
    if (
      previous &&
      canvasCardRasterChanged(previous.card, card) &&
      !(
        this.context.preview.showsOldLayout(card.id) &&
        !canvasCardContentChanged(previous.card, card)
      )
    )
      this.context.bitmaps.remove(card.id);
    if (previous) {
      previous.card = display;
      this.context.identities.setText(previous.label, presentation.identityTitle(card));
    }
    // 可见片段会按container的当前显示姿态裁切；首次创建/直接移动必须先摆好位置。
    // 不能等projectCards之后的updateView才应用，否则新卡会被旧(0,0)边界误裁掉。
    scene.apply(previous ?? this.createView(display));
  }

  private createView(card: CanvasCard): CanvasCardView {
    const view = this.context.presentation.createView(card);
    this.context.views.set(card.id, view);
    return view;
  }
}
