# 大圣骑行

用原生 HTML、CSS、JavaScript 与内联 SVG 制作的孙悟空骑自行车网页。无需安装依赖，不使用外部字体或图片。

## 打开

直接用浏览器打开工作区根目录的 `wukong.html`（单文件版）或本目录的 `index.html`，也可以在工作区根目录运行：

```powershell
node sites/wukong-ride/server.cjs
```

访问 <http://127.0.0.1:4178>，按 `Ctrl+C` 停止服务。

## 功能

- 金箍、虎皮裙、红披风、金箍棒与绿色自行车均由 SVG 绘制。
- 双腿使用逆向运动学跟随脚踏转动，车轮与地面纹理同步运动。
- 暂停 / 继续（支持空格键）、8–40 km/h 调速、日行 / 夜骑。
- 用户点击后用 Web Audio 合成风声，无需音频文件。
- 下载当前场景的独立静态 SVG，保留当前姿势和日夜配色。
- 适配手机屏幕，尊重系统减少动态效果设置。

修改源码后运行 `node sites/wukong-ride/build.cjs`，更新根目录的单文件网页版。

## 验证

在工作区根目录运行 `node sites/wukong-ride/verify.cjs`。需要工作区中已有的 Playwright 与本机 Microsoft Edge。
