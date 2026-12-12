/**
 * Slides 内部局部引用的 VueKonva 组件集合。
 * 由 Slides 插件自己承载 Konva 渲染绑定，避免 Host 入口静态引入 vue-konva/konva，
 * 同时消除 Host 与插件各自携带一份 Konva 导致的 "Several Konva instances" 警告。
 */
export {
  Ellipse as VEllipse,
  Group as VGroup,
  Image as VImage,
  Layer as VLayer,
  Line as VLine,
  Path as VPath,
  Rect as VRect,
  Shape as VShape,
  Stage as VStage,
  Text as VText,
} from 'vue-konva';
