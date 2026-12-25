export interface ColorEditorProps {
  /** 打开时的颜色（#RRGGBB）；没有颜色时从黑色开始。组件挂载后只改草稿，按“应用”才交还。 */
  readonly initialColor?: string | null;
  readonly disabled?: boolean;
}
