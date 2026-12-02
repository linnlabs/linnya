import { spawn } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { desktopEsbuildTargets } from '../../build/definitions/desktopEsbuildTargets.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-web-render-e2e-'));
const bundlePath = path.join(tempRoot, 'electron-entry.cjs');

try {
  await symlink(path.join(repoRoot, 'node_modules'), path.join(tempRoot, 'node_modules'));
  await build({
    entryPoints: [path.join(repoRoot, 'scripts/e2e/web-render/electron-entry.ts')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: desktopEsbuildTargets.main.external,
    logLevel: 'silent',
  });

  const output = await new Promise((resolve, reject) => {
    const child = spawn(electronPath, [bundlePath], {
      cwd: repoRoot,
      env: {
        ...process.env,
        ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
        NODE_PATH: [path.join(repoRoot, 'node_modules'), process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Electron Web Render E2E 超过 60 秒。\n${stdout}\n${stderr}`));
    }, 60_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error(`Electron Web Render E2E 退出码 ${code}。\n${stdout}\n${stderr}`));
        return;
      }
      resolve(stdout);
    });
  });

  const marker = output.split('\n').find((line) => line.startsWith('WEB_RENDER_E2E_RESULT='));
  if (!marker) throw new Error(`Electron Web Render E2E 未返回结果。\n${output}`);
  const result = JSON.parse(marker.slice('WEB_RENDER_E2E_RESULT='.length));
  const expected = {
    spaRendered: true,
    permissionDenied: true,
    sameHostRedirected: true,
    sameSiteRedirected: true,
    crossRedirectKind: 'navigation_blocked',
    timeoutKind: 'total_timeout',
    privateNetworkKind: 'load_failed',
    privateNetworkErrorCode: -20,
    recoveredAfterBlockedNavigation: true,
    spaMainStatus: 200,
    redirectedMainStatus: 200,
    awsChallenge: { kind: 'access_challenge', status: 202, headers: { 'x-amzn-waf-action': 'challenge' } },
    cloudflareChallenge: { kind: 'access_challenge', status: 403, headers: { 'cf-mitigated': 'challenge' } },
    challengeExecutionRequests: 0,
    acceptedRendered: true,
    acceptedMainStatus: 202,
    appDelayed: { kind: 'rendered', content: true },
    hangingLoad: { kind: 'rendered', content: true },
    appHangingDataKind: 'app_shell_not_rendered',
    appSettledBlank: { kind: 'app_shell_not_rendered', beforeDeadline: true },
    emptyStatic: { kind: 'rendered', fast: true },
    brokenScript: { kind: 'app_shell_not_rendered', failed: true, sampleIsNetError: true },
    brokenData: {
      kind: 'js_required', renderKind: 'app_shell_not_rendered', failed: true,
      sampleIsNetError: true, scriptFailuresAbsent: true, suggestsRetry: true, claimsRetryUseless: false,
    },
    forbiddenLong: { kind: 'http_403', status: 403 },
    slotIdleReuse: {
      createSessionCalls: 1,
      uniquePartitions: 1,
      spaAfterIdle: true,
      restrictedBeforeIdle: { kind: 'load_failed', netErrorCode: -20 },
      restrictedAfterIdle: { kind: 'load_failed', netErrorCode: -20 },
    },
    preCommitCrossSiteRedirect: {
      rendered: true,
      finalUrlMatched: true,
      validatedBothHosts: true,
    },
    scriptEscapeAfterRedirectKind: 'navigation_blocked',
    deniedDnsRedirect: { kind: 'load_failed', netErrorCode: -20 },
    hiddenRevealContent: true,
    hashRouteE2e: {
      aHasNoticeA: true,
      bHasNoticeB: true,
      bExcludesNoticeA: true,
      distinctRefs: true,
      findHitB: true,
      snapshotBExcludesA: true,
      hashAnchorSharedRef: true,
    },
    visibilityContract: {
      disclosuresKept: true,
      nestedHiddenExcluded: true,
      loginMaskKind: 'login_required',
      jsonLdExcluded: true,
    },
    positionedContent: {
      stickyTableKept: true,
      stickyNavExcluded: true,
      fixedAppKept: true,
      fixedBarExcluded: true,
      sideCardKind: 'rendered',
      loginWallKind: 'login_required',
      jsonpRowsCaptured: true,
    },
    govIframeE2e: {
      selectedProvider: 'local_render',
      escalationReason: 'js_required',
      hasDocNo: true,
      hasTableValues: true,
      hasResolvedAttachment: true,
      hasInlinedWarning: true,
      hasFrameResource: true,
      hasAttachmentResource: true,
      attachDirStayedHttp: true,
      crossOriginStayedHttpWithLink: true,
    },
    shadowAndCss: {
      summaryOnce: true,
      defaultOnce: true,
      unslottedExcluded: true,
      cookieExcluded: true,
      inactiveTabExcluded: true,
      opacityZeroKept: true,
    },
    slowHydrationAndPolling: {
      slowHasContent: true,
      pollingFast: true,
      pollingHasContent: true,
    },
    lazyAndInfiniteScroll: {
      lazyHasAll3Screens: true,
      lazyNoIncompleteWarning: true,
      // 进入视口才取数的后段：第一步滚动没有增长也继续往下滚，取回后段且不标不完整。
      viewportLazyHasTail: true,
      viewportLazyNoIncompleteWarning: true,
      infiniteCapturedBatch: true,
      infiniteHasWarning: true,
      infiniteTruncatedFalse: true,
    },
    // 页面本身不滚动、正文在嵌套面板里：从视口中线找到面板并滚动；前端渲染的短页渲染完成后返回正文与链接，并提示页面本身就短。
    sparseAndNestedPages: {
      nestedHasMore: true,
      nestedWarnings: [],
      csrShortKind: 'read',
      csrShortHasText: true,
      csrShortHasLinks: true,
      csrShortWarnings: ['content_too_short', 'sparse_rendered_page'],
    },
    heavyBlockingAndOnerror: {
      heavyRequestsZero: true,
      onerrorPreservedImage: true,
      cspOnerrorPreservedImage: true,
    },
    popupRequests: 0,
    downloadRequests: 5,
  };
  if (JSON.stringify(result) !== JSON.stringify(expected)) {
    throw new Error(`Electron Web Render E2E 结果不符合预期。\nactual=${JSON.stringify(result)}\nexpected=${JSON.stringify(expected)}`);
  }
  console.log('[electron-web-render-e2e] SPA、导航、弹窗、下载、权限、超时、主响应、访问挑战、就绪与加载失败边界通过。');
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
