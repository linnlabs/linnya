import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { readConversationProjectId, readProjectConversationTitles } from '../../projection';

describe('conversation project projection', () => {
  it('follows formal project moves, ignores metadata and stops returning ownership after deletion', () => {
    const database = new Database(':memory:');
    try {
      database.exec('CREATE TABLE conversations(conversation_id TEXT PRIMARY KEY, project_id TEXT, metadata TEXT)');
      database.prepare('INSERT INTO conversations VALUES (?, ?, ?)').run('conversation', 'project-a', JSON.stringify({ project_id: 'wrong' }));
      expect(readConversationProjectId(database, 'conversation')).toBe('project-a');
      database.prepare('UPDATE conversations SET project_id = ?').run('project-b'); expect(readConversationProjectId(database, 'conversation')).toBe('project-b');
      database.prepare('UPDATE conversations SET project_id = NULL').run(); expect(readConversationProjectId(database, 'conversation')).toBeNull();
      database.prepare('DELETE FROM conversations').run(); expect(readConversationProjectId(database, 'conversation')).toBeNull();
    } finally { database.close(); }
  });

  it('gives titles only for conversations still in the asked project', () => {
    const database = new Database(':memory:');
    try {
      database.exec("CREATE TABLE conversations(conversation_id TEXT PRIMARY KEY, project_id TEXT, title TEXT NOT NULL DEFAULT 'New Chat')");
      const insert = database.prepare('INSERT INTO conversations(conversation_id, project_id, title) VALUES (?, ?, ?)');
      insert.run('writer-a', 'project-a', '写第二章'); insert.run('other', 'project-b', '别的项目');
      database.prepare('INSERT INTO conversations(conversation_id, project_id) VALUES (?, ?)').run('fresh', 'project-a');
      const titles = readProjectConversationTitles(database, 'project-a', ['writer-a', 'other', 'fresh', 'writer-a', 'gone']);
      expect([...titles]).toEqual(expect.arrayContaining([['writer-a', '写第二章'], ['fresh', 'New Chat']]));
      expect(titles.size).toBe(2);
      database.prepare('UPDATE conversations SET project_id = ? WHERE conversation_id = ?').run('project-b', 'writer-a');
      expect(readProjectConversationTitles(database, 'project-a', ['writer-a']).size).toBe(0);
    } finally { database.close(); }
  });
});
