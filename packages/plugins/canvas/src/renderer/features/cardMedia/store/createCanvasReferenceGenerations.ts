/**
 * 每个引用目标在本次打开期间的两个世代：
 * - 内容世代：文档有任何变动都换代，预览据此重读。
 * - 授权世代：只有可能改变“这篇文档是谁、当前还看不看得见”的变动才换代
 *   （改名、移动、删除、跨项目、类型插件启停）。换代后已显示的卡面立即撤下，等重新确认。
 * 正文修改只换内容世代：文档还是那篇、仍然可见，旧卡面留到新内容出好图再换，不退回占位。
 */
export function createCanvasReferenceGenerations() {
  const contents = new Map<string, number>(),
    authorizations = new Map<string, number>();
  let epoch = 0;
  return {
    has: (id: string) => contents.has(id),
    ids: () => [...contents.keys()],
    /** 首次登记，或身份可能变了：两个世代一起换。 */
    renew(id: string) {
      contents.set(id, ++epoch);
      authorizations.set(id, epoch);
    },
    /** 只有正文变了。 */
    renewContent(id: string) {
      contents.set(id, ++epoch);
    },
    /** 画布不再引用这个目标；整组计数仍前进，让可见兴趣重新核对。 */
    remove(id: string) {
      contents.delete(id);
      authorizations.delete(id);
      epoch++;
    },
    version: (id: string) => contents.get(id) ?? 0,
    authorization: (id: string) => authorizations.get(id) ?? 0,
    generation: () => epoch,
    clear() {
      contents.clear();
      authorizations.clear();
    },
  };
}
