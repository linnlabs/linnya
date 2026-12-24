import type { AgentPortraitId } from '@app/schemas/agent-icons';
import changqing from '../assets/portraits/changqing.svg?url';
import chengzhen from '../assets/portraits/chengzhen.svg?url';
import gushi from '../assets/portraits/gushi.svg?url';
import jinYiye from '../assets/portraits/jin-yiye.svg?url';
import lanBuyi from '../assets/portraits/lan-buyi.svg?url';
import linnya from '../assets/portraits/linnya.svg?url';
import pingan from '../assets/portraits/pingan.svg?url';
import puying from '../assets/portraits/puying.svg?url';
import renyou from '../assets/portraits/renyou.svg?url';
import shenfu from '../assets/portraits/shenfu.svg?url';
import shujuan from '../assets/portraits/shujuan.svg?url';
import wenyan from '../assets/portraits/wenyan.svg?url';
import yinshi from '../assets/portraits/yinshi.svg?url';
import yiran from '../assets/portraits/yiran.svg?url';
import zhenYizhan from '../assets/portraits/zhen-yizhan.svg?url';
import zhouyou from '../assets/portraits/zhouyou.svg?url';

/**
 * 手绘人物头像的图片地址，编号与 `@app/schemas/agent-icons` 一一对应，少一个或多一个都过不了类型检查。
 * 这里只有地址，图片在头像真正显示时才由浏览器读取，不进首屏 bundle。
 * SVG 当图片引用，不把内容插进页面：各文件里的渐变编号会重名，插进同一页会互相串色。
 */
export const AGENT_PORTRAIT_IMAGES: Readonly<Record<AgentPortraitId, string>> = {
  linnya,
  yiran,
  'zhen-yizhan': zhenYizhan,
  gushi,
  'lan-buyi': lanBuyi,
  puying,
  zhouyou,
  chengzhen,
  shujuan,
  changqing,
  yinshi,
  shenfu,
  pingan,
  'jin-yiye': jinYiye,
  wenyan,
  renyou,
};
