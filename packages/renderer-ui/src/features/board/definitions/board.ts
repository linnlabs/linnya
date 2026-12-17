/**
 * 看板的样式原语：按一个字段分列、卡片与知识库、画廊的内容卡片同一外观（发丝描边、圆角、轻阴影）。
 * 只给外观，不给组件：分列、拖放、卡片里放什么都由调用方决定，所以调用方按这组类名自己搭结构。
 *
 * 结构：root > lane > head（laneIcon、name、count）、dropLine、cards > card > cardHead（title、more）、tags、meta。
 * 状态类由调用方挂，一律经下面的常量引用，不手写字符串：
 * - root：`canScrollLeft` / `canScrollRight`（两侧还有列时淡出边缘）、`dragging`（拖动中）；
 * - lane：`dropTarget`（拖到这一列上）；
 * - card：`source`（被拖起的原卡片变淡）、`menuOpen`（卡片菜单打开时常显 more）。
 * root 上用 `BOARD_LANES_PROPERTY` 写列数，每列等宽、最窄 220px。
 */
export const BOARD_CLASSES = {
  root: 'linnya-ui-board',
  /**
   * 拖动中（卡片显示抓手）。包内样式用到的类名，插件的 CSS 都不能再写（边界门禁），
   * 所以状态类一律带 `linnya-ui-` 前缀；裸的 is-dragging 已被插件自己的拖放区使用。
   */
  dragging: 'linnya-ui-board--dragging',
  /** 横向左侧还有列：淡出左缘提示可以滚动。 */
  canScrollLeft: 'linnya-ui-can-scroll-left',
  /** 横向右侧还有列：淡出右缘提示可以滚动。 */
  canScrollRight: 'linnya-ui-can-scroll-right',
  /** 拖到这一列上：列底色变浅。 */
  dropTarget: 'linnya-ui-is-drop-target',
  /** 被拖起的原卡片：变淡，留出位置感。 */
  source: 'linnya-ui-is-source',
  /** 卡片菜单打开：更多按钮常显。 */
  menuOpen: 'linnya-ui-is-menu-open',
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
  /** 卡片右上角的更多按钮：不占标题宽度，指到、聚焦或菜单打开时才盖在右上角。 */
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
