import {
  type Document as XmlDocument,
  type Element as XmlElement,
} from '@xmldom/xmldom';
import type { GradientStop, ImageAdjust, Paint, ResolvedShapeGeometry, StrokePaint, TextEffects } from '@plugin/slides/shared';
import { createOuterShadowEffectList } from './outerShadow';
import { presetShapeNameToPptxName } from '../shape/shapeNameRegistry';
import type {
  PptxSlidePaintPatch,
  PptxPicturePatch,
  PptxShapePaintPatch,
  PptxTextEffectsPatch,
} from './pptxPaintPatchPlan';

const OOXML_ANGLE_UNIT = 60_000;
const OOXML_PERCENT_UNIT = 100_000;
const POINT_TO_EMU = 12_700;
/** `a:solidFill` 下的颜色元素：sRGB、主题色及其他颜色模型。 */
const SOLID_COLOR_TAGS = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr']
  .flatMap((name) => [`a:${name}`, name]);
/** custGeom 路径坐标系：viewBox 映射到 0..PATH_UNIT，再由 PowerPoint 拉伸到图片框。 */
const PATH_UNIT = 100_000;

/** 补丁无法完整落地、但不影响导出的情况；由调用方决定记到哪里。 */
export interface PptxPaintWarning {
  readonly code: 'text_opacity_not_written';
  /** 1 起的页码。 */
  readonly slideNumber: number;
  /** 文本框的 `cNvPr@id`。 */
  readonly shapeId: string;
  readonly message: string;
}

export function applySlidePaintPatches(
  doc: XmlDocument,
  slidePatch: PptxSlidePaintPatch,
  onWarning?: (warning: PptxPaintWarning) => void,
): boolean {
  let slideMutated = false;
  if (slidePatch.background) {
    replaceSlideBackgroundPaint(doc, slidePatch.background);
    slideMutated = true;
  }
  for (const shapePatch of slidePatch.shapes) {
    replaceMarkedShapePaint(doc, shapePatch);
    slideMutated = true;
  }
  for (const picturePatch of slidePatch.pictures) {
    applyMarkedPicturePatch(doc, picturePatch);
    slideMutated = true;
  }
  for (const textPatch of slidePatch.texts) {
    applyMarkedTextEffects(doc, textPatch, slidePatch.slideIndex + 1, onWarning);
    slideMutated = true;
  }
  return slideMutated;
}

function replaceSlideBackgroundPaint(doc: XmlDocument, paint: Paint): void {
  const commonSlideData = firstElement(doc, ['p:cSld', 'cSld']);
  if (!commonSlideData) throw new Error('PPTX Paint adapter: slide 缺少 p:cSld。');

  let background = findDirectChild(commonSlideData, ['p:bg', 'bg']);
  if (!background) {
    background = doc.createElement('p:bg');
    const shapeTree = findDirectChild(commonSlideData, ['p:spTree', 'spTree']);
    if (shapeTree) commonSlideData.insertBefore(background, shapeTree);
    else commonSlideData.appendChild(background);
  }

  let backgroundProperties = findDirectChild(background, ['p:bgPr', 'bgPr']);
  if (!backgroundProperties) {
    removeDirectChildren(background, ['p:bgRef', 'bgRef']);
    backgroundProperties = doc.createElement('p:bgPr');
    background.appendChild(backgroundProperties);
  }
  replacePaintChild(doc, backgroundProperties, paint);
}

function replaceMarkedShapePaint(doc: XmlDocument, patch: PptxShapePaintPatch): void {
  const candidates: XmlElement[] = [
    ...Array.from(doc.getElementsByTagName('p:sp')),
    ...Array.from(doc.getElementsByTagName('sp')),
    ...Array.from(doc.getElementsByTagName('p:cxnSp')),
    ...Array.from(doc.getElementsByTagName('cxnSp')),
  ];

  for (const shape of candidates) {
    const nonVisual = firstElement(shape, ['p:cNvPr', 'cNvPr']);
    if (nonVisual?.getAttribute('name') !== patch.marker) continue;
    const shapeProperties = firstElement(shape, ['p:spPr', 'spPr']);
    if (!shapeProperties) {
      throw new Error(`PPTX Paint adapter: marker ${patch.marker} 缺少 spPr。`);
    }

    if (patch.fill) replacePaintChild(doc, shapeProperties, patch.fill, patch.fillOpacity);
    if (patch.stroke) replaceStrokePaint(doc, shapeProperties, patch.stroke);
    nonVisual.setAttribute('name', `Shape ${nonVisual.getAttribute('id') ?? ''}`.trim());
    return;
  }

  throw new Error(`PPTX Paint adapter 找不到 shape marker ${patch.marker}。`);
}

function applyMarkedTextEffects(
  doc: XmlDocument,
  patch: PptxTextEffectsPatch,
  slideNumber: number,
  onWarning: ((warning: PptxPaintWarning) => void) | undefined,
): void {
  const candidates: XmlElement[] = [
    ...Array.from(doc.getElementsByTagName('p:sp')),
    ...Array.from(doc.getElementsByTagName('sp')),
  ];
  for (const shape of candidates) {
    const nonVisual = firstElement(shape, ['p:cNvPr', 'cNvPr']);
    if (nonVisual?.getAttribute('name') !== patch.marker) continue;
    const runProperties = [
      ...Array.from(shape.getElementsByTagName('a:rPr')),
      ...Array.from(shape.getElementsByTagName('a:endParaRPr')),
    ];
    let opacityNotWritten = false;
    for (const properties of runProperties) {
      opacityNotWritten = applyTextEffectsToRunProperties(doc, properties, patch.effects) || opacityNotWritten;
    }
    const shapeId = nonVisual.getAttribute('id') ?? '';
    if (opacityNotWritten) {
      onWarning?.({
        code: 'text_opacity_not_written',
        slideNumber,
        shapeId,
        message: '文字透明度未写入：部分 run 没有显式纯色填充，颜色继承自段落、占位符或形状样式，无法在不改变颜色的前提下加 alpha。',
      });
    }
    nonVisual.setAttribute('name', `Text ${shapeId}`.trim());
    return;
  }
  throw new Error(`PPTX Paint adapter 找不到 text marker ${patch.marker}。`);
}

/**
 * `a:rPr` 的子元素顺序是 ln → 填充 → effectLst → highlight → … → latin；这三项都排在最前，
 * 所以先删旧的再按顺序插到开头。没写渐变时保留 run 原有的纯色，只把不透明度写成它的 alpha。
 *
 * 只写 opacity、而 run 没有显式纯色填充时（颜色继承自段落、lstStyle、占位符或形状样式），
 * 填充一律原样保留、不写 alpha，返回 true 让调用方报告“透明度未写入”：不能猜一个颜色替它写。
 * `a:endParaRPr` 不渲染字形，不算。
 */
function applyTextEffectsToRunProperties(doc: XmlDocument, properties: XmlElement, effects: TextEffects): boolean {
  const existingSolid = findDirectChild(properties, ['a:solidFill', 'solidFill']);
  const solidColor = existingSolid ? findDirectChild(existingSolid, SOLID_COLOR_TAGS) : null;
  const opacity = effects.fill == null ? effects.opacity : undefined;
  const opacityOnly = opacity != null;
  const opacityFillable = opacity != null && solidColor != null;
  const replacesFill = effects.fill != null || opacityFillable;
  removeDirectChildren(properties, [
    'a:ln', 'ln', 'a:effectLst', 'effectLst',
    ...(replacesFill ? ['a:noFill', 'noFill', 'a:solidFill', 'solidFill', 'a:gradFill', 'gradFill'] : []),
  ]);

  const leading: XmlElement[] = [];
  if (effects.stroke) {
    const line = doc.createElement('a:ln');
    line.setAttribute('w', String(Math.round(effects.stroke.width * POINT_TO_EMU)));
    line.appendChild(createPaintElement(doc, { type: 'solid', color: effects.stroke.color }, effects.opacity));
    leading.push(line);
  }
  if (effects.fill) leading.push(createPaintElement(doc, effects.fill, effects.opacity));
  else if (opacity != null && solidColor) leading.push(createOpacityOnlyFill(doc, solidColor, opacity));
  if (effects.shadow) leading.push(createOuterShadowEffectList(doc, effects.shadow, { align: 'tl' }));
  // 只改字效时保留的原纯色要排在 ln 之后、effectLst 之前。
  const keptFill = replacesFill ? null : findDirectChild(properties, ['a:solidFill', 'solidFill', 'a:noFill', 'noFill', 'a:gradFill', 'gradFill']);
  if (keptFill) {
    properties.removeChild(keptFill);
    const lineIndex = effects.stroke ? 1 : 0;
    leading.splice(lineIndex, 0, keptFill);
  }
  const first = properties.firstChild;
  for (const element of leading) properties.insertBefore(element, first);
  return opacityOnly && !opacityFillable && isRunProperties(properties);
}

function isRunProperties(properties: XmlElement): boolean {
  return properties.tagName === 'a:rPr' || properties.tagName === 'rPr';
}

/**
 * 把 run 原有的纯色连同不透明度重写一遍：
 * - sRGB 色：保留色值，alpha 取 effects.opacity；
 * - 主题色等其他颜色：保留颜色元素，替换其 alpha（不能因为读不到 sRGB 就把颜色和透明度一起丢掉）。
 */
function createOpacityOnlyFill(doc: XmlDocument, color: XmlElement, opacity: number): XmlElement {
  const srgbValue = color.tagName === 'a:srgbClr' || color.tagName === 'srgbClr' ? color.getAttribute('val') : null;
  if (srgbValue) return createPaintElement(doc, { type: 'solid', color: `#${srgbValue}` }, opacity);
  const solid = doc.createElement('a:solidFill');
  solid.appendChild(withAlpha(doc, color.cloneNode(true) as XmlElement, opacity));
  return solid;
}

/** 替换颜色元素上已有的 alpha；不透明（>= 1）不写 alpha，与 createColorElement 一致。 */
function withAlpha(doc: XmlDocument, color: XmlElement, opacity: number): XmlElement {
  removeDirectChildren(color, ['a:alpha', 'alpha']);
  if (opacity < 1) {
    const alpha = doc.createElement('a:alpha');
    alpha.setAttribute('val', toOoxmlPercent(opacity));
    color.appendChild(alpha);
  }
  return color;
}

function applyMarkedPicturePatch(doc: XmlDocument, patch: PptxPicturePatch): void {
  const candidates: XmlElement[] = [
    ...Array.from(doc.getElementsByTagName('p:pic')),
    ...Array.from(doc.getElementsByTagName('pic')),
  ];

  for (const picture of candidates) {
    const nonVisual = firstElement(picture, ['p:cNvPr', 'cNvPr']);
    if (nonVisual?.getAttribute('name') !== patch.marker) continue;
    if (patch.geometry || patch.softEdge) {
      const properties = findDirectChild(picture, ['p:spPr', 'spPr']);
      if (!properties) throw new Error(`PPTX Paint adapter: picture marker ${patch.marker} 缺少 spPr。`);
      if (patch.geometry) replacePictureGeometry(doc, properties, patch.geometry);
      if (patch.softEdge) appendPictureSoftEdge(doc, properties, patch.softEdge);
    }
    if (patch.adjust) appendPictureAdjust(doc, picture, patch.marker, patch.adjust);
    nonVisual.setAttribute('name', `Picture ${nonVisual.getAttribute('id') ?? ''}`.trim());
    return;
  }

  throw new Error(`PPTX Paint adapter 找不到 picture marker ${patch.marker}。`);
}

function appendPictureSoftEdge(doc: XmlDocument, properties: XmlElement, radiusPt: number): void {
  // 柔化边缘排在 effectLst 最后，保留 PptxGenJS 已写入的投影，不能另起一组效果。
  let effects = findDirectChild(properties, ['a:effectLst', 'effectLst']);
  if (!effects) {
    effects = doc.createElement('a:effectLst');
    properties.insertBefore(effects, findDirectChild(properties, ['a:scene3d', 'a:sp3d', 'a:extLst']));
  }
  const softEdge = doc.createElement('a:softEdge');
  softEdge.setAttribute('rad', String(Math.round(radiusPt * POINT_TO_EMU)));
  effects.appendChild(softEdge);
}

function replacePictureGeometry(doc: XmlDocument, shapeProperties: XmlElement, geometryValue: ResolvedShapeGeometry): void {
  const current = findDirectChild(shapeProperties, ['a:prstGeom', 'prstGeom', 'a:custGeom', 'custGeom']);
  const geometry = createGeometryElement(doc, geometryValue);
  if (current) shapeProperties.replaceChild(geometry, current);
  else {
    const transform = findDirectChild(shapeProperties, ['a:xfrm', 'xfrm']);
    shapeProperties.insertBefore(geometry, transform?.nextSibling ?? shapeProperties.firstChild);
  }
}

/**
 * 调色写成 a:blip 的子元素，PowerPoint 按先后顺序作用：先 a:lum（亮度对比），再 a:grayscl 或 a:duotone。
 * 它们与 PptxGenJS 写的 a:alphaModFix 同属一组无序选择，只需排在 a:extLst 之前。
 */
function appendPictureAdjust(doc: XmlDocument, picture: XmlElement, marker: string, adjust: ImageAdjust): void {
  const blip = firstElement(picture, ['a:blip', 'blip']);
  if (!blip) throw new Error(`PPTX Paint adapter: picture marker ${marker} 缺少 a:blip。`);
  const effects: XmlElement[] = [];
  if (adjust.brightness != null || adjust.contrast != null) {
    const luminance = doc.createElement('a:lum');
    if (adjust.brightness) luminance.setAttribute('bright', String(Math.round(adjust.brightness * OOXML_PERCENT_UNIT)));
    if (adjust.contrast) luminance.setAttribute('contrast', String(Math.round(adjust.contrast * OOXML_PERCENT_UNIT)));
    effects.push(luminance);
  }
  if (adjust.grayscale) effects.push(doc.createElement('a:grayscl'));
  if (adjust.duotone) {
    const duotone = doc.createElement('a:duotone');
    for (const color of adjust.duotone) duotone.appendChild(createColorElement(doc, color));
    effects.push(duotone);
  }
  const extension = findDirectChild(blip, ['a:extLst', 'extLst']);
  for (const effect of effects) blip.insertBefore(effect, extension);
}

/** 与 Shape 同一份规范化几何：预设写 prstGeom（PowerPoint 默认调节值），其余写 custGeom。 */
function createGeometryElement(doc: XmlDocument, geometry: ResolvedShapeGeometry): XmlElement {
  if (geometry.type === 'preset') {
    const preset = doc.createElement('a:prstGeom');
    preset.setAttribute('prst', presetShapeNameToPptxName(geometry.name));
    preset.appendChild(doc.createElement('a:avLst'));
    return preset;
  }

  const custom = doc.createElement('a:custGeom');
  for (const tagName of ['a:avLst', 'a:gdLst', 'a:ahLst', 'a:cxnLst']) {
    custom.appendChild(doc.createElement(tagName));
  }
  const textRect = doc.createElement('a:rect');
  for (const [name, value] of [['l', 'l'], ['t', 't'], ['r', 'r'], ['b', 'b']]) textRect.setAttribute(name, value);
  custom.appendChild(textRect);

  const pathList = doc.createElement('a:pathLst');
  const path = doc.createElement('a:path');
  path.setAttribute('w', String(PATH_UNIT));
  path.setAttribute('h', String(PATH_UNIT));
  const scaleX = PATH_UNIT / geometry.viewBox.width;
  const scaleY = PATH_UNIT / geometry.viewBox.height;
  const point = (x: number, y: number): XmlElement => {
    const element = doc.createElement('a:pt');
    element.setAttribute('x', String(Math.round(x * scaleX)));
    element.setAttribute('y', String(Math.round(y * scaleY)));
    return element;
  };
  const segment = (tagName: string, points: XmlElement[]): XmlElement => {
    const element = doc.createElement(tagName);
    for (const child of points) element.appendChild(child);
    return element;
  };
  // PowerPoint 把图片贴进路径端点的外框，而不是整个图片框：水滴这类端点碰不到四边的轮廓，
  // 图会被压扁、边缘像素被拉长。先在两个对角各放一个零面积子路径，让外框恒等于图片框，与预览一致。
  for (const corner of [0, PATH_UNIT]) {
    path.appendChild(segment('a:moveTo', [point(corner / scaleX, corner / scaleY)]));
    path.appendChild(segment('a:lnTo', [point(corner / scaleX, corner / scaleY)]));
    path.appendChild(doc.createElement('a:close'));
  }
  for (const command of geometry.commands) {
    switch (command.type) {
      case 'moveTo':
        path.appendChild(segment('a:moveTo', [point(command.x, command.y)]));
        break;
      case 'lineTo':
        path.appendChild(segment('a:lnTo', [point(command.x, command.y)]));
        break;
      case 'quadraticTo':
        path.appendChild(segment('a:quadBezTo', [point(command.x1, command.y1), point(command.x, command.y)]));
        break;
      case 'cubicTo':
        path.appendChild(segment('a:cubicBezTo', [
          point(command.x1, command.y1),
          point(command.x2, command.y2),
          point(command.x, command.y),
        ]));
        break;
      case 'close':
        path.appendChild(doc.createElement('a:close'));
        break;
    }
  }
  pathList.appendChild(path);
  custom.appendChild(pathList);
  return custom;
}

function replacePaintChild(
  doc: XmlDocument,
  parent: XmlElement,
  paint: Paint,
  opacity?: number,
): void {
  removeDirectChildren(parent, [
    'a:noFill',
    'noFill',
    'a:solidFill',
    'solidFill',
    'a:gradFill',
    'gradFill',
    'a:pattFill',
    'pattFill',
    'a:blipFill',
    'blipFill',
  ]);
  const element = createPaintElement(doc, paint, opacity);
  const before = findDirectChild(parent, [
    'a:ln',
    'ln',
    'a:prstDash',
    'prstDash',
    'a:headEnd',
    'headEnd',
    'a:tailEnd',
    'tailEnd',
    'a:effectLst',
    'effectLst',
    'a:effectDag',
    'effectDag',
    'a:scene3d',
    'scene3d',
  ]);
  if (before) parent.insertBefore(element, before);
  else parent.appendChild(element);
}

function replaceStrokePaint(
  doc: XmlDocument,
  shapeProperties: XmlElement,
  stroke: NonNullable<PptxShapePaintPatch['stroke']>,
): void {
  let line = findDirectChild(shapeProperties, ['a:ln', 'ln']);
  if (!line) {
    line = doc.createElement('a:ln');
    shapeProperties.appendChild(line);
  }
  line.setAttribute('w', String(Math.round(stroke.width * POINT_TO_EMU)));
  replacePaintChild(doc, line, stroke.paint);

  removeDirectChildren(line, ['a:prstDash', 'prstDash']);
  if (stroke.dash && stroke.dash !== 'solid') {
    const dash = doc.createElement('a:prstDash');
    dash.setAttribute('val', stroke.dash === 'dot' ? 'dot' : 'dash');
    const join = findDirectChild(line, ['a:round', 'round', 'a:bevel', 'bevel', 'a:miter', 'miter']);
    if (join) line.insertBefore(dash, join);
    else line.appendChild(dash);
  }
}

function createPaintElement(
  doc: XmlDocument,
  paint: Paint | StrokePaint,
  opacity?: number,
): XmlElement {
  if (paint.type === 'none') return doc.createElement('a:noFill');
  if (paint.type === 'solid') {
    const solid = doc.createElement('a:solidFill');
    solid.appendChild(createColorElement(doc, paint.color, combineOpacity(paint.opacity, opacity)));
    return solid;
  }

  const gradient = doc.createElement('a:gradFill');
  gradient.setAttribute('rotWithShape', paint.rotateWithShape === false ? '0' : '1');
  const stopList = doc.createElement('a:gsLst');
  for (const stop of paint.stops) {
    stopList.appendChild(createGradientStopElement(doc, stop, opacity));
  }
  gradient.appendChild(stopList);

  if (paint.type === 'linear') {
    const linear = doc.createElement('a:lin');
    linear.setAttribute('ang', String(Math.round(paint.angle * OOXML_ANGLE_UNIT)));
    linear.setAttribute('scaled', '1');
    gradient.appendChild(linear);
  } else {
    const center = paint.center ?? { x: 0.5, y: 0.5 };
    const radius = paint.radius ?? { x: 0.5, y: 0.5 };
    const path = doc.createElement('a:path');
    path.setAttribute('path', 'circle');
    const fillToRect = doc.createElement('a:fillToRect');
    // fillToRect 的坐标相对 tileRect；固定为 tile 中心的单点，
    // 再由 tileRect 表达公开合同中的 center/radius，避免把半径静默丢掉。
    fillToRect.setAttribute('l', toOoxmlPercent(0.5));
    fillToRect.setAttribute('t', toOoxmlPercent(0.5));
    fillToRect.setAttribute('r', toOoxmlPercent(0.5));
    fillToRect.setAttribute('b', toOoxmlPercent(0.5));
    path.appendChild(fillToRect);
    gradient.appendChild(path);

    const tileRect = doc.createElement('a:tileRect');
    tileRect.setAttribute('l', toOoxmlPercent(center.x - radius.x));
    tileRect.setAttribute('t', toOoxmlPercent(center.y - radius.y));
    tileRect.setAttribute('r', toOoxmlPercent(1 - center.x - radius.x));
    tileRect.setAttribute('b', toOoxmlPercent(1 - center.y - radius.y));
    gradient.appendChild(tileRect);
  }
  return gradient;
}

function createGradientStopElement(
  doc: XmlDocument,
  stop: GradientStop,
  opacity?: number,
): XmlElement {
  const element = doc.createElement('a:gs');
  element.setAttribute('pos', toOoxmlPercent(stop.position));
  element.appendChild(createColorElement(doc, stop.color, combineOpacity(stop.opacity, opacity)));
  return element;
}

function createColorElement(doc: XmlDocument, color: string, opacity?: number): XmlElement {
  const element = doc.createElement('a:srgbClr');
  element.setAttribute('val', color.replace(/^#/, '').toUpperCase());
  if (opacity != null && opacity < 1) {
    const alpha = doc.createElement('a:alpha');
    alpha.setAttribute('val', toOoxmlPercent(opacity));
    element.appendChild(alpha);
  }
  return element;
}

function combineOpacity(own: number | undefined, parent: number | undefined): number | undefined {
  if (own == null) return parent;
  if (parent == null) return own;
  return own * parent;
}

function toOoxmlPercent(value: number): string {
  return String(Math.round(value * OOXML_PERCENT_UNIT));
}

function firstElement(root: XmlDocument | XmlElement, tagNames: string[]): XmlElement | null {
  for (const tagName of tagNames) {
    const element = root.getElementsByTagName(tagName).item(0);
    if (element) return element;
  }
  return null;
}

function findDirectChild(parent: XmlElement, tagNames: string[]): XmlElement | null {
  for (let index = 0; index < parent.childNodes.length; index++) {
    const child = parent.childNodes.item(index);
    if (isXmlElement(child) && tagNames.includes(child.tagName)) {
      return child;
    }
  }
  return null;
}

function removeDirectChildren(parent: XmlElement, tagNames: string[]): void {
  const matches: XmlElement[] = [];
  for (let index = 0; index < parent.childNodes.length; index++) {
    const child = parent.childNodes.item(index);
    if (isXmlElement(child) && tagNames.includes(child.tagName)) {
      matches.push(child);
    }
  }
  for (const match of matches) parent.removeChild(match);
}

function isXmlElement(value: unknown): value is XmlElement {
  return typeof value === 'object'
    && value !== null
    && 'nodeType' in value
    && value.nodeType === 1
    && 'tagName' in value
    && typeof value.tagName === 'string';
}
