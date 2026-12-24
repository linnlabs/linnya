import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = path.join(repoRoot, 'dist', 'dev-plugin-catalog');

function listFiles(root) {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath, entry.name))
    .sort();
}

/** 供本机 catalog 对照复用与安装器一致的文件清单、ZIP 和解压大小。 */
export function packDevPluginFixture(staged, builtZip) {
  const checksums = listFiles(staged)
    .filter(file => path.basename(file) !== 'SHA512SUMS')
    .map(file => `${createHash('sha512').update(readFileSync(file)).digest('hex')}  ${path.relative(staged, file).split(path.sep).join('/')}`)
    .join('\n');
  writeFileSync(path.join(staged, 'SHA512SUMS'), `${checksums}\n`);
  const unpackedSize = listFiles(staged).reduce((total, file) => total + statSync(file).size, 0);
  execFileSync('zip', ['-q', '-X', '-r', builtZip, '.'], { cwd: staged });
  const bytes = readFileSync(builtZip);
  return { bytes, unpackedSize };
}

/**
 * 在本机开发 catalog 上发布同一插件的更高补丁版本：带一条合成迁移（可令其失败），重算 SHA512SUMS，
 * 重新打包并用开发密钥重签 catalog（序号 +1）。只改 dist/dev-plugin-catalog 这一构建输出；
 * restore() 恢复原 catalog 并删除新包，服务下次启动也会整份重新生成。
 *
 * fault 模拟下载面故障：missing（服务器上没有新包）、digest-mismatch（同长度但内容被改）、truncated（少了尾部字节）。
 */
export function publishNewerDevPluginVersion({ pluginId, origin, rejectMigration = false, fault = null }) {
  return publishDevPluginVersion({ pluginId, origin, fault, stageVersion({ staged, manifest, newer }) {
    assert.equal(manifest.entry.backend, './dist/backend/index.cjs');
    const nextMigration = Math.max(...manifest.migrations.map(item => item.version)) + 1;
    const backend = './dist/backend/upgrade-acceptance.cjs';
    writeFileSync(path.join(staged, backend), `
const original = require('./index.cjs').default;
exports.backendPlugin = {
  ...original,
  meta: { ...original.meta, version: ${JSON.stringify(newer)} },
  pluginMigrations: [...original.pluginMigrations, {
    version: ${nextMigration},
    description: 'Synthetic upgrade acceptance migration',
    compatibleFromBackendVersion: ${JSON.stringify(manifest.version)},
    up(db) {
      db.exec('ALTER TABLE knowledge_bases ADD COLUMN upgrade_acceptance INTEGER NOT NULL DEFAULT 1');
      ${rejectMigration ? "throw new Error('Upgrade acceptance deliberately rejected migration');" : ''}
    }
  }],
};
`, { flag: 'wx' });
    writeFileSync(path.join(staged, 'plugin.json'), `${JSON.stringify({
      ...manifest,
      version: newer,
      entry: { ...manifest.entry, backend },
      migrations: [...manifest.migrations, { version: nextMigration, description: 'Synthetic upgrade acceptance migration' }],
    }, null, 2)}\n`);
    return { migrationVersion: nextMigration };
  } });
}

/**
 * 用同一个包装函数改写新版本的后端入口，返回新的 entry。启动清单和完整后端必须一起改：
 * 清单只登记，完整后端首次使用才执行，只改一份会因为版本对不上被拒绝安装。
 * 包装函数的最后一个参数是占位，只有清单会收到。
 * 新版本从上一版的包解出来，那里可能已经包过一层，所以按文件名找回原始入口再包，不会越包越多。
 */
export function wrapBackendEntries({ staged, manifest, wrapper, args }) {
  const entry = { ...manifest.entry };
  const values = args.map(value => JSON.stringify(value)).join(', ');
  for (const [key, placeholder] of [
    ['backend', ''],
    ['backendDeclaration', ", require('@plugin/backend/pluginContribution').onFirstUse"],
  ]) {
    if (!manifest.entry[key]) continue;
    const original = path.posix.basename(manifest.entry[key]).replace(/^probe-/u, '');
    entry[key] = `./dist/backend/probe-${original}`;
    writeFileSync(path.join(staged, entry[key]), `exports.backendPlugin = require('./${wrapper}')(require('./${original}').backendPlugin, ${values}${placeholder});\n`);
  }
  return entry;
}

/** 使用同一签名和安装路径发布不同验收制品，差异由制品自身提供。 */
export function publishDevPluginVersion({ pluginId, origin, fault = null, patchIncrement = 1, stageVersion }) {
  assert.ok(['missing', 'digest-mismatch', 'truncated', null].includes(fault));
  const catalogPath = path.join(outDir, 'catalog', 'stable.json');
  const originalCatalog = readFileSync(catalogPath, 'utf8');
  const envelope = JSON.parse(originalCatalog);
  const payload = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
  const entry = payload.plugins.find(item => item.id === pluginId);
  assert.ok(entry, `${pluginId} must be in the dev catalog`);
  const [major, minor, patch] = entry.version.split('.').map(Number);
  const newer = `${major}.${minor}.${patch + patchIncrement}`;

  const work = mkdtempSync(path.join(tmpdir(), `linnya-${pluginId}-newer-`));
  const staged = path.join(work, 'plugin');
  const zipName = `${pluginId}-${newer}.zip`;
  const builtZip = path.join(work, zipName);
  try {
    execFileSync('unzip', ['-q', path.join(outDir, pluginId, `${pluginId}-${entry.version}.zip`), '-d', staged]);
    const manifest = JSON.parse(readFileSync(path.join(staged, 'plugin.json'), 'utf8'));
    assert.equal(manifest.version, entry.version);
    const stagedFacts = stageVersion({ staged, manifest, newer });
    const { bytes, unpackedSize } = packDevPluginFixture(staged, builtZip);
    const published = path.join(outDir, pluginId, zipName);

    const nextPayload = {
      ...payload,
      sequence: payload.sequence + 1,
      issuedAt: new Date(Math.max(Date.now(), Date.parse(payload.issuedAt) + 1000)).toISOString().replace(/\.\d{3}Z$/u, '.000Z'),
      plugins: payload.plugins.map(item => item.id !== pluginId ? item : {
        ...item, version: newer, artifactUrl: `${origin}/${pluginId}/${zipName}`,
        sha512: createHash('sha512').update(bytes).digest('hex'), size: bytes.length, unpackedSize,
      }),
    };
    const payloadBytes = Buffer.from(JSON.stringify(nextPayload), 'utf8');
    const privateKey = createPrivateKey(readFileSync(path.join(outDir, 'dev-signing-key.pem'), 'utf8'));
    const updatedCatalog = JSON.stringify({
      ...envelope, payload: payloadBytes.toString('base64'), signature: sign(null, payloadBytes, privateKey).toString('base64'),
    });
    writeFileSync(catalogPath, updatedCatalog);

    const placeArtifact = () => copyFileSync(builtZip, published);
    if (fault === null) placeArtifact();
    else if (fault === 'digest-mismatch') {
      const damaged = Buffer.from(bytes);
      damaged[Math.floor(damaged.length / 2)] ^= 0xff;
      writeFileSync(published, damaged);
    } else if (fault === 'truncated') {
      placeArtifact();
      truncateSync(published, bytes.length - 1024);
    }
    const keep = path.join(work, 'keep');
    copyFileSync(builtZip, `${keep}.zip`);
    return {
      version: newer,
      ...stagedFacts,
      sha512: createHash('sha512').update(bytes).digest('hex'),
      /** 修好服务器上的新包（故障场景的“发布方修复后重试”）。 */
      repairArtifact() { copyFileSync(`${keep}.zip`, published); },
      /** 隔离的工作区可先安装同一旧版，再看到字节相同的新制品与签名目录。 */
      setCatalogVisible(visible) { writeFileSync(catalogPath, visible ? updatedCatalog : originalCatalog); },
      restore() {
        writeFileSync(catalogPath, originalCatalog);
        rmSync(published, { force: true });
        rmSync(work, { recursive: true, force: true });
      },
    };
  } catch (error) {
    writeFileSync(catalogPath, originalCatalog);
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

