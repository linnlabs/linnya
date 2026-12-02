import type PptxGenJS from 'pptxgenjs';
import type JSZip from 'jszip';

/** 只有 Node 的 CJS 写入器支持交付尚未归档的包。 */
export function createPptxDocument(): PptxGenJS & {
  write(options: { outputType: 'jszip' }): Promise<JSZip>;
};
