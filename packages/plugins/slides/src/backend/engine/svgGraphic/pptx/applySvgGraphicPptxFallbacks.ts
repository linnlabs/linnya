import { createHash } from 'node:crypto';
import type JSZip from 'jszip';
import {
  type Document as XmlDocument,
  type Element as XmlElement,
} from '@xmldom/xmldom';
import { SvgGraphicMaterializationError } from '../definitions/svgGraphicMaterializationError';
import type { SvgGraphicPptxFallbackPlanEntry } from './svgGraphicPptxPlan';
import { resolvePptxPartTarget } from '../../pptx/pptxPartPath';

/** 保留每个占位的身份，跨页相同目标只能接收相同的 PNG。 */
export async function applySvgGraphicPptxFallback(
  zip: JSZip,
  slidePath: string,
  slideDoc: XmlDocument,
  relsDoc: XmlDocument,
  entry: SvgGraphicPptxFallbackPlanEntry,
  assignedFallbackHashes: Map<string, string>,
): Promise<void> {
  const picture = findPictureByName(slideDoc, entry.objectName);
  if (!picture) {
    failEmbedding(`Missing SVG picture ${entry.objectName}.`);
  }
  const fallbackRelationshipId = readEmbeddedRelationshipId(picture, 'blip');
  const svgRelationshipId = readEmbeddedRelationshipId(picture, 'svgBlip');
  if (
    !fallbackRelationshipId
    || !svgRelationshipId
    || fallbackRelationshipId === svgRelationshipId
  ) {
    failEmbedding(`SVG picture ${entry.objectName} does not contain distinct SVG and PNG relationships.`);
  }

  const relationships = readRelationshipTargets(relsDoc);
  const fallbackTarget = relationships.get(fallbackRelationshipId);
  const svgTarget = relationships.get(svgRelationshipId);
  if (!fallbackTarget || !svgTarget) {
    failEmbedding(`SVG picture ${entry.objectName} has unresolved media relationships.`);
  }

  const fallbackPath = resolvePptxPartTarget(slidePath, fallbackTarget);
  const svgPath = resolvePptxPartTarget(slidePath, svgTarget);
  const svgFile = zip.file(svgPath);
  if (!svgFile || !zip.file(fallbackPath)) {
    failEmbedding(`SVG picture ${entry.objectName} references missing media parts.`);
  }
  const embeddedSvg = await svgFile.async('text');
  if (
    embeddedSvg !== entry.canonicalSvg
    || sha256(Buffer.from(embeddedSvg, 'utf8')) !== entry.contentHash
  ) {
    failEmbedding(`SVG picture ${entry.objectName} does not contain the admitted canonical SVG.`);
  }

  const fallbackHash = sha256(entry.fallbackPngBytes);
  const previousHash = assignedFallbackHashes.get(fallbackPath);
  if (previousHash && previousHash !== fallbackHash) {
    failEmbedding(`SVG pictures share fallback part ${fallbackPath} with different raster content.`);
  }
  assignedFallbackHashes.set(fallbackPath, fallbackHash);
  zip.file(fallbackPath, entry.fallbackPngBytes);
}

export function assertPngAndSvgContentTypes(doc: XmlDocument): void {
  const defaults = elementsByLocalName(doc, 'Default');
  const mediaTypes = new Map<string, string>();
  for (const element of defaults) {
    const extension = element.getAttribute('Extension');
    const contentType = element.getAttribute('ContentType');
    if (extension && contentType) mediaTypes.set(extension.toLowerCase(), contentType);
  }
  if (mediaTypes.get('png') !== 'image/png' || mediaTypes.get('svg') !== 'image/svg+xml') {
    failEmbedding('PPTX package does not declare PNG and SVG media content types.');
  }
}

function findPictureByName(doc: XmlDocument, objectName: string): XmlElement | null {
  for (const picture of elementsByLocalName(doc, 'pic')) {
    const nonVisual = elementsByLocalName(picture, 'cNvPr')[0];
    if (nonVisual?.getAttribute('name') === objectName) return picture;
  }
  return null;
}

function readEmbeddedRelationshipId(
  picture: XmlElement,
  localName: 'blip' | 'svgBlip',
): string | null {
  const element = elementsByLocalName(picture, localName)[0];
  return element?.getAttribute('r:embed') || element?.getAttribute('embed') || null;
}

function readRelationshipTargets(doc: XmlDocument): Map<string, string> {
  const relationships = new Map<string, string>();
  for (const relationship of elementsByLocalName(doc, 'Relationship')) {
    const id = relationship.getAttribute('Id');
    const target = relationship.getAttribute('Target');
    if (id && target) relationships.set(id, target);
  }
  return relationships;
}

function elementsByLocalName(
  parent: XmlDocument | XmlElement,
  localName: string,
): XmlElement[] {
  const result: XmlElement[] = [];
  const elements = parent.getElementsByTagName('*');
  for (let index = 0; index < elements.length; index++) {
    const element = elements.item(index);
    if (element && (element.localName === localName || element.tagName.split(':').pop() === localName)) {
      result.push(element);
    }
  }
  return result;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function failEmbedding(message: string): never {
  throw new SvgGraphicMaterializationError(
    'slides.svg.pptx_embedding_failed',
    message,
  );
}
