import { parseUserFacingMessage, type UserFacingMessage } from '@app/schemas';
import { resolveLocalizedText } from './resolveLocalizedText';
import { resolveRegisteredMessage } from '../registry/localizationRegistry';
import { useLocalizationStore } from '../store/localizationStore';

export type UserFacingMessageTextResolver = (message: UserFacingMessage) => string | null;

/**
 * 捕获处把错误携带的 userMessage 转成用户可读文字。后端失败和前端合并冲突都可能带 userMessage；
 * 没有可解析的用户文案时返回 null，由调用方决定沿用原错误文字还是操作级兜底文案，不在这里猜原因。
 */
export function resolveErrorUserMessage(
  error: unknown,
  resolveMessage: UserFacingMessageTextResolver,
): string | null {
  if (!(error instanceof Error)) return null;
  const message = parseUserFacingMessage(Reflect.get(error, 'userMessage'));
  return message ? resolveMessage(message) : null;
}

/** 按当前语言和已注册文案表解析 userMessage；未注册且没有用户 fallback 时返回 null，不把 key 当文案显示。 */
export function resolveCurrentUserFacingMessage(message: UserFacingMessage): string | null {
  const localizationStore = useLocalizationStore();
  const text = resolveLocalizedText(
    {
      key: message.key,
      fallback: message.fallback ?? '',
      ...(message.params === undefined ? {} : { params: message.params }),
    },
    {
      locale: localizationStore.currentLocale,
      fallbackLocale: localizationStore.fallbackLocale,
      resolveMessage: resolveRegisteredMessage,
    },
  );
  return text || null;
}
