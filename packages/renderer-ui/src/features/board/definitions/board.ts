/**
 * 看板的样式原语：按一个字段分列、卡片是纸（直角、无边、贴地阴影）。
 * 只给外观，不给组件：分列、拖放、卡片里放什么都由调用方决定，所以调用方按这组类名自己搭结构。
 *
 * 结构：root > lane > head（laneIcon、name、count）、dropLine、cards > card > cardHead（title、more）、tags、meta。
 * 状态类由调用方挂：
 * - root：`can-scroll-left` / `can-scroll-right`（两侧还有列时淡出边缘）；拖动中挂 `BOARD_CLASSES.dragging`；
 * - lane：`is-drop-target`（拖到这一列上）；
 * - card：`is-source`（被拖起的原卡片变淡）、`is-menu-open`（卡片菜单打开时常显 more）。
 * root 上用 `BOARD_LANES_PROPERTY` 写列数，每列等宽、最窄 220px。
 */
export const BOARD_CLASSES = {
  root: 'linnya-ui-board',
  /**
   * 拖动中（卡片显示抓手）。不用通用的 is-dragging：包内样式用到的类名插件都不能再写，
   * is-dragging 已被插件自己的拖放区使用。
   */
  dragging: 'linnya-ui-board--dragging',
  lane: 'linnya-ui-board__lane',
  /** “没填”的那一列：列头降一档，放在最后由调用方决定。 */
  laneUnset: 'linnya-ui-board__lane--unset',
  head: 'linnya-ui-board__head',
  /** 列头图标只定尺寸；颜色表达的含义（例如进度）归调用方。 */
  laneIcon: 'linnya-ui-board__lane-icon',
  name: 'linnya-ui-board__name',
  count: 'linnya-ui-board__count',
  dropLine: 'linnya-ui-board__drop-line',
  cards: 'linnya-ui-board__cards',
  card: 'linnya-ui-board__card',
  /** 跟着指针走的那张卡片，与 card 一起挂，放进 body。 */
  cardFloating: 'linnya-ui-board__card--floating',
  cardHead: 'linnya-ui-board__card-head',
  title: 'linnya-ui-board__title',
  /** 卡片右上角的更多按钮：指到、聚焦或菜单打开时才显示。 */
  more: 'linnya-ui-board__more',
  tags: 'linnya-ui-board__tags',
  /** 卡片底部的一行说明；第二行起用 metaQuiet 再降一档。 */
  meta: 'linnya-ui-board__meta',
  metaQuiet: 'linnya-ui-board__meta--quiet',
} as const;

/** 卡片列表 TransitionGroup 的 name：换列、增删时卡片滑动淡入淡出。 */
export const BOARD_CARD_TRANSITION = 'linnya-ui-board-card';

/** 拖动期间挂在 body 上，指针离开看板也保持抓手、不选中文字。 */
export const BOARD_BODY_DRAGGING_CLASS = 'linnya-ui-board-is-dragging';

/** root 上写列数的 CSS 变量。 */
export const BOARD_LANES_PROPERTY = '--linnya-ui-board-lanes';
