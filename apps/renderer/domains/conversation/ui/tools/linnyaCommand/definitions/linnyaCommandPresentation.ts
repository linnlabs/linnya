/** 工具卡的展示数据：命令行与对话里、终端里运行同一条命令的写法一致。 */
export type LinnyaCommandPresentationData =
  | {
      readonly kind: 'lifecycle';
      /** 运行中参数可能尚不完整；读不出时不显示命令行。 */
      readonly commandLine?: string;
    }
  | {
      readonly kind: 'completed';
      readonly commandLine: string;
      /** 命令的 stdout；JSON 报告已缩进成多行，后面接 stderr。 */
      readonly output: string;
    };
