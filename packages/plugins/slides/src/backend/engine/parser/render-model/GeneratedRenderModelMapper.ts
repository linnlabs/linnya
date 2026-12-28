import {
  isEditableTextContent,
  readCopyableAuthoringValue,
  buildSlidesAuthoringRenderNodeId,
} from '@plugin/slides/shared/authoringEditing';
import type {
  FreeformElement,
  TextEffects,
  FreeformShapeElement,
  SlidesAuthoringEditCapability,
  SlidesAuthoringEditProjection,
  SlidesAuthoringFillEditProjection,
  SlideEntry,
  StructuredElement,
  SvgGraphicResolvedAsset,
  TextStyle,
} from '@plugin/slides/shared';
import { resolveImageMaskShape, resolveShapeGeometry } from '@plugin/slides/shared/shapeGeometry';
import type {
  GroupRenderNode,
  RenderNode,
  ShapeRenderNode,
  SlideRenderModel,
  TextRenderNode,
} from '@plugin/slides/shared';
import { buildGeneratedEditableTarget } from './RenderModelEditable.js';
import { resolveTablePageColor } from '../../table';
import {
  makeBaseNode,
  relativizeGroupChildren,
  resolveAssetRef,
  resolveBackground,
  resolveFill,
  resolveGeneratedLayoutKey,
  resolveImageVisualShadow,
  resolveShadow,
  resolveStroke,
  toRenderBox,
} from './RenderModelShared.js';
import type {
  RenderBaseNode,
  RenderDefaultsContext,
} from './RenderModelShared.js';
import {
  IDENTITY_TRANSFORM,
  applyFreeformTransform,
  buildFreeformParagraphs,
  buildGroupTransform,
  buildGeneratedShapeTextNode,
  buildGeneratedTextRenderNode,
  buildParagraphs,
  type FreeformTransform,
  PPTX_DEFAULT_TEXT_INSET,
  resolveTextVerticalAlign,
} from './RenderModelText.js';
import {
  mapStructuredChartNode,
  mapStructuredTableNode,
} from './RenderModelStructured.js';
import { compileMathFormula } from '../../mathFormula/compiler/compileMathFormula';

export function mapGeneratedSlide(
  entry: SlideEntry,
  index: number,
  defaults: RenderDefaultsContext,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
): SlideRenderModel {
  return {
    slideId: `s${entry.slideNumber}`,
    ...(entry.spec.layoutReplay ? { layoutReplay: entry.spec.layoutReplay } : {}),
    index,
    layoutKey: resolveGeneratedLayoutKey(entry.spec),
    background: resolveBackground(entry.spec, defaults.displayAssets),
    elements: mapGeneratedElements(
      entry.slideNumber,
      entry.spec,
      { ...defaults, pageColor: resolveTablePageColor(entry.spec.background) },
      svgAssets,
    ),
  };
}

function resolveImageFitMode(
  fitMode: 'cover' | 'contain' | 'crop' | undefined,
): 'cover' | 'contain' {
  return fitMode === 'cover' || fitMode === 'crop' ? 'cover' : 'contain';
}

function mapGeneratedElements(
  slideNumber: number,
  spec: SlideEntry['spec'],
  defaults: RenderDefaultsContext,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
): RenderNode[] {
  if (spec.type === 'structured') {
    return spec.elements.map((element, index) =>
      mapStructuredElement(slideNumber, element, index, defaults, svgAssets),
    );
  }

  return spec.elements.flatMap((element, index) =>
    mapFreeformElement(slideNumber, element, index, IDENTITY_TRANSFORM, defaults, svgAssets),
  );
}

function mapStructuredElement(
  slideNumber: number,
  element: StructuredElement,
  zIndex: number,
  defaults: RenderDefaultsContext,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
): RenderNode {
  const elementId = element._authoringRef
    ? buildSlidesAuthoringRenderNodeId(element._authoringRef)
    : `s${slideNumber}-generated-${zIndex}`;
  const base = makeBaseNode(
    elementId,
    toRenderBox(element.position),
    zIndex,
    buildGeneratedEditableTarget(slideNumber, elementId, element),
    element._sourceSpan,
    element._layoutConstraintEvidence,
    element._authoringRef,
    buildAuthoringEditProjection(element, defaults),
    element._authoringAncestorRefs,
  );

  switch (element.type) {
    case 'title':
    case 'text': {
      const paragraphs = buildParagraphs(
        element.content,
        element,
        element.style ?? {},
        element.type === 'title' ? defaults.majorFontFamily : defaults.minorFontFamily,
      );
      return buildGeneratedTextRenderNode(
        {
          ...base,
          kind: 'text',
          paragraphs,
          ...resolveTextEffects(element.style?.effects),
        },
        paragraphs,
        resolveTextVerticalAlign(element.style?.valign),
        {
          padding: element.textPadding ?? PPTX_DEFAULT_TEXT_INSET,
          autoFitPolicy: 'resize-shape',
          wrap: element.textWrap,
          writingMode: element.style?.writingMode,
        },
      );
    }
    case 'bulletList':
    case 'numberedList': {
      const paragraphs = buildParagraphs('', element, element.style ?? {}, defaults.minorFontFamily);
      return buildGeneratedTextRenderNode(
        {
          ...base,
          kind: 'text',
          paragraphs,
        },
        paragraphs,
        resolveTextVerticalAlign(element.style?.valign),
        {
          padding: PPTX_DEFAULT_TEXT_INSET,
          autoFitPolicy: 'resize-shape',
        },
      );
    }
    case 'shape':
      return {
        ...base,
        kind: 'shape',
        geometry: resolveShapeGeometry(element.geometry),
        fill: resolveFill(element.style?.paint, element.style?.fill, element.style?.gradient),
        stroke: resolveStroke(element.style?.border),
        ...(element.style?.backdrop && { backdrop: element.style.backdrop }),
        cornerRadius: element.style?.borderRadius,
        shadow: resolveShadow(element.style?.shadow),
        opacity: element.style?.opacity,
        rotation: element.style?.rotate,
        innerText: typeof element.text === 'string'
          ? buildGeneratedShapeTextNode(
            makeBaseNode(`${base.id}-inner`, base.box, zIndex),
            element.text,
            {},
            defaults.minorFontFamily,
            element.style?.rotate,
          )
          : undefined,
      };
    case 'image':
      const imageMaskShape = resolveImageMaskShape(element.maskShape, element.rounding);
      return {
        ...base,
        kind: 'image',
        assetRef: resolveAssetRef(element.src, defaults.displayAssets),
        fitMode: resolveImageFitMode(element.fitMode),
        ...(element.crop ? { crop: { ...element.crop } } : {}),
        ...(element.focus ? { focus: { ...element.focus } } : {}),
        ...(element.adjust ? { adjust: { ...element.adjust } } : {}),
        alt: element.alt,
        borderRadius: undefined,
        maskShape: imageMaskShape,
        softEdge: element.softEdge,
        flipH: element.flipH,
        flipV: element.flipV,
        shadow: resolveImageVisualShadow(element.shadow),
        rotation: element.rotate,
        opacity: element.transparency != null ? 1 - element.transparency : undefined,
      };
    case 'svgGraphic': {
      const asset = requireSvgGraphicAsset(element.asset.assetId, svgAssets);
      return {
        ...base,
        kind: 'svgGraphic',
        canonicalSvg: asset.canonicalSvg,
        contentHash: asset.contentHash,
        viewBox: asset.viewBox,
        fit: element.fit,
        altText: element.altText,
        decorative: element.decorative === true,
        rotation: element.rotate,
        opacity: element.opacity,
      };
    }
    case 'formula': {
      const projection = compileMathFormula(element.source).renderProjection;
      return {
        ...base,
        kind: 'formula',
        fontSize: element.source.fontSize,
        ...projection,
      };
    }
    case 'table':
      return mapStructuredTableNode(base, element, defaults);
    case 'chart':
      return mapStructuredChartNode(base, element, defaults);
  }
}

function mapFreeformElement(
  slideNumber: number,
  element: FreeformElement,
  zIndex: number,
  transform: FreeformTransform,
  defaults: RenderDefaultsContext,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
  nested = false,
): RenderNode[] {
  if (element.type === 'group') {
    return [mapFreeformGroup(slideNumber, element, zIndex, transform, defaults, svgAssets)];
  }

  const elementId = element._authoringRef
    ? buildSlidesAuthoringRenderNodeId(element._authoringRef)
    : `s${slideNumber}-freeform-${zIndex}`;
  const base = makeBaseNode(
    elementId,
    toRenderBox(applyFreeformTransform(element.position, transform)),
    zIndex,
    buildGeneratedEditableTarget(slideNumber, elementId, element),
    element._sourceSpan,
    element._layoutConstraintEvidence,
    element._authoringRef,
    buildAuthoringEditProjection(element, defaults, nested),
    element._authoringAncestorRefs,
  );

  switch (element.type) {
    case 'text':
      return [mapFreeformTextNode(base, element, defaults)];
    case 'shape':
      return [mapFreeformShapeNode(base, element, defaults)];
    case 'image':
      const imageMaskShape = resolveImageMaskShape(element.maskShape, element.rounding);
      return [{
        ...base,
        kind: 'image',
        assetRef: resolveAssetRef(element.src, defaults.displayAssets),
        fitMode: resolveImageFitMode(element.fitMode),
        ...(element.crop ? { crop: { ...element.crop } } : {}),
        ...(element.focus ? { focus: { ...element.focus } } : {}),
        ...(element.adjust ? { adjust: { ...element.adjust } } : {}),
        alt: element.alt,
        borderRadius: undefined,
        maskShape: imageMaskShape,
        softEdge: element.softEdge,
        flipH: element.flipH,
        flipV: element.flipV,
        shadow: resolveImageVisualShadow(element.shadow),
        rotation: element.rotate,
        opacity: element.transparency != null ? 1 - element.transparency : undefined,
      }];
    case 'svgGraphic': {
      const asset = requireSvgGraphicAsset(element.asset.assetId, svgAssets);
      return [{
        ...base,
        kind: 'svgGraphic',
        canonicalSvg: asset.canonicalSvg,
        contentHash: asset.contentHash,
        viewBox: asset.viewBox,
        fit: element.fit,
        altText: element.altText,
        decorative: element.decorative === true,
        rotation: element.rotate,
        opacity: element.opacity,
      }];
    }
    case 'formula': {
      const projection = compileMathFormula(element.source).renderProjection;
      return [{
        ...base,
        kind: 'formula',
        fontSize: element.source.fontSize,
        ...projection,
      }];
    }
  }
}

function mapFreeformGroup(
  slideNumber: number,
  element: Extract<FreeformElement, { type: 'group' }>,
  zIndex: number,
  parentTransform: FreeformTransform,
  defaults: RenderDefaultsContext,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
): GroupRenderNode {
  const groupId = element._authoringRef
    ? buildSlidesAuthoringRenderNodeId(element._authoringRef)
    : `s${slideNumber}-freeform-${zIndex}`;
  const groupBox = toRenderBox(applyFreeformTransform(element.position, parentTransform));
  const base = makeBaseNode(
    groupId,
    groupBox,
    zIndex,
    buildGeneratedEditableTarget(slideNumber, groupId, element),
    element._sourceSpan,
    element._layoutConstraintEvidence,
    element._authoringRef,
    buildAuthoringEditProjection(element, defaults),
    element._authoringAncestorRefs,
  );
  if (!element.children?.length) {
    return {
      ...base,
      kind: 'group',
      children: [],
    };
  }

  const groupTransform = buildGroupTransform(element, parentTransform);
  // children 在递归 mapFreeformElement 时使用了已累计 group origin 的 groupTransform，
  // 所以产出的 box 是 slide 全局绝对坐标；在 mapper 出口统一转相对，
  // 详见 CONTRACTS §4.7 GroupRenderNode 坐标契约。
  const node: GroupRenderNode = {
    ...base,
    kind: 'group',
    children: element.children.flatMap((child, index) =>
      mapFreeformElement(
        slideNumber,
        child,
        zIndex * 100 + index,
        groupTransform,
        defaults,
        svgAssets,
        true,
      ),
    ),
  };
  return relativizeGroupChildren(node);
}

function buildAuthoringEditProjection(
  element: StructuredElement | FreeformElement,
  defaults: RenderDefaultsContext,
  nested = false,
): SlidesAuthoringEditProjection | undefined {
  const authoringRef = element._authoringRef;
  if (!authoringRef) return undefined;
  const capabilities: SlidesAuthoringEditCapability[] = ['translate', 'delete'];
  // 与复制接口同一判定：组内对象和带复杂样式的对象不能独立复制。
  if (!nested && authoringRef.targetKind !== 'frame' && readCopyableAuthoringValue(element)) capabilities.push('copy');
  switch (authoringRef.targetKind) {
    case 'frame':
      capabilities.push('set_fill_color');
      return { capabilities, fill: projectAuthoringFill(element) };
    case 'shape': {
      capabilities.push('set_fill_color', 'set_visual_size');
      // structured Shape 使用 text，freeform Shape 使用 content；均为作者字符串，不能拼接渲染 run。
      const content = element.type !== 'shape' ? undefined
        : 'content' in element ? element.content
          : 'text' in element ? element.text : undefined;
      if (typeof content === 'string') capabilities.push('set_text_content');
      return {
        capabilities,
        fill: projectAuthoringFill(element),
        ...(typeof content === 'string'
          ? { text: { kind: 'plain_text' as const, content } }
          : {}),
      };
    }
    case 'image':
      capabilities.push('set_visual_size');
      return { capabilities };
    case 'text':
      if (
        (element.type === 'text' || element.type === 'title')
        && typeof element.content === 'string'
      ) {
        capabilities.push('set_text_content', 'set_text_style');
        return {
          capabilities,
          text: {
            kind: 'plain_text',
            content: element.content,
            ...(element.style?.fontSize !== undefined
              ? { fontSizePt: element.style.fontSize }
              : {}),
            ...(element.style?.color !== undefined ? { color: element.style.color } : {}),
          },
        };
      }
      // 先按作者编辑合同排除公式 run，再投影可编辑的富文本数组。
      if ((element.type === 'text' || element.type === 'title') && isEditableTextContent(element.content) && Array.isArray(element.content)) {
        capabilities.push('set_text_content', 'set_text_style');
        return {
          capabilities,
          text: {
            kind: 'rich_text',
            content: element.content,
            // 通用视觉 style 可能还包含 paint；文字合同只投影文字字段和继承字体。
            baseStyle: {
              ...resolveFreeformTextStyle(element.style),
              fontFamily: element.style?.fontFamily ?? (element.type === 'title' ? defaults.majorFontFamily : defaults.minorFontFamily),
            },
          },
        };
      }
      return { capabilities, text: { kind: 'rich_text' } };
    case 'table':
    case 'chart':
    case 'svgGraphic':
    case 'formula':
      return { capabilities };
  }
}

function projectAuthoringFill(
  element: StructuredElement | FreeformElement,
): SlidesAuthoringFillEditProjection {
  if (element.type !== 'shape') return { kind: 'non_solid' };
  const paint = element.style?.paint;
  if (paint?.type === 'solid') return { kind: 'solid', color: paint.color };
  if (typeof element.style?.fill === 'string') {
    return { kind: 'solid', color: element.style.fill };
  }
  return { kind: 'non_solid' };
}

function requireSvgGraphicAsset(
  assetId: string,
  svgAssets: ReadonlyMap<string, SvgGraphicResolvedAsset>,
): SvgGraphicResolvedAsset {
  const asset = svgAssets.get(assetId);
  if (!asset) {
    throw new Error('Generated RenderModel requires resolved SVG Graphic content.');
  }
  return asset;
}

/** DeckSpec 的字形效果 → RenderModel；阴影已是直角坐标。 */
function resolveTextEffects(effects: TextEffects | undefined): Pick<TextRenderNode, 'textEffects'> {
  if (!effects) return {};
  return {
    textEffects: {
      ...(effects.fill ? { fill: effects.fill } : {}),
      ...(effects.stroke ? { stroke: { ...effects.stroke } } : {}),
      ...(effects.shadow ? { shadow: resolveShadow(effects.shadow) } : {}),
      ...(effects.opacity != null ? { opacity: effects.opacity } : {}),
    },
  };
}

function mapFreeformTextNode(
  base: RenderBaseNode,
  element: Extract<FreeformElement, { type: 'text' }>,
  defaults: RenderDefaultsContext,
): TextRenderNode {
  const style = resolveFreeformTextStyle(element.style);
  const paragraphs = buildFreeformParagraphs(element.content, style, defaults.minorFontFamily);
  return buildGeneratedTextRenderNode(
    {
      ...base,
      kind: 'text',
      paragraphs,
      ...resolveTextEffects(element.style?.effects),
    },
    paragraphs,
    resolveTextVerticalAlign(style.valign),
    {
      padding: element.textPadding ?? PPTX_DEFAULT_TEXT_INSET,
      autoFitPolicy: 'resize-shape',
      wrap: element.textWrap,
      writingMode: style.writingMode,
    },
  );
}

function mapFreeformShapeNode(
  base: RenderBaseNode,
  element: Extract<FreeformElement, { type: 'shape' }>,
  defaults: RenderDefaultsContext,
): ShapeRenderNode {
  return {
    ...base,
    kind: 'shape',
    geometry: resolveShapeGeometry(element.geometry),
    fill: resolveFill(element.style?.paint, element.style?.fill, element.style?.gradient),
    stroke: resolveStroke(element.style?.border),
    // 与 mapStructuredElement 'shape' 分支严格对齐（CONTRACTS §4.4 / §2.4）：
    // 必须把 ShapeStyle.borderRadius 透传到 ShapeRenderNode.cornerRadius，
    // 否则 shapeBuilder 会回退到 OOXML 默认 adj = 16667/100000 ≈ 短边/6 的小圆角，
    // 导致同一份 spec 在 freeform 和 structured 两条线上 pill 视觉不一致。
    ...(element.style?.backdrop && { backdrop: element.style.backdrop }),
    cornerRadius: element.style?.borderRadius,
    shadow: resolveShadow(element.style?.shadow),
    opacity: element.style?.opacity,
    rotation: element.style?.rotate,
    innerText: hasShapeTextContent(element.content)
      ? buildGeneratedShapeTextNode(
        makeBaseNode(`${base.id}-inner`, base.box, base.zIndex),
        element.content,
        resolveFreeformTextStyle(element.style),
        defaults.minorFontFamily,
        element.style?.rotate,
      )
      : undefined,
  };
}

function hasShapeTextContent(
  content: FreeformShapeElement['content'],
): content is NonNullable<FreeformShapeElement['content']> {
  return typeof content === 'string' || (Array.isArray(content) && content.length > 0);
}

function resolveFreeformTextStyle(
  style: FreeformElement['style'],
): TextStyle {
  if (!style) {
    return {};
  }

  return {
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    bold: style.bold,
    italic: style.italic,
    underline: style.underline,
    color: style.color,
    align: style.align,
    valign: style.valign,
    writingMode: style.writingMode,
    letterSpacing: style.letterSpacing,
    lineSpacing: style.lineSpacing,
  };
}
