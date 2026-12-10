# Day to Day

使用 Go 和 [MyGo](https://mygo.run/zh/docs) 实现的日记与待办应用，参考 [Day to Day](https://daytoday.muhraufan.com/ja/) 及目录中的四张截图复刻界面。本项目为独立实现，并非原应用的官方仓库。

## 功能

- 用七种天气记录当天心情，支持一天结束时的心情变化与渐变背景。
- 在连续的句子中添加待办与「别忘了」，支持贴纸、时间、完成状态、编辑和删除。
- 按月浏览心情日历，查看往日记录并追加回顾。
- 记录随笔，调整字号与动画，导出 JSON 或 Markdown。
- 搜索城市或通过设备定位识别所在城市，通过 Open-Meteo 查看实际天气。今天未记录心情时，首页默认显示当地天气对应的心情、图标和背景；手动选择后才写入日记。
- 提供与截图对应的示例日记，以及应用内的小组件预览。

## 运行

需要 Go 1.27.3 或更新版本，以及目标平台所需的系统工具。项目使用 MyGo `v1.0.0-beta.9`，前端为原生 HTML、CSS 和 JavaScript，不需要安装 npm 依赖。

```sh
go mod download
go run .
```

打开截图示例：

```sh
go run . --demo
```

示例与自己的日记可以在设置中切换。示例数据保存在内存中，重新启动后恢复，不会覆盖自己的日记。

## 构建

使用 `go.mod` 中固定版本的 MyGo 工具：

```sh
go tool mygo build
```

产物位于 `build/`。macOS 默认生成 `.app` 和 `.dmg`，默认采用临时签名。

iOS 模拟器构建需要 Xcode：

```sh
go tool mygo build -platform ios/simulator -o build/mobile
```

其他平台的依赖、签名和构建参数见 [MyGo 文档](https://mygo.run/zh/docs)。

## 使用与存储

点击事项切换完成状态；右键、长按或聚焦后按 `F2` 可编辑事项。底部加号提供新增事项、随笔和结束心情入口。

| 快捷键 | 操作 |
| --- | --- |
| `⌘/Ctrl + N` | 新增事项 |
| `⌘/Ctrl + 2` | 切换往日日历 |
| `⌘/Ctrl + ,` | 打开设置 |
| `Esc` | 关闭弹层 |

日记以 JSON 文件保存在 MyGo 的用户数据目录。macOS 路径为 `~/Library/Application Support/Day to Day/journal.json`。可通过 `DAYTODAY_DATA_DIR` 环境变量指定其他目录：

```sh
DAYTODAY_DATA_DIR=/tmp/daytoday-data go run .
```

每天以本地时间凌晨 04:00 为分界。今天可以新增内容；昨天可以修正已有事项和随笔；更早的记录封存，允许追加回顾。浏览器运行时使用浏览器本地存储，与原生应用数据相互独立。

## 检查

```sh
go test ./...
go test -race ./internal/journal
go vet ./...
node --check frontend/app.js
node --check frontend/weather.js
node --test tests/weather.test.mjs
```

## GitHub Actions

推送到 `main`、提交 PR 或手动运行 [CI/CD](https://github.com/zxcodenb/day-to-day/actions) 时，会执行上述检查并打包同时支持 Apple Silicon 和 Intel 的 macOS DMG。可在运行详情的 Artifacts 中下载 `macos-universal-dmg`。

推送 `vX.Y.Z` 标签时，通过检查后使用标签中的版本号打包，并将 DMG 上传到 [GitHub Releases](https://github.com/zxcodenb/day-to-day/releases)：

```sh
git tag v0.1.0
git push origin v0.1.0
```

DMG 使用临时签名，未做 Apple 公证。这套流程不发布 iOS 版本。

## 当前范围

小组件目前为应用内预览，尚未接入 iOS WidgetKit；未实现 iCloud 同步。提醒仅在应用进程运行期间触发。macOS 端已进行原生窗口检查；iOS 模拟器构建已通过，尚未完成模拟器或真机运行验收。部分交互与像素细节仍待进一步对照验收。

## 目录

| 路径 | 内容 |
| --- | --- |
| `main.go`、`service.go` | MyGo 窗口与 Go 服务绑定 |
| `internal/journal/` | 日记模型、本地存储、提醒与导出 |
| `frontend/` | 界面、贴纸、背景与天气服务 |
| `cmd/demo-data/` | 生成浏览器示例数据 |
| `resources/` | 应用图标 |
| `tests/` | 前端天气逻辑测试 |
| `粘贴的图片*.png` | 用户提供的原型参考截图 |

素材与第三方代码来源见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
