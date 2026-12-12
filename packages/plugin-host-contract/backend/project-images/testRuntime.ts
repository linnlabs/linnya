import type { listProjectImages, ProjectImageEntry, readProjectImageThumbnail } from '../projectReadRuntime.ts';
import { projectImagePage } from './page.ts';

type Image = Omit<ProjectImageEntry, 'thumbnail'> & { readonly thumbnailDataUrl: string | null };
export function createProjectImageTestRuntime(projects: ReadonlyMap<string, ReadonlyMap<string, Image>>) {
  function images(id: string) {
    const entries = projects.get(id);
    if (!entries) throw new Error('项目不存在');
    return entries;
  }
  const list: typeof listProjectImages = (projectId, query = {}) => {
    const after = Buffer.from(query.afterAssetId ?? '');
    const entries = [...images(projectId).values()]
      .filter(entry => Buffer.from(entry.assetId).compare(after) > 0)
      .sort((a, b) => Buffer.from(a.assetId).compare(Buffer.from(b.assetId)))
      .map(({ assetId, originalName, width, height }) => ({ assetId, originalName, width, height, thumbnail: { projectId, assetId } }));
    return projectImagePage(query, entries);
  };
  const thumbnail: typeof readProjectImageThumbnail = async ref => images(ref.projectId).get(ref.assetId)?.thumbnailDataUrl ?? null;
  return { list, thumbnail };
}
