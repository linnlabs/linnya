export const HEADER_LEFT_NATIVE_INSET = {
  macWindowed: 78,
  default: 6,
} as const;

export const HEADER_LEFT_ACTIONS = {
  buttonCount: 2,
  buttonSize: 24,
  buttonGap: 8,
  paneGap: 12,
} as const;

/** 侧栏分隔线拖拽热区向左伸出的宽度（PaneDivider.css 中 8px 热区居中）；左侧按钮不能伸进去。 */
export const HEADER_SIDEBAR_DIVIDER_CLEARANCE = 4;

export const WINDOWS_HEADER_CONTROLS = {
  buttonCount: 3,
  buttonWidth: 46,
} as const;

export interface HeaderPaneGeometryInput {
  isMac: boolean;
  isWindowMaximized: boolean;
  /** 侧栏此刻实际占的宽度，收放途中逐帧变化。 */
  sidebarOccupiedWidth: number;
  /** 侧栏停稳后占的宽度，收起时为 0。 */
  sidebarTargetWidth: number;
  rightPaneWidth: number;
  hasRecordingControl?: boolean;
  /** 左侧按钮组右侧更新入口的实际宽度；没有入口时为 0。 */
  updateEntryWidth?: number;
}

export interface HeaderPaneGeometry {
  mainPaneLeft: number;
  mainPaneRight: number;
  rightPaneRight: number;
  rightPaneWidth: number;
  trailingChromeWidth: number;
}

export function computeWindowsControlWidth(isMac: boolean): number {
  if (isMac) return 0;
  return WINDOWS_HEADER_CONTROLS.buttonCount * WINDOWS_HEADER_CONTROLS.buttonWidth;
}

type HeaderLeftInsetInput = Pick<HeaderPaneGeometryInput, 'isMac' | 'isWindowMaximized' | 'hasRecordingControl'>;

function computeHeaderLeftNativeInset(input: HeaderLeftInsetInput): number {
  return input.isMac && !input.isWindowMaximized
    ? HEADER_LEFT_NATIVE_INSET.macWindowed
    : HEADER_LEFT_NATIVE_INSET.default;
}

/** 开发录制入口与已有按钮同宽，更新入口和主区域共同使用这条左边界。 */
export function computeHeaderUpdateEntryStart(input: HeaderLeftInsetInput): number {
  const buttons = HEADER_LEFT_ACTIONS.buttonCount + (input.hasRecordingControl ? 1 : 0);
  return computeHeaderLeftNativeInset(input) + buttons * (HEADER_LEFT_ACTIONS.buttonSize + HEADER_LEFT_ACTIONS.buttonGap);
}

/**
 * 侧栏展开时，更新入口只能用到分隔线热区之前的宽度；放不下完整按钮时由入口自己收成图标。
 * 侧栏收起时没有限制，返回 null，改由主 pane 左边界让开入口。
 */
export function computeHeaderUpdateEntryAvailableWidth(
  input: HeaderLeftInsetInput & Pick<HeaderPaneGeometryInput, 'sidebarOccupiedWidth'>,
): number | null {
  if (input.sidebarOccupiedWidth <= 0) return null;
  return input.sidebarOccupiedWidth - HEADER_SIDEBAR_DIVIDER_CLEARANCE - computeHeaderUpdateEntryStart(input);
}

/**
 * 侧栏展开时标题栏需要的最小侧栏宽度：放得下收成图标的更新入口（与固定按钮同宽），且不伸进分隔线热区。
 * macOS 非全屏留出窗口按钮，入口起点更靠右，下限随之抬高；侧栏的基础下限由 ui store 合并。
 */
export function computeHeaderSidebarMinWidth(input: HeaderLeftInsetInput): number {
  return computeHeaderUpdateEntryStart(input) + HEADER_LEFT_ACTIONS.buttonSize + HEADER_SIDEBAR_DIVIDER_CLEARANCE;
}

export function computeHeaderLeftChromeWidth(
  input: HeaderLeftInsetInput & Pick<HeaderPaneGeometryInput, 'updateEntryWidth'>,
): number {
  const updateEntryWidth = input.updateEntryWidth ?? 0;
  return (
    computeHeaderUpdateEntryStart(input) - HEADER_LEFT_ACTIONS.buttonGap
    + (updateEntryWidth > 0 ? HEADER_LEFT_ACTIONS.buttonGap + updateEntryWidth : 0)
    + HEADER_LEFT_ACTIONS.paneGap
  );
}

export function computeHeaderPaneGeometry(input: HeaderPaneGeometryInput): HeaderPaneGeometry {
  const windowsControlWidth = computeWindowsControlWidth(input.isMac);
  const fixedChromeWidth = computeHeaderLeftChromeWidth({ ...input, updateEntryWidth: 0 });
  const chromeWidth = computeHeaderLeftChromeWidth(input);
  // 主 pane 在侧栏收放途中也要让开更新入口：只在收完才让，收起时会先盖过去再退回来，展开时一开始就跳回去盖住它。
  // 侧栏展开后入口收在侧栏以内，但它后面的 paneGap 可能超出侧栏，所以最多让到侧栏的目标宽度，不把主 pane 推离侧栏。
  const updateEntryClearance = input.sidebarTargetWidth > 0
    ? Math.min(chromeWidth, input.sidebarTargetWidth)
    : chromeWidth;
  const mainPaneLeft = Math.max(input.sidebarOccupiedWidth, fixedChromeWidth, updateEntryClearance);
  const hasVisibleRightPane = input.rightPaneWidth > 0;

  return {
    mainPaneLeft,
    mainPaneRight: input.rightPaneWidth + (hasVisibleRightPane ? 0 : windowsControlWidth),
    rightPaneRight: 0,
    rightPaneWidth: input.rightPaneWidth,
    trailingChromeWidth: windowsControlWidth,
  };
}
