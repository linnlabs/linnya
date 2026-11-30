import fs from 'node:fs/promises';
import path from 'node:path';
import { InspirationMetaSchema, type Inspiration } from '@plugin/slides/shared/designDirection';
import { resolveSlidesPackageRoot } from '../../../slidesPackageRoot';

/**
 * 读取插件资源里的内置灵感：`resources/inspirations/<id>/` 下的 inspiration.json、inspiration.md、sample.js。
 *
 * 说明和样张有几十 KB，不打进 backend 入口包（入口包有体积预算），运行时从插件目录读，读一次后缓存。
 * 资源缺失或元数据不合法说明插件制品坏了，直接报错，不悄悄退回手法卡。
 */
export function inspirationsDirectory(packageRoot: string = resolveSlidesPackageRoot()): string {
  return path.join(packageRoot, 'resources', 'inspirations');
}

let cached: Promise<readonly Inspiration[]> | null = null;

export function loadBuiltinInspirations(): Promise<readonly Inspiration[]> {
  cached ??= readInspirations(inspirationsDirectory()).catch((error: unknown) => {
    // 失败不缓存：下一次调用重新读，便于开发时补上资源后不必重启。
    cached = null;
    throw error;
  });
  return cached;
}

export async function readInspirations(directory: string): Promise<readonly Inspiration[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  return Promise.all(folders.map((folder) => readInspiration(path.join(directory, folder), folder)));
}

async function readInspiration(folderPath: string, folder: string): Promise<Inspiration> {
  const [rawMeta, guide, sample] = await Promise.all([
    fs.readFile(path.join(folderPath, 'inspiration.json'), 'utf8'),
    fs.readFile(path.join(folderPath, 'inspiration.md'), 'utf8'),
    fs.readFile(path.join(folderPath, 'sample.js'), 'utf8'),
  ]);
  const parsed = InspirationMetaSchema.safeParse(JSON.parse(rawMeta));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`内置灵感 ${folder}/inspiration.json 不合法：${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim());
  }
  if (parsed.data.id !== folder) {
    throw new Error(`内置灵感目录 ${folder} 与 inspiration.json 的 id ${parsed.data.id} 不一致`);
  }
  for (const cover of parsed.data.covers) {
    if (!sample.includes(`slideKey: "${cover.slideKey}"`)) {
      throw new Error(`内置灵感 ${folder} 的封面写法 ${cover.id} 在 sample.js 里找不到 slideKey "${cover.slideKey}"`);
    }
  }
  return { meta: parsed.data, guide, sample };
}
