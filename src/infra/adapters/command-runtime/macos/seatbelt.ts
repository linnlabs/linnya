// App Server 只准备隔离参数，不得从命令运行器的聚合入口加载原生 PTY。
export { prepareMacOsSeatbeltCommandInvocation } from './functions/createMacOsSeatbeltLaunch';
