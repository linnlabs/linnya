import type Database from 'better-sqlite3';

export interface ProjectImageFact {
  readonly assetId: string;
  readonly width: number | null;
  readonly height: number | null;
}

/** 两种独立归属都能使图片成为项目候选；同一图片的多个使用位置只占一个名额。 */
export function iterateProjectImageFacts(db: Database.Database, projectId: string, afterId: string, activeDocuments: string) {
  return db.prepare<[string, string, string], ProjectImageFact>(`SELECT a.id AS assetId,a.width_px AS width,a.height_px AS height
    FROM assets a WHERE a.id > ? AND a.storage_status='local' AND a.media_type LIKE 'image/%' AND a.id IN (
      SELECT asset_id FROM project_asset_links WHERE project_id=?
      UNION ALL SELECT d.asset_id FROM (${activeDocuments}) n JOIN document_asset_links d ON d.document_node_id=n.id WHERE n.project_id=?
    ) ORDER BY a.id`).iterate(afterId, projectId, projectId);
}
