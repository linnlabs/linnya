import type { LayoutState } from '../definitions/layoutState';
import { computeWorkspacePaneGeometryFromLayoutState } from './workspacePaneGeometry';

/**
 * 点按钮收放左侧栏时，主 pane 里的正文怎样跟着变宽变窄。
 *
 * - `live`：逐帧实时布局。`.content-area` 的 margin-left 过渡每一帧都改主 pane 宽度，正文每帧重新换行。
 * - `endpoint`（端点布局）：外壳（主 pane 外框、Header、分割线、右 pane、目录竖条）照旧跟着 margin 过渡逐帧布局，
 *   它们都很便宜；只有正文从第一帧起固定成终态宽度，整段过渡只换行一次。正文因此与外壳错开的距离，
 *   由合成器上的 translate 补偿，并跟同一条 margin 过渡同步归零。
 *
 * 只有长 Markdown 在主 pane、而且主 pane 宽度真的改变时，逐帧重排才贵（1,200 段约 86–158 ms 布局）；
 * 画布与 Slides 有自己的缓冲（W-0895），对话列表另有虚拟化，都保持 `live`。
 * 分割条拖拽不经过这里：拖拽是硬夹紧的实时布局（renderer-ui design.md 的拖拽条款）。
 */
export type SidebarToggleBodyLayout = 'endpoint' | 'live';

/** Markdown 文档在布局状态里的文档类型 ID（由平台内置插件注册）。 */
const MARKDOWN_DOCUMENT_TYPE = 'editor';

export interface SidebarToggleBodyLayoutInput {
  readonly layoutState: LayoutState;
  readonly viewportWidth: number;
  /** 收放前左侧栏占用的宽度；收起时为 0。 */
  readonly fromSidebarWidth: number;
  /** 收放后左侧栏占用的宽度；收起时为 0。 */
  readonly toSidebarWidth: number;
}

export function resolveSidebarToggleBodyLayout(input: SidebarToggleBodyLayoutInput): SidebarToggleBodyLayout {
  const { layoutState } = input;
  if (layoutState.scene.kind !== 'workspace') return 'live';
  if (layoutState.layoutMode !== 'editor-centric') return 'live';
  if (layoutState.activeDocument?.type !== MARKDOWN_DOCUMENT_TYPE) return 'live';
  if (input.fromSidebarWidth === input.toSidebarWidth) return 'live';

  // 右 pane 在两端必须一样宽：侧栏让出或占用的宽度全部落在主 pane 上，正文的终态宽度才能由“现在宽度 + 侧栏差值”直接得出，
  // 过渡中右 pane 的内容也不会重排。窗口偏窄、右 pane 偏好宽度被主 pane 最小宽度压住时，右 pane 会跟着变宽，
  // 它的内容同样要逐帧重排，这种情况保持实时布局。
  const fromGeometry = computeWorkspacePaneGeometryFromLayoutState(
    layoutState,
    Math.max(0, input.viewportWidth - input.fromSidebarWidth),
  );
  const toGeometry = computeWorkspacePaneGeometryFromLayoutState(
    layoutState,
    Math.max(0, input.viewportWidth - input.toSidebarWidth),
  );
  return fromGeometry.rightPaneOccupiedWidth === toGeometry.rightPaneOccupiedWidth ? 'endpoint' : 'live';
}

export interface EndpointSurfaceWidthInput {
  /** 正文所在 pane 主体此刻的实际宽度（正文平时占满它）。 */
  readonly paneBodyWidth: number;
  /** `.content-area` 此刻的左边缘，也就是 margin 过渡当前走到的侧栏占用宽度。 */
  readonly contentAreaLeft: number;
  /** 过渡终点的侧栏占用宽度。 */
  readonly toSidebarWidth: number;
}

/**
 * 正文的终态宽度 = 主体此刻宽度 + 侧栏还要让出（或占用）的宽度。
 * 快速反向时 margin 过渡停在半路，`contentAreaLeft` 是半路的值，公式照样成立。
 * 取整：终态由整数的窗口宽、侧栏宽和右 pane 宽决定；半路读数带小数，不取整会在收尾解除固定时差零点几像素，再触发一次全文换行。
 */
export function computeEndpointSurfaceWidth(input: EndpointSurfaceWidthInput): number {
  return Math.round(input.paneBodyWidth + input.contentAreaLeft - input.toSidebarWidth);
}

/**
 * 正文固定成终态宽度后，阅读列左缘会跳到新的位置；补偿量让它在第一帧仍停在收放前看到的位置，
 * 之后随 margin 过渡归零。补偿按左缘算：中文从左往右读，左缘不动眼睛就不用重新找行首；终态换行带来的右缘变化无法避免。
 */
export function computeEndpointSurfaceOffset(input: {
  /** 收放前（含正在进行的补偿位移）看到的阅读列左缘。 */
  readonly anchorVisibleLeft: number;
  /** 固定成终态宽度、去掉补偿后的阅读列左缘。 */
  readonly anchorLayoutLeft: number;
}): number {
  return input.anchorVisibleLeft - input.anchorLayoutLeft;
}
