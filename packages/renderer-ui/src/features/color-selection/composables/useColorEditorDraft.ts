import type { Hsv } from '@linnya/color-core';
import { computed, ref } from 'vue';
import { formatHsvHex, normalizeHexColor, readHexHsv } from '../functions/colorEditor';

/** 取色区、色相条与色号是同一份草稿的三个入口。 */
export function useColorEditorDraft(initialColor: string | null | undefined) {
  const initial = normalizeHexColor(initialColor ?? '') ?? '#000000';
  const hexDraft = ref(initial);
  const hsv = ref<Hsv>(readHexHsv(initial));
  const draftColor = computed(() => formatHsvHex(hsv.value));
  /** 色号没输完整时为 null，不能拿上一次的颜色代替。 */
  const validColor = computed(() => normalizeHexColor(hexDraft.value));

  function setHex(value: string): void {
    hexDraft.value = value;
    const normalized = normalizeHexColor(value);
    if (normalized) hsv.value = readHexHsv(normalized);
  }

  function setHsv(value: Hsv): void {
    // 直接保留坐标：灰色和黑色反算不出色相、饱和度，拖到边上再拖回来会跳色。
    hsv.value = value;
    hexDraft.value = formatHsvHex(value);
  }

  return { hexDraft, hsv, draftColor, validColor, setHex, setHsv };
}
