import { defineProjectAssetNamesContract } from './projectAssetNamesContract.ts';
import { createSemanticRecordTestRuntime } from '../semanticRecordTestRuntime.ts';

defineProjectAssetNamesContract('内存', () => {
  const runtime = (id: string, names: ReadonlyMap<string, string>) =>
    createSemanticRecordTestRuntime({
      projectId: id,
      documents: [],
      assetIds: [...names.keys(), 'unnamed'],
      assetOriginalNames: names,
    });
  const p = runtime('p', new Map([['shared', '春季 扫描.png']]));
  const q = runtime(
    'q',
    new Map([
      ['shared', '目录.jpg'],
      ['private', '附件.jpg'],
    ])
  );
  return (id, ids) => (id === 'q' ? q : p).listProjectAssetOriginalNames(id, ids);
});
