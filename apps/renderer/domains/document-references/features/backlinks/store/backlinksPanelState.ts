import { shallowRef } from 'vue';
import type { BacklinksPanelState } from '../definitions/backlinksPanel';
export function createBacklinksPanelState() {
  const state = shallowRef<BacklinksPanelState>({
    phase: 'loading',
    documentCount: 0,
    references: [],
    mentions: [],
    mentionPhrase: null,
    mentionsTruncated: false,
    error: false,
    linking: false,
    linkNotice: null,
  });
  return {
    state,
    set(value: BacklinksPanelState): void {
      state.value = value;
    },
  };
}
