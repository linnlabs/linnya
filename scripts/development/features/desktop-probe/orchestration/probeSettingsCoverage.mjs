import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { menuOptionMarker } from '../functions/vueSourceEntries.mjs';

const css = selector => ({ selector });
const tab = id => css(`[data-tab-id="${id}"]`);
const option = value => css(`[${menuOptionMarker}=${JSON.stringify(value)}]`);
const legacyName = 'Probe Retired Model';

export async function prepareOfflineModelCatalog(root) {
  const models = join(root, 'workspace', 'Models');
  mkdirSync(models, { recursive: true });
  // 旧连接已不存在时，真实目录读取流程应把这一条投影到“未归类”。夹具无需供应商凭据。
  const retired = {
    id: 'probe-retired', model_name: 'probe-retired', display_name: legacyName,
    catalog_source: 'user', billing_mode: 'byok', capabilities: ['chat'], ui_visibility: [],
    inference_endpoint_id: 'probe-absent-endpoint',
  };
  const host = new URL('../../../../../src/app-hosts/linnya/', import.meta.url);
  const { buildCustomCapabilityRegistration } = await tsImport('./application/custom-api-onboarding/functions/buildCustomCapabilityRegistration.ts', host.href);
  const group = 'Probe Offline Capabilities';
  const imageId = 'probe-offline-image';
  const endpointId = 'probe-offline-image-endpoint';
  const image = buildCustomCapabilityRegistration({
    api_format: 'openai_images_generations', model_kind: 'image_generation',
    base_url: 'http://127.0.0.1:1/v1', provider_name: group, endpoint_model_id: imageId,
  }, imageId, endpointId);
  const providerRetired = { ...retired, id: 'probe-retired-deepseek', model_name: 'deepseek-chat',
    display_name: 'Probe Retired DeepSeek' };
  writeFileSync(join(models, 'user_models.json'), JSON.stringify({
    version: '5.0.0', last_updated: '2026-01-01T00:00:00.000Z',
    inference_endpoints: [{ ...image.endpoint.endpoint, credential_reference: { kind: 'none' } }],
    custom_api_groups: [{ name: group, inference_endpoint_ids: [endpointId] }],
    models: [retired, providerRetired, { ...image.model, inference_endpoint_id: endpointId }],
  }), { mode: 0o600 });
  // 保留一个已停用的正式来源归属，检查缺凭据时模型管理仍可进入。只开关凭据表单。
  writeFileSync(join(models, 'provider_configurations.json'), JSON.stringify({
    version: '3.0.0', last_updated: '2026-01-01T00:00:00.000Z', legacy_formal_provider_migration: 'completed',
    configured_providers: [{ id: 'probe-deepseek', provider_definition_id: 'deepseek', provider_connection_definition_id: 'deepseek',
      models: [{ provider_model_id: 'deepseek-chat', model_config_id: providerRetired.id }] }],
    pending_model_registrations: [], pending_model_removals: [],
  }), { mode: 0o600 });
}

export async function exerciseSettingsCoverage(run, check) {
  const click = (label, target) => run.action(label, 'click', target);
  const press = (label, key) => run.action(label, 'press', undefined, { key });
  const ready = selector => run.match(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`, selector);

  await check('给合成模型添加视觉能力', async () => {
    await click('打开合成模型管理', tab('model-management'));
    const source = (await run.scene()).entries.find(entry => entry.at && entry.role === 'button' && entry.name === 'Probe Local Provider');
    await click('选中回环模型来源', { entry: source });
    const model = '.model-visibility-model-list [data-model-id]:has(.settings-list-row-title)';
    await ready(model);
    const chatId = await run.evaluate(`[...document.querySelectorAll(${JSON.stringify(model)})]
      .find(row => row.querySelector('.settings-list-row-title')?.textContent.trim() === 'probe-l0-model')?.dataset.modelId`);
    await click('打开回环模型详情', css(`[data-model-id=${JSON.stringify(chatId)}] .settings-list-row-main`));
    await ready('.model-details-footer');
    const visionSwitch = css('[role=dialog] label.switch-control:has(input[aria-label="支持视觉识别"])');
    await click('给合成模型开启视觉输入能力', visionSwitch);
    await click('保存合成视觉能力', { name: '保存并关闭', role: 'button' });
  });

  await check('选择辅助与图像生成模型', async () => {
    await click('打开模型选择配置', tab('model-config'));
    const auxiliary = '[id^="globalAuxiliaryModelSelect"] .select-trigger';
    await ready(auxiliary);
    await click('打开辅助模型选择器', css(auxiliary));
    await click('绑定合成辅助模型', { name: 'probe-aux-model', role: 'option' });
    await run.match(`document.querySelector(${JSON.stringify(auxiliary)})?.innerText.includes('probe-aux-model')`, '显示已绑定的合成辅助模型');

    // 只绑定离线目录里的图像模型。该设置只改偏好，不执行模型。
    const image = '#imageGenerationModelSelect .select-trigger';
    await click('打开图像生成模型选择器', css(image));
    await click('绑定合成图像模型', option('probe-offline-image'));
    await run.match(`document.querySelector(${JSON.stringify(image)})?.innerText.includes('probe-offline-image')`, '显示已绑定的合成图像模型');
  });

  await check('切换 OCR 输入方式', async () => {
    await click('打开添加模型类别', tab('model'));
    await click('打开自定义 API', { name: '自定义 API', role: 'button' });
    await click('打开模型类型选择器', css('.custom-api-model-registration > :first-child .select-trigger'));
    await click('选择文档识别', option('document_ocr'));
    const ocrRow = await run.evaluate(`Array.from(document.querySelectorAll('[data-registration-kind="custom-capability"] > .settings-row'))
      .findIndex(row => row.querySelector('.settings-row-label')?.textContent.trim() === '输入方式')`);
    const ocr = css(`[data-registration-kind="custom-capability"] > .settings-row:nth-child(${ocrRow + 1}) .select-trigger`);
    await click('独立打开 OCR 模式选择器', ocr);
    await click('选择逐页图像识别', option('page_image'));
    await click('重新独立打开 OCR 模式选择器', ocr);
    await click('还原整份文档识别', option('document_upload'));
  });

  await check('查看离线失效模型', async () => {
    await click('打开模型管理', tab('model-management'));
    await click('打开离线未归类来源', { name: '未归类的配置 1 个无效', role: 'button' });
    await click('打开失效模型移除确认', css('.model-visibility-invalid button[aria-label*="Probe Retired Model"]'));
    await press('取消移除失效模型', 'Escape');
  });

  await check('打开失效供应商的凭据表单', async () => {
    await click('选中失效正式来源', { name: 'DeepSeek 1 个无效', role: 'button' });
    const keyButton = css('.model-visibility-models button[aria-label="更新 API Key"]');
    await click('打开凭据表单', keyButton);
    await ready('.direct-provider-credential-field');
    await press('关闭凭据表单', 'Escape');
  });

  await check('存储读取失败与重试', async () => {
    // 在独立 Renderer 内只拒绝首次读取，重试通过正式本机 Host 读取实际存储分类。
    await run.evaluate(`(() => {
      const fetch = window.fetch;
      window.fetch = function(input, init) {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.pathname !== '/api/v1/storage-space/overview') return fetch.call(this, input, init);
        window.fetch = fetch;
        return Promise.reject(new Error('probe storage state fixture'));
      };
    })()`);
    await click('首次读取存储空间失败', tab('storage-space'));
    await ready('[role="tabpanel"] .settings-state-action button');
    await click('重试读取真实存储空间', { name: '刷新', role: 'button' });
    await ready('.storage-space-summary-total');
    await run.checkpoint('存储空间重试恢复');
  });

  await check('调低权限的嵌套确认', async () => {
    await click('查看合成对话的命令权限', tab('command-permission'));
    const readonly = (await run.scene()).entries.find(entry => entry.at && entry.role === 'radio' && entry.name.startsWith('只读'));
    await click('打开调低单独权限的确认层', { entry: readonly });
    await run.match('Boolean(document.querySelector("[role=alertdialog]")?.innerText.includes("单独设置的档位"))', '调低权限确认出现');
    await press('退出调低权限的确认层', 'Escape');
  });

  await check('外部 Agent 信息重试', async () => {
    await run.evaluate(`(async () => {
      const { agentSkillSetupGateway } = await import('/apps/renderer/domains/settings/features/agent-skill-setup/infrastructure/agentSkillSetupGateway.ts');
      const read = agentSkillSetupGateway.read.bind(agentSkillSetupGateway);
      agentSkillSetupGateway.read = () => {
        agentSkillSetupGateway.read = read;
        return Promise.reject(new Error('probe agent setup read fixture'));
      };
    })()`);
    await click('首次读取外部 Agent 信息失败', tab('external-agents'));
    await ready('[role="tabpanel"] .settings-state-action button');
    await click('重试读取隔离外部 Agent 信息', css('[role="tabpanel"] .settings-state-action button'));
    await ready('[data-testid="agent-skill-copy-prompt"]');
  });

  await check('控件状态与设置遮罩', async () => {
    await click('打开设置控件示例', tab('kit-gallery'));
    await click('切换模拟忙碌态', { name: '模拟忙碌态', role: 'checkbox' });
    await click('还原模拟忙碌态', { name: '模拟忙碌态', role: 'checkbox' });
    const point = await run.evaluate(`(() => {
      const overlay = document.querySelector('.settings-modal-overlay');
      return [[20,20],[innerWidth-20,20],[20,innerHeight-20]].find(([x,y]) => document.elementFromPoint(x,y) === overlay);
    })()`);
    await click('用遮罩关闭设置', { point });
  });
}
