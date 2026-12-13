import { isRecord } from './valueRecord';
import type { ShapeGeometrySpec } from './shapeGeometry';
import type { BrushArtworkIntent, BrushArtworkSourceRef } from './brushArtwork';
import type { SlideLayout } from './deckSpec/slideSize';
import type { SlidesManualEditsInput } from './authoringEditing';
import type {
  SvgGraphicAuthoringSource,
  SvgGraphicFit,
} from './svgGraphic';

export type LayoutDisplayValue = string | number | boolean;
export type LayoutTextAlign = 'left' | 'center' | 'right';
export type LayoutVerticalAlign = 'top' | 'middle' | 'bottom';

export type LayoutTextLineSpacingInput =
  | { kind: 'multiple'; value: number }
  | { kind: 'exactPt'; value: number };

/** 富文本 run 的局部样式。行距是段落属性，run 上没有对应；整框行距写在 Text 的 lineHeight 上。 */
export interface LayoutTextRunStyleInput {
  fontSize?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  align?: LayoutTextAlign;
  valign?: LayoutVerticalAlign;
  /** 字间距，单位为 pt。 */
  letterSpacing?: number;
}

/** 整段文字或表格单元格的样式：在 run 样式之上多一个行距。 */
export interface LayoutTextStyleInput extends LayoutTextRunStyleInput {
  lineSpacing?: LayoutTextLineSpacingInput;
}

export interface LayoutPlainTextRun {
  text: string;
  style?: LayoutTextRunStyleInput;
}

export interface LayoutFormulaTextRun {
  formula: string | {
    latex: string;
    altText?: string;
  };
  style?: LayoutTextRunStyleInput;
}

export type LayoutTextRun = LayoutPlainTextRun | LayoutFormulaTextRun;

export type LayoutChartType =
  | 'bar'
  | 'line'
  | 'pie'
  | 'doughnut'
  | 'scatter'
  | 'area'
  | 'radar'
  | 'combo';

export type LayoutChartPresetName =
  | 'clean-column'
  | 'stacked-column'
  | 'horizontal-bar'
  | 'stacked-bar'
  | 'smooth-line'
  | 'straight-line'
  | 'area'
  | 'pie'
  | 'doughnut'
  | 'radar'
  | 'radar-filled'
  | 'scatter';

export type LayoutChartLegendPosition = 'top' | 'bottom' | 'left' | 'right' | 'none';

export interface LayoutChartSeriesInput {
  name: string;
  values: number[];
  labels?: LayoutDisplayValue[];
  /** combo 中显式指定系列类型；bar 表示纵向柱。 */
  chartType?: 'bar' | 'line' | 'area';
  /** 默认 primary；secondary 必须同时声明 secondaryValueAxis。 */
  axis?: 'primary' | 'secondary';
  color?: string;
  lineWidth?: number;
  lineDash?: 'solid' | 'dash' | 'dot';
  marker?: 'none' | 'circle' | 'square' | 'diamond' | 'triangle';
  /** 按数据点顺序覆盖颜色，null 沿用系列色；仅柱/饼/环图。 */
  pointColors?: (string | null)[];
  showDataLabels?: boolean;
  dataLabelFormat?: string;
}

export interface LayoutChartCategoryAxis {
  title?: string;
  visible?: boolean;
  /** 标签旋转角度，-90 到 90 度。 */
  labelRotation?: number;
}

export interface LayoutChartValueAxis {
  title?: string;
  visible?: boolean;
  min?: number;
  max?: number;
  /** 主刻度间隔，必须大于零。 */
  majorUnit?: number;
  /** 数值格式，例如 0.0%、#,##0 或 0.0"亿元"；百分号使用 ASCII %。 */
  numberFormat?: string;
  showGridlines?: boolean;
}

/** 只表达图表自身语义，不决定图表或相邻说明在页面上的布局。 */
export interface LayoutChartControls {
  categoryAxis?: LayoutChartCategoryAxis;
  valueAxis?: LayoutChartValueAxis;
  secondaryValueAxis?: LayoutChartValueAxis;
  stacking?: 'none' | 'stacked' | 'percent';
  /** percentage/category 仅用于饼/环；不会把数值格式的 % 当作占比计算。 */
  dataLabelContent?: 'value' | 'percentage' | 'category';
  dataLabelPosition?: 'inside' | 'outside' | 'center';
}

/**
 * 图表的跨引擎样式语义。
 *
 * 这里只暴露前端预览和 PPTX 都能表达的稳定字段；不要把 ECharts
 * option 或 PptxGenJS 的原始配置直接放进 deck.js。
 */
export interface LayoutChartStyle {
  /** 图表内字体；字号和线宽均为 pt，不随图表盒自动缩放。 */
  fontFamily?: string;
  axisLabelFontSize?: number;
  categoryAxisLabelFontSize?: number;
  valueAxisLabelFontSize?: number;
  dataLabelFontSize?: number;
  legendFontSize?: number;
  /** 图例文字颜色。 */
  legendColor?: string;
  /** 绘图区背景颜色。 */
  plotBackgroundColor?: string;
  /** 折线宽度，单位 pt，必须大于零。 */
  seriesLineWidth?: number;
  /** 类目轴和数值轴标签的共同兜底颜色。 */
  axisLabelColor?: string;
  /** 类目轴标签颜色，未提供时回退到 axisLabelColor。 */
  categoryAxisLabelColor?: string;
  /** 数值轴标签颜色，未提供时回退到 axisLabelColor。 */
  valueAxisLabelColor?: string;
  /** 数据标签颜色。 */
  dataLabelColor?: string;
  /** 类目网格线和数值网格线的共同颜色。 */
  gridlineColor?: string;
}

export interface LayoutTableCellInput {
  text: LayoutDisplayValue;
  style?: LayoutTextStyleInput;
  fill?: string;
  colspan?: number;
  rowspan?: number;
}

export interface LayoutTableBorderInput {
  color: string;
  /** 边框粗细，单位为 pt。 */
  width: number;
}

export type LayoutTableCellValue = LayoutDisplayValue | LayoutTableCellInput;

/** 单元格内边距，单位为英寸：`x` 是左右，`y` 是上下；省略的一侧按表格密度自动取值。 */
export interface LayoutTableCellPaddingInput {
  x?: number;
  y?: number;
}

/** 从原图四边各裁掉的比例（0–1），省略的边不裁。先裁剪，再按 fitMode 放进盒子。 */
export interface LayoutImageCropInput {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/** 原图上的点（0–1，左上为 0,0）；cover 裁掉溢出时，取景窗尽量以它为中心。 */
export interface LayoutImageFocusInput {
  x: number;
  y: number;
}

/**
 * 图片、Shape、View 共用的阴影写法。`angle` 是度：0° 向右、顺时针增大（90° 向下），默认 45°；
 * `distance` / `blur` 是 pt，默认 0；`opacity` 默认 0.3；`color` 默认黑。
 */
export interface LayoutImageVisualShadowInput {
  color?: string;
  blur?: number;
  angle?: number;
  distance?: number;
  opacity?: number;
}

export interface LayoutThemeInput {
  colors?: Record<string, string>;
  fonts?: {
    major: string;
    minor: string;
  };
  /** 字体面向的放映环境：`office`（默认，Windows 与 Mac 的 PowerPoint）或 `local`（只在本机放映）。 */
  fontTarget?: 'office' | 'local';
  chart?: {
    /** 图表系列色，非空。常从 direction.palette.chart 取值，那里是 string[]，所以这里不用元组；非空由运行时校验。 */
    palette: string[];
  };
  /** 本稿声明的视觉方向，供 inspect 逐页对照；不影响渲染与导出。 */
  direction?: LayoutDirectionInput;
  /**
   * 阅读方式，决定 inspect 的字号下限（13.333in 宽为基准，按页宽折算）：
   * `present` 讲的稿，正文 ≥ 18pt；`mixed` 混合（缺省），正文 ≥ 14pt；`read` 读的稿，正文 ≥ 12pt。
   * 不影响渲染与导出。
   */
  reading?: 'present' | 'mixed' | 'read';
}

export interface LayoutDirectionInput {
  /** 照抄 ppt_direction 返回的 drawId。 */
  drawId: string;
  /** ppt_direction 给的是一套手法时，照抄返回的 cardId；和 inspiration 只写一个。 */
  cardId?: string;
  /** ppt_direction 给的是灵感时，照抄返回里写好的 { id, version, cover }；和 cardId 只写一个。 */
  inspiration?: { id: string; version: number; cover?: string };
  palette: {
    /** 页面背景色（#RRGGBB）；第二个起可以是封面、章节页使用的反色底。 */
    backgrounds: string[];
    /** 正文墨色（#RRGGBB）。 */
    ink: string;
    /** 次要文字色（#RRGGBB）。 */
    muted?: string;
    /** 强调色（#RRGGBB），最多 6 个。 */
    accents: string[];
    /** 图表系列色（#RRGGBB），最多 8 个；不写时图表色从 accents 取。 */
    chart?: string[];
  };
  /**
   * 配色来源。取自 `linnya palette suggest` 时写这一套的 id 和排除色相（OKLCH 度数，起止可跨 0°，如 [[315, 15]]）；
   * 图里取不出颜色写 `{ unavailable: 'no_subject_color' }`，最后没用照片写 `{ unavailable: 'no_photos' }`；
   * 照用灵感的固定配色写 `{ source: 'inspiration' }`。
   * direction 通常先写成顶部常量，常量里的字面量会被放宽，这里不用元组和字面量联合，取值由运行时校验。
   */
  imagePalette?:
    | { id: string; excludedHues: number[][] }
    | { unavailable: string }
    | { source: string };
  /** 全稿实际使用的字体族，与文字的 fontFamily 写法一致。 */
  fonts: string[];
}

export interface FlexProps {
  /** 正数 N 表示 grow=N、shrink=1、basis=0；无 flex 的显式主轴尺寸不收缩。 */
  flex?: number;
  width?: number | string;
  height?: number | string;
  /** width 的 PPT 风格别名。 */
  w?: number | string;
  /** height 的 PPT 风格别名。 */
  h?: number | string;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  margin?: number | EdgeInsets;
  marginTop?: number;
  marginBottom?: number;
  marginLeft?: number;
  marginRight?: number;
  position?: 'absolute' | AbsolutePositionBox;
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  /** left 的 PPT 风格别名；出现坐标字段时自动使用绝对定位。 */
  x?: number;
  /** top 的 PPT 风格别名；出现坐标字段时自动使用绝对定位。 */
  y?: number;
}

export interface AbsolutePositionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EdgeInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface LayoutSourceMetadata {
  readonly _sourceSpan?: {
    startLine: number;
    endLine: number;
  };
}

/** deck.js 显式声明的稳定作者对象身份；不从 sourceSpan 或执行顺序推导。 */
export interface LayoutAuthoringTargetConfig {
  editKey?: string;
}

export interface LayoutBorderInput {
  color: string;
  width: number;
  dash?: 'solid' | 'dash' | 'dot';
}

export interface LayoutTextStroke {
  color: string;
  /** pt，大于 0。 */
  width: number;
}

export interface ContainerDecoration {
  backgroundColor?: string;
  border?: LayoutBorderInput;
  borderRadius?: number;
  opacity?: number;
  /** 画框投影，跟着圆角轮廓走；需要同时有 `backgroundColor` 或 `border`。 */
  shadow?: LayoutImageVisualShadowInput;
}

export interface LayoutGradientStop {
  color: string;
  position: number;
  /** 0 表示透明，1 表示不透明。 */
  opacity?: number;
}

export type LayoutGradientDirection =
  | 'to-right' | 'to-bottom-right' | 'to-bottom' | 'to-bottom-left'
  | 'to-left' | 'to-top-left' | 'to-top' | 'to-top-right';

export type LayoutLinearGradient = {
  type: 'linear';
  stops: [LayoutGradientStop, LayoutGradientStop, ...LayoutGradientStop[]];
  rotateWithShape?: boolean;
} & (
  | {
    /** 0° 向右、90° 向下，顺时针；不同于 CSS。非正方形按 OOXML scaled 语义缩放方向。 */
    angle: number;
    direction?: never;
  }
  | {
    /** 语义方向，与 angle 二选一；日常创作优先使用。 */
    direction: LayoutGradientDirection;
    angle?: never;
  }
);

export interface LayoutRadialGradient {
  type: 'radial';
  stops: [LayoutGradientStop, LayoutGradientStop, ...LayoutGradientStop[]];
  center?: { x: number; y: number };
  radius?: { x: number; y: number };
  rotateWithShape?: boolean;
}

export type LayoutGradient = LayoutLinearGradient | LayoutRadialGradient;

export type LayoutShapeFillInput =
  | string
  | {
      color: string;
      /** 0 表示不透明，100 表示完全透明。 */
      transparency?: number;
    }
  | LayoutGradient;

export type LayoutShapeStroke =
  | {
      color: string;
      width: number;
      dash?: 'solid' | 'dash' | 'dot';
      paint?: never;
    }
  | {
      paint: LayoutLinearGradient;
      width: number;
      dash?: 'solid' | 'dash' | 'dot';
      color?: never;
    };

export type LayoutSlideBackground =
  | string
  | { color: string; image?: never; gradient?: never }
  | { image: LayoutImageSourceInput; color?: never; gradient?: never }
  | { gradient: LayoutGradient; color?: never; image?: never };

export interface LayoutSlideConfig extends FlexProps, ContainerDecoration {
  /** 文稿内稳定且唯一的页面身份。 */
  slideKey?: string;
  background?: LayoutSlideBackground;
  notes?: string;
}

export interface LayoutSlideNode extends LayoutSlideConfig, LayoutSourceMetadata {
  /** sandbox 插桩生成的新增作者 literal 定位，不属于手写配置。 */
  readonly _insertedObjectLocations?: Readonly<Record<string, { startLine: number; endLine: number }>>;
  readonly _type: 'Slide';
  readonly children: readonly LayoutNode[];
}

export interface LayoutViewConfig extends FlexProps, ContainerDecoration, LayoutAuthoringTargetConfig {
  flexDirection?: 'column' | 'row';
  padding?: number | EdgeInsets;
  gap?: number;
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around';
}

export interface LayoutViewNode extends LayoutViewConfig, LayoutSourceMetadata {
  readonly _type: 'View';
  readonly children: readonly LayoutNode[];
}

export type LayoutContainerNode = LayoutSlideNode | LayoutViewNode;

export type LayoutImageSourceRef =
  | { kind: 'external_url'; url: string }
  | { kind: 'data_uri'; dataUri: string }
  | { kind: 'local_path'; path: string }
  | { kind: 'generated_asset'; assetId: string }
  | { kind: 'document_asset'; assetId: string }
  | BrushArtworkSourceRef;

export type LayoutImageSourceInput = LayoutImageSourceRef | string;

/** @deprecated 使用 LayoutViewNode + flexDirection: 'column'。 */
export type LayoutVStackNode = LayoutViewNode;
/** @deprecated 使用 LayoutViewNode + flexDirection: 'row'。 */
export type LayoutHStackNode = LayoutViewNode;

/**
 * Text 的横向约束决定换行语义：Flex 流中的 Text 或显式 width/maxWidth/左右边界
 * 使用固定盒宽并自动换行；绝对定位且没有横向约束时，盒宽跟随内容，只响应显式换行符。
 */
export interface LayoutTextConfig extends FlexProps, LayoutAuthoringTargetConfig {
  /** 文本框内边距（英寸）。数字设四边；对象只覆盖指定边。默认横向各 0.1、纵向各 0.05，窄标签可设 0。 */
  padding?: number | EdgeInsets;
  /**
   * 文字角色，决定 inspect 用哪一档字号下限。
   * `footnote` / `source` / `page-number`：页边辅助信息，不计入正文的字体层级与字体族数量；
   * `caption` / `label`：图注、图上标签等小字说明；
   * `decoration`：不供阅读的装饰字，例如铺在照片上的巨型序号、淡化水印字。可以与其他元素叠放，
   * 不计入字体层级、字体族与对比度检查，字号下限仍按正文。不写按正文检查。
   */
  role?: 'footnote' | 'source' | 'page-number' | 'caption' | 'label' | 'decoration';
  /** 允许超出画布的英寸数，默认零；装饰字有意贴边出血时写。 */
  bleed?: number;
  content?: string | LayoutTextRun[];
  fontSize?: number;
  fontWeight?: 'bold' | 'normal' | number;
  fontStyle?: 'italic' | 'normal';
  textDecoration?: 'underline' | 'none';
  color?: string;
  fontFamily?: string;
  textAlign?: LayoutTextAlign;
  verticalAlign?: LayoutVerticalAlign;
  /**
   * 文字方向。`vertical-rl` 为原生竖排：汉字直立、西文旋转、列从右向左，导出为 PowerPoint 竖排文本框。
   * 不写 height 时每段一列、盒子随内容；写 height 时按高度自动换列。竖排时 textAlign 控制列内上/中/下，
   * verticalAlign 的 top/middle/bottom 控制列组靠右/居中/靠左。不支持行内公式。
   */
  writingMode?: 'horizontal-tb' | 'vertical-rl';
  /** 行高倍数。行距是段落属性，对整个文本框生效；富文本 run 不单独设置行距。 */
  lineHeight?: number;
  /** 字间距，单位为 pt。 */
  letterSpacing?: number;
  backgroundColor?: string;
  border?: LayoutBorderInput;
  /**
   * 字形填充：线性渐变（写法同 Shape fill 的 linear），或 `"none"` 只留描边的空心字。
   * 纯色仍写 `color`，两者只写一个；渐变按每行文字铺开：同一行的多段共用一条，换行后重新开始。
   */
  fill?: LayoutLinearGradient | 'none';
  /** 字形描边，width 单位 pt；`fill: "none"` 时必须写。 */
  stroke?: LayoutTextStroke;
  /** 字形投影，写法同 Image.shadow。 */
  shadow?: LayoutImageVisualShadowInput;
  /** 字形不透明度 0–1，只作用于填充和描边，不影响投影。 */
  opacity?: number;
  /** @deprecated 使用 fontWeight: 'bold'。 */
  bold?: boolean;
  /** @deprecated 使用 fontStyle: 'italic'。 */
  italic?: boolean;
  /** @deprecated 使用 textDecoration: 'underline'。 */
  underline?: boolean;
  /** @deprecated 使用 textAlign。 */
  align?: LayoutTextAlign;
  /** @deprecated 使用 verticalAlign。 */
  valign?: LayoutVerticalAlign;
  /** @deprecated 使用 lineHeight。 */
  lineSpacing?: number;
}

export interface LayoutTextNode extends LayoutTextConfig, LayoutSourceMetadata {
  readonly _type: 'Text';
}

export interface LayoutShapeConfig extends FlexProps, LayoutAuthoringTargetConfig {
  /** 声明背景或装饰意图，参与空间诊断；不改变无障碍语义。 */
  role?: 'background' | 'decoration';
  /** 允许超出画布的英寸数，默认零。 */
  bleed?: number;
  geometry?: ShapeGeometrySpec;
  /** 对卡片下方已经绘制的页面内容进行高斯模糊，半径单位为 pt。 */
  backdrop?: { blur: number };
  fill?: LayoutShapeFillInput;
  border?: LayoutShapeStroke;
  borderRadius?: number;
  opacity?: number;
  rotate?: number;
  /** 投影跟着 `geometry` 的轮廓走。 */
  shadow?: LayoutImageVisualShadowInput;
  content?: string | LayoutPlainTextRun[];
}

export interface LayoutShapeNode extends LayoutShapeConfig, LayoutSourceMetadata {
  readonly _type: 'Shape';
}

export interface LayoutChartConfig extends FlexProps, LayoutChartControls, LayoutAuthoringTargetConfig {
  preset?: LayoutChartPresetName;
  chartType?: LayoutChartType;
  categories?: LayoutDisplayValue[];
  series?: LayoutChartSeriesInput[];
  /** @deprecated 使用 chartType、categories 与 series。 */
  chartData?: LayoutChartDataLike;
  showDataLabels?: boolean;
  dataLabelFormat?: string;
  legendPosition?: LayoutChartLegendPosition;
  chartStyle?: LayoutChartStyle;
}

export interface LayoutChartNode extends LayoutChartConfig, LayoutSourceMetadata {
  readonly _type: 'Chart';
}

/** @deprecated 使用 chartType、categories 与 series。 */
export interface LayoutChartDataLike {
  chartType?: LayoutChartType;
  categories?: LayoutDisplayValue[];
  labels?: LayoutDisplayValue[];
  xLabels?: LayoutDisplayValue[];
  xAxisLabels?: LayoutDisplayValue[];
  series?: LayoutChartSeriesInput[];
  datasets?: LayoutChartSeriesInput[];
}

/** @deprecated 使用 headers 与 rows。 */
export interface LayoutTableDataLike {
  headers?: LayoutTableCellValue[];
  rows?: LayoutTableCellValue[][];
  body?: LayoutTableCellValue[][];
  data?: LayoutTableCellValue[][];
}

export interface LayoutTableConfig extends FlexProps, LayoutAuthoringTargetConfig {
  headers?: LayoutTableCellValue[];
  rows?: LayoutTableCellValue[][];
  /** 整张表四边及内部网格线的统一描边。 */
  border?: LayoutTableBorderInput;
  /**
   * 各列宽度的相对比例，个数等于列数（合并单元格按它占据的列计），每个数都大于 0。
   * 只决定表格宽度怎样分给各列；比例之和等于表格宽度（英寸）时就是逐列英寸。
   * 不写时按内容自动分配。
   */
  columnWidths?: number[];
  /**
   * 单元格内边距，单位为英寸，取值 0–0.5：一个数表示四边相同，`{ x, y }` 分别设左右与上下。
   * 不写时按表格密度自动取 0.03–0.05。表格被压缩时与字号同比缩小。
   */
  cellPadding?: number | LayoutTableCellPaddingInput;
  /** @deprecated 使用 headers 与 rows。 */
  tableData?: LayoutTableDataLike;
}

export interface LayoutTableNode extends LayoutTableConfig, LayoutSourceMetadata {
  readonly _type: 'Table';
}

export interface LayoutImageConfig extends FlexProps, LayoutAuthoringTargetConfig {
  role?: 'background' | 'decoration';
  /** 允许超出画布的英寸数，默认零。 */
  bleed?: number;
  src?: LayoutImageSourceInput;
  alt?: string;
  fitMode?: 'cover' | 'contain' | 'crop';
  crop?: LayoutImageCropInput;
  focus?: LayoutImageFocusInput;
  /** `"circle"`，或与 Shape `geometry` 相同的写法；套在图片实际画面框上。 */
  maskShape?: 'rect' | 'circle' | ShapeGeometrySpec;
  /** 沿取景后图片或 maskShape 的轮廓向内羽化，单位 pt，0–100；省略或 0 保留硬边。 */
  softEdge?: number;
  rounding?: boolean;
  /** 0 表示不透明，1 表示完全透明。 */
  transparency?: number;
  shadow?: LayoutImageVisualShadowInput;
  /** 调色：去色、双色调、亮度对比。导出后仍是 PowerPoint 里可改可去掉的图片颜色与校正。 */
  adjust?: LayoutImageAdjust;
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export interface LayoutImageAdjust {
  /** 去色成灰度；不能与 duotone 同写。 */
  grayscale?: boolean;
  /**
   * 双色调 [暗部色, 亮部色]：按亮度在两色之间映射，常用于统一一组照片或做单色调背景。
   * 写成普通数组即可（先存进变量也行），必须恰好两个颜色，编译时校验。
   */
  duotone?: string[];
  /** 亮度，-1–1，0 不变；0.2 已经明显变亮。 */
  brightness?: number;
  /** 对比度，-1 到小于 1，0 不变；正值更硬，负值更灰。 */
  contrast?: number;
}

export interface LayoutImageNode extends LayoutImageConfig, LayoutSourceMetadata {
  readonly _type: 'Image';
}

/** 受控声明式 Brush 绘制；运行时仍编译成普通 Image 节点。 */
export interface LayoutBrushArtworkConfig
  extends Omit<LayoutImageConfig, 'src'>, BrushArtworkIntent {}

export type LayoutSvgGraphicSourceInput = SvgGraphicAuthoringSource | string;

export interface LayoutSvgGraphicConfig extends FlexProps, LayoutAuthoringTargetConfig {
  source?: LayoutSvgGraphicSourceInput;
  fit?: SvgGraphicFit;
  opacity?: number;
  rotate?: number;
  /** decorative 不为 true 时必须提供非空替代文本。 */
  altText?: string;
  decorative?: boolean;
}

export interface LayoutSvgGraphicNode extends LayoutSvgGraphicConfig, LayoutSourceMetadata {
  readonly _type: 'SvgGraphic';
}

export interface LayoutFormulaConfig extends FlexProps, LayoutAuthoringTargetConfig {
  /** 受控 LaTeX profile；不支持的命令会直接报错。 */
  latex: string;
  /** PowerPoint 原生公式字号，单位 pt。 */
  fontSize?: number;
  /** #RRGGBB。 */
  color?: string;
  align?: 'left' | 'center' | 'right';
  altText?: string;
}

export interface LayoutFormulaNode extends LayoutFormulaConfig, LayoutSourceMetadata {
  readonly _type: 'Formula';
}

export type LayoutSpacerConfig = FlexProps;

export interface LayoutSpacerNode extends LayoutSpacerConfig, LayoutSourceMetadata {
  readonly _type: 'Spacer';
}

export type LayoutLeafNode =
  | LayoutTextNode
  | LayoutShapeNode
  | LayoutChartNode
  | LayoutTableNode
  | LayoutImageNode
  | LayoutSvgGraphicNode
  | LayoutFormulaNode
  | LayoutSpacerNode;

export type LayoutNode = LayoutContainerNode | LayoutLeafNode;

export interface FlexComposeInput {
  title: string;
  layout?: SlideLayout;
  theme?: LayoutThemeInput;
  manualEdits?: SlidesManualEditsInput;
  slides: LayoutSlideNode[];
}

export function isContainerNode(node: LayoutNode): node is LayoutContainerNode {
  return node._type === 'Slide' || node._type === 'View';
}

export function isLeafNode(node: LayoutNode): node is LayoutLeafNode {
  return !isContainerNode(node);
}


/**
 * 判断原始 compose 输入是否为布局树格式。
 * 只做形状判定，不加载 Yoga 或编译器，方便 sandbox profile 与工具管线共同复用。
 */
export function isFlexComposeInput(raw: unknown): raw is FlexComposeInput {
  if (!isRecord(raw)) return false;
  const slides = raw.slides;
  if (!Array.isArray(slides) || slides.length === 0) return false;
  return slides.every(
    (slide) => isRecord(slide) && slide._type === 'Slide' && Array.isArray(slide.children),
  );
}
