import { createProjectImageTestRuntime } from '../project-images/testRuntime.ts';
import { defineProjectImagesContract } from './projectImagesContract.ts';

defineProjectImagesContract('内存', async () => {
  function entry(assetId: string, originalName: string | null) {
    return { assetId, originalName, width: 512, height: 128, thumbnailDataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j18kAAAAASUVORK5CYII=' };
  }
  const first = new Map([['a', entry('a', 'Scan_100%.png')], ['b', entry('b', null)], ['c', entry('c', 'scan-100x.png')]]);
  const second = new Map([['other', entry('other', '其他.png')]]);
  return { ...createProjectImageTestRuntime(new Map([['p', first], ['q', second]])), releaseDocumentImage: () => first.delete('a') };
});
