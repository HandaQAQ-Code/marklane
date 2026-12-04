# 一种新颖的基于可见光成像的光伏板缺陷检测深度学习模型

用于验证 `quote=` 与多枚溯源芯片的示例。

## Problem

- **远距离红外热点难以定位**
  - 无人机航拍高度变化大，热点在画面里只有几个像素。
- **微小裂纹对比度低**
  - 组件表面反光会淹没亚毫米级裂纹。

## Solve

- **Deeplab-YOLO 两阶段检测**
  - 【Baseline】单一 YOLOv5 检测头
  - 【Ours · 替换】Deeplab 分割 + YOLO 回归
    - 先分割出组件区域，再在区域内回归缺陷框
    - 原文溯源：[P.2](./一种新颖的基于可见光成像的光伏板缺陷检测深度学习模型——老师给.pdf#page=2&quote=identify%20hotspots%20from%20a%20long-distance) | [P.2](./一种新颖的基于可见光成像的光伏板缺陷检测深度学习模型——老师给.pdf#page=2&quote=Deeplab-YOLO%20algorithm%20to%20achieve%20fast) | [P.2](./一种新颖的基于可见光成像的光伏板缺陷检测深度学习模型——老师给.pdf#page=2&quote=tiny%20cracks%20in%20photovoltaic%20modules)

## Result

- **mAP 提升**
  - 【Baseline】mAP 71.4
  - 【Ours】mAP 78.9
