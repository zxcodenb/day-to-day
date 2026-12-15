# Day to Day

使用 Go 和 [MyGo](https://mygo.run/zh/docs) 实现的日记与待办应用，参考 [Day to Day](https://daytoday.muhraufan.com/ja/) 及目录中的四张截图复刻界面。本项目为独立实现，并非原应用的官方仓库。

## 功能

- 用七种天气记录当天心情，支持一天结束时的心情变化与渐变背景。
- 在连续的句子中添加待办与「别忘了」，支持贴纸、时间、完成状态、编辑和删除。
- 按月浏览心情日历。昨天仍可改错字或标记做完；更早的记录只能追加带日期的回顾，或删除整天。
- 记录结束天气和随笔；调整新一天与晚上的起点、字号及动画；按天导出 Markdown 或导出完整 JSON。
- 可选用城市搜索或设备定位查询 Open-Meteo 天气。当地天气只作为心情建议，仍由你选择并写入。
- 在今天页面下拉即可打开往日日历。外观可跟随系统或选择浅色、深色。
- iOS 提供主屏幕和锁屏小组件、系统本地通知、设备身份验证和长按 `+` 的设备端语音识别。轻点小组件里的待办即可标记做完。
- 在「设置 → 支持包」预览按月生成的天空海报。支持包提供 PNG 导出、浅海与晚霞配色、更多贴纸和 App 图标。海报只包含日期和天空颜色，不含日记正文。
- iOS 可在设置中使用自己的 iCloud 同步日记；也可关闭同步，只在本机保存。示例日记不会同步，不会替换自己的记录。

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

iOS 构建需要 Xcode 和 Node.js 22.12 或更新版本。构建脚本会将应用内的贴纸一并打包给小组件：

```sh
sh scripts/build-ios.sh simulator
```

产物为 `build/mobile/ios-simulator/Day to Day.app`。用于 x86Sim 安装时，请在 Apple Silicon Mac 上构建，或下载 CI 的 `ios-simulator-app` 产物。签名的设备构建使用 `sh scripts/build-ios.sh device`。

其他平台的依赖、签名和构建参数见 [MyGo 文档](https://mygo.run/zh/docs)。

## 使用与存储

点击事项切换完成状态；右键、长按或聚焦后按 `F2` 可编辑事项。底部加号提供新增事项、随笔和结束心情入口。

| 快捷键 | 操作 |
| --- | --- |
| `⌘/Ctrl + N` | 新增事项 |
| `⌘/Ctrl + 2` | 切换往日日历 |
| `⌘/Ctrl + ,` | 打开设置 |
| `Esc` | 关闭弹层 |

日记以 JSON 文件保存在设备上。iOS 的 App 与小组件共用应用组中的 `journal.json`。macOS 路径为 `~/Library/Application Support/Day to Day/journal.json`；可通过 `DAYTODAY_DATA_DIR` 在桌面上指定其他目录：

```sh
DAYTODAY_DATA_DIR=/tmp/daytoday-data go run .
```

默认每天以本地时间凌晨 04:00 为分界，可在「设置 → 时间」修改。只有今天可以新增事项或选择天气，昨天仍能更正文字或标记做完；更早的记录可以追加回顾。可在「写下的日子」中导出或删除全部记录。浏览器运行时使用浏览器本地存储，与原生应用数据相互独立。

iOS 导出时可选择「存到本机」或「选择其他位置」。本机副本保存在「文件 → 我的 iPhone → Day to Day」，同名文件自动编号。导出副本不受应用内的面容 ID 锁保护，删除日记后仍需自行删除副本。

## 检查

```sh
go test ./...
go test -race ./internal/journal
go vet ./...
node --check frontend/app.js
node --check frontend/weather.js
node --test tests/weather.test.mjs tests/sky.test.mjs
```

## GitHub Actions

推送到 `main`、提交 PR 或手动运行 [CI/CD](https://github.com/zxcodenb/day-to-day/actions) 时，会执行上述检查并打包同时支持 Apple Silicon 和 Intel 的 macOS DMG。可在运行详情的 Artifacts 中下载 `macos-universal-dmg`。

推送与 `mygo.json` 版本一致的 `vX.Y.Z` 标签时，检查通过后将 iOS 真机 IPA、ARM64 模拟器 ZIP、macOS 通用 DMG 和 SHA-256 校验文件上传到 [GitHub Releases](https://github.com/zxcodenb/day-to-day/releases/latest)：

```sh
git tag v0.1.0
git push origin v0.1.0
```

`*-ios-unsigned.ipa` 适用于 iOS 17 及以上真机，安装前须按下方要求为主应用和小组件签名。可在 Mac 上用 `sh scripts/build-ios.sh unsigned` 生成同类包。`*-ios-simulator.zip` 仅供模拟器使用。DMG 使用临时签名，未做 Apple 公证。

推送到 `qa/ios-parity-*` 分支时，CI 会在新建的 iPhone 模拟器上测试系统文件导出及支持包购买、退款和恢复。可在 Actions 的 Artifacts 中下载 `ios-simulator-app` 和 `ios-simulator-screenshots`。

在 Mac 上构建模拟器应用后执行 `bash scripts/test-ios.sh` 可重跑验收。CI 使用 Xcode 26.2 和 iOS 26.2 模拟器，避开 [iOS 18.5 模拟器的 WebKit 启动问题](https://bugs.webkit.org/show_bug.cgi?id=293831)。测试使用 Xcode 本地 StoreKit 环境，不会扣款，测试结束后会删除本次新建的模拟器。

## iOS 系统能力

- 主应用和扩展的签名须包含同一应用组 `group.com.local.daytoday`。使用设备构建时，分别为 `com.local.daytoday` 和 `com.local.daytoday.widgets` 安装匹配的描述文件。
- iCloud 同步使用 Apple 的私有 CloudKit 数据库，须为主应用配置 `iCloud.com.local.daytoday` 并登录自己的 Apple 账户。账号不可用时仍可使用本地日记。
- 设备端语音识别需要相应语言的 Apple 离线语音模型，以及麦克风和语音识别权限。App 不保存录音。
- 支持包使用 StoreKit 商品 `com.local.daytoday.supporter`。需要在相应的 App Store Connect 环境配置该非消耗型商品；没有可用商品时不显示价格或假装购买成功。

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
