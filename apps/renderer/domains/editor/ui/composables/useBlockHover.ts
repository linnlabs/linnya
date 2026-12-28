import { useTimer } from '@linnya/renderer-ui';
import { readonly, ref } from 'vue';

/** 鼠标从块移到旁边的悬浮工具栏要经过一段空隙，晚一点才算离开。 */
const LEAVE_DELAY_MS = 200;

/** 鼠标是否停在这一块上。 */
export function useBlockHover() {
  const isHovered = ref(false);
  const leaveTimer = useTimer();

  return {
    isHovered: readonly(isHovered),
    onPointerEnter: (): void => {
      leaveTimer.cancel();
      isHovered.value = true;
    },
    onPointerLeave: (): void => {
      leaveTimer.start(() => { isHovered.value = false; }, LEAVE_DELAY_MS);
    },
    cleanupHoverTimer: leaveTimer.cancel,
  };
}
