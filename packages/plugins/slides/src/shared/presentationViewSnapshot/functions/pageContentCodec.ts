import type { JsonValue } from '@app/schemas';
import type { RenderNode, RenderNodeBase, SlideRenderModel } from '../../renderModel';
import { isSlideRenderModel } from '../../renderModel';

export type ViewJsonRecord = { [key: string]: JsonValue };
const bindingFields: ReadonlySet<string> = new Set([
  'id', 'editableTarget', 'authoringRef', 'authoringAncestorRefs', 'sourceSpan',
  'diagnosticsRefIds',
] satisfies readonly (keyof RenderNodeBase)[]);
const locatorFields = new Set(['nodeId', 'label', 'parentNodeId', 'sourceSpan', 'layoutNodeId']);

/** 固定键序并省略可选缺席字段；不把非法值静默转换为 null。 */
export function toViewJson(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(toViewJson);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    // fromEntries 会把 __proto__ 也写成普通自有字段；JSON 键序由排序统一。
    const entries: [string, JsonValue][] = [];
    for (const key of Object.keys(value).sort()) {
      const item: unknown = Reflect.get(value, key);
      if (item !== undefined) entries.push([key, toViewJson(item)]);
    }
    return Object.fromEntries(entries);
  }
  throw new Error('Slides view contains a non-JSON value');
}

export function viewRecord(value: unknown): ViewJsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Slides view record expected');
  const result = toViewJson(value);
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Slides view record expected');
  return result;
}

function readRecord(value: JsonValue | undefined): ViewJsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Slides view record expected');
  return value;
}

/**
 * 图片字节单独成块：页内容块只留图片块 hash。
 * 同一张照片常在多页或同一页多处出现（放大镜、切条、裁细节），内联时按出现次数重复序列化，
 * 照片多的文稿会超出快照预算；只改一页文字也会把这页所有照片重传一遍。
 */
export type ViewImageWriter = (dataUri: string) => string;
/** 按块 hash 取回图片；块缺失或不是图片必须抛错，不能用空图或旧图补齐。 */
export type ViewImageReader = (hash: string) => string;
const VIEW_IMAGE_REF = 'viewImage';

function viewImageRef(hash: string): ViewJsonRecord {
  return { hash, type: VIEW_IMAGE_REF };
}

function readViewImageRef(value: JsonValue | undefined): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.type !== VIEW_IMAGE_REF) return null;
  if (typeof value.hash !== 'string') throw new Error('Slides view image reference is invalid');
  return value.hash;
}

export function viewImageBlock(dataUri: string): ViewJsonRecord {
  return { dataUri };
}

export function readViewImageBlock(block: ViewJsonRecord): string {
  const dataUri = block.dataUri;
  if (typeof dataUri !== 'string' || !dataUri.startsWith('data:')) throw new Error('Slides view image block is invalid');
  return dataUri;
}

/** 页内容块引用的全部图片块；前端据此保留图片块，复用旧页对象时也不丢。 */
export function viewImageHashes(content: ViewJsonRecord): string[] {
  const hashes: string[] = [];
  const visit = (value: JsonValue): void => {
    const node = readRecord(value);
    const hash = readViewImageRef(node.assetRef);
    if (hash !== null) hashes.push(hash);
    if (Array.isArray(node.children)) node.children.forEach(visit);
    if (node.innerText !== undefined) visit(node.innerText);
  };
  const background = readViewImageRef(readRecord(content.background).imageSrc);
  if (background !== null) hashes.push(background);
  if (!Array.isArray(content.elements)) throw new Error('Slides page elements are missing');
  content.elements.forEach(visit);
  return hashes;
}

// 只递归布局追踪合同，不能递归删除图表等业务数据中的 id。
function splitEvidence(value: ViewJsonRecord): { content: ViewJsonRecord; binding: ViewJsonRecord } {
  const content: ViewJsonRecord = {};
  const binding: ViewJsonRecord = {};
  for (const [key, item] of Object.entries(value)) {
    if (locatorFields.has(key)) binding[key] = item;
    else if (key === 'parent' || key === 'parentConstraint') {
      const parts = splitEvidence(viewRecord(item));
      content[key] = parts.content;
      binding[key] = parts.binding;
    } else content[key] = item;
  }
  return { content, binding };
}

function mergeEvidence(content: ViewJsonRecord, binding: ViewJsonRecord): ViewJsonRecord {
  const result = { ...content, ...binding };
  for (const key of ['parent', 'parentConstraint']) {
    if (content[key] !== undefined) result[key] = mergeEvidence(readRecord(content[key]), readRecord(binding[key]));
  }
  return result;
}

export function splitSlideContent(slide: SlideRenderModel, writeImage: ViewImageWriter): { content: ViewJsonRecord; binding: ViewJsonRecord } {
  const bindings: ViewJsonRecord[] = [];
  function splitNode(node: RenderNode): ViewJsonRecord {
    const content: ViewJsonRecord = {};
    const binding: ViewJsonRecord = {};
    bindings.push(binding);
    for (const [key, value] of Object.entries(node)) {
      if (value === undefined || key === 'children' || key === 'innerText') continue;
      if (key === 'layoutConstraintEvidence') {
        const parts = splitEvidence(viewRecord(value));
        content[key] = parts.content;
        binding[key] = parts.binding;
      } else (bindingFields.has(key) ? binding : content)[key] = toViewJson(value);
    }
    if (node.kind === 'image' && node.assetRef.type === 'data') content.assetRef = viewImageRef(writeImage(node.assetRef.dataUri));
    if (node.kind === 'group') content.children = node.children.map(splitNode);
    if (node.kind === 'shape' && node.innerText) content.innerText = splitNode(node.innerText);
    return content;
  }
  const { diagnostics, elements } = slide;
  // 背景图可以是 URL 或 data URI；只有 data URI 携带字节，才单独成块。
  const imageSrc = slide.background.imageSrc;
  const background = imageSrc?.startsWith('data:')
    ? { ...viewRecord(slide.background), imageSrc: viewImageRef(writeImage(imageSrc)) }
    : slide.background;
  const facts = { layoutKey: slide.layoutKey, background,
    ...(slide.referencePreview ? { referencePreview: slide.referencePreview } : {}) };
  return {
    content: { ...viewRecord(facts), elements: elements.map(splitNode),
      ...(slide.layoutReplay ? { layoutReplay: { nodes: slide.layoutReplay.nodes.map(({ id: _id, ...node }) => toViewJson(node)) } } : {}) },
    binding: { nodes: bindings, ...(diagnostics ? { diagnostics: toViewJson(diagnostics) } : {}),
      ...(slide.layoutReplay ? { layoutIds: slide.layoutReplay.nodes.map(node => node.id) } : {}) },
  };
}

export function restoreSlideContent(
  content: ViewJsonRecord, binding: ViewJsonRecord, slideId: string, index: number, readImage: ViewImageReader,
): SlideRenderModel {
  const entries = binding.nodes;
  if (!Array.isArray(entries)) throw new Error('Slides page bindings are missing');
  const bindings = entries;
  let cursor = 0;
  function restoreNode(value: JsonValue): ViewJsonRecord {
    const body = readRecord(value);
    const identity = readRecord(bindings[cursor++]);
    const result = { ...body, ...identity };
    const image = body.kind === 'image' ? readViewImageRef(body.assetRef) : null;
    if (image !== null) result.assetRef = { type: 'data', dataUri: readImage(image) };
    if (body.layoutConstraintEvidence) result.layoutConstraintEvidence = mergeEvidence(
      readRecord(body.layoutConstraintEvidence), readRecord(identity.layoutConstraintEvidence));
    if (body.kind === 'group') {
      if (!Array.isArray(body.children)) throw new Error('Slides group children are missing');
      result.children = body.children.map(restoreNode);
    }
    if (body.kind === 'shape' && body.innerText) result.innerText = restoreNode(body.innerText);
    return result;
  }
  if (!Array.isArray(content.elements)) throw new Error('Slides page elements are missing');
  let layoutReplay: ViewJsonRecord | undefined;
  if (content.layoutReplay) {
    const nodes = readRecord(content.layoutReplay).nodes;
    const ids = binding.layoutIds;
    if (!Array.isArray(nodes) || !Array.isArray(ids) || nodes.length !== ids.length) throw new Error('Slides layout bindings are missing');
    layoutReplay = { nodes: nodes.map((node, position) => ({ ...readRecord(node), id: ids[position] })) };
  }
  const background = readRecord(content.background);
  const backgroundImage = readViewImageRef(background.imageSrc);
  const result = { ...content, slideId, index, elements: content.elements.map(restoreNode),
    background: backgroundImage === null ? background : { ...background, imageSrc: readImage(backgroundImage) },
    ...(layoutReplay ? { layoutReplay } : {}),
    ...(binding.diagnostics ? { diagnostics: binding.diagnostics } : {}) };
  if (cursor !== bindings.length || !isSlideRenderModel(result)) throw new Error('Slides page content/binding mismatch');
  return result;
}
