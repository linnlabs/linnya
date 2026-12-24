import { constants as fsConstants } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import {
  getDefaultWritePaths,
  SandboxManager,
  type FilesystemPathEntry,
  type FsReadRestrictionConfig,
  type FsWriteRestrictionConfig,
  type SandboxRuntimeConfig,
} from '@anthropic-ai/sandbox-runtime';
import {
  denyGlobRegex,
  escapeRegexLiteral,
  globToRegex,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/glob-pattern.js';
import {
  buildJavaToolOptions,
  getJavaProxyAgentJarPathAsync,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/java-proxy-agent.js';
import {
  macGetMandatoryDenyEntries,
  type MacOSSandboxParams,
  type PathEntry,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/macos-sandbox-utils.js';
import {
  literalReadLists,
  literalReadings,
  literalWriteLists,
  readRulesOf,
  spelledOf,
  type PathListKind,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/path-entries.js';
import {
  attributionKeyFor,
  buildGitConfigEnv,
  containsGlobChars,
  DANGEROUS_FILES,
  encodeSandboxedCommand,
  generateProxyEnvVars,
  getDangerousDirectories,
  isAtOrUnder,
  isStrictlyUnder as isPathStrictlyUnder,
  nameLocation,
  normalizePathForSandbox,
  pathSpellings,
  removeTrailingGlobSuffix,
  SANDBOXED_COMMAND_KEY_LENGTH,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js';
import type { CommandPermissionLevel } from '@app/schemas/commands';

import { createMacOsCommandFilesystemPolicy } from './createMacOsCommandFilesystemPolicy';
import { createMacOsCommandTemporaryEnvironment } from './createMacOsCommandTemporaryEnvironment';

/**
 * 与 package.json 中精确锁定的 @anthropic-ai/sandbox-runtime 版本对齐；
 * 单元测试会逐字比对本模块与该版本 SRT 生成的 SBPL profile 与 env 增删集合。
 */
export const PINNED_MACOS_SRT_VERSION = '0.0.81';
export const MACOS_SANDBOX_EXEC_PATH = '/usr/bin/sandbox-exec';

const SBPL_STRING_MAX_BYTES = 900;
const MIN_DENY_GROUP_SIZE = 4;
const SESSION_SUFFIX = `_${Math.random().toString(36).slice(2, 11)}_SBX`;

export interface MacOsSeatbeltEnvAdjustments {
  readonly unset: readonly string[];
  readonly set: Readonly<Record<string, string>>;
}

export type MacOsSeatbeltPlan =
  | { readonly sandboxed: false }
  | {
      readonly sandboxed: true;
      readonly profile: string;
      readonly logTag: string;
      readonly envAdjustments: MacOsSeatbeltEnvAdjustments;
    };

export interface MacOsSeatbeltPlanOptions {
  readonly inheritedEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly logTag?: string;
  /** 用户给项目指定的本地文件夹；可写范围在 params 里，这里只补上里面的保护名单。 */
  readonly localFolder?: string;
}

export interface MacOsSeatbeltCommandInvocation {
  readonly executablePath: string;
  readonly argv: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly sandboxed: boolean;
}

interface ResolvedReadConfig {
  readonly denies: readonly PathEntry[];
  readonly credentialDenies: ReadonlySet<PathEntry>;
  readonly ownAllows: readonly PathEntry[];
  readonly allows: readonly PathEntry[];
  readonly writeRoots: readonly PathEntry[];
}

interface LiteralDenyGroup {
  readonly dir: string;
  names: string[];
  readonly leaves: readonly string[];
}

function escapePath(pathStr: string): string {
  return JSON.stringify(pathStr);
}

function generateLogTag(command: string): string {
  const encodedCommand = encodeSandboxedCommand(command);
  return `CMD64_${encodedCommand}_END_${SESSION_SUFFIX}`;
}

function anchorRegex(entry: PathEntry, compile: (pattern: string) => string): string {
  if (!entry.glob || entry.anchor === undefined) {
    return compile(entry.path);
  }
  const pattern = entry.path.slice(entry.anchor.length);
  return `^${escapeRegexLiteral(entry.anchor)}${compile(pattern).slice(1)}`;
}

function globRegex(entry: PathEntry): string {
  return anchorRegex(entry, globToRegex);
}

function denyGlobEntryRegex(entry: PathEntry): string {
  return anchorRegex(entry, denyGlobRegex);
}

function pathFilter(entry: PathEntry): string {
  return entry.glob
    ? `(regex ${escapePath(globRegex(entry))})`
    : `(subpath ${escapePath(entry.path)})`;
}

function denyPathFilter(entry: PathEntry): string {
  return entry.glob
    ? `(regex ${escapePath(denyGlobEntryRegex(entry))})`
    : `(subpath ${escapePath(entry.path)})`;
}

function entrySamplePath(entry: PathEntry): string {
  if (!entry.glob) return entry.path;
  const anchor = entry.anchor ?? '';
  return anchor + entry.path.slice(anchor.length).replace(/\[[^\]]*\]|[*?]+/g, 'x');
}

function carveFilter(filter: string, carveOuts: readonly string[]): string {
  const unique = [...new Set(carveOuts)];
  if (unique.length === 0) return filter;
  const nots = unique.map(carveOut => `(require-not ${carveOut})`).join(' ');
  return `(require-all ${filter} ${nots})`;
}

function toPathEntry(pathPattern: string): PathEntry {
  return containsGlobChars(pathPattern)
    ? { glob: true, path: normalizePathForSandbox(pathPattern) }
    : {
        glob: false,
        path: normalizePathForSandbox(pathPattern, { literal: true }),
      };
}

function toLiteralPathEntry(literalPath: string): PathEntry {
  return {
    path: normalizePathForSandbox(literalPath, { literal: true }),
    glob: false,
  };
}

function alsoReadAs(spellings: readonly string[] | undefined, kind: PathListKind): PathEntry[] {
  return (spellings ?? []).flatMap(spelling => literalReadings(spelling, kind));
}

function callerEntries(
  kind: PathListKind,
  spellings: readonly string[] | undefined,
  literalPaths: readonly string[] | undefined,
): PathEntry[] {
  return [
    ...(spellings ?? []).map(toPathEntry),
    ...alsoReadAs(spellings, kind),
    ...(literalPaths ?? []).map(toLiteralPathEntry),
  ];
}

function denyGlobCovers(denyRegex: RegExp, entry: PathEntry): boolean {
  return denyRegex.test(entrySamplePath(entry));
}

function isEntryStrictlyUnder(entry: PathEntry, dir: string): boolean {
  return isPathStrictlyUnder(entrySamplePath(entry), dir);
}

function globBaseDir(normalizedGlob: string): string {
  const staticPrefix = normalizedGlob.split(/[*?[\]]/)[0];
  if (!staticPrefix || staticPrefix === '/') return '/';
  return staticPrefix.endsWith('/')
    ? staticPrefix.slice(0, -1)
    : path.dirname(staticPrefix);
}

function entryBaseDir(entry: PathEntry): string {
  if (!entry.glob) return entry.path;
  return entry.anchor ?? globBaseDir(entry.path);
}

function inBothSpellings(kind: PathListKind, entry: PathEntry): PathEntry[] {
  const resolved = (candidate: string): string => pathSpellings(candidate)[1] ?? candidate;
  const base = entryBaseDir(entry);
  const canonical = kind === 'deny' || entry.glob
    ? resolved(base)
    : nameLocation(base, resolved);
  if (canonical === base || canonical === '/' || isAtOrUnder(canonical, '/dev')) {
    return [entry];
  }
  return [
    entry,
    entry.glob
      ? {
          glob: true,
          path: canonical + entry.path.slice(base.length),
          anchor: canonical,
        }
      : { glob: false, path: canonical },
  ];
}

function resolveReadConfig(
  config: FsReadRestrictionConfig,
  writeRoots: readonly PathEntry[],
  libraryDenies: readonly PathEntry[],
): ResolvedReadConfig {
  const credentialDenies = [
    ...callerEntries('deny', config.credentialDenyOnly, undefined),
    ...libraryDenies,
  ].flatMap(entry => inBothSpellings('deny', entry));

  return {
    denies: [
      ...callerEntries(
        'deny',
        config.denyOnly.filter(p => !config.credentialDenyOnly?.includes(p)),
        config.literalDenyOnly,
      ).flatMap(entry => inBothSpellings('deny', entry)),
      ...credentialDenies,
    ],
    credentialDenies: new Set(credentialDenies),
    ownAllows: (config.ownAllowWithinDeny ?? [])
      .map(toLiteralPathEntry)
      .flatMap(entry => inBothSpellings('allow', entry)),
    allows: callerEntries(
      'allow',
      config.allowWithinDeny,
      config.literalAllowWithinDeny,
    ).flatMap(entry => inBothSpellings('allow', entry)),
    writeRoots: [...writeRoots],
  };
}

function lateReadDenyFilters(resolved: ResolvedReadConfig): {
  readonly filters: string[];
  readonly coversRoot: boolean;
} {
  const filters: string[] = [];
  let coversRoot = false;
  const literalAllowDirs = resolved.allows
    .filter((entry): entry is Extract<PathEntry, { glob: false }> => !entry.glob)
    .map(entry => entry.path);

  for (const deny of resolved.denies) {
    const isCredential = resolved.credentialDenies.has(deny);
    if (!deny.glob) {
      if (isCredential) {
        const carveOuts = resolved.ownAllows
          .filter(allow => isAtOrUnder(allow.path, deny.path))
          .map(allow => pathFilter(allow));
        filters.push(carveFilter(denyPathFilter(deny), carveOuts));
      } else if (literalAllowDirs.some(allowDir => isEntryStrictlyUnder(deny, allowDir))) {
        filters.push(denyPathFilter(deny));
      }
      continue;
    }

    const denyRegex = new RegExp(denyGlobEntryRegex(deny));
    if (denyRegex.test('/')) coversRoot = true;
    const carveOuts = (isCredential ? resolved.ownAllows : resolved.allows)
      .filter(allow => denyGlobCovers(denyRegex, allow))
      .map(allow => pathFilter(allow));
    filters.push(carveFilter(denyPathFilter(deny), carveOuts));
  }

  return { filters, coversRoot };
}

function renderRule(
  action: 'allow' | 'deny',
  operations: readonly string[],
  filters: ReadonlySet<string>,
  logTag: string,
): string[] {
  if (filters.size === 0) return [];
  return [
    `(${action} ${operations.join(' ')}`,
    ...[...filters].map(filter => `  ${filter}`),
    `  (with message "${logTag}"))`,
  ];
}

function getAncestorDirectories(pathStr: string): string[] {
  const ancestors: string[] = [];
  let currentPath = path.dirname(pathStr);
  while (currentPath !== '/' && currentPath !== '.') {
    ancestors.push(currentPath);
    const parentPath = path.dirname(currentPath);
    if (parentPath === currentPath) break;
    currentPath = parentPath;
  }
  return ancestors;
}

function generateReadDenyUnlinkRules(
  resolved: ResolvedReadConfig,
  logTag: string,
): string[] {
  const { denies, credentialDenies, writeRoots } = resolved;
  if (writeRoots.length === 0) return [];

  const writeRootRegexes = writeRoots
    .filter(entry => entry.glob)
    .map(entry => new RegExp(globRegex(entry)));
  const literalWriteRoots = writeRoots
    .filter((entry): entry is Extract<PathEntry, { glob: false }> => !entry.glob)
    .map(entry => entry.path);

  const strictlyBelowWriteRoot = (candidate: string): boolean => (
    literalWriteRoots.some(root => isEntryStrictlyUnder({ path: candidate, glob: false }, root))
    || writeRootRegexes.some(regex => regex.test(candidate))
  );

  const filters = new Set<string>();
  const protectDirs = (dirs: readonly string[], withWriteRoots: boolean): void => {
    for (const dir of dirs) {
      if (
        strictlyBelowWriteRoot(dir)
        || (withWriteRoots && literalWriteRoots.includes(dir))
      ) {
        filters.add(`(literal ${escapePath(dir)})`);
      }
    }
  };

  for (const deny of denies) {
    const isCredential = credentialDenies.has(deny);
    const exceptions = isCredential ? [] : [...resolved.allows, ...writeRoots];
    if (deny.glob) {
      const baseDir = entryBaseDir(deny);
      const intersectsWriteRoot = writeRootRegexes.length > 0
        || literalWriteRoots.some(root => (
          baseDir === root
          || isEntryStrictlyUnder({ path: baseDir, glob: false }, root)
          || isEntryStrictlyUnder({ path: root, glob: false }, baseDir)
        ));
      if (!intersectsWriteRoot) continue;
      const denyRegex = new RegExp(denyGlobEntryRegex(deny));
      const carveOuts = exceptions
        .filter(exception => denyGlobCovers(denyRegex, exception))
        .map(exception => pathFilter(exception));
      filters.add(carveFilter(denyPathFilter(deny), carveOuts));
      if (baseDir !== '/') {
        protectDirs([baseDir, ...getAncestorDirectories(baseDir)], isCredential);
      }
    } else {
      if (!isCredential && !strictlyBelowWriteRoot(deny.path)) continue;
      const carveOuts = exceptions
        .filter(exception => isEntryStrictlyUnder(exception, deny.path))
        .map(exception => pathFilter(exception));
      filters.add(carveFilter(denyPathFilter(deny), carveOuts));
      protectDirs(getAncestorDirectories(deny.path), isCredential);
    }
  }

  return renderRule('deny', ['file-write-unlink'], filters, logTag);
}

function regexLength(fragment: string): number {
  return Buffer.byteLength(escapePath(fragment)) - 2;
}

function groupRegexPrefix(group: LiteralDenyGroup): string {
  return `^${escapeRegexLiteral(group.dir)}/(`;
}

function groupDenyTail(group: LiteralDenyGroup): string {
  return `)/(${group.leaves.map(escapeRegexLiteral).join('|')})(/.*)?$`;
}

function groupLiteralDenyPaths(entries: readonly PathEntry[]): {
  readonly groups: readonly LiteralDenyGroup[];
  readonly rest: readonly PathEntry[];
} {
  const byDir = new Map<string, Map<string, Set<string>>>();
  for (const entry of entries) {
    if (entry.glob) continue;
    const entryPath = entry.path;
    const parent = path.dirname(entryPath);
    const dir = path.dirname(parent);
    if (dir === parent || parent === entryPath || dir === '/') continue;

    let names = byDir.get(dir);
    if (!names) {
      names = new Map();
      byDir.set(dir, names);
    }
    const name = path.basename(parent);
    let leaves = names.get(name);
    if (!leaves) {
      leaves = new Set();
      names.set(name, leaves);
    }
    leaves.add(path.basename(entryPath));
  }

  const grouped = new Set<string>();
  const groups: LiteralDenyGroup[] = [];
  for (const [dir, names] of byDir) {
    const bySignature = new Map<string, LiteralDenyGroup>();
    for (const [name, leafSet] of names) {
      const leaves = [...leafSet].sort();
      const signature = leaves.join('\0');
      let group = bySignature.get(signature);
      if (!group) {
        group = { dir, names: [], leaves };
        bySignature.set(signature, group);
      }
      group.names.push(name);
    }
    for (const group of bySignature.values()) {
      const fixedLength = regexLength(groupRegexPrefix(group)) + regexLength(groupDenyTail(group));
      group.names = group.names.filter(
        name => fixedLength + regexLength(escapeRegexLiteral(name)) <= SBPL_STRING_MAX_BYTES,
      );
      if (group.names.length < MIN_DENY_GROUP_SIZE) continue;
      groups.push(group);
      for (const name of group.names) {
        for (const leaf of group.leaves) {
          grouped.add(path.join(dir, name, leaf));
        }
      }
    }
  }

  return {
    groups,
    rest: entries.filter(entry => !grouped.has(entry.path)),
  };
}

function literalDenyGroupFilters(group: LiteralDenyGroup): {
  readonly deny: readonly string[];
  readonly pins: readonly string[];
} {
  const prefix = groupRegexPrefix(group);
  const denyTail = groupDenyTail(group);
  const pinTail = ')$';
  const fixedLength = regexLength(prefix) + regexLength(denyTail);
  const chunks: string[][] = [];
  let chunk: string[] = [];
  let chunkLength = 0;

  for (const name of group.names.map(escapeRegexLiteral)) {
    const nameLength = regexLength(name) + (chunk.length === 0 ? 0 : 1);
    if (chunk.length > 0 && fixedLength + chunkLength + nameLength > SBPL_STRING_MAX_BYTES) {
      chunks.push(chunk);
      chunk = [];
      chunkLength = 0;
    }
    chunk.push(name);
    chunkLength += chunk.length === 1 ? regexLength(name) : nameLength;
  }
  chunks.push(chunk);

  const alternations = chunks.map(names => names.join('|'));
  return {
    deny: alternations.map(names => `(regex ${escapePath(prefix + names + denyTail)})`),
    pins: alternations.map(names => `(regex ${escapePath(prefix + names + pinTail)})`),
  };
}

function moveBlockingFilters(entries: readonly PathEntry[]): Set<string> {
  const filters = new Set<string>();
  for (const entry of entries) {
    filters.add(denyPathFilter(entry));
    const baseDir = entryBaseDir(entry);
    if (entry.glob) {
      if (baseDir === '/') continue;
      filters.add(`(literal ${escapePath(baseDir)})`);
    }
    for (const ancestorDir of getAncestorDirectories(baseDir)) {
      filters.add(`(literal ${escapePath(ancestorDir)})`);
    }
  }
  return filters;
}

function generateMoveBlockingRules(entries: readonly PathEntry[], logTag: string): string[] {
  return renderRule(
    'deny',
    ['file-write-unlink', 'file-write-create'],
    moveBlockingFilters(entries),
    logTag,
  );
}

function generateReadRules(resolved: ResolvedReadConfig | undefined, logTag: string): string[] {
  if (!resolved) return ['(allow file-read*)'];

  const rules: string[] = ['(allow file-read*)'];
  const deniesRoot = resolved.denies.some(entry => entry.path === '/');
  const denyFilters = new Set(resolved.denies.map(denyPathFilter));
  rules.push(...renderRule('deny', ['file-read*'], denyFilters, logTag));

  const allowFilters = new Set(resolved.allows.map(entry => pathFilter(entry)));
  rules.push(...renderRule('allow', ['file-read*'], allowFilters, logTag));

  const late = lateReadDenyFilters(resolved);
  rules.push(...renderRule('deny', ['file-read*'], new Set(late.filters), logTag));

  if (deniesRoot || late.coversRoot) {
    rules.push('(allow file-read* (literal "/"))');
  }
  if (resolved.denies.length > 0) {
    rules.push('(allow file-read-metadata', '  (vnode-type DIRECTORY))');
  }

  rules.push(...generateMoveBlockingRules(resolved.denies, logTag));
  const writeAllowFilters = new Set(resolved.writeRoots.map(pathFilter));
  rules.push(...renderRule('allow', ['file-write-unlink', 'file-write-create'], writeAllowFilters, logTag));
  return rules;
}

/**
 * 会被编辑器、git 或终端自动执行的文件，即使在可写范围里也不能改，否则 Agent 写进去的内容会在沙箱外运行。
 * 名单与 SRT 的 macGetMandatoryDenyEntries 相同；SRT 从宿主进程的启动目录算起，不一定盖得到用户的文件夹，所以按文件夹再算一份。
 * 子文件夹里 SRT 只管 `.vscode`、`.git/hooks` 这类目录的内容，可以先在别处写好，再改名或用符号链接换上。
 * 这里连目录本身一起管；`.git`、`.claude` 里面照常可写，但它们自己不能新建或换掉。
 */
function protectedEntriesIn(folder: string, allowGitConfig: boolean): {
  readonly contents: readonly PathEntry[];
  readonly containers: readonly PathEntry[];
} {
  const root = normalizePathForSandbox(folder, { literal: true });
  // 文件夹名称本身可能含有 [ ] * ?，只有 root 之后的部分按通配符解释；`**/` 也包括 root 这一层。
  const anywhere = (name: string): PathEntry => ({ glob: true, path: path.join(root, `**/${name}`), anchor: root });
  const names = [
    ...DANGEROUS_FILES, ...getDangerousDirectories(), '.git/hooks', ...(allowGitConfig ? [] : ['.git/config']),
  ];
  const containers = new Set(names.map(name => path.dirname(name)).filter(name => name !== '.'));
  return { contents: names.map(anywhere), containers: [...containers].map(anywhere) };
}

function writeRootEntries(config: FsWriteRestrictionConfig | undefined): PathEntry[] {
  return callerEntries('allow', config?.allowOnly, config?.literalAllowOnly);
}

function generateWriteRules(
  config: FsWriteRestrictionConfig | undefined,
  logTag: string,
  allowGitConfig: boolean,
  writeRoots: readonly PathEntry[],
  localFolder: string | undefined,
): string[] {
  if (!config) return ['(allow file-write*)'];

  const rules: string[] = [];
  const allowFilters = new Set<string>();
  for (const entry of writeRoots) {
    allowFilters.add(pathFilter(entry));
  }
  rules.push(...renderRule('allow', ['file-write*'], allowFilters, logTag));

  const guarded = localFolder === undefined ? undefined : protectedEntriesIn(localFolder, allowGitConfig);
  const denyEntries: PathEntry[] = [
    ...(config.denyWithinAllow || []).map(toPathEntry),
    ...(config.literalDenyWithinAllow ?? []).map(toLiteralPathEntry),
    ...macGetMandatoryDenyEntries(allowGitConfig),
    ...(guarded?.contents ?? []),
  ];
  denyEntries.push(...alsoReadAs(config.denyWithinAllow, 'deny'));

  const { groups, rest: ungrouped } = groupLiteralDenyPaths(denyEntries);
  const groupFilters = groups.map(literalDenyGroupFilters);
  // 前面的规则单独放行过“新建”和“删除”，只写 file-write* 压不过它，所以下面两组都要有。
  const containerFilters = (guarded?.containers ?? []).map(pathFilter);
  const denyFilters = new Set<string>(containerFilters);
  for (const { deny } of groupFilters) {
    for (const filter of deny) denyFilters.add(filter);
  }
  for (const entry of ungrouped) {
    denyFilters.add(denyPathFilter(entry));
  }
  rules.push(...renderRule('deny', ['file-write*'], denyFilters, logTag));

  const moveFilters = moveBlockingFilters(ungrouped);
  for (const filter of containerFilters) moveFilters.add(filter);
  for (const [index, { deny, pins }] of groupFilters.entries()) {
    for (const filter of [...deny, ...pins]) moveFilters.add(filter);
    const group = groups[index];
    if (!group) continue;
    for (const ancestorDir of [group.dir, ...getAncestorDirectories(group.dir)]) {
      moveFilters.add(`(literal ${escapePath(ancestorDir)})`);
    }
  }
  rules.push(...renderRule('deny', ['file-write-unlink', 'file-write-create'], moveFilters, logTag));
  return rules;
}

function generateSandboxProfile(input: {
  readonly readConfig: FsReadRestrictionConfig | undefined;
  readonly libraryDenyEntries: readonly PathEntry[];
  readonly writeConfig: FsWriteRestrictionConfig | undefined;
  readonly httpProxyPort?: number;
  readonly socksProxyPort?: number;
  readonly needsNetworkRestriction: boolean;
  readonly allowUnixSockets?: readonly string[];
  readonly allowAllUnixSockets?: boolean;
  readonly allowLocalBinding?: boolean;
  readonly allowMachLookup?: readonly string[];
  readonly allowPty?: boolean;
  readonly allowGitConfig?: boolean;
  readonly enableWeakerNetworkIsolation?: boolean;
  readonly allowAppleEvents?: boolean;
  readonly logTag: string;
  readonly localFolder?: string;
}): string {
  const {
    readConfig,
    libraryDenyEntries,
    writeConfig,
    httpProxyPort,
    socksProxyPort,
    needsNetworkRestriction,
    allowUnixSockets,
    allowAllUnixSockets,
    allowLocalBinding,
    allowMachLookup,
    allowPty,
    allowGitConfig = false,
    enableWeakerNetworkIsolation = false,
    allowAppleEvents = false,
    logTag,
    localFolder,
  } = input;

  const profile: string[] = [
    '(version 1)',
    `(deny default (with message "${logTag}"))`,
    '',
    `; LogTag: ${logTag}`,
    '',
    '; Essential permissions - based on Chrome sandbox policy',
    '; Process permissions',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow process-info* (target same-sandbox))',
    '(allow signal (target same-sandbox))',
    '(allow mach-priv-task-port (target same-sandbox))',
    '',
    '; User preferences',
    '(allow user-preference-read)',
    '',
    '; Mach IPC - specific services only (no wildcard)',
    '(allow mach-lookup',
    '  (global-name "com.apple.audio.systemsoundserver")',
    '  (global-name "com.apple.distributed_notifications@Uv3")',
    '  (global-name "com.apple.FontObjectsServer")',
    '  (global-name "com.apple.fonts")',
    '  (global-name "com.apple.logd")',
    '  (global-name "com.apple.lsd.mapdb")',
    '  (global-name "com.apple.PowerManagement.control")',
    '  (global-name "com.apple.system.logger")',
    '  (global-name "com.apple.system.notification_center")',
    '  (global-name "com.apple.system.opendirectoryd.libinfo")',
    '  (global-name "com.apple.system.opendirectoryd.membership")',
    '  (global-name "com.apple.bsd.dirhelper")',
    '  (global-name "com.apple.securityd.xpc")',
    '  (global-name "com.apple.coreservices.launchservicesd")',
    ')',
    '',
    ...(enableWeakerNetworkIsolation
      ? [
          '; trustd.agent - needed for Go TLS certificate verification (weaker network isolation)',
          '(allow mach-lookup (global-name "com.apple.trustd.agent"))',
        ]
      : []),
    ...(allowAppleEvents
      ? [
          '; Apple Events - opt-in; needed for open/osascript to talk to other apps (appleeventsd)',
          '(allow appleevent-send)',
          '(allow mach-lookup (global-name "com.apple.coreservices.appleevents"))',
          '; Launch Services open requests need the lsopen operation plus, on',
          '; macOS 14/15, coreservicesd and the quarantine resolver - without',
          '; these open fails with -10822 kLSServerCommunicationErr or -54',
          '(allow lsopen)',
          '(allow mach-lookup (global-name "com.apple.CoreServices.coreservicesd"))',
          '(allow mach-lookup (global-name "com.apple.coreservices.quarantine-resolver"))',
        ]
      : []),
    ...(allowMachLookup && allowMachLookup.length > 0
      ? [
          '; User-specified XPC/Mach services',
          ...allowMachLookup.map(name => (
            name.endsWith('*')
              ? `(allow mach-lookup (global-name-prefix ${escapePath(name.slice(0, -1))}))`
              : `(allow mach-lookup (global-name ${escapePath(name)}))`
          )),
        ]
      : []),
    '',
    '; POSIX IPC - shared memory',
    '(allow ipc-posix-shm)',
    '',
    '; POSIX IPC - semaphores for Python multiprocessing',
    '(allow ipc-posix-sem)',
    '',
    '; IOKit - specific operations only',
    '(allow iokit-open',
    '  (iokit-registry-entry-class "IOSurfaceRootUserClient")',
    '  (iokit-registry-entry-class "RootDomainUserClient")',
    '  (iokit-user-client-class "IOSurfaceSendRight")',
    ')',
    '',
    '; IOKit properties',
    '(allow iokit-get-properties)',
    '',
    "; Specific safe system-sockets, doesn't allow network access",
    '(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))',
    '',
    '; sysctl - specific sysctls only',
    '(allow sysctl-read',
    '  (sysctl-name "hw.activecpu")',
    '  (sysctl-name "hw.busfrequency_compat")',
    '  (sysctl-name "hw.byteorder")',
    '  (sysctl-name "hw.cacheconfig")',
    '  (sysctl-name "hw.cachelinesize_compat")',
    '  (sysctl-name "hw.cpufamily")',
    '  (sysctl-name "hw.cpufrequency")',
    '  (sysctl-name "hw.cpufrequency_compat")',
    '  (sysctl-name "hw.cputype")',
    '  (sysctl-name "hw.l1dcachesize_compat")',
    '  (sysctl-name "hw.l1icachesize_compat")',
    '  (sysctl-name "hw.l2cachesize_compat")',
    '  (sysctl-name "hw.l3cachesize_compat")',
    '  (sysctl-name "hw.logicalcpu")',
    '  (sysctl-name "hw.logicalcpu_max")',
    '  (sysctl-name "hw.machine")',
    '  (sysctl-name "hw.memsize")',
    '  (sysctl-name "hw.ncpu")',
    '  (sysctl-name "hw.nperflevels")',
    '  (sysctl-name "hw.packages")',
    '  (sysctl-name "hw.pagesize_compat")',
    '  (sysctl-name "hw.pagesize")',
    '  (sysctl-name "hw.physicalcpu")',
    '  (sysctl-name "hw.physicalcpu_max")',
    '  (sysctl-name "hw.tbfrequency_compat")',
    '  (sysctl-name "hw.vectorunit")',
    '  (sysctl-name "kern.argmax")',
    '  (sysctl-name "kern.bootargs")',
    '  (sysctl-name "kern.hostname")',
    '  (sysctl-name "kern.maxfiles")',
    '  (sysctl-name "kern.maxfilesperproc")',
    '  (sysctl-name "kern.maxproc")',
    '  (sysctl-name "kern.ngroups")',
    '  (sysctl-name "kern.osproductversion")',
    '  (sysctl-name "kern.osrelease")',
    '  (sysctl-name "kern.ostype")',
    '  (sysctl-name "kern.osvariant_status")',
    '  (sysctl-name "kern.osversion")',
    '  (sysctl-name "kern.secure_kernel")',
    '  (sysctl-name "kern.tcsm_available")',
    '  (sysctl-name "kern.tcsm_enable")',
    '  (sysctl-name "kern.usrstack64")',
    '  (sysctl-name "kern.version")',
    '  (sysctl-name "kern.willshutdown")',
    '  (sysctl-name "machdep.cpu.brand_string")',
    '  (sysctl-name "machdep.ptrauth_enabled")',
    '  (sysctl-name "security.mac.lockdown_mode_state")',
    '  (sysctl-name "sysctl.proc_cputype")',
    '  (sysctl-name "vm.loadavg")',
    '  (sysctl-name-prefix "hw.optional.arm")',
    '  (sysctl-name-prefix "hw.optional.arm.")',
    '  (sysctl-name-prefix "hw.optional.armv8_")',
    '  (sysctl-name-prefix "hw.perflevel")',
    '  (sysctl-name-prefix "kern.proc.all")',
    '  (sysctl-name-prefix "kern.proc.pgrp.")',
    '  (sysctl-name-prefix "kern.proc.pid.")',
    '  (sysctl-name-prefix "machdep.cpu.")',
    '  (sysctl-name-prefix "net.routetable.")',
    ')',
    '',
    '; V8 thread calculations',
    '(allow sysctl-write',
    '  (sysctl-name "kern.tcsm_enable")',
    ')',
    '',
    '; Distributed notifications',
    '(allow distributed-notification-post)',
    '',
    '; Specific mach-lookup permissions for security operations',
    '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
    '',
    '; File I/O on device files',
    '(allow file-ioctl (literal "/dev/null"))',
    '(allow file-ioctl (literal "/dev/zero"))',
    '(allow file-ioctl (literal "/dev/random"))',
    '(allow file-ioctl (literal "/dev/urandom"))',
    '(allow file-ioctl (literal "/dev/dtracehelper"))',
    '(allow file-ioctl (literal "/dev/tty"))',
    '',
    '(allow file-ioctl file-read-data file-write-data',
    '  (require-all',
    '    (literal "/dev/null")',
    '    (vnode-type CHARACTER-DEVICE)',
    '  )',
    ')',
    '',
  ];

  profile.push('; Network');
  if (!needsNetworkRestriction) {
    profile.push('(allow network*)');
  } else {
    if (allowLocalBinding) {
      profile.push('(allow network-bind (local ip "*:*"))');
      profile.push('(allow network-inbound (local ip "*:*"))');
      profile.push('(allow network-outbound (remote ip "localhost:*"))');
    }
    if (allowAllUnixSockets) {
      profile.push('(allow system-socket (socket-domain AF_UNIX))');
      profile.push('(allow network-bind (local unix-socket (path-regex #"^/")))');
      profile.push('(allow network-outbound (remote unix-socket (path-regex #"^/")))');
    } else if (allowUnixSockets && allowUnixSockets.length > 0) {
      profile.push('(allow system-socket (socket-domain AF_UNIX))');
      for (const socketPath of allowUnixSockets) {
        const normalizedPath = normalizePathForSandbox(socketPath);
        profile.push(`(allow network-bind (local unix-socket (subpath ${escapePath(normalizedPath)})))`);
        profile.push(`(allow network-outbound (remote unix-socket (subpath ${escapePath(normalizedPath)})))`);
      }
    }
    if (httpProxyPort !== undefined) {
      profile.push(`(allow network-bind (local ip "localhost:${httpProxyPort}"))`);
      profile.push(`(allow network-inbound (local ip "localhost:${httpProxyPort}"))`);
      profile.push(`(allow network-outbound (remote ip "localhost:${httpProxyPort}"))`);
    }
    if (socksProxyPort !== undefined && socksProxyPort !== httpProxyPort) {
      profile.push(`(allow network-bind (local ip "localhost:${socksProxyPort}"))`);
      profile.push(`(allow network-inbound (local ip "localhost:${socksProxyPort}"))`);
      profile.push(`(allow network-outbound (remote ip "localhost:${socksProxyPort}"))`);
    }
  }

  profile.push('');
  const writeRoots = writeRootEntries(writeConfig);
  const resolvedRead = readConfig || libraryDenyEntries.length > 0
    ? resolveReadConfig(readConfig ?? { denyOnly: [] }, writeRoots, libraryDenyEntries)
    : undefined;

  profile.push('; File read');
  profile.push(...generateReadRules(resolvedRead, logTag));
  profile.push('');
  profile.push('; File write');
  profile.push(...generateWriteRules(writeConfig, logTag, allowGitConfig, writeRoots, localFolder));

  if (resolvedRead) {
    const unlinkRules = generateReadDenyUnlinkRules(resolvedRead, logTag);
    if (unlinkRules.length > 0) {
      profile.push('');
      profile.push('; File read: keep read-denied paths inside write roots in place');
      profile.push(...unlinkRules);
    }
  }

  if (allowPty) {
    profile.push('');
    profile.push('; Pseudo-terminal (pty) support');
    profile.push('(allow pseudo-tty)');
    profile.push('(allow file-ioctl');
    profile.push('  (literal "/dev/ptmx")');
    profile.push('  (regex #"^/dev/ttys")');
    profile.push(')');
    profile.push('(allow file-read* file-write*');
    profile.push('  (literal "/dev/ptmx")');
    profile.push('  (regex #"^/dev/ttys")');
    profile.push(')');
  }

  return profile.join('\n');
}

function parseEnvAssignment(assignment: string): readonly [string, string] {
  const separatorIndex = assignment.indexOf('=');
  if (separatorIndex <= 0) {
    throw new Error(`Invalid macOS sandbox environment assignment: ${assignment}`);
  }
  return [assignment.slice(0, separatorIndex), assignment.slice(separatorIndex + 1)];
}

/**
 * 与 @anthropic-ai/sandbox-runtime@0.0.81 的 wrapCommandWithSandboxMacOS 保持逐字 profile 与
 * env 增删等价，但直接输出结构化 Seatbelt profile 与 env 增量，不经过 whichSync 或两层无 `-f` zsh。
 * 唯一的增加是 `options.localFolder` 的保护名单；不传时与 SRT 完全相同。
 */
export function buildMacOsSeatbeltPlan(
  params: Omit<MacOSSandboxParams, 'binShell'>,
  options: MacOsSeatbeltPlanOptions = {},
): MacOsSeatbeltPlan {
  const {
    command,
    commandId,
    needsNetworkRestriction,
    httpProxyPort,
    socksProxyPort,
    proxyAuthToken,
    caCertPath,
    javaAgentJarPath,
    allowUnixSockets,
    allowAllUnixSockets,
    allowLocalBinding,
    allowMachLookup,
    readConfig,
    writeConfig,
    unsetEnvVars,
    setEnvVars,
    maskedFileBinds,
    degradeToDenyPaths,
    allowPty,
    allowGitConfig = false,
    gitSafeDirectories,
    enableWeakerNetworkIsolation = false,
    allowAppleEvents = false,
  } = params;

  const maskedDenyPaths = maskedFileBinds?.map(binding => binding.realPath) ?? [];
  const libraryDenyEntries = [
    ...maskedDenyPaths,
    ...(degradeToDenyPaths ?? []),
  ].map(toLiteralPathEntry);

  const hasReadRestrictions = Boolean(
    (readConfig && (
      readConfig.denyOnly.length > 0
      || (readConfig.literalDenyOnly?.length ?? 0) > 0
    ))
    || libraryDenyEntries.length > 0,
  );
  const hasWriteRestrictions = writeConfig !== undefined;
  const hasEnvRestrictions = Boolean(
    (unsetEnvVars !== undefined && unsetEnvVars.length > 0)
    || (setEnvVars !== undefined && Object.keys(setEnvVars).length > 0),
  );
  const hasGitConfig = (gitSafeDirectories?.length ?? 0) > 0;

  if (
    !needsNetworkRestriction
    && !hasReadRestrictions
    && !hasWriteRestrictions
    && !hasEnvRestrictions
    && !hasGitConfig
  ) {
    return { sandboxed: false };
  }

  const attributionCommand = attributionKeyFor(command, commandId);
  const logTag = options.logTag ?? generateLogTag(attributionCommand);
  const profile = generateSandboxProfile({
    readConfig,
    libraryDenyEntries,
    writeConfig,
    httpProxyPort,
    socksProxyPort,
    needsNetworkRestriction,
    allowUnixSockets,
    allowAllUnixSockets,
    allowLocalBinding,
    allowMachLookup,
    allowPty,
    allowGitConfig,
    enableWeakerNetworkIsolation,
    allowAppleEvents,
    logTag,
    localFolder: options.localFolder,
  });

  const inheritedEnvironment = options.inheritedEnvironment ?? process.env;
  const proxyEnvArgs = generateProxyEnvVars(
    httpProxyPort,
    socksProxyPort,
    caCertPath,
    proxyAuthToken,
    writeConfig === undefined,
    encodeSandboxedCommand(attributionCommand),
  );

  const loopbackReachable = needsNetworkRestriction && Boolean(
    allowLocalBinding
    || httpProxyPort !== undefined
    || socksProxyPort !== undefined,
  );
  const javaToolOptions = buildJavaToolOptions({
    agentJarPath: javaAgentJarPath,
    flags: loopbackReachable ? ['-Djava.net.preferIPv4Stack=true'] : [],
    unsetEnvVars,
    inherited: inheritedEnvironment.JAVA_TOOL_OPTIONS,
  });
  if (javaToolOptions !== undefined) {
    proxyEnvArgs.push(`JAVA_TOOL_OPTIONS=${javaToolOptions}`);
  }

  if (gitSafeDirectories && gitSafeDirectories.length > 0) {
    const gitBaseEnv: Record<string, string | undefined> = {
      GIT_CONFIG_COUNT: inheritedEnvironment.GIT_CONFIG_COUNT,
    };
    for (const name of unsetEnvVars ?? []) delete gitBaseEnv[name];
    Object.assign(gitBaseEnv, setEnvVars ?? {});
    const gitCfg = buildGitConfigEnv({
      safeDirs: gitSafeDirectories,
      baseEnv: gitBaseEnv,
    });
    for (const [name, value] of Object.entries(gitCfg)) {
      proxyEnvArgs.push(`${name}=${value}`);
    }
  }

  // 与 SRT `env -u ... <setEnvVars> <proxyEnvArgs>` 保持相同覆盖顺序：
  // 先删除 unsetEnvVars，再写入 masked credentials，最后写入 SRT 代理/运行时变量。
  const set: Record<string, string> = {};
  for (const [name, value] of Object.entries(setEnvVars ?? {})) {
    set[name] = value;
  }
  for (const assignment of proxyEnvArgs) {
    const [name, value] = parseEnvAssignment(assignment);
    set[name] = value;
  }

  return {
    sandboxed: true,
    profile,
    logTag,
    envAdjustments: {
      unset: [...(unsetEnvVars ?? [])],
      set,
    },
  };
}

function defaultWritePathsUnder(input: {
  readonly denyRead: readonly FilesystemPathEntry[];
  readonly allowRead: readonly FilesystemPathEntry[] | undefined;
  readonly credentialDenyReadPaths: readonly string[];
}): string[] {
  const underCredentialDenies = getDefaultWritePaths(
    readRulesOf([], undefined, input.credentialDenyReadPaths),
  );
  return getDefaultWritePaths(
    readRulesOf(input.denyRead, input.allowRead, []),
  ).filter(candidate => underCredentialDenies.includes(candidate));
}

function resolveMacOsReadPathEntries(paths: readonly FilesystemPathEntry[]): string[] {
  const resolved = new Set<string>();
  for (const spelling of spelledOf(paths)) {
    resolved.add(removeTrailingGlobSuffix(spelling));
  }
  return [...resolved];
}

/**
 * 按 SRT 0.0.81 的 macOS wrapWithSandbox 语义将高层 SandboxRuntimeConfig 投影为 MacOSSandboxParams。
 */
export async function resolveMacOsSandboxParamsFromConfig(input: {
  readonly command: string;
  readonly commandId?: string;
  readonly customConfig?: Partial<SandboxRuntimeConfig>;
}): Promise<Omit<MacOSSandboxParams, 'binShell'>> {
  const sessionConfig = SandboxManager.getConfig();
  const customConfig = input.customConfig;
  const fsDisabled = customConfig?.filesystem !== undefined
    ? (customConfig.filesystem.disabled ?? false)
    : (sessionConfig?.filesystem.disabled ?? false);

  const credentials = customConfig?.credentials ?? sessionConfig?.credentials;
  const credentialDenyReadPaths = [
    ...new Set((credentials?.files ?? []).filter(file => file.mode === 'deny').map(file => file.path)),
  ];
  const unsetEnvVars = [
    ...new Set((credentials?.envVars ?? []).filter(entry => entry.mode === 'deny').map(entry => entry.name)),
  ];

  const hasNetworkConfig = customConfig?.network?.allowedDomains !== undefined
    || sessionConfig?.network?.allowedDomains !== undefined;
  if (hasNetworkConfig) {
    await SandboxManager.waitForNetworkInitialization();
  }

  const mitmCa = SandboxManager.getMitmCA();
  const javaAgentJarPath = hasNetworkConfig
    ? (await getJavaProxyAgentJarPathAsync(sessionConfig?.javaAgentJarPath)) ?? undefined
    : undefined;
  let writeConfig: FsWriteRestrictionConfig | undefined;
  let readConfig: FsReadRestrictionConfig | undefined;

  if (!fsDisabled) {
    const rawAllowWrite = customConfig?.filesystem?.allowWrite
      ?? sessionConfig?.filesystem.allowWrite
      ?? [];
    const rawDenyWrite = customConfig?.filesystem?.denyWrite
      ?? sessionConfig?.filesystem.denyWrite
      ?? [];
    const rawDenyRead = customConfig?.filesystem?.denyRead
      ?? sessionConfig?.filesystem.denyRead
      ?? [];
    const rawAllowRead = customConfig?.filesystem?.allowRead
      ?? sessionConfig?.filesystem.allowRead;

    writeConfig = {
      allowOnly: [
        ...defaultWritePathsUnder({
          denyRead: rawDenyRead,
          allowRead: rawAllowRead,
          credentialDenyReadPaths,
        }),
        ...spelledOf(rawAllowWrite).map(removeTrailingGlobSuffix),
      ],
      denyWithinAllow: spelledOf(rawDenyWrite).map(removeTrailingGlobSuffix),
      ...literalWriteLists(rawAllowWrite, rawDenyWrite),
    };

    const expandedAllowRead = resolveMacOsReadPathEntries(rawAllowRead ?? []);
    const ownAllowWithinDeny: string[] = [];
    if (mitmCa) {
      ownAllowWithinDeny.push(mitmCa.certPath, mitmCa.trustBundlePath);
    }
    if (javaAgentJarPath) {
      ownAllowWithinDeny.push(javaAgentJarPath);
    }
    expandedAllowRead.push(...ownAllowWithinDeny);

    const listedDenyRead = resolveMacOsReadPathEntries(rawDenyRead);
    const credentialDenyOnly = resolveMacOsReadPathEntries(credentialDenyReadPaths);
    readConfig = {
      denyOnly: [...new Set([...listedDenyRead, ...credentialDenyOnly])],
      ...(credentialDenyOnly.length > 0 ? { credentialDenyOnly } : {}),
      allowWithinDeny: expandedAllowRead,
      ...(ownAllowWithinDeny.length > 0 ? { ownAllowWithinDeny } : {}),
      unlistableDenyDirs: [],
      ...literalReadLists(rawDenyRead, rawAllowRead),
    };
  }

  const gitSafeDirectories = [
    ...(sessionConfig?.git?.safeDirectories ?? []),
    ...(customConfig?.git?.safeDirectories ?? []),
  ];

  return {
    command: input.command,
    commandId: input.commandId,
    needsNetworkRestriction: hasNetworkConfig,
    httpProxyPort: hasNetworkConfig ? SandboxManager.getProxyPort() : undefined,
    socksProxyPort: hasNetworkConfig ? SandboxManager.getSocksProxyPort() : undefined,
    proxyAuthToken: hasNetworkConfig ? SandboxManager.getProxyAuthToken() : undefined,
    caCertPath: mitmCa?.trustBundlePath,
    javaAgentJarPath,
    readConfig,
    writeConfig,
    unsetEnvVars,
    setEnvVars: {},
    allowUnixSockets: SandboxManager.getAllowUnixSockets(),
    allowAllUnixSockets: sessionConfig?.network?.allowAllUnixSockets,
    allowLocalBinding: SandboxManager.getAllowLocalBinding(),
    allowMachLookup: SandboxManager.getAllowMachLookup(),
    ignoreViolations: SandboxManager.getIgnoreViolations(),
    allowPty: customConfig?.allowPty ?? sessionConfig?.allowPty,
    allowGitConfig: sessionConfig?.filesystem?.allowGitConfig ?? false,
    gitSafeDirectories,
    enableWeakerNetworkIsolation: sessionConfig?.enableWeakerNetworkIsolation,
    allowAppleEvents: sessionConfig?.allowAppleEvents,
  };
}

/**
 * 将 SRT 的 env 增删与 Linnya 的局部覆盖（例如标准档的 `.linnya-tmp` TMPDIR/TMPPREFIX）
 * 投影到冻结的用户环境上，不引入宿主 process.env。
 */
export function applyMacOsSeatbeltEnvironment(
  baseEnvironment: Readonly<Record<string, string>>,
  adjustments: MacOsSeatbeltEnvAdjustments,
  overrides: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  const projected: Record<string, string> = { ...baseEnvironment };
  for (const name of adjustments.unset) {
    delete projected[name];
  }
  for (const [name, value] of Object.entries(adjustments.set)) {
    projected[name] = value;
  }
  for (const [name, value] of Object.entries(overrides)) {
    projected[name] = value;
  }
  return projected;
}

function assertNoNulInArguments(executablePath: string, argv: readonly string[]): void {
  if (executablePath.includes('\0') || argv.some(argument => argument.includes('\0'))) {
    throw new Error('POSIX command arguments cannot contain NUL');
  }
}

function buildAttributionLabel(executablePath: string, argv: readonly string[]): string {
  const parts = [executablePath, ...argv];
  return parts.join(' ').slice(0, SANDBOXED_COMMAND_KEY_LENGTH);
}

export async function prepareMacOsSeatbeltCommandInvocation(input: {
  readonly executablePath: string;
  readonly argv: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly permissionLevel: CommandPermissionLevel;
  readonly conversationRoot: string;
  readonly localFolder?: string;
  readonly allowPty?: boolean;
  readonly abortSignal?: AbortSignal;
}): Promise<MacOsSeatbeltCommandInvocation> {
  if (input.permissionLevel === 'full_access') {
    return {
      executablePath: input.executablePath,
      argv: input.argv,
      environment: input.environment,
      sandboxed: false,
    };
  }

  assertNoNulInArguments(input.executablePath, input.argv);
  input.abortSignal?.throwIfAborted();

  const dependencies = await SandboxManager.checkDependenciesAsync();
  if (dependencies.errors.length > 0) {
    throw new Error(
      `macOS sandbox dependencies are unavailable: ${dependencies.errors.join(', ')}`,
    );
  }
  await fsp.access(MACOS_SANDBOX_EXEC_PATH, fsConstants.X_OK);
  input.abortSignal?.throwIfAborted();

  const temporaryEnvironment = await createMacOsCommandTemporaryEnvironment({
    permissionLevel: input.permissionLevel,
    conversationRoot: input.conversationRoot,
  });
  input.abortSignal?.throwIfAborted();

  const sandboxParams = await resolveMacOsSandboxParamsFromConfig({
    command: buildAttributionLabel(input.executablePath, input.argv),
    customConfig: {
      filesystem: createMacOsCommandFilesystemPolicy({
        permissionLevel: input.permissionLevel,
        conversationRoot: input.conversationRoot,
        localFolder: input.localFolder,
      }),
      ...(input.allowPty ? { allowPty: true } : {}),
    },
  });
  input.abortSignal?.throwIfAborted();

  const plan = buildMacOsSeatbeltPlan(sandboxParams, {
    inheritedEnvironment: input.environment,
    localFolder: input.localFolder,
  });
  if (!plan.sandboxed) {
    throw new Error('macOS sandbox policy produced an unsandboxed plan for a restricted command');
  }

  return {
    executablePath: MACOS_SANDBOX_EXEC_PATH,
    argv: ['-p', plan.profile, '--', input.executablePath, ...input.argv],
    environment: applyMacOsSeatbeltEnvironment(
      input.environment,
      plan.envAdjustments,
      temporaryEnvironment,
    ),
    sandboxed: true,
  };
}
