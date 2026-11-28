import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { packDevPluginFixture } from '../plugin-remote/publishNewerDevPluginVersion.mjs';
import { installKnowledgeForScenario } from './knowledgeStore.fixture.mjs';

/** 在独立的本地 catalog 上安装配对制品。原安装及其签名回执始终保留原字节。 */
export async function installRestrictedSearchArtifact(directory) {
  const originalUrl = process.env.LINNYA_DEV_PLUGIN_CATALOG_URL;
  const response = await fetch(originalUrl);
  assert.equal(response.status, 200);
  const envelope = await response.json();
  const payload = JSON.parse(Buffer.from(envelope.payload, 'base64').toString());
  const entry = payload.plugins.find(plugin => plugin.id === 'knowledge');
  const archive = await fetch(entry.artifactUrl);
  assert.equal(archive.status, 200);
  const original = Buffer.from(await archive.arrayBuffer());
  assert.equal(createHash('sha512').update(original).digest('hex'), entry.sha512);
  const zip = join(directory, 'published.zip');
  const staged = join(directory, 'staged');
  writeFileSync(zip, original);
  execFileSync('unzip', ['-q', zip, '-d', staged]);
  const manifestPath = join(staged, 'plugin.json');
  const manifest = JSON.parse(readFileSync(manifestPath));
  const search = manifest.coreAgentTools.find(tool => tool.name === 'knowledge_search');
  assert.equal(search.recovery, 'retry-read');
  delete search.recovery;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  const { bytes, unpackedSize } = packDevPluginFixture(staged, join(directory, 'restricted.zip'));
  let catalog;
  const server = createServer((req, res) => {
    if (req.url === '/knowledge.zip') res.writeHead(200, { 'content-length': bytes.length }).end(bytes);
    else if (req.url === '/catalog/stable.json') res.writeHead(200, { 'content-type': 'application/json' }).end(catalog);
    else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const installer = acceptance(`retry-artifact-${process.pid}`);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    Object.assign(entry, { artifactUrl: `${origin}/knowledge.zip`, unpackedSize, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') });
    const signed = Buffer.from(JSON.stringify(payload));
    catalog = JSON.stringify({ ...envelope, payload: signed.toString('base64'), signature: sign(null, signed, readFileSync('dist/dev-plugin-catalog/dev-signing-key.pem')).toString('base64') });
    process.env.LINNYA_DEV_PLUGIN_CATALOG_URL = `${origin}/catalog/stable.json`;
    const instance = await installer.run('up', '--mode', 'bundled', '--no-build');
    await installKnowledgeForScenario(installer.run);
    await installer.run('stop');
    const installed = join(directory, 'installed');
    cpSync(join(instance.root, 'plugins', 'knowledge'), installed, { recursive: true });
    assert.deepEqual(JSON.parse(readFileSync(join(installed, entry.version, 'plugin.json'))), manifest);
    return installed;
  } finally {
    process.env.LINNYA_DEV_PLUGIN_CATALOG_URL = originalUrl;
    try { await installer.finish({ clean: true }); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
}
