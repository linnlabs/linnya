import { formatHistoryTime } from '@app/schemas';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { currentUiLocale } from '../../../shared/functions/uiLocale';

export function formatAgentCellSourceTooltip(
  writtenAt: number | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  options?: { readonly now?: Date; readonly locale?: string }
): string | null {
  if (writtenAt === undefined) return null;
  const locale = options?.locale ?? currentUiLocale();
  const time = formatHistoryTime(writtenAt, {
    locale,
    ...(options?.now ? { now: options.now } : {}),
  });
  if (time) return formatGridMessage(translate, 'base.grid.source.agentWrittenAt', { time });
  return formatGridMessage(translate, 'base.grid.source.agentWritten');
}
