import { describe, expect, it } from 'vitest';
import {
  HEADER_LEFT_ACTIONS,
  computeHeaderLeftChromeWidth,
  computeHeaderPaneGeometry,
  computeHeaderSidebarMinWidth,
  computeHeaderUpdateEntryAvailableWidth,
  computeHeaderUpdateEntryStart,
  computeWindowsControlWidth,
} from './headerPaneGeometry';

describe('headerPaneGeometry', () => {
  it('为 Windows 自定义窗口按钮预留右侧宽度', () => {
    expect(computeWindowsControlWidth(false)).toBe(138);
    expect(computeWindowsControlWidth(true)).toBe(0);
  });

  it('左侧 chrome 宽度跟随 Mac 原生窗口按钮占位', () => {
    expect(computeHeaderLeftChromeWidth({ isMac: true, isWindowMaximized: false })).toBe(146);
    expect(computeHeaderLeftChromeWidth({ isMac: true, isWindowMaximized: true })).toBe(74);
    expect(computeHeaderLeftChromeWidth({ isMac: false, isWindowMaximized: false })).toBe(74);
  });

  it('主 pane 左边界取左侧栏占位和 header chrome 的较大值', () => {
    expect(
      computeHeaderPaneGeometry({
        isMac: true,
        isWindowMaximized: false,
        sidebarOccupiedWidth: 320,
        sidebarTargetWidth: 320,
        rightPaneWidth: 512,
      }),
    ).toEqual({
      mainPaneLeft: 320,
      mainPaneRight: 512,
      rightPaneRight: 0,
      rightPaneWidth: 512,
      trailingChromeWidth: 0,
    });

    expect(
      computeHeaderPaneGeometry({
        isMac: false,
        isWindowMaximized: false,
        sidebarOccupiedWidth: 64,
        sidebarTargetWidth: 64,
        rightPaneWidth: 480,
      }),
    ).toEqual({
      mainPaneLeft: 74,
      mainPaneRight: 480,
      rightPaneRight: 0,
      rightPaneWidth: 480,
      trailingChromeWidth: 138,
    });
  });

  it('Windows 涓嬫病鏈夊彸 pane 鏃讹紝涓?pane 浠嶉渶瑕侀伩寮€绐楀彛鎸夐挳', () => {
    expect(
      computeHeaderPaneGeometry({
        isMac: false,
        isWindowMaximized: false,
        sidebarOccupiedWidth: 64,
        sidebarTargetWidth: 64,
        rightPaneWidth: 0,
      }),
    ).toEqual({
      mainPaneLeft: 74,
      mainPaneRight: 138,
      rightPaneRight: 0,
      rightPaneWidth: 0,
      trailingChromeWidth: 138,
    });
  });

  it('更新入口紧跟设置按钮，侧栏展开时只能用到分隔线热区之前', () => {
    expect(computeHeaderUpdateEntryStart({ isMac: true, isWindowMaximized: false })).toBe(142);
    expect(computeHeaderUpdateEntryStart({ isMac: false, isWindowMaximized: false })).toBe(70);

    // 侧栏缩到标题栏要求的下限时，完整的“重启更新”放不下，正好放下 24px 的图标。
    expect(computeHeaderUpdateEntryAvailableWidth({
      isMac: true,
      isWindowMaximized: false,
      sidebarOccupiedWidth: computeHeaderSidebarMinWidth({ isMac: true, isWindowMaximized: false }),
    })).toBe(HEADER_LEFT_ACTIONS.buttonSize);
    // 默认宽度 260 下仍能放下约 80px 的完整按钮。
    expect(computeHeaderUpdateEntryAvailableWidth({
      isMac: true,
      isWindowMaximized: false,
      sidebarOccupiedWidth: 260,
    })).toBe(114);
    // 侧栏收起时不限宽。
    expect(computeHeaderUpdateEntryAvailableWidth({
      isMac: true,
      isWindowMaximized: false,
      sidebarOccupiedWidth: 0,
    })).toBeNull();
  });

  it('有录制入口时最窄侧栏仍能放下更新按钮，收起时标签页也让开两个入口', () => {
    const header = { isMac: true, isWindowMaximized: false, hasRecordingControl: true };
    const sidebarOccupiedWidth = computeHeaderSidebarMinWidth(header);
    expect(computeHeaderUpdateEntryAvailableWidth({ ...header, sidebarOccupiedWidth })).toBe(HEADER_LEFT_ACTIONS.buttonSize);
    const geometry = computeHeaderPaneGeometry({ ...header, sidebarOccupiedWidth: 0, sidebarTargetWidth: 0, rightPaneWidth: 0, updateEntryWidth: 80 });
    expect(geometry.mainPaneLeft).toBe(computeHeaderUpdateEntryStart(header) + 80 + HEADER_LEFT_ACTIONS.paneGap);
    expect(computeHeaderUpdateEntryStart(header)).toBeGreaterThan(computeHeaderUpdateEntryStart({ ...header, hasRecordingControl: false }));
  });

  it('侧栏下限放得下收成图标的更新入口和分隔线热区', () => {
    // 142 起点 + 24 图标 + 4 热区；侧栏自身的基础下限是 200，由 ui store 取较大值。
    expect(computeHeaderSidebarMinWidth({ isMac: true, isWindowMaximized: false })).toBe(170);
    // 全屏或其他平台没有窗口按钮占位，起点在 70。
    expect(computeHeaderSidebarMinWidth({ isMac: true, isWindowMaximized: true })).toBe(98);
    expect(computeHeaderSidebarMinWidth({ isMac: false, isWindowMaximized: false })).toBe(98);
  });

  it('侧栏收起时主 pane 让开更新入口，展开时不受它影响', () => {
    expect(computeHeaderLeftChromeWidth({ isMac: true, isWindowMaximized: false, updateEntryWidth: 80 })).toBe(234);

    expect(computeHeaderPaneGeometry({
      isMac: true,
      isWindowMaximized: false,
      sidebarOccupiedWidth: 0,
      sidebarTargetWidth: 0,
      rightPaneWidth: 0,
      updateEntryWidth: 80,
    }).mainPaneLeft).toBe(234);

    expect(computeHeaderPaneGeometry({
      isMac: true,
      isWindowMaximized: false,
      sidebarOccupiedWidth: 200,
      sidebarTargetWidth: 200,
      rightPaneWidth: 0,
      updateEntryWidth: 24,
    }).mainPaneLeft).toBe(200);
  });

  it('侧栏收放途中主 pane 始终让开更新入口，左缘只朝一个方向走', () => {
    const mainPaneLefts = (occupiedWidths: number[], sidebarTargetWidth: number) => occupiedWidths.map(sidebarOccupiedWidth => (
      computeHeaderPaneGeometry({
        isMac: true,
        isWindowMaximized: false,
        sidebarOccupiedWidth,
        sidebarTargetWidth,
        rightPaneWidth: 0,
        updateEntryWidth: 80,
      }).mainPaneLeft
    ));
    // 收起：跟着侧栏走到入口右边就停，不先盖过去再退回来。
    expect(mainPaneLefts([500, 320, 180, 40, 0], 0)).toEqual([500, 320, 234, 234, 234]);
    // 展开：侧栏越过入口之前停在原处，不先跳回去盖住入口。
    expect(mainPaneLefts([0, 40, 180, 320, 500], 500)).toEqual([234, 234, 234, 320, 500]);
  });

  it('侧栏展开停稳时，入口后面的留白不会把主 pane 推出侧栏', () => {
    // 侧栏 226 正好放得下完整的“重启更新”，加上收起时才需要的 12px 留白是 234。
    const header = { isMac: true, isWindowMaximized: false };
    expect(computeHeaderUpdateEntryAvailableWidth({ ...header, sidebarOccupiedWidth: 226 })).toBe(80);
    expect(computeHeaderPaneGeometry({
      ...header, sidebarOccupiedWidth: 226, sidebarTargetWidth: 226, rightPaneWidth: 0, updateEntryWidth: 80,
    }).mainPaneLeft).toBe(226);
  });
});
