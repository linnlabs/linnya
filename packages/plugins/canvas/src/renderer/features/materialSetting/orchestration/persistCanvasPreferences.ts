import { watch } from 'vue';
import {
  CanvasPreferencesSchema,
  DEFAULT_CANVAS_PREFERENCES,
  type CanvasPreferences,
} from '../definitions/canvasPreferences';
import { useCanvasPreferencesStore } from '../store/canvasPreferencesStore';

const storageKey = 'linnya.canvas.preferences.v2';
const legacyStorageKey = 'linnya.canvas.preferences.v1';

/**
 * v1 写于默认卡片还是直角的时期。偏好是整份保存的：只要改过任何一项，当时的默认值 paper 就一起存下了，
 * 所以 v1 里的 paper 不代表用户选过直角。圆角成为默认后把 v1 的形状统一换成圆角一次，结果写进 v2；
 * 此后用户再选直角，留在 v2 里不再被改。
 * v1 原样保留：旧版本对字段做严格校验，读到 v2 新增的字段会直接报错。
 */
function readSavedPreferences(): CanvasPreferences | null {
  const saved = localStorage.getItem(storageKey);
  if (saved !== null) return CanvasPreferencesSchema.parse(JSON.parse(saved));
  const legacy = localStorage.getItem(legacyStorageKey);
  if (legacy === null) return null;
  const migrated = CanvasPreferencesSchema.parse({
    ...CanvasPreferencesSchema.parse(JSON.parse(legacy)),
    material: DEFAULT_CANVAS_PREFERENCES.material,
  });
  localStorage.setItem(storageKey, JSON.stringify(migrated));
  return migrated;
}

export function persistCanvasPreferences(): () => void {
  const store = useCanvasPreferencesStore();
  const saved = readSavedPreferences();
  if (saved !== null) store.replace(saved);
  return watch(
    () => store.preferences,
    value => localStorage.setItem(storageKey, JSON.stringify(value)),
    { flush: 'sync' }
  );
}
