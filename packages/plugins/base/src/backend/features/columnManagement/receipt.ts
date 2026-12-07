import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import { LayoutRevisionConflict } from '../baseDocument/editLayout';
export function columnReceipt<T>(run: () => T, confirming = false): BaseCommandReceipt<T> {
  try {
    return { ok: true, result: run() };
  } catch (error) {
    if (error instanceof LayoutRevisionConflict) {
      if (confirming)
        return { ok: false, code: 'preview_stale', message: '表布局已变化，请重新预览。' };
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
      return { ok: false, code: error.code, message: error.message };
    }
    throw error;
  }
}
