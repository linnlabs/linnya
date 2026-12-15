import type { CanvasViewportInsets } from '../../../kernel/navigation';

type ScreenBox = Pick<DOMRect, 'top' | 'bottom'>;

/**
 * 顶部命令条与底部控件栏各盖住舞台多高。两者都横贯舞台（底栏里的审阅条、缩放条、
 * 状态提示随时换行加高），所以只算上下，并按整条算：卡片落在它们那一横条里就可能被挡住。
 * 左右没有贴边的常驻浮层。
 */
export function canvasChromeInsets(input: {
  readonly stage: ScreenBox;
  readonly top: ScreenBox | null;
  readonly bottom: ScreenBox | null;
}): CanvasViewportInsets {
  const { stage, top, bottom } = input;
  return {
    top: top ? Math.max(0, top.bottom - stage.top) : 0,
    right: 0,
    bottom: bottom ? Math.max(0, stage.bottom - bottom.top) : 0,
    left: 0,
  };
}
