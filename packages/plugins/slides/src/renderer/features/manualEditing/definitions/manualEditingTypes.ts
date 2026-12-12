import type { EditingVisualPreview as ManualEditingVisualPreview } from '../../editingPreview';
import type {
  SlidesAuthoringEditCapability,
  SlidesAuthoringFillEditProjection,
  SlidesAuthoringEditRef,
  SlidesAuthoringObjectRef,
  SlidesManualTargetKind,
} from '@plugin/slides/shared/authoringEditing';
import type { SlidesManualEditCommandOperation } from '@plugin/slides/shared/authoringEditing';
import type { RenderNodeKind } from '../../../types/render';
import type {
  RenderNodeSelectionPoint,
  RenderNodeSelectionRect,
} from '../../renderNodeSelection';
import type { TextEditingTarget } from '../../textEditing';

export interface ManualEditableTarget {
  readonly elementId: string;
  readonly nodeKind: RenderNodeKind;
  readonly targetKind: SlidesManualTargetKind;
  readonly capabilities: readonly SlidesAuthoringEditCapability[];
  readonly authoringRef: SlidesAuthoringEditRef;
  /** 编译器投影的作者祖先，按外到内排列。 */
  readonly authoringAncestorRefs: readonly SlidesAuthoringObjectRef[];
  readonly bounds: RenderNodeSelectionRect;
  readonly polygon: readonly RenderNodeSelectionPoint[];
  /** Frame 摊平后的可见渲染根；父级选框以这些正式成员的几何并集为准。 */
  readonly frameSelectionFragments?: readonly ManualEditingSelectionFragment[];
  /** 乐观预览必须共同平移的 RenderNode 根节点。 */
  readonly translationElementIds: readonly string[];
  readonly textEditing?: TextEditingTarget;
  readonly fill?: SlidesAuthoringFillEditProjection;
  readonly visualSize?: {
    readonly width: number;
    readonly height: number;
  };
}

export interface ManualEditingSelectionFragment {
  readonly elementId: string;
  readonly polygon: readonly RenderNodeSelectionPoint[];
}

export type ManualEditableTargetPath = readonly ManualEditableTarget[];

/** 编辑呈现后要在当前页选中的对象；插入对象所在页可能还没有其他作者对象，slideKey 可省略。 */
export interface ManualEditRevealRequest {
  readonly targets: readonly { readonly slideKey?: string; readonly editKey: string }[];
  /** 只选中一个文字对象时直接进入输入并全选内容，用于新插入的文字框。 */
  readonly editText?: boolean;
}

export interface ManualEditingTranslationPreview {
  readonly elementId: string;
  readonly affectedElementIds: readonly string[];
  readonly dx: number;
  readonly dy: number;
}

export type { EditingVisualOperation as ManualEditingVisualOperation, EditingVisualPreview as ManualEditingVisualPreview } from '../../editingPreview';

/**
 * Renderer 内部 intent；operation 是正式写入，preview 只服务提交队列的即时画面。
 * 页面插入没有对象预览，只借用同一串行队列、精确修订与回执生命周期。
 */
export interface ManualEditIntent {
  readonly operation: SlidesManualEditCommandOperation;
  /** 粘贴和重复对象都按 insert_objects 写入，提示需要区分用户发起的动作。 */
  readonly clipboardAction?: 'paste' | 'duplicate';
  readonly translationPreviews?: readonly ManualEditingTranslationPreview[];
  readonly visualPreviews?: readonly ManualEditingVisualPreview[];
  /** 本地图片只供待保存画面读取，不属于 operation 或持久化数据。 */
  readonly insertionImageSources?: ReadonlyMap<string, string>;
}
