# Ergalics Studio — PWA（渐进 Web 应用）

## 定位

PWA **已经实现**：同一份 `dist/` 静态产物既能作为普通网页访问，也能被浏览器
"安装"到 Windows / macOS / Linux / ChromeOS / Android / iPadOS 的桌面与主屏。
项目仍是零服务端——Service Worker 只是缓存层，数据不出本机。

## 实现位置

| 文件 | 职责 |
| --- | --- |
| `apps/studio/public/manifest.webmanifest` | 应用名、图标、`display: standalone`、横屏方向、主题色 |
| `apps/studio/public/sw.js` | 手写 Service Worker：应用壳预缓存 + 大型引擎运行时缓存 |
| `scripts/gen-sw-precache.mjs` | 构建结束时把版本哈希与产物清单注入 `sw.js` |
| `apps/studio/src/core/pwa.ts` | 安装提示、在线状态、独立运行检测与需联网资源清单 |
| `apps/studio/src/pages/settings/PwaPanel.tsx` | 设置页中的安装面板与各端构建下载卡片 |

没有引入 `vite-plugin-pwa`：仓库的"零新增依赖"约束下，使用手写 Service Worker
与构建脚本注入即可满足离线需求。

## 缓存策略

- **core**：`index.html` 与构建 chunk，安装时预缓存，请求时 cache-first 并后台再验证。
- **runtime**：同源的 `pyodide/`、`blockly/`、`webr/`、`docs/` 与 `*.wasm`，首次联网使用后缓存，之后在线/离线均直接回放；缓存名按 `RUNTIME_VERSION` 轮转，避免每次发版重下 Pyodide。
- **shell**：`index.html` 作为离线导航回退。
- **不缓存**：跨域请求（如 CDN 回退、模型下载、外部瓦片）与 UI 明确标注需要联网的资源。

## 构建与验证

```bash
pnpm run build:web          # 产出 dist/，含 manifest 与注入后的 sw.js
pnpm run verify:site        # 校验合并部署产物的规范路径
pnpm run test               # PWA 相关单测在 tests/ 中随全量套件运行
```

在支持 PWA 的浏览器中打开部署后的页面，地址栏会出现安装入口；安装后断网刷新，
可验证应用壳与已缓存引擎仍可打开。

## 下载卡片

设置页的 PWA 面板通过 GitHub Releases API 获取最新资产，按 web / Windows /
AppImage / deb / Android 分类展示为卡片；API 不可用或离线时回退到
`LAST_PUBLISHED_TAG` 对应直链（见 `apps/studio/src/config/links.ts`）。

## 已知边界

- 首次使用 Pyodide / webR / DuckDB 等大型引擎仍需联网下载，之后才进缓存。
- `File System Access API` 在已安装 PWA 中与网页版行为一致；Safari iOS 有部分限制。
- 构建资产由 GitHub Actions 上传；Actions artifact 需要登录，因此卡片使用 Release 直链而非 artifact 链接。
