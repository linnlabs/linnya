import { DEFAULT_MAX_PHYSICAL_BODY_HEIGHT } from '../functions/rowPositionMapping';

const PROBE_REQUESTED_HEIGHT = 100_000_000;
const SAFETY_MARGIN_PX = 65_536;
const MIN_VALID_MEASURED_HEIGHT = 200_000;

let cachedRuntimeCap: number | null = null;

/**
 * 在当前浏览器/Electron 运行时实测真实可滚动高度上限，并扣除安全余量。
 * 同一窗口内只测一次，避免重复触发整页布局。
 */
export function measureRuntimeMaxPhysicalBodyHeight(): number {
  if (cachedRuntimeCap !== null) return cachedRuntimeCap;
  if (typeof document === 'undefined' || !document.body) {
    return DEFAULT_MAX_PHYSICAL_BODY_HEIGHT;
  }

  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.width = '1px';
  probe.style.height = '100px';
  probe.style.overflow = 'auto';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';

  const spacer = document.createElement('div');
  spacer.style.width = '1px';
  spacer.style.height = `${PROBE_REQUESTED_HEIGHT}px`;
  probe.appendChild(spacer);
  document.body.appendChild(probe);

  const measured = probe.scrollHeight;
  document.body.removeChild(probe);

  // 无真实排版引擎的测试环境（如 jsdom）返回 0，此时退回默认上限。
  if (measured < MIN_VALID_MEASURED_HEIGHT) {
    return DEFAULT_MAX_PHYSICAL_BODY_HEIGHT;
  }

  cachedRuntimeCap = Math.max(
    1_000_000,
    Math.min(measured - SAFETY_MARGIN_PX, DEFAULT_MAX_PHYSICAL_BODY_HEIGHT)
  );
  return cachedRuntimeCap;
}
