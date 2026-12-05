// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import { persistCanvasPreferences } from '../orchestration/persistCanvasPreferences';
import { useCanvasPreferencesStore } from '../store/canvasPreferencesStore';

const V1 = 'linnya.canvas.preferences.v1';
const V2 = 'linnya.canvas.preferences.v2';
/** 默认还是直角时存下的偏好：用户只确认过滚轮提示，形状是随整份偏好一起落盘的默认值。 */
const legacyPaper = JSON.stringify({
  material: 'paper',
  overview: 'thumbnails',
  wheelZoom: true,
  snapping: false,
  wheelSuggestionSeen: true,
});

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it('从没存过偏好：用默认值（圆角、显示点阵），启动本身不写存储', () => {
  const stop = persistCanvasPreferences();
  expect(useCanvasPreferencesStore().preferences).toMatchObject({ material: 'card', grid: true });
  expect(localStorage.length).toBe(0);
  stop();
});

it('旧存档里的直角切到圆角一次，其余设置保留，新增的点阵与小地图取默认；旧存档原样留给旧版本', () => {
  localStorage.setItem(V1, legacyPaper);
  const stop = persistCanvasPreferences();
  expect(useCanvasPreferencesStore().preferences).toEqual({
    material: 'card',
    overview: 'thumbnails',
    wheelZoom: true,
    snapping: false,
    wheelSuggestionSeen: true,
    grid: true,
    minimap: false,
  });
  expect(JSON.parse(localStorage.getItem(V2) ?? 'null')).toMatchObject({ material: 'card' });
  expect(localStorage.getItem(V1)).toBe(legacyPaper);
  stop();
});

it('切换之后用户再选直角、打开小地图都会保住：下次启动读新存档，不再被旧存档或迁移改回', () => {
  localStorage.setItem(V1, legacyPaper);
  const stop = persistCanvasPreferences();
  const store = useCanvasPreferencesStore();
  store.replace({ ...store.preferences, material: 'paper', grid: false, minimap: true });
  stop();
  expect(localStorage.getItem(V1)).toBe(legacyPaper);

  setActivePinia(createPinia());
  const stopAgain = persistCanvasPreferences();
  expect(useCanvasPreferencesStore().preferences).toMatchObject({
    material: 'paper',
    grid: false,
    minimap: true,
    overview: 'thumbnails',
  });
  stopAgain();
});

it('旧存档里本来就是圆角的保持不变', () => {
  localStorage.setItem(V1, JSON.stringify({ ...JSON.parse(legacyPaper), material: 'card' }));
  const stop = persistCanvasPreferences();
  expect(useCanvasPreferencesStore().preferences.material).toBe('card');
  stop();
});
