// mime-types 未附带声明。查表无匹配时返回 false，音频读写会各自选用原有的默认值。
declare module 'mime-types' {
  const mime: {
    extension(type: string): string | false;
    lookup(path: string): string | false;
  };
  export = mime;
}
