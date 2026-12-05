import { z } from 'zod';
export const CanvasPreferencesSchema = z
  .object({
    material: z.enum(['paper', 'card']),
    overview: z.enum(['titles', 'thumbnails']),
    wheelZoom: z.boolean(),
    snapping: z.boolean(),
    wheelSuggestionSeen: z.boolean().default(false),
    /** 画布背景的点阵底纹。后加的字段带默认值，早先存下的偏好照常读入。 */
    grid: z.boolean().default(true),
    /** 底栏小地图默认收起；用户开关一次后记住，所有画布共用。 */
    minimap: z.boolean().default(false),
  })
  .strict();
export type CanvasPreferences = z.infer<typeof CanvasPreferencesSchema>;
export const DEFAULT_CANVAS_PREFERENCES: CanvasPreferences = {
  material: 'card',
  overview: 'titles',
  wheelZoom: false,
  snapping: true,
  wheelSuggestionSeen: false,
  grid: true,
  minimap: false,
};
