---
name: linnya-icon
description: Draw a small icon as SVG and save it to the user's Linnya icon library. Use when the user asks for an icon or avatar for an agent, wants a custom icon the built-in set does not have, or asks to redraw or recolour one. Not for illustrations, charts, diagrams or photos.
compatibility: Linnya agents with Shell (built-in linnya CLI).
metadata:
  author: linnya
  version: "1.0.0"
---

# 画图标

图标在界面里只有 16–40 像素大。目标是一眼认出是什么，并且和旁边的图标像同一套。

## 步骤

1. 先看现成的：`linnya icons list --builtin` 和 `linnya icons list`。有合适的就直接推荐，用户仍想要新的再画。
2. 想两三个**不同的物件**，不是同一个图形的变体。选日常能见到的东西：查证用放大镜压在一行字上，周报用日历加一条折线。
3. 每个写成一个 SVG 文件，放在当前对话目录。
4. 用 `linnya icons preview` 合成一张图，`read_file` 打开看一遍，按下面“画完看一遍”改好。不要自己找浏览器或写脚本渲染。
5. 在回答里用图片显示出来给用户挑，每个后面用几个字说明画的是什么：`![放大镜和一行字](conversation:/icon-a.svg)`。
6. 用户挑中后存进图标库；要给某个 Agent 用，就接着换上。

```bash
linnya icons preview icon-a.svg icon-b.svg icon-c.svg
linnya icons add icon-a.svg --name 查证
linnya agents update 7f3a --icon library:c21e
```

用户没有挑之前不存。用户说“你定”，就存你认为最好的那一个。

## 默认画法

用户没有指定风格时照这个画，和 Linnya 自带的图标一致：

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="10.5" cy="10.5" r="5"/>
  <path d="M14.25 14.25 19.5 19.5"/>
</svg>
```

- 根节点照抄上面这一行。颜色写 `currentColor`，这样图标会跟随用户给 Agent 选的颜色。
- 线条粗细都是 1，不填色。需要实心小点时用 `fill="currentColor" stroke="none"`，半径 0.75–1。
- 主体放在 4 到 20 之间，居中，撑满：圆的直径约 16，方的边长约 14–15，竖长的约 12×16。
- 横线和竖线的坐标落在 .5 上（5.5、18.5），线条才清楚。
- 两条线要么接上，要么至少隔开 1；不要擦边。
- 2–5 个图形元素。画不下的细节删掉，不要缩小。
- 不写文字，不画机器人头和闪光星星。

## 用户要别的风格

彩色、实心、卡通、像素风都可以，按用户说的画，不劝回默认画法。多种颜色时直接写颜色值，图标会保持原样，不跟随 Agent 的颜色。
仍然注意小尺寸：缩到 16 像素还认得出，深色和浅色背景上都看得见。

## 画完看一遍

预览里每行一个图标，浅色底和深色底各有 16、24、40、96 四个尺寸。先看 16 和 24：是不是第一眼就能认出来？居中了吗？有没有线条碰在一起或断开？看着像基本图形拼起来的，就换一个物件重画，不要只调位置。最多改两轮，再拿给用户看。
预览图只给自己看，不放进回答，也不用清理。
存的时候报太大，是图形太复杂：减少节点，不要换成位图。
