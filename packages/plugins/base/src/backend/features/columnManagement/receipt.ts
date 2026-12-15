import { duplicateValues } from '../../../shared/features/columnManagement/messages';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import { LayoutRevisionConflict } from '../baseDocument/editLayout';
import { z } from 'zod';

const similarCandidates = z.object({
  details: z.object({ candidates: z.array(z.object({ name: z.string() })).min(1) }),
});
export function columnReceipt<T>(run: () => T, confirming = false): BaseCommandReceipt<T> {
  try {
    return { ok: true, result: run() };
  } catch (error) {
    if (error instanceof LayoutRevisionConflict) {
      if (confirming)
        return { ok: false, code: 'preview_stale', message: '表格已更改，请重新预览。' };
      return { ok: false, code: 'version_conflict', message: error.message };
    }
    // 字段门面可能来自磁盘插件之外的宿主模块，跨包按合同错误码读取。
    if (
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string' &&
      'code' in error &&
      typeof error.code === 'string'
    ) {
      if (confirming && error.code==='revision_conflict') return {ok:false,code:'preview_stale',message:error.message};
      if ('claimedCount' in error && typeof error.claimedCount === 'number')
        return { ok:false, code:error.code, message:error.message, claimedCount:error.claimedCount };
      if (error.code === 'duplicate_values' && 'details' in error) {
        const duplicates = duplicateValues.parse(error.details);
        return {
          ok: false,
          code: error.code,
          message: `此列已有 ${duplicates.count} 条重复记录，去重后才能开启。`,
          duplicates,
        };
      }
      // similar_name 的候选名在宿主错误的 details 里；拼进说明，调用方才知道和哪个字段相近。
      const similar = similarCandidates.safeParse(error);
      const names = similar.success
        ? `：${similar.data.details.candidates.map(c => `「${c.name}」`).join('、')}`
        : '';
      return { ok: false, code: error.code, message: error.message + names };
    }
    throw error;
  }
}
