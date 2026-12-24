import type {
  CustomCapabilityRegistrationGateway,
  CustomCapabilityRegistrationMessages,
} from '../definitions/customCapabilityRegistration';
import { describe, expect, it, vi } from 'vitest';
import { createCustomCapabilityRegistrationSession } from './createCustomCapabilityRegistrationSession';
import { suggestCapabilityProviderName } from '../functions/suggestCapabilityProviderName';
import { CustomApiModelRegistrationError } from '../definitions/customApiModelRegistrationError';

const messages: CustomCapabilityRegistrationMessages = {
  fieldErrors: {
    baseUrl: '地址无效',
    credentialSecret: 'Key 必填',
    modelId: '模型 ID 必填',
    imageSizes: '尺寸格式不对',
  },
  invalidConfiguration: '配置有误',
  testCancelled: '已取消',
  testCancelledKept: '取消并保留',
  callFailed: '调用失败',
  savedSyncFailed: '已保存，同步失败',
};

function setup(kind: 'embedding' | 'rerank' | 'image_generation' = 'embedding') {
  const gateway = {
    test: vi.fn<CustomCapabilityRegistrationGateway['test']>(async () => ({
      message: 'fixture success',
    })),
    register: vi.fn<CustomCapabilityRegistrationGateway['register']>(async () => ({
      model_id: 'new-model',
    })),
    updateProvider: vi.fn(),
  };
  const refresh = vi.fn(async () => {});
  const session = createCustomCapabilityRegistrationSession(
    kind,
    refresh,
    messages,
    baseUrl => suggestCapabilityProviderName({ baseUrl, apiFormat: session.state.form.apiFormat, kindLabel: '嵌入模型', groups: [] }),
    gateway
  );
  session.setField('baseUrl', 'http://127.0.0.1:1234/v1');
  session.setField('credentialSecret', 'fixture-key');
  session.setField('modelId', 'embed-model');
  return { session, gateway, refresh };
}

describe('自定义能力模型表单会话', () => {
  it('测试与保存分开：测试不保存、不清草稿；保存成功后才清Key并同步目录', async () => {
    const { session, gateway, refresh } = setup();
    await session.test();
    expect(gateway.register).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(session.state.form.credentialSecret).toBe('fixture-key');
    expect(session.state.saved).toBe(false);
    await session.submit();
    expect(gateway.register.mock.calls[0]?.[0].provider_name).toBe('127.0.0.1 · 嵌入模型');
    expect(gateway.register).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    expect(session.state.form.credentialSecret).toBe('');
    expect(session.state.saved).toBe(true);
  });
  it('失败保留草稿；已保存后的同步失败不误报为未保存，也不能重复提交', async () => {
    const { session, gateway, refresh } = setup();
    gateway.register.mockRejectedValueOnce(
      new CustomApiModelRegistrationError(
        'custom_api_onboarding.registration_failed',
        'fixture failure'
      )
    );
    await session.submit();
    expect(session.state.form.credentialSecret).toBe('fixture-key');
    expect(session.state.error).toBe('fixture failure');
    refresh.mockRejectedValueOnce(new Error('offline'));
    await session.submit();
    await session.submit();
    expect(gateway.register).toHaveBeenCalledTimes(2);
    expect(session.state.saved).toBe(true);
    expect(session.state.error).toBe(messages.savedSyncFailed);
    expect(session.state.form.credentialSecret).toBe('');
  });
  it('主动取消测试保留完整草稿，服务迟到成功不能显示成功或保存模型', async () => {
    const { session, gateway } = setup();
    let finish = (_value: { message: string }) => {};
    gateway.test.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const running = session.test();
    session.cancelTest();
    expect(gateway.test.mock.calls[0]?.[1].aborted).toBe(true);
    finish({ message: 'late success' });
    await running;
    expect(session.state.feedback).toBe(messages.testCancelledKept);
    expect(session.state.form.credentialSecret).toBe('fixture-key');
    expect(session.state.form.modelId).toBe('embed-model');
    expect(gateway.register).not.toHaveBeenCalled();
  });
  it('卸载取消进行中的测试，清除Key，迟到结果不更新已离开的表单', async () => {
    const { session, gateway } = setup();
    let finish = (_value: { message: string }) => {};
    gateway.test.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const running = session.test();
    const signal = gateway.test.mock.calls[0]?.[1];
    session.dispose();
    finish({ message: 'late success' });
    await running;
    expect(signal?.aborted).toBe(true);
    expect(session.state.feedback).toBe('');
    expect(session.state.form.credentialSecret).toBe('');
  });
  it('校验失败时错误挂到对应字段，不请求服务；改动该字段后只清除它自己的错误', async () => {
    const { session, gateway } = setup('image_generation');
    session.setField('modelId', '');
    session.setField('imageSizes', '1024x1024,');
    await session.submit();
    expect(gateway.register).not.toHaveBeenCalled();
    expect(session.state.fieldErrors).toEqual({
      modelId: messages.fieldErrors.modelId,
      imageSizes: messages.fieldErrors.imageSizes,
    });
    // 全部错误都能落到字段上时，不再另给一条通用提示。
    expect(session.state.error).toBe('');
    session.setField('modelId', 'image-model');
    expect(session.state.fieldErrors).toEqual({ imageSizes: messages.fieldErrors.imageSizes });
  });
  it('地址不合法时错误挂在 API 地址字段上', async () => {
    const { session, gateway } = setup();
    session.setField('baseUrl', 'ftp://example.test');
    await session.submit();
    expect(gateway.register).not.toHaveBeenCalled();
    expect(session.state.fieldErrors).toEqual({ baseUrl: messages.fieldErrors.baseUrl });
  });
  it('重排接口缺 Key 时错误挂在 Key 字段上', async () => {
    const { session, gateway } = setup('rerank');
    session.setField('credentialSecret', '');
    await session.test();
    expect(gateway.test).not.toHaveBeenCalled();
    expect(session.state.fieldErrors).toEqual({ credentialSecret: messages.fieldErrors.credentialSecret });
  });
});
