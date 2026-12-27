import type Database from 'better-sqlite3';
import { createMarkdownReadDatabase, readMarkdownVfsContent } from 'src/domains/markdown';

/** 进展文档的正文，含待确认修订。新建后还没写过内容的文档没有正文版本，按空正文处理。 */
export function readProgressDocumentText(db: Database.Database, documentId: string): string {
  return readMarkdownVfsContent({ db: createMarkdownReadDatabase(db), documentId })?.text ?? '';
}
