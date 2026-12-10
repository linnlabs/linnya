// bytenode 必须先注册 .jsc 加载器，再同步执行随包的 Main 字节码。
import 'bytenode';
import './main.jsc';
