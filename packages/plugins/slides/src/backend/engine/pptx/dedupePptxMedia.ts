import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

import { resolvePptxPartTarget } from './pptxPartPath';

const MEDIA_PART = /^ppt\/media\/[^/]+$/;
const RELS_SUFFIX = '.rels';

/**
 * 合并 `ppt/media` 下字节完全相同的图片。
 *
 * PptxGenJS 每次 `addImage` 都写一份新的媒体文件，同一张照片切条、裁细节时会被存多份
 * （一份 10 页稿实测 24.8MB 里约 11.8MB 是重复字节）。OOXML 只通过 relationship 引用媒体，
 * 多个 relationship 指向同一个媒体 part 是合法写法，PowerPoint 自己保存时也这样做。
 *
 * 媒体扩展名都走 `[Content_Types].xml` 的 Default 声明，删掉重复文件不需要改 Override。
 * 必须在所有会替换媒体字节的补丁（例如 SVG 的 PNG 兜底图）之后执行，否则会按占位图合并。
 */
export async function dedupePptxMedia(zip: JSZip): Promise<boolean> {
  const canonicalByContent = new Map<string, string>();
  const canonicalByDuplicate = new Map<string, string>();
  for (const path of Object.keys(zip.files)) {
    if (!MEDIA_PART.test(path)) continue;
    const file = zip.file(path);
    if (!file) continue;
    const bytes = await file.async('nodebuffer');
    // 扩展名也进键：内容类型按扩展名声明，字节相同但扩展名不同的文件不能互相替代。
    const contentKey = `${posix.extname(path).toLowerCase()}:${createHash('sha256').update(bytes).digest('hex')}`;
    const canonical = canonicalByContent.get(contentKey);
    if (canonical === undefined) {
      canonicalByContent.set(contentKey, path);
    } else {
      canonicalByDuplicate.set(path, canonical);
    }
  }
  if (canonicalByDuplicate.size === 0) return false;

  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  for (const relsPath of Object.keys(zip.files)) {
    if (!relsPath.endsWith(RELS_SUFFIX)) continue;
    const file = zip.file(relsPath);
    if (!file) continue;
    const ownerPart = relationshipOwnerPart(relsPath);
    const ownerDir = posix.dirname(ownerPart);
    const doc = parser.parseFromString(await file.async('text'), 'application/xml');
    const relationships = doc.getElementsByTagName('Relationship');
    let changed = false;
    for (let index = 0; index < relationships.length; index++) {
      const relationship = relationships.item(index);
      const target = relationship?.getAttribute('Target');
      if (!relationship || !target || relationship.getAttribute('TargetMode') === 'External') continue;
      const canonical = canonicalByDuplicate.get(resolvePptxPartTarget(ownerPart, target));
      if (canonical === undefined) continue;
      relationship.setAttribute('Target', posix.relative(ownerDir, canonical));
      changed = true;
    }
    if (changed) zip.file(relsPath, serializer.serializeToString(doc));
  }

  for (const duplicate of canonicalByDuplicate.keys()) {
    zip.remove(duplicate);
  }
  return true;
}

/** `ppt/slides/_rels/slide1.xml.rels` 的拥有者是 `ppt/slides/slide1.xml`；包根 `_rels/.rels` 的拥有者是包根。 */
function relationshipOwnerPart(relsPath: string): string {
  const relsDir = posix.dirname(relsPath);
  const ownerName = posix.basename(relsPath).slice(0, -RELS_SUFFIX.length);
  return posix.join(posix.dirname(relsDir), ownerName);
}
