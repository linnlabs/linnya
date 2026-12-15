import {
  roundToManualTranslationGrid,
  type SlidesManualEditCommandOperation,
  type SlidesManualEditOperation,
} from '@plugin/slides/shared/authoringEditing';

/**
 * 命令里的尺寸和新对象框在进入运行时时落到编译器的 1e-4 inch 格点：按比例缩放、粘贴偏移都会带出
 * 浮点尾数。必须在源码写入与画面投影分叉之前处理，两边读到同一个值，投影提交才和重新编译一致。
 */
export function quantizeManualEditGeometry(
  operation: SlidesManualEditCommandOperation,
): SlidesManualEditCommandOperation {
  switch (operation.op) {
    case 'batch':
      return { ...operation, operations: operation.operations.map(quantizeObjectOperation) };
    case 'insert_objects':
      return { ...operation, objects: operation.objects.map(object => ({ ...object, box: {
        x: roundToManualTranslationGrid(object.box.x),
        y: roundToManualTranslationGrid(object.box.y),
        w: roundToManualTranslationGrid(object.box.w),
        h: roundToManualTranslationGrid(object.box.h),
      } })) };
    case 'set_visual_size':
      return quantizeObjectOperation(operation);
    default:
      return operation;
  }
}

function quantizeObjectOperation(operation: SlidesManualEditOperation): SlidesManualEditOperation {
  if (operation.op !== 'set_visual_size') return operation;
  return { ...operation, visualSize: {
    width: roundToManualTranslationGrid(operation.visualSize.width),
    height: roundToManualTranslationGrid(operation.visualSize.height),
  } };
}
