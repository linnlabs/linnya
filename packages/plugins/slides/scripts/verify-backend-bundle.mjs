import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import path from 'node:path';

import {
  collectTypeScriptStandardLibClosure,
  SLIDES_TYPESCRIPT_COMPILER_TRANSFORM,
  SLIDES_TYPESCRIPT_STANDARD_LIB_ROOTS,
} from './build/copyTypeScriptRuntime.mjs';
import {
  collectYogaRuntimeModuleClosure,
  SLIDES_YOGA_RUNTIME_ROOT,
} from './build/copyYogaRuntime.mjs';

// 目录、迁移和工具说明都在启动期执行。即使某次压缩后够小，也不能把引擎依赖带回清单。
const MAX_DECLARATION_BYTES = 96 * 1024;
const FORBIDDEN_DECLARATION_DEPENDENCY =
  /(?:^|\/)(?:acorn|zod|@mathjax|mathjax(?:-full)?|slides-mathjax-runtime|yoga(?:-layout)?|typescript)(?:@|\/|$)/iu;

// App Server 入口只负责编排、查询与持久化；PPTX 生成依赖属于 build Worker。
// ppt_direction 的视觉方向池与 inspect 的方向贯彻检查在 App Server 运行，仍禁止整套物化栈回流。
// 2026-11 外部命令行导出 PPTX（export 子命令的编排、文件名、原子写入、帮助文本与参数报错原因）增加约 6.4 KiB，
// 当时余量 4.7 KiB，故由 2.31 MiB 放宽到 2.32 MiB；导出仍复用 coordinator.export，未带入新依赖。
// 2026-11 灵感（内置灵感的读取与校验、按场景发放、交给 Agent 的用法说明）增加约 11 KiB，当时已无余量，
// 故放宽到 2.34 MiB。灵感说明与样张放在 resources/inspirations、运行时读取，不进入口；过渡期并存的
// 手法卡池（pool/techniqueCards.ts，约 64 KiB）在每类场景都有灵感后删除，届时把预算收回来。
// 2026-12 外部命令行 history / diff 已退役并统一迁入 Core CLI，Slides 只保留 document hook 的
// versionDiff 只读投影；收回约 20 KiB（当前约 2.34 MiB），故将预算从 2.36 MiB 收紧回 2.35 MiB。
const MAX_BACKEND_ENTRY_BYTES = 2.35 * 1024 * 1024;
// TypeScript/Yoga、PptxGenJS/JSZip 与原生公式装配均归同一 build Worker；预算只保留小幅
// 依赖漂移空间，防止 parser、Host SDK 或完整 backend 被意外卷入（这类回流都是数百 KiB 起）。
// 2026-11 图片取景（crop/focus 的作者校验、几何与 srcRect 导出）增加约 5 KiB，当时余量仅
// 1.4 KiB，故由 1.6 MiB 放宽到 1.65 MiB；再放宽同样要先确认增量是正常功能代码。
// 2026-11 灵感声明（direction.inspiration 的身份 schema）与插件清单的 coreAgentTools 合同（随
// @app/schemas 内联，约 0.6 KiB）合起来超出 18 字节，都是正常功能代码，故放宽到 1.66 MiB。
// 2026-12 Worker 改走 shared 语义子入口，不再经根桶卷入清单 schema、semver 与 Acorn，实测
// 1.40 MiB（减少约 242 KiB），故收紧到 1.50 MiB：约 100 KiB 余量够正常功能增长（以往每项数 KiB），
// 依赖回流（数百 KiB 起）仍会被拦下。
const MAX_PRESENTATION_BUILD_WORKER_BYTES = 1.5 * 1024 * 1024;
// TypeScript compiler artifact约 6.3 MiB；MathJax/STIX2 作为 backend、build Worker 与 CLI
// 共用的单一自包含 runtime 约 1.8 MiB。13.5 MiB 为当前完整制品保留约 10% 漂移空间，
// 不能通过再次内联 MathJax、复制 runtime 或顺带打入新依赖来消耗。
const MAX_BACKEND_DIRECTORY_BYTES = 13.5 * 1024 * 1024;
const MAX_TYPESCRIPT_COMPILER_RUNTIME_BYTES = 6.5 * 1024 * 1024;
const TYPESCRIPT_INPUT_PATTERN =
  /node_modules\/(?:\.pnpm\/typescript@[^/]+\/node_modules\/)?typescript\//u;
const PRESENTATION_BUILD_WORKER_ONLY_INPUT_PATTERNS = Object.freeze([
  /node_modules\/(?:\.pnpm\/pptxgenjs@[^/]+\/node_modules\/)?pptxgenjs\//u,
  /node_modules\/(?:\.pnpm\/pptx-automizer@[^/]+\/node_modules\/)?pptx-automizer\//u,
  // 构建和开发监听都在插件目录运行，metafile 的源码键相对该目录生成。
  /^src\/backend\/engine\/(?:DeckAssembler|PreparedDeckAssembler|FreeformCompiler|FreeformPptxCompiler|StructuredCompiler)\.ts$/u,
  /^src\/backend\/engine\/assets\/imageSizing\.ts$/u,
  /^src\/backend\/engine\/patch\/PatchCompiler\.ts$/u,
  /^src\/backend\/features\/presentationBuildExecution\/functions\/materializePresentationPptx\.ts$/u,
]);
const TYPESCRIPT_RUNTIME_RELATIVE_DIR = 'node_modules/typescript';
const YOGA_RUNTIME_RELATIVE_DIR = 'node_modules/yoga-layout';

// Worker 与主入口共用一次构建。只检查 Worker 自己的输入，包含贡献 0 字节的转导出模块。
const FORBIDDEN_BUILD_WORKER_INPUTS = Object.freeze([
  /(?:^|\/slides\/)src\/shared\/(?:index|pluginMeta|agentIdentity)\.ts$/u,
  /(?:^|\/)schemas\/src\/(?:plugins\/manifest|conversation\/selected-agent)\.ts$/u,
  /(?:^|\/)plugin\.json$/u,
  /(?:^|\/)node_modules\/semver\//u,
  /(?:^|\/)node_modules\/acorn\//u,
]);

/** Backend 门禁同时约束启动入口依赖图和完整自包含 runtime，而不是只看 zip。 */
export async function verifySlidesBackendBundle({ backendDir, bundlePath, metafilePath }) {
  const declarationPath = path.join(backendDir, 'declaration.cjs');
  const presentationBuildWorkerPath = path.join(backendDir, 'presentation-build-worker.cjs');
  const [bundleStats, bundleSource, workerStats, rawMetafile, declarationStats] = await Promise.all([
    stat(bundlePath),
    readFile(bundlePath, 'utf8'),
    stat(presentationBuildWorkerPath),
    readFile(metafilePath, 'utf8'),
    stat(declarationPath),
  ]);
  if (declarationStats.size > MAX_DECLARATION_BYTES) {
    throw new Error(`Slides backend declaration is ${declarationStats.size} bytes, exceeding ${MAX_DECLARATION_BYTES} bytes.`);
  }
  if (bundleStats.size > MAX_BACKEND_ENTRY_BYTES) {
    throw new Error(
      `Slides backend entry is ${formatMiB(bundleStats.size)}, exceeding the ${formatMiB(MAX_BACKEND_ENTRY_BYTES)} budget.`
    );
  }
  if (workerStats.size > MAX_PRESENTATION_BUILD_WORKER_BYTES) {
    throw new Error(
      `Slides presentation build worker is ${formatMiB(workerStats.size)}, exceeding the ${formatMiB(MAX_PRESENTATION_BUILD_WORKER_BYTES)} budget.`
    );
  }

  const metafile = JSON.parse(rawMetafile);
  const declaration = findEntryOutput(metafile.outputs, declarationPath);
  const forbidden = [
    ...Object.keys(declaration.inputs),
    ...declaration.imports.map(dependency => dependency.path),
  ].map(normalizePath).filter(input => FORBIDDEN_DECLARATION_DEPENDENCY.test(input));
  if (forbidden.length > 0) {
    throw new Error(`Slides backend declaration has forbidden dependencies: ${forbidden.join(', ')}`);
  }
  verifySlidesBackendDependencies({ metafile, bundlePath, presentationBuildWorkerPath });

  const runtimeDir = path.join(backendDir, TYPESCRIPT_RUNTIME_RELATIVE_DIR);
  const runtimeSummary = await verifyPackagedTypeScriptRuntime(runtimeDir);
  const yogaSummary = await verifyPackagedYogaRuntime(
    path.join(backendDir, YOGA_RUNTIME_RELATIVE_DIR)
  );
  verifyNoVmIncompatibleNodeImports(bundleSource);
  verifyPptxGenVmRuntime();
  verifyLazyBackendRuntime(bundlePath);
  await verifyPresentationBuildWorkerRuntime(presentationBuildWorkerPath);
  const backendBytes = await measureDirectoryBytes(
    backendDir,
    new Set([normalizePath(path.resolve(metafilePath))])
  );
  if (backendBytes > MAX_BACKEND_DIRECTORY_BYTES) {
    throw new Error(
      `Slides backend directory is ${formatMiB(backendBytes)}, exceeding the ${formatMiB(MAX_BACKEND_DIRECTORY_BYTES)} budget.`
    );
  }

  process.stdout.write(
    `[slides-backend] bundle guard passed: declaration=${declarationStats.size} / ${MAX_DECLARATION_BYTES} bytes, ` +
      `entry=${formatMiB(bundleStats.size)} / ${formatMiB(MAX_BACKEND_ENTRY_BYTES)}, ` +
      `worker=${formatMiB(workerStats.size)} / ${formatMiB(MAX_PRESENTATION_BUILD_WORKER_BYTES)}, ` +
      `backend=${formatMiB(backendBytes)} / ${formatMiB(MAX_BACKEND_DIRECTORY_BYTES)}, ` +
      `typescript=${runtimeSummary.packageVersion}/${formatMiB(runtimeSummary.compilerBytes)}, libs=${runtimeSummary.standardLibFiles.length}, ` +
      `yoga=${yogaSummary.packageVersion}, modules=${yogaSummary.moduleFiles.length}\n`
  );
}

export function verifySlidesBackendDependencies({ metafile, bundlePath, presentationBuildWorkerPath }) {
  verifyPresentationBuildWorkerDependencies(findEntryOutput(metafile.outputs, presentationBuildWorkerPath));
  const entryOutput = findEntryOutput(metafile.outputs, bundlePath);
  const inputPaths = Object.keys(entryOutput.inputs ?? {}).map(normalizePath);
  if (inputPaths.some(inputPath => TYPESCRIPT_INPUT_PATTERN.test(inputPath))) {
    throw new Error('Slides backend entry eagerly bundles the TypeScript compiler.');
  }
  const misplacedBuildInputs = inputPaths.filter(inputPath =>
    PRESENTATION_BUILD_WORKER_ONLY_INPUT_PATTERNS.some(pattern => pattern.test(inputPath))
  );
  if (misplacedBuildInputs.length > 0) {
    throw new Error(
      `Slides backend entry bundles presentation build Worker inputs: ${misplacedBuildInputs.join(', ')}`
    );
  }
}

function verifyPresentationBuildWorkerDependencies(output) {
  const inputs = Object.keys(output.inputs).map(normalizePath);
  // 每类只报一个命中路径，避免整棵 semver 依赖树淹没可定位的源码入口。
  const forbidden = FORBIDDEN_BUILD_WORKER_INPUTS
    .map(pattern => inputs.find(inputPath => pattern.test(inputPath)))
    .filter(Boolean);
  // 身份依赖也可能变成裸 import。Worker 没有 Host 模块解析器，不能依赖宿主提供这些入口。
  for (const { external, path: specifier } of output.imports) {
    if (external && /^(?:@app\/schemas|@plugin\/slides\/shared|acorn|semver)(?:\/|$)/u.test(specifier)) {
      forbidden.push(specifier);
    }
  }
  if (forbidden.length > 0) {
    throw new Error(`Slides presentation build worker has forbidden dependencies: ${forbidden.join(', ')}`);
  }
}

async function verifyPresentationBuildWorkerRuntime(workerPath) {
  const smokePath = fileURLToPath(
    new URL('./verify-presentation-build-worker.mjs', import.meta.url)
  );
  // Worker 必须从仓库以外解析依赖，避免工作区 @app/schemas 链接让漏打包的制品误通过。
  const isolatedRoot = await mkdtemp(path.join(tmpdir(), 'linnya-slides-build-worker-'));
  let result;
  try {
    const isolatedBackend = path.join(isolatedRoot, 'backend');
    await cp(path.dirname(path.resolve(workerPath)), isolatedBackend, { recursive: true });
    result = spawnSync(process.execPath, [smokePath, path.join(isolatedBackend, path.basename(workerPath))], {
      cwd: isolatedRoot,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
      encoding: 'utf8',
      timeout: 30_000,
    });
  } finally {
    await rm(isolatedRoot, { recursive: true, force: true });
  }
  if (result.status !== 0) {
    throw new Error(
      [
        'Slides presentation build worker artifact smoke failed.',
        result.stdout.trim(),
        result.stderr.trim(),
      ]
        .filter(Boolean)
        .join('\n')
    );
  }
  process.stdout.write(result.stdout);
}

function verifyNoVmIncompatibleNodeImports(bundleSource) {
  const dynamicNodeImport = /\bimport\(['"](?:node:)?(?:fs|https)['"]\)/u;
  if (dynamicNodeImport.test(bundleSource)) {
    throw new Error(
      'Slides backend bundle contains a VM-incompatible dynamic import for Node built-ins.'
    );
  }
}

/** PptxGenJS 的 CommonJS 路径必须能在 Electron VM cached-data 语义下运行。 */
function verifyPptxGenVmRuntime() {
  const smokePath = fileURLToPath(new URL('./verify-pptxgen-vm-runtime.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--unhandled-rejections=strict', smokePath], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      ['PptxGenJS Electron VM runtime smoke failed.', result.stdout.trim(), result.stderr.trim()]
        .filter(Boolean)
        .join('\n')
    );
  }
  process.stdout.write(result.stdout);
}

function verifyLazyBackendRuntime(bundlePath) {
  const smokePath = fileURLToPath(new URL('./verify-backend-runtime.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [smokePath, path.resolve(bundlePath)], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      ['Slides backend lazy runtime smoke failed.', result.stdout.trim(), result.stderr.trim()]
        .filter(Boolean)
        .join('\n')
    );
  }
  process.stdout.write(result.stdout);
}

async function verifyPackagedTypeScriptRuntime(runtimeDir) {
  const manifest = JSON.parse(
    await readFile(path.join(runtimeDir, 'runtime-manifest.json'), 'utf8')
  );
  if (
    manifest.schemaVersion !== 2 ||
    typeof manifest.packageVersion !== 'string' ||
    !sameJson(manifest.compilerTransform, SLIDES_TYPESCRIPT_COMPILER_TRANSFORM) ||
    !Array.isArray(manifest.standardLibRoots) ||
    !Array.isArray(manifest.standardLibFiles)
  ) {
    throw new Error('Slides packaged TypeScript runtime manifest is invalid.');
  }
  if (!sameStrings(manifest.standardLibRoots, SLIDES_TYPESCRIPT_STANDARD_LIB_ROOTS)) {
    throw new Error('Slides packaged TypeScript runtime roots differ from the compiler contract.');
  }

  const libDir = path.join(runtimeDir, 'lib');
  const expectedLibFiles = await collectTypeScriptStandardLibClosure({
    libDir,
    roots: SLIDES_TYPESCRIPT_STANDARD_LIB_ROOTS,
  });
  const actualLibFiles = (await readdir(libDir))
    .filter(fileName => fileName.startsWith('lib.') && fileName.endsWith('.d.ts'))
    .sort((left, right) => left.localeCompare(right));
  if (
    !sameStrings(expectedLibFiles, actualLibFiles) ||
    !sameStrings(expectedLibFiles, manifest.standardLibFiles)
  ) {
    throw new Error(
      `Slides packaged TypeScript standard libs are not the exact reference closure: expected=${expectedLibFiles.length}, actual=${actualLibFiles.length}.`
    );
  }

  const packageRequire = createRequire(path.resolve(runtimeDir, 'package.json'));
  const compilerStats = await stat(path.join(libDir, 'typescript.js'));
  if (compilerStats.size > MAX_TYPESCRIPT_COMPILER_RUNTIME_BYTES) {
    throw new Error(
      `Slides packaged TypeScript compiler is ${formatMiB(compilerStats.size)}, exceeding the ${formatMiB(MAX_TYPESCRIPT_COMPILER_RUNTIME_BYTES)} budget.`
    );
  }
  const typescript = packageRequire('./lib/typescript.js');
  assertTypeScriptCompilerApi(typescript);
  verifyCompilerProgram(typescript, expectedLibFiles, true);
  verifyCompilerProgram(typescript, expectedLibFiles, false);

  return {
    packageVersion: manifest.packageVersion,
    standardLibFiles: expectedLibFiles,
    compilerBytes: compilerStats.size,
  };
}

async function verifyPackagedYogaRuntime(runtimeDir) {
  const [manifest, packageJson] = await Promise.all([
    readFile(path.join(runtimeDir, 'runtime-manifest.json'), 'utf8').then(JSON.parse),
    readFile(path.join(runtimeDir, 'package.json'), 'utf8').then(JSON.parse),
  ]);
  if (
    manifest.schemaVersion !== 1
    || typeof manifest.packageVersion !== 'string'
    || manifest.root !== SLIDES_YOGA_RUNTIME_ROOT
    || !Array.isArray(manifest.moduleFiles)
  ) {
    throw new Error('Slides packaged Yoga runtime manifest is invalid.');
  }
  if (
    packageJson.name !== 'yoga-layout'
    || packageJson.version !== manifest.packageVersion
    || packageJson.type !== 'module'
    || packageJson.exports?.['./load'] !== `./${SLIDES_YOGA_RUNTIME_ROOT}`
  ) {
    throw new Error('Slides packaged Yoga runtime package contract is invalid.');
  }

  const expectedModuleFiles = await collectYogaRuntimeModuleClosure({
    packageDir: runtimeDir,
    root: SLIDES_YOGA_RUNTIME_ROOT,
  });
  const actualModuleFiles = (await listRelativeFiles(runtimeDir))
    .filter(fileName => fileName !== 'package.json' && fileName !== 'runtime-manifest.json');
  if (
    !sameStrings(expectedModuleFiles, actualModuleFiles)
    || !sameStrings(expectedModuleFiles, manifest.moduleFiles)
  ) {
    throw new Error(
      `Slides packaged Yoga runtime is not the exact ESM module closure: expected=${expectedModuleFiles.length}, actual=${actualModuleFiles.length}.`
    );
  }
  return { packageVersion: manifest.packageVersion, moduleFiles: expectedModuleFiles };
}

function verifyCompilerProgram(typescript, expectedLibFiles, legal) {
  const virtualFileName = '/virtual/slides-artifact-check.js';
  const source = legal
    ? 'const values = Array.from(new Set([1, 2])); Promise.resolve(values);'
    : 'Math.slidesMissingMethod();';
  const options = {
    target: typescript.ScriptTarget.ES2020,
    module: typescript.ModuleKind.ESNext,
    allowJs: true,
    checkJs: true,
    noEmit: true,
    skipLibCheck: true,
    lib: ['lib.es2020.d.ts'],
    types: [],
  };
  const sourceFile = typescript.createSourceFile(
    virtualFileName,
    source,
    typescript.ScriptTarget.ES2020,
    true,
    typescript.ScriptKind.JS
  );
  const host = typescript.createCompilerHost(options, true);
  const readSourceFile = host.getSourceFile.bind(host);
  const loadedLibFiles = new Set();
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
    if (fileName === virtualFileName) return sourceFile;
    if (path.basename(fileName).startsWith('lib.') && fileName.endsWith('.d.ts')) {
      loadedLibFiles.add(path.basename(fileName));
    }
    return readSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile);
  };
  const program = typescript.createProgram({
    rootNames: [virtualFileName],
    options,
    host,
  });
  const diagnostics = [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ];
  if (legal && diagnostics.length > 0) {
    throw new Error(
      `Slides packaged TypeScript runtime rejected legal ES2020 source: TS${diagnostics[0]?.code}.`
    );
  }
  if (!legal && diagnostics.length === 0) {
    throw new Error(
      'Slides packaged TypeScript runtime did not report an invalid standard-library call.'
    );
  }
  if (!sameStrings([...loadedLibFiles].sort(), expectedLibFiles)) {
    throw new Error(
      `Slides packaged TypeScript compiler loaded an unexpected standard-lib closure: expected=${expectedLibFiles.length}, loaded=${loadedLibFiles.size}.`
    );
  }
}

function assertTypeScriptCompilerApi(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.createSourceFile !== 'function' ||
    typeof value.createProgram !== 'function' ||
    typeof value.createCompilerHost !== 'function'
  ) {
    throw new Error('Slides packaged TypeScript runtime does not expose the compiler API.');
  }
}

function findEntryOutput(outputs, bundlePath) {
  const normalizedBundlePath = normalizePath(bundlePath);
  for (const [outputPath, output] of Object.entries(outputs ?? {})) {
    const normalizedOutputPath = normalizePath(outputPath);
    if (
      normalizedOutputPath === normalizedBundlePath ||
      normalizedBundlePath.endsWith(`/${normalizedOutputPath}`)
    ) {
      return output;
    }
  }
  throw new Error(`Slides backend metafile is missing entry output: ${bundlePath}`);
}

async function measureDirectoryBytes(directory, excludedPaths) {
  let total = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (excludedPaths.has(normalizePath(path.resolve(entryPath)))) continue;
    if (entry.isDirectory()) {
      total += await measureDirectoryBytes(entryPath, excludedPaths);
    } else if (entry.isFile()) {
      total += (await stat(entryPath)).size;
    }
  }
  return total;
}

async function listRelativeFiles(directory, relativeDirectory = '') {
  const files = [];
  const currentDirectory = path.join(directory, relativeDirectory);
  for (const entry of await readdir(currentDirectory, { withFileTypes: true })) {
    const relativePath = path.posix.join(
      relativeDirectory.replaceAll('\\', '/'),
      entry.name
    );
    if (entry.isDirectory()) {
      files.push(...await listRelativeFiles(directory, relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files.sort((left, right) => left.localeCompare(right));
}

function sameStrings(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizePath(value) {
  return value.replaceAll('\\', '/');
}

function formatMiB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}
