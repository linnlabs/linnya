// 查询与字段写入沿用同一时刻精度，避免跨时区比较退化为按字符串排序。
export { isSemanticCalendarDate, semanticInstantMillis } from '@app/schemas';
