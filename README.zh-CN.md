# 时间切片工具 Time Slice Composer

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Deploy](https://github.com/howard-yao/time-slice-composer/actions/workflows/pages.yml/badge.svg)](https://github.com/howard-yao/time-slice-composer/actions/workflows/pages.yml)

[English](README.md) | **简体中文**

日出，黄昏，蓝调时刻，成年人不做选择!

可以让同一场景在不同时间拍摄的照片切片，拼接，让一天的光影共存于一张作品。

世人常说摄影的本质是捕捉时间，而我选择了非法拼接。

毕竟，"什么时候拍最好"这种难题，最好的解法就是我全都要✊。也送给和我一样懒得学 Photoshop 的人……

在线使用：https://howard-yao.github.io/time-slice-composer/?lang=zh

欢迎提出优化意见

![Time Slice Composer](docs/example.jpg)

<sub>照片：[Albert Dros](https://www.albertdros.com/profile/albertdros/profile)</sub>

## 演示

调整扇形切片：

![扇形切片演示](docs/city-wedge.gif)

播放切片动画：

![播放演示](docs/city-motion.gif)

<sub>视频素材：[Day to Night Time Lapse of Taipei](https://www.pexels.com/video/day-to-night-time-lapse-of-taipei-6528707/)，作者 [Timo Volz](https://www.pexels.com/@timo-volz-837240/)，来自 Pexels</sub>

## 功能

- NCC自动对齐照片（平移、旋转缩放或透视），也可以手动放控制点
- 切片形状有矩形, 圆形, 条纹, 扇形和网格，边缘可锐利也可羽化。更多形状，敬请期待！
- 图案支持做 3D 倾斜
- 画笔工具！虽然我不会用
- 支持导入视频，自动均匀抽帧
- 播放切片动画，导出循环 GIF
- 按原始分辨率导出 JPEG 或 PNG

## 本地运行

直接用浏览器打开 `dist/time-slice.html` 即可。要运行开发版本，在项目目录下启动一个本地服务：

```bash
python -m http.server 8000   # 然后打开 http://localhost:8000
```

Windows 下也可以直接双击 `start.bat`。

## 开发

```bash
npm test        # 运行单元测试
npm run build   # 重新构建 dist/time-slice.html
```

推送到 `main` 后会自动运行测试，并把单文件版本部署到 GitHub Pages。需要先在仓库设置里把 Pages → Source 设为 GitHub Actions。

## 许可证

MIT
