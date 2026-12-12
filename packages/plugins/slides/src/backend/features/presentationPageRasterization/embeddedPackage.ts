import JSZip from 'jszip';
import type { ReadPresentationPackagePart } from './definitions/presentationPageRasterization';

// 只有持有原包的调用方才引入解压器。同一快照的背景和各页图片复用一次解析。
export function createPresentationPackagePartReader(bytes: Uint8Array): ReadPresentationPackagePart {
  let archive: Promise<JSZip> | undefined;
  return async (packagePath) => {
    archive ??= JSZip.loadAsync(bytes);
    const zip = await archive;
    return zip.file(packagePath)?.async('uint8array');
  };
}
