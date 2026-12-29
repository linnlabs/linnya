import type {
  PresentationRenderModel,
  FontLineMetrics,
  FontMetricsProvider,
  RenderTextRun,
  RenderParagraph,
  RunAdvanceProvider,
  RunMeasureStyle,
  TextRenderNode,
} from '@plugin/slides/shared';
import {
  resolveTableCellLayouts,
  visitRenderNodes,
  TABLE_DEFAULT_CELL_PADDING,
} from '@plugin/slides/shared/renderModel';
import {
  layoutTextNode,
  prepareTextLayout,
  shapeTextMeasurementVariants,
  type PreparedFlowText,
  resolveTextLayoutContract,
  resolveTextLayoutFontScaleCandidates,
  resolveTextLayoutContractFromNode,
  resizeTextBoxForAutoFit,
  resizeVerticalTextBoxForAutoFit,
  segmentClusters,
} from '@plugin/slides/shared/textLayout';
import {
  defaultTextMeasureService,
  type ClusterAdvanceRequest,
  type PluginTextMeasureServicePort,
} from '@plugin/backend/textMeasurement';
import {
  collectRequiredGlyphCodePoints,
  resolveFont,
  type PluginFontMetadata,
  type PluginResolvedFont,
} from '@plugin/backend/fontResolution';

const DEFAULT_LAYOUT_FONT_FAMILY = 'Arial';
const DEFAULT_LAYOUT_FONT_SIZE_PT = 14;

type ClusterAdvanceMeasurePort = Pick<PluginTextMeasureServicePort, 'measureClusterAdvancesWithSource'>;

export async function prepareFlowTextMeasurements(model: PresentationRenderModel) {
  await prewarmTextLayoutForRenderModel(model);
  const provider = createTextMeasureRunAdvanceProvider(model);
  const metrics = createFontResolutionMetricsProvider();
  const result: Record<string, PreparedFlowText> = {};
  forEachTextNode(model, (node, profile) => {
    const id = node.layoutConstraintEvidence?.layoutNodeId;
    if (!id) throw new Error('Missing flow text layout identity.');
    result[id] = { paragraphs: node.paragraphs, padding: node.padding,
      preparedTextLayout: prepareTextLayout(node, 'generated', resolveDefaultFontFamily(node), provider, metrics, profile) };
  });
  return result;
}

export function applyTextLayoutToRenderModel(
  renderModel: PresentationRenderModel,
  provider: RunAdvanceProvider = createTextMeasureRunAdvanceProvider(renderModel),
  fontMetricsProvider: FontMetricsProvider = createFontResolutionMetricsProvider(),
  options: { readonly prepareEditingMeasurements?: boolean } = {},
): PresentationRenderModel {
  const sourceKind = resolveLayoutSourceKind(renderModel);
  forEachTextNode(renderModel, (node, profile, prepareEditing) => {
    const contract = resolveTextLayoutContractFromNode(node, {
      sourceKind,
      profile,
    });
    const inputBox = { ...node.box };
    const layout = layoutTextNode({
      paragraphs: node.paragraphs,
      contract,
      defaultFontFamily: resolveDefaultFontFamily(node),
    }, provider, fontMetricsProvider);
    if (contract.autoFitPolicy === 'resize-shape' && layout.writingMode === 'vertical-rl') {
      node.box = resizeVerticalTextBoxForAutoFit(node.box, layout, contract.verticalAlign);
    } else if (
      contract.autoFitPolicy === 'resize-shape'
      && layout.requiredHeightInches != null
    ) {
      node.box = resizeTextBoxForAutoFit(
        node.box,
        layout.requiredHeightInches,
        contract.verticalAlign,
      );
    }
    node.layout = layout;
    if (prepareEditing && options.prepareEditingMeasurements !== false) {
      node.preparedTextLayout = prepareTextLayout({ ...node, box: inputBox }, sourceKind, resolveDefaultFontFamily(node), provider, fontMetricsProvider, profile);
    }
  });
  for (const slide of renderModel.slides) {
    visitRenderNodes(slide.elements, ({ node }) => {
      if (node.kind !== 'table') return;
      for (const cellLayout of resolveTableCellLayouts(node)) {
        const cell = cellLayout.cell;
        const contract = resolveTextLayoutContract({
          profile: 'table-cell',
          sourceKind,
          box: {
            x: cellLayout.x,
            y: cellLayout.y,
            w: cellLayout.width,
            h: cellLayout.height,
          },
          paragraphs: cell.paragraphs,
          padding: cell.padding ?? TABLE_DEFAULT_CELL_PADDING,
          verticalAlign: cell.verticalAlign ?? 'middle',
          autoFitPolicy: 'shrink-text',
        });
        cell.textLayout = layoutTextNode({
          paragraphs: cell.paragraphs,
          contract,
          defaultFontFamily: resolveDefaultFontFamilyFromParagraphs(cell.paragraphs),
        }, provider, fontMetricsProvider);
      }
    });
  }
  return renderModel;
}

export async function prewarmTextLayoutForRenderModel(
  renderModel: PresentationRenderModel,
  service: PluginTextMeasureServicePort = defaultTextMeasureService,
  options: { readonly prepareEditingMeasurements?: boolean } = {},
): Promise<void> {
  const requests = collectClusterAdvanceRequestsForRenderModel(renderModel, options);
  await service.prewarmClusterAdvances(requests);
}

export function collectClusterAdvanceRequestsForRenderModel(
  renderModel: PresentationRenderModel,
  options: { readonly prepareEditingMeasurements?: boolean } = {},
): ClusterAdvanceRequest[] {
  const sourceKind = resolveLayoutSourceKind(renderModel);
  const requests: ClusterAdvanceRequest[] = [];
  forEachTextNode(renderModel, (node, profile, prepareEditing) => {
    const contract = resolveTextLayoutContractFromNode(node, {
      sourceKind,
      profile,
    });
    for (const variant of prepareEditing && options.prepareEditingMeasurements !== false ? shapeTextMeasurementVariants(node) : [node]) {
      collectParagraphRequests(
        requests, variant.paragraphs, resolveDefaultFontFamily(variant),
        resolveTextLayoutFontScaleCandidates(contract.autoFitPolicy, contract.profile),
        sourceKind, contract.overflow === 'ellipsis',
      );
    }
  });
  for (const slide of renderModel.slides) {
    visitRenderNodes(slide.elements, ({ node }) => {
      if (node.kind !== 'table') return;
      for (const cell of node.cells) {
        collectParagraphRequests(
          requests,
          cell.paragraphs,
          resolveDefaultFontFamilyFromParagraphs(cell.paragraphs),
          resolveTextLayoutFontScaleCandidates('shrink-text', 'table-cell'),
          sourceKind,
          false,
        );
      }
    });
  }
  return requests;
}

function collectParagraphRequests(
  requests: ClusterAdvanceRequest[],
  paragraphs: readonly RenderParagraph[],
  defaultFontFamily: string,
  fontScales: readonly number[],
  sourceKind: ClusterAdvanceRequest['sourceKind'],
  includeEllipsis: boolean,
): void {
  for (const paragraph of paragraphs) {
    for (const run of paragraph.runs) {
      if (!('text' in run)) continue;
      const clusters = segmentClusters(run.text)
        .filter((cluster) => !cluster.isForcedBreak)
        .map((cluster) => cluster.text);
      if (clusters.length === 0) continue;
      for (const fontScale of fontScales) {
        requests.push({
          clusters,
          style: toTextMeasureStyle(run, defaultFontFamily, fontScale),
          sourceKind,
        });
        if (includeEllipsis) {
          requests.push({
            clusters: ['…'],
            style: toTextMeasureStyle(run, defaultFontFamily, fontScale),
            sourceKind,
          });
        }
      }
    }
  }
}

function createTextMeasureRunAdvanceProvider(
  renderModel: PresentationRenderModel,
  service: ClusterAdvanceMeasurePort = defaultTextMeasureService,
): RunAdvanceProvider {
  const sourceKind = resolveLayoutSourceKind(renderModel);
  return createTextMeasureRunAdvanceProviderForSourceKind(sourceKind, service);
}

export function createTextMeasureRunAdvanceProviderForSourceKind(
  sourceKind: ClusterAdvanceRequest['sourceKind'],
  service: ClusterAdvanceMeasurePort = defaultTextMeasureService,
): RunAdvanceProvider {
  return {
    getClusterAdvances(clusters, style) {
      return service.measureClusterAdvancesWithSource({
        clusters,
        style: {
          fontFamily: style.fontFamily,
          fontSizePt: style.fontSizePt,
          bold: style.bold,
          italic: style.italic,
          letterSpacingPt: style.letterSpacingPt,
        },
        sourceKind,
      });
    },
  };
}

function forEachTextNode(
  renderModel: PresentationRenderModel,
  visitor: (node: TextRenderNode, profile: 'plain-textbox' | 'shape-inner-text', prepareEditing?: boolean) => void,
): void {
  for (const slide of renderModel.slides) {
    visitRenderNodes(slide.elements, ({ node }) => {
      if (node.kind === 'text') {
        // 自动布局编辑可能改变没有 author key 的相邻文字，测量事实不能只准备给手柄目标。
        visitor(node, 'plain-textbox', Boolean(slide.layoutReplay) || node.authoringEdit?.capabilities.includes('set_text_style'));
      }
      if (node.kind === 'shape' && node.innerText) {
        visitor(node.innerText, 'shape-inner-text', Boolean(slide.layoutReplay) || node.authoringEdit?.capabilities.includes('set_visual_size'));
      }
    });
  }
}

function resolveLayoutSourceKind(
  renderModel: PresentationRenderModel,
): 'generated' | 'imported' {
  return renderModel.sourceKind === 'generated' ? 'generated' : 'imported';
}

function resolveDefaultFontFamily(node: TextRenderNode): string {
  return resolveDefaultFontFamilyFromParagraphs(node.paragraphs);
}

function resolveDefaultFontFamilyFromParagraphs(paragraphs: readonly RenderParagraph[]): string {
  const firstRun = paragraphs.flatMap((paragraph) => paragraph.runs).find((run) => 'text' in run);
  return firstRun?.resolvedFontFamily
    ?? firstRun?.fontFamily
    ?? DEFAULT_LAYOUT_FONT_FAMILY;
}

function toTextMeasureStyle(
  run: RenderTextRun,
  defaultFontFamily: string,
  fontScale: number,
): ClusterAdvanceRequest['style'] {
  return {
    fontFamily: run.resolvedFontFamily ?? run.fontFamily ?? defaultFontFamily,
    fontSizePt: (run.fontSize ?? DEFAULT_LAYOUT_FONT_SIZE_PT) * fontScale,
    bold: (run.resolvedFontWeight ?? run.fontWeight) === 'bold',
    italic: (run.resolvedFontStyle ?? run.fontStyle) === 'italic',
    letterSpacingPt: run.letterSpacing == null ? undefined : run.letterSpacing * fontScale,
  };
}

function createFontResolutionMetricsProvider(): FontMetricsProvider {
  const getMetricsInEm = (style: RunMeasureStyle): FontLineMetrics | undefined => {
    const resolved = resolveFont({
      family: style.fontFamily,
      bold: style.bold,
      italic: style.italic,
      script: style.script ?? 'latin',
      requiredCodePoints: style.text == null
        ? undefined
        : collectRequiredGlyphCodePoints(style.text),
    });
    if (!isResolvedCatalogFont(resolved)) {
      return undefined;
    }
    return fontMetadataToLineMetrics(resolved.resolved, { ...style, fontSizePt: 72 });
  };
  return {
    getMetricsInEm,
    getMetrics(style) {
      const metrics = getMetricsInEm(style);
      const scale = style.fontSizePt / 72;
      return metrics && { ascent: metrics.ascent * scale, descent: metrics.descent * scale, lineGap: metrics.lineGap * scale };
    },
  };
}

function isResolvedCatalogFont(
  resolved: PluginResolvedFont,
): resolved is PluginResolvedFont & { resolved: PluginFontMetadata } {
  return resolved.resolution === 'exact' || resolved.resolution === 'substituted';
}

export function fontMetadataToLineMetrics(
  metadata: PluginFontMetadata,
  style: RunMeasureStyle,
): FontLineMetrics {
  const emInches = style.fontSizePt / 72;
  // Apple Color Emoji 等字体的 usWinAscent/usWinDescent 写成 0 且不设 USE_TYPO_METRICS；
  // 照用 win 值会让行高为零、字形落到基线以下被裁掉，只能退回 typo 值。
  const winMetricsUsable = metadata.winAscent + Math.abs(metadata.winDescent) > 0;
  const selected = metadata.useTypoMetrics || !winMetricsUsable
    ? {
        ascent: metadata.typoAscent,
        descent: Math.abs(metadata.typoDescent),
        lineGap: Math.max(metadata.typoLineGap, 0),
      }
    : {
        ascent: metadata.winAscent,
        descent: Math.abs(metadata.winDescent),
        lineGap: 0,
      };

  return {
    ascent: selected.ascent * emInches,
    descent: selected.descent * emInches,
    lineGap: selected.lineGap * emInches,
  };
}

export function createFakeRunAdvanceProviderForTests(
  advanceInches: number,
): RunAdvanceProvider {
  return {
    getClusterAdvances(clusters: readonly string[], _style: RunMeasureStyle) {
      return {
        advances: clusters.map(() => advanceInches),
        source: 'heuristic',
      };
    },
  };
}
