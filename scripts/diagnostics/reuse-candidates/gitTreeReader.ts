import { execFileSync, spawnSync } from 'node:child_process';

const MAX_LS_TREE_BUFFER = 64 * 1024 * 1024;
const MAX_CAT_FILE_BUFFER = 256 * 1024 * 1024;
const BATCH_CHUNK_SIZE = 1500;

export interface GitTreeSnapshot {
  readonly ref: string;
  readonly commit: string;
  readonly files: ReadonlyMap<string, string>;
  listFiles(predicate?: (filePath: string) => boolean): string[];
  readText(filePath: string): string | undefined;
  readTexts(filePaths: readonly string[]): ReadonlyMap<string, string>;
}

export interface GitTreeDiff {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly deleted: readonly string[];
  readonly changed: readonly string[];
}

export interface ReuseCandidateGitContext {
  readonly repoRoot: string;
  readonly base: GitTreeSnapshot;
  readonly head: GitTreeSnapshot;
  diffFiles(predicate?: (filePath: string) => boolean): GitTreeDiff;
}

export function resolveCommitSha(
  repoRoot: string,
  rev: string,
  inputName: 'baseRev' | 'headRev',
): string {
  const trimmed = rev.trim();
  if (trimmed === '' || trimmed.startsWith('-')) {
    throw new Error(`无效的提交参数 ${inputName}="${rev}"：请提供合法的 Git 提交 SHA 或引用名称。`);
  }
  try {
    return execFileSync('git', ['rev-parse', '--verify', `${trimmed}^{commit}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error: unknown) {
    const detail =
      error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
        ? error.stderr.trim()
        : '';
    const suffix = detail ? `（${detail}）` : '';
    throw new Error(
      `无法解析提交输入 ${inputName}="${rev}"：当前仓库缺少该提交对象${suffix}。若在浅检出环境运行，请先 fetch 对应历史提交。`,
    );
  }
}

function readTreeBlobMap(repoRoot: string, commit: string): Map<string, string> {
  const output = execFileSync('git', ['ls-tree', '-r', '-z', commit], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: MAX_LS_TREE_BUFFER,
  });
  const map = new Map<string, string>();
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tabIndex = record.indexOf('\t');
    if (tabIndex <= 0) continue;
    const header = record.slice(0, tabIndex);
    const filePath = record.slice(tabIndex + 1);
    const parts = header.split(' ');
    const objectType = parts[1];
    const objectSha = parts[2];
    if (objectType === 'blob' && objectSha && filePath) {
      map.set(filePath, objectSha);
    }
  }
  return map;
}

function loadMissingBlobsIntoCache(
  repoRoot: string,
  shas: readonly string[],
  cache: Map<string, string | null>,
): void {
  const missing = [...new Set(shas)].filter(sha => !cache.has(sha));
  for (let start = 0; start < missing.length; start += BATCH_CHUNK_SIZE) {
    const chunk = missing.slice(start, start + BATCH_CHUNK_SIZE);
    const result = spawnSync('git', ['cat-file', '--batch'], {
      cwd: repoRoot,
      input: `${chunk.join('\n')}\n`,
      maxBuffer: MAX_CAT_FILE_BUFFER,
    });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      const stderr = result.stderr ? result.stderr.toString('utf8').trim() : '';
      throw new Error(`git cat-file --batch 读取失败：${stderr || `exit ${String(result.status)}`}`);
    }

    const stdout = result.stdout;
    let offset = 0;
    while (offset < stdout.length) {
      const lineEnd = stdout.indexOf(10, offset);
      if (lineEnd < 0) break;
      const header = stdout.subarray(offset, lineEnd).toString('utf8');
      if (header.endsWith(' missing')) {
        const missingSha = header.slice(0, header.indexOf(' '));
        cache.set(missingSha, null);
        offset = lineEnd + 1;
        continue;
      }
      const [sha, , sizeText] = header.split(' ');
      const byteLength = Number(sizeText);
      if (!sha || !Number.isInteger(byteLength) || byteLength < 0) {
        throw new Error(`无法解析 git cat-file --batch 头信息：${header}`);
      }
      const contentStart = lineEnd + 1;
      const contentEnd = contentStart + byteLength;
      const rawBytes = stdout.subarray(contentStart, contentEnd);
      // 跳过含 NUL 字节的二进制文件。
      cache.set(sha, rawBytes.includes(0) ? null : rawBytes.toString('utf8'));
      offset = contentEnd + 1;
    }
  }
}

function createTreeSnapshot(
  repoRoot: string,
  ref: string,
  commit: string,
  files: ReadonlyMap<string, string>,
  blobCache: Map<string, string | null>,
): GitTreeSnapshot {
  return {
    ref,
    commit,
    files,
    listFiles(predicate?: (filePath: string) => boolean): string[] {
      const result: string[] = [];
      for (const filePath of files.keys()) {
        if (!predicate || predicate(filePath)) {
          result.push(filePath);
        }
      }
      return result.sort((left, right) => left.localeCompare(right));
    },
    readText(filePath: string): string | undefined {
      const sha = files.get(filePath);
      if (!sha) return undefined;
      loadMissingBlobsIntoCache(repoRoot, [sha], blobCache);
      return blobCache.get(sha) ?? undefined;
    },
    readTexts(filePaths: readonly string[]): ReadonlyMap<string, string> {
      const shasToLoad: string[] = [];
      for (const filePath of filePaths) {
        const sha = files.get(filePath);
        if (sha && !blobCache.has(sha)) {
          shasToLoad.push(sha);
        }
      }
      if (shasToLoad.length > 0) {
        loadMissingBlobsIntoCache(repoRoot, shasToLoad, blobCache);
      }
      const texts = new Map<string, string>();
      for (const filePath of filePaths) {
        const sha = files.get(filePath);
        if (!sha) continue;
        const content = blobCache.get(sha);
        if (content != null) {
          texts.set(filePath, content);
        }
      }
      return texts;
    },
  };
}

export function createReuseCandidateGitContext(
  repoRoot: string,
  baseRev: string,
  headRev: string,
): ReuseCandidateGitContext {
  const baseCommit = resolveCommitSha(repoRoot, baseRev, 'baseRev');
  const headCommit = resolveCommitSha(repoRoot, headRev, 'headRev');
  const blobCache = new Map<string, string | null>();
  const baseFiles = readTreeBlobMap(repoRoot, baseCommit);
  const headFiles = readTreeBlobMap(repoRoot, headCommit);

  const base = createTreeSnapshot(repoRoot, baseRev, baseCommit, baseFiles, blobCache);
  const head = createTreeSnapshot(repoRoot, headRev, headCommit, headFiles, blobCache);

  return {
    repoRoot,
    base,
    head,
    diffFiles(predicate?: (filePath: string) => boolean): GitTreeDiff {
      const added: string[] = [];
      const modified: string[] = [];
      const deleted: string[] = [];

      for (const [filePath, headSha] of headFiles) {
        if (predicate && !predicate(filePath)) continue;
        const baseSha = baseFiles.get(filePath);
        if (baseSha === undefined) {
          added.push(filePath);
        } else if (baseSha !== headSha) {
          modified.push(filePath);
        }
      }
      for (const filePath of baseFiles.keys()) {
        if (predicate && !predicate(filePath)) continue;
        if (!headFiles.has(filePath)) {
          deleted.push(filePath);
        }
      }

      const sortByPath = (items: string[]): string[] =>
        items.sort((left, right) => left.localeCompare(right));
      sortByPath(added);
      sortByPath(modified);
      sortByPath(deleted);
      const changed = sortByPath([...added, ...modified, ...deleted]);

      return { added, modified, deleted, changed };
    },
  };
}
