import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConversationFileImageRequestSchema,
  ConversationFileLinkOpenRequestSchema,
  ConversationFileLinkResolveRequestSchema,
  ConversationFileLinkRevealRequestSchema,
  formatHostFileLocator,
} from '@app/schemas';
import type { ConversationWorkDirectoryAdmissionPort } from '../../conversation-lifecycle';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createConversationFileLinkRuntime } from '../orchestration/createConversationFileLinkRuntime';

function createSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE conversations (
      conversation_id TEXT PRIMARY KEY,
      project_id TEXT
    );
    CREATE TABLE workspace_nodes (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      parent_id TEXT,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      last_opened_at INTEGER,
      access_count INTEGER NOT NULL DEFAULT 0,
      tags TEXT
    );
  `);
}

describe('createConversationFileLinkRuntime', () => {
  let root = '';
  let db: Database.Database;
  let conversationRoots: ReadonlyMap<string, string>;

  beforeEach(async () => {
    root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-file-link-'));
    const conversationA = path.join(root, 'conversation-a');
    const conversationB = path.join(root, 'conversation-b');
    await fsp.mkdir(conversationA);
    await fsp.mkdir(conversationB);
    conversationRoots = new Map([
      ['conversation-a', conversationA],
      ['conversation-b', conversationB],
    ]);
    db = new Database(':memory:');
    createSchema(db);
    db.prepare('INSERT INTO conversations (conversation_id, project_id) VALUES (?, ?)')
      .run('conversation-a', 'project-a');
    db.prepare('INSERT INTO conversations (conversation_id, project_id) VALUES (?, ?)')
      .run('conversation-b', 'project-b');
    const insertNode = db.prepare(`
      INSERT INTO workspace_nodes (
        id, project_id, parent_id, type, name, icon, created_at, updated_at,
        deleted_at, last_opened_at, access_count, tags
      ) VALUES (?, ?, NULL, 'presentation', ?, NULL, 1, 1, NULL, NULL, 0, NULL)
    `);
    insertNode.run('slides-a', 'project-a', '同名试稿.slides');
    insertNode.run('slides-b', 'project-b', '同名试稿.slides');
  });

  afterEach(async () => {
    db.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  function createRuntime(onRelease?: () => void) {
    const admission: ConversationWorkDirectoryAdmissionPort = {
      async withAdmission(input, admitted) {
        const conversationId = typeof input.conversationId === 'string'
          ? input.conversationId
          : '';
        const absolutePath = conversationRoots.get(conversationId);
        if (!absolutePath) throw new Error('conversation 不存在');
        try {
          return await admitted({
            identity: deriveConversationWorkDirectoryIdentity(conversationId),
            absolutePath,
            status: 'existing',
          });
        } finally {
          onRelease?.();
        }
      },
    };
    return createConversationFileLinkRuntime({
      db,
      conversationWorkDirectoryAdmission: admission,
      maxImagePixels: 1_000_000,
    });
  }

  function requireConversationRoot(conversationId: string): string {
    const absolutePath = conversationRoots.get(conversationId);
    if (!absolutePath) {
      throw new Error(`测试缺少 conversation 工作目录：${conversationId}`);
    }
    return absolutePath;
  }

  it('Workspace path 始终按回答所属 conversation 的 project 解析', async () => {
    await expect(createRuntime().resolve(ConversationFileLinkResolveRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: 'workspace:/同名试稿.slides',
    }))).resolves.toMatchObject({
      state: 'ready',
      kind: 'workspace',
      project_id: 'project-a',
      document_id: 'slides-a',
    });
  });

  it('Conversation locator 只解析所属工作目录中的普通文件', async () => {
    await fsp.writeFile(path.join(requireConversationRoot('conversation-a'), '预览.png'), 'bytes');
    await fsp.writeFile(path.join(requireConversationRoot('conversation-b'), '预览.png'), 'other');

    await expect(createRuntime().resolve(ConversationFileLinkResolveRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: 'conversation:/预览.png',
    }))).resolves.toEqual({
      state: 'ready',
      kind: 'conversation',
      locator: 'conversation:/预览.png',
      file_name: '预览.png',
      image: null,
    });
  });

  it('对话图片顺带给出显示尺寸：遵从拍摄方向，同名覆盖后是新尺寸，坏文件头和超限不算能显示', async () => {
    const root = requireConversationRoot('conversation-a');
    const resolveImage = async (name: string) => {
      const resolution = await createRuntime().resolve(ConversationFileLinkResolveRequestSchema.parse({
        conversation_id: 'conversation-a',
        locator: `conversation:/${name}`,
      }));
      if (resolution.state !== 'ready' || resolution.kind !== 'conversation') throw new Error('expected ready');
      return resolution.image;
    };
    const draw = (width: number, height: number) => (
      sharp({ create: { width, height, channels: 3, background: 'teal' } })
    );

    await fsp.writeFile(path.join(root, '竖拍.jpg'), await draw(60, 40).withMetadata({ orientation: 6 }).jpeg().toBuffer());
    expect(await resolveImage('竖拍.jpg')).toMatchObject({ width: 40, height: 60 });

    for (const encode of [
      (width: number, height: number) => draw(width, height).png().toBuffer(),
      (width: number, height: number) => draw(width, height).jpeg().toBuffer(),
      (width: number, height: number) => draw(width, height).webp().toBuffer(),
      (width: number, height: number) => draw(width, height).webp({ lossless: true }).toBuffer(),
      (width: number, height: number) => draw(width, height).withExif({ IFD0: { Artist: 'a' } }).webp().toBuffer(),
    ]) {
      await fsp.writeFile(path.join(root, '图'), await encode(300, 200));
      const before = await resolveImage('图');
      expect(before).toMatchObject({ width: 300, height: 200 });
      await fsp.writeFile(path.join(root, '图'), await encode(120, 480));
      const after = await resolveImage('图');
      expect(after).toMatchObject({ width: 120, height: 480 });
      expect(after?.revision).not.toBe(before?.revision);
    }

    await fsp.writeFile(path.join(root, '坏.png'), (await draw(60, 40).png().toBuffer()).subarray(0, 12));
    await fsp.writeFile(path.join(root, '坏.webp'), (await draw(60, 40).webp().toBuffer()).subarray(0, 20));
    await fsp.writeFile(path.join(root, '太大.png'), await draw(2000, 1000).png().toBuffer());
    for (const name of ['坏.png', '坏.webp', '太大.png']) expect(await resolveImage(name)).toBeNull();
  });

  it('对话里的 SVG 也返回显示尺寸：小图标放大到长边 160，宽扁保持比例，大图照原样，读出原样字节', async () => {
    const root = requireConversationRoot('conversation-a');
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#111111"/></svg>';
    const wide = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><rect width="48" height="24" fill="#111111"/></svg>';
    const large = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#111111"/></svg>';
    await fsp.writeFile(path.join(root, '图标.svg'), icon);
    await fsp.writeFile(path.join(root, '宽图标.svg'), wide);
    await fsp.writeFile(path.join(root, '大图标.svg'), large);
    const runtime = createRuntime();
    const resolveImage = async (name: string) => {
      const resolution = await runtime.resolve(ConversationFileLinkResolveRequestSchema.parse({
        conversation_id: 'conversation-a',
        locator: `conversation:/${name}`,
      }));
      if (resolution.state !== 'ready' || resolution.kind !== 'conversation') throw new Error('expected ready');
      return resolution.image;
    };

    expect(await resolveImage('图标.svg')).toMatchObject({ width: 160, height: 160 });
    expect(await resolveImage('宽图标.svg')).toMatchObject({ width: 160, height: 80 });
    expect(await resolveImage('大图标.svg')).toMatchObject({ width: 320, height: 120 });

    const content = await runtime.readImage(ConversationFileImageRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: 'conversation:/图标.svg',
    }));
    expect(content).toMatchObject({ mediaType: 'image/svg+xml' });
    expect(Buffer.from(content?.bytes ?? [])).toEqual(Buffer.from(icon));
  });

  it('内容不是 SVG 的 .svg 文件和坏的 SVG 不算图片，带 script 的 SVG 原样返回', async () => {
    const root = requireConversationRoot('conversation-a');
    await fsp.writeFile(path.join(root, '假.svg'), '<html><body>不是图标</body></html>');
    await fsp.writeFile(path.join(root, '坏.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect></svg>');
    const scriptSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">',
      '  <script>alert(1)</script>',
      '  <rect width="24" height="24" fill="#111111"/>',
      '</svg>\n',
    ].join('\n');
    await fsp.writeFile(path.join(root, '脚本.svg'), scriptSvg);
    const runtime = createRuntime();
    const resolveImage = async (name: string) => {
      const resolution = await runtime.resolve(ConversationFileLinkResolveRequestSchema.parse({
        conversation_id: 'conversation-a',
        locator: `conversation:/${name}`,
      }));
      if (resolution.state !== 'ready' || resolution.kind !== 'conversation') throw new Error('expected ready');
      return resolution.image;
    };
    const readImage = async (name: string) => await runtime.readImage(ConversationFileImageRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: `conversation:/${name}`,
    }));

    for (const name of ['假.svg', '坏.svg']) {
      expect(await resolveImage(name)).toBeNull();
      expect(await readImage(name)).toBeNull();
    }
    expect(await resolveImage('脚本.svg')).not.toBeNull();
    const content = await readImage('脚本.svg');
    expect(content).toMatchObject({ mediaType: 'image/svg+xml' });
    expect(Buffer.from(content?.bytes ?? [])).toEqual(Buffer.from(scriptSvg));
    expect(content?.bytes.toString('utf8')).toContain('<script>alert(1)</script>');
  });

  it('越出工作目录或指向符号链接的 SVG 不能 resolve 或读成图片', async () => {
    const root = requireConversationRoot('conversation-a');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24"/></svg>';
    const outsideDirectory = requireConversationRoot('conversation-b');
    const outside = path.join(outsideDirectory, '外部.svg');
    await fsp.writeFile(outside, svg);
    await fsp.symlink(outside, path.join(root, 'link.svg'));
    await fsp.symlink(outsideDirectory, path.join(root, 'link-dir'));
    const runtime = createRuntime();

    for (const locator of ['conversation:/link.svg', 'conversation:/link-dir/外部.svg']) {
      await expect(runtime.resolve(ConversationFileLinkResolveRequestSchema.parse({
        conversation_id: 'conversation-a',
        locator,
      }))).resolves.toMatchObject({ state: 'unavailable', issue_code: 'target_not_regular_file' });
      await expect(runtime.readImage(ConversationFileImageRequestSchema.parse({
        conversation_id: 'conversation-a',
        locator,
      }))).resolves.toBeNull();
    }
  });

  it('打开对话文件时，目录清理须等默认应用的异步调用返回', async () => {
    const file = path.join(requireConversationRoot('conversation-a'), '预览.html');
    await fsp.writeFile(file, '<p>预览</p>');
    const events: string[] = [];
    const runtime = createRuntime(() => events.push('release'));
    const result = await runtime.open(ConversationFileLinkOpenRequestSchema.parse({
      conversation_id: 'conversation-a', locator: 'conversation:/预览.html',
    }), async (absolutePath, fileName) => {
      expect(absolutePath).toBe(await fsp.realpath(file));
      expect(fileName).toBe('预览.html');
      events.push('open');
      return 'opened';
    });
    expect(result).toBe('opened');
    expect(events).toEqual(['open', 'release']);
  });

  it('Conversation symlink 不可通过链接解析、打开或定位', async () => {
    const hostFile = path.join(root, 'outside.txt');
    const linkPath = path.join(requireConversationRoot('conversation-a'), 'outside.txt');
    await fsp.writeFile(hostFile, 'secret');
    await fsp.symlink(hostFile, linkPath);
    const runtime = createRuntime();

    await expect(runtime.resolve(ConversationFileLinkResolveRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: 'conversation:/outside.txt',
    }))).resolves.toMatchObject({
      state: 'unavailable',
      issue_code: 'target_not_regular_file',
    });
    await expect(runtime.reveal(ConversationFileLinkRevealRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: 'conversation:/outside.txt',
    }), () => undefined)).rejects.toThrow('conversation 文件不能是符号链接');
    await expect(runtime.open(ConversationFileLinkOpenRequestSchema.parse({
      conversation_id: 'conversation-a', locator: 'conversation:/outside.txt',
    }), async () => 'opened')).rejects.toMatchObject({ code: 'READ_FILE_NOT_REGULAR_FILE' });
  });

  it('Host file 只把准入后的真实路径交给 reveal adapter', async () => {
    const hostFile = path.join(root, '外部报告.pdf');
    await fsp.writeFile(hostFile, 'pdf');
    const revealed: string[] = [];
    const runtime = createRuntime();

    await runtime.reveal(ConversationFileLinkRevealRequestSchema.parse({
      conversation_id: 'conversation-a',
      locator: formatHostFileLocator(hostFile),
    }), absolutePath => {
      revealed.push(absolutePath);
    });

    expect(revealed).toEqual([await fsp.realpath(hostFile)]);
  });
});
