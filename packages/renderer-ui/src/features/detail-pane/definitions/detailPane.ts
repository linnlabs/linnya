/**
 * 详情栏的样式原语：主从界面右侧的一栏，左侧一条细线隔开，不做卡片，内容超出时自己纵向滚动。
 * 只给外观：栏宽、与表格的间距、窄窗口时收起都属于所在页面的布局，由调用方在自己的类上写。
 *
 * 结构：root > head（title 与调用方的操作按钮）、meta、note、body > section > label（labelCount）。
 * 状态类由调用方挂，经常量 `stale` 引用：加在 body 上（改选另一项后新详情还没到，超过 300ms 才把旧内容变淡）。
 */
export const DETAIL_PANE_CLASSES = {
  root: 'linnya-ui-detail-pane',
  head: 'linnya-ui-detail-pane__head',
  title: 'linnya-ui-detail-pane__title',
  /** 标题下的一行说明。 */
  meta: 'linnya-ui-detail-pane__meta',
  /** 与 meta 同一外观的提示，例如读取失败。 */
  note: 'linnya-ui-detail-pane__note',
  body: 'linnya-ui-detail-pane__body',
  /** 加在 body 上：改选后新详情还没到，旧内容延迟变淡。 */
  stale: 'linnya-ui-is-stale',
  section: 'linnya-ui-detail-pane__section',
  label: 'linnya-ui-detail-pane__label',
  /** 分区标题后面的数量，等宽数字。 */
  labelCount: 'linnya-ui-detail-pane__label-count',
} as const;
