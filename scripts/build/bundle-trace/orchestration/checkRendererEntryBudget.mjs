#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUNDLE_TRACE_ROOT_ENV } from '../functions/bundleBuildTrace.mjs';
import { evaluateRendererEntryBudget } from '../functions/rendererEntryBudget.mjs';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
);

function readCliValue(name) {
  const prefix = `--${name}=`;
  return process.argv.find(argument => argument.startsWith(prefix))?.slice(prefix.length);
}

const providedTraceRoot = readCliValue('trace-root');
let temporaryTraceRoot = null;
const traceRoot = providedTraceRoot
  ? path.resolve(repositoryRoot, providedTraceRoot)
  : (temporaryTraceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-renderer-budget-')));

try {
  if (!providedTraceRoot) {
    const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    execFileSync(pnpmCommand, ['run', 'build:frontend'], {
      cwd: repositoryRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        [BUNDLE_TRACE_ROOT_ENV]: traceRoot,
      },
    });
  }

  const tracePath = path.join(traceRoot, 'desktop__renderer.bundle-trace.json');
  const indexHtmlPath = path.join(repositoryRoot, 'dist/renderer/index.html');
  if (!fs.existsSync(tracePath)) {
    throw new Error(`缺少 desktop/renderer bundle-trace：${tracePath}`);
  }
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`缺少构建产物 index.html：${indexHtmlPath}`);
  }

  const trace = JSON.parse(fs.readFileSync(tracePath, 'utf8'));
  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const evaluation = evaluateRendererEntryBudget({ trace, indexHtml });

  console.log(JSON.stringify({
    passed: evaluation.passed,
    metrics: evaluation.metrics,
    budget: {
      maxEntryChunkJsBytes: evaluation.budget.maxEntryChunkJsBytes,
      maxInitialJsBytes: evaluation.budget.maxInitialJsBytes,
      maxInitialCssBytes: evaluation.budget.maxInitialCssBytes,
      forbiddenInitialPackages: evaluation.budget.forbiddenInitialPackages,
    },
    failures: evaluation.failures,
  }, null, 2));

  if (!evaluation.passed) {
    process.stderr.write(`Renderer 首屏入口体积预算门禁失败：\n- ${evaluation.failures.join('\n- ')}\n`);
    process.exitCode = 1;
  }
} finally {
  if (temporaryTraceRoot) {
    fs.rmSync(temporaryTraceRoot, { recursive: true, force: true });
  }
}
