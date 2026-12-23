# X 运营助手 · X Operations Assistant

[![License: MIT](https://img.shields.io/badge/license-MIT-287b64.svg)](LICENSE)　Chromium MV3　·　Node.js 22+　·　简体中文 / English

把 Markdown 稿件、评论候选和时间线阅读工具放在同一个浏览器扩展中。可以先用一份示例稿试跑离线打包，整个过程无需登录 X、配置模型或提供 API Key。

> **平台风险**　[X 自动化规则](https://help.x.com/en/rules-and-policies/x-automation)禁止通过非 API 方式自动操作网站，可能导致账号永久停用。项目包含操作 X 网页的实验性代码，交稿只到草稿箱、本人确认或本机运行都不能豁免该规则。建议使用离线整理，手动在 X 中完成操作。本项目与 X 无隶属关系。

## 工作台

| 智能体与操作权限 | AI 评论与生成服务 |
| :---: | :---: |
| <img src="docs/control.png" width="380" alt="智能体控制中心的六项操作均为关闭"> | <img src="docs/ai.png" width="380" alt="评论设置默认使用本地离线规则"> |

- **稿件处理**　将 UTF-8 Markdown 和本地图片打包。另有实验性文章草稿通道，支持按文稿位置处理媒体、GIF、帖子、链接预览、分割线、代码、LaTeX 和表格。网页改版、账号资格与素材限制可能影响结果。
- **阅读辅助**　开启页面增强后，时间线操作栏默认补上缺失的累计浏览量。悬停可看完整数字，点击可打开本页热榜。X 已显示数字时不会重复添加。可在「阅读设置」单独关闭。作者标签、关注关系、流速分档、图标和位置均可设置。
- **滚动与加载**　新帖的作者标签、浏览量和阅读按钮会一起排版。快速连续滚动时，插件继续记录帖子和计数变化，合并榜单重排并暂停悬停连线。停下后会补齐榜单并恢复连线。前台定期核对页面已有数据，无需自动刷新。书签紧跟浏览量。切换账号时，扩展会重新核对登录身份。
- **流速榜**　默认按流速从高到低排序，手动选择其他排序后会记住偏好。新标签页沿用最近一次打开、收起或关闭的选择。已有标签页各自保留状态。
- **流速与更新时间**　前台只读取页面已有数据，不自动刷新页面，也不需要开发者账号。榜单和帖子标签共用一次观测，关闭榜单后标签仍会更新。主流速按最近一次有效累计浏览量和当时的发帖时长计算，未满一分钟按一分钟估算。浏览量没变就保留原值。初读、更新时间均为本机观察时间。3 分钟没有新计数时流速变灰，显示「待更新」。
- **增量与趋势**　在流速榜或悬停流速标签时查看近 5 和 15 分钟的新增浏览量折算为每小时的速率。取窗口起点前一分钟内最接近的观测，按实际间隔计算。趋势比较相邻两个 5 分钟窗口，变化在 10% 以内为平稳。缺少样本或计数过期时不填零，观测中断 3 分钟及以上时暂停判断趋势。
- **本地记录**　每个标签页的内存中最多保留 100 条帖子的最近 30 分钟采样点。计数下调会重建该帖的基准。刷新或关闭页面后重新采样。
- **评论写作**　配置模板、候选数量和生成服务。初始使用离线规则，回复框入口默认关闭。选用在线模型时，原帖和提示词可能发送给相应服务，并产生费用。
- **操作权限**　发送回复、发布文章、定时发布、关注或取关、删除内容、读取私信均默认关闭。草稿通道另由接单状态控制。需要完全停止接单时，在「智能体」点击「暂停接单」。

## 五分钟试用

安装 [Node.js](https://nodejs.org/) 22 或以上版本。可直接下载并解压 [源码 ZIP](https://github.com/rch618/x-operations-assistant/archive/refs/heads/main.zip)，也可以用 Git 获取项目。以下命令在项目根目录执行，无需安装 npm 依赖。

~~~powershell
git clone https://github.com/rch618/x-operations-assistant.git
cd x-operations-assistant
node scripts/build.mjs xops_example
node ./dist/xops_example/studio/agent.cjs ./examples/article.md
~~~

看到 `prepared_locally` 即表示离线打包完成。输出中的 `file` 是本地 ZIP 路径。此操作不会写入 X。

### 加载扩展

1. 将 `your_handle` 换成自己的 X 用户名，执行 `node scripts/build.mjs your_handle`。仅需公开用户名，不要传密码、邮箱或令牌。
2. 在 Chrome 打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，选中刚生成的 `dist/your_handle` 目录。`extension/` 是源码模板，不能直接加载。其他 Chromium 浏览器需提供相同的加载能力。
3. 打开扩展，核对顶部目标账号。需要试用页面功能时，先保存未完成的输入，再刷新页面。若装有其他版本，避免在同一页面重复启用。
4. 更新时等当前任务结束，在同一路径重新构建，回到扩展管理页重新加载。更换安装路径或浏览器配置可能改变扩展 ID，之前的设置不会自动迁移。

**接入本地智能体**　参阅 [Agent 接入指南](docs/AGENT.md)，含命令、文件边界、Chrome 与 EGO 的区别及状态判断。

### 可选的 Antigravity CLI

Windows 用户需自行安装并登录官方 CLI，确认 `agy.exe` 位于 `%LOCALAPPDATA%\agy\bin`，且 `node.exe` 可用。只在需要这个生成服务时运行以下命令，将扩展管理页显示的 32 位 ID 粘贴到提示处。

~~~powershell
$extensionId = Read-Host "Extension ID"
.\dist\your_handle\native\install.ps1 -ExtensionId $extensionId
~~~

脚本会在当前用户的 Chrome 和 Chromium 下注册本地消息主机，仅允许指定扩展 ID。再到「AI 评论 → 生成服务」选择 Antigravity CLI。主机沿用此 Windows 用户的 CLI 登录，切换登录也会影响共用它的其他工具。卸载注册时在同一命令后加 `-Unregister`。其他浏览器是否支持此注册方式取决于实现。

## 数据与权限

- 扩展可读写 X 和 Twitter 页面，部分功能会访问页面中的帖子与用户数据。绑定用户名用于核对操作目标，不能隔离整个浏览器配置中的其他账号。建议使用专用配置。
- 本地设置和审核内容使用扩展存储。媒体、回环连接和模型域名按功能请求权限，详见 [manifest](extension/manifest.json)。模型服务、浏览器及 X 各自处理收到的数据。
- 请勿公开 `dist/`、个人稿件、配对文件、账号凭据或含隐私的日志。本地稿件打包与本地模型调用是两件事，使用 CLI 或本地代理时仍可能请求云端。
- 网页连接仅适用于受信任的本机环境。不要转发临时端口或共享浏览器登录状态。

## 开发与许可

~~~powershell
node --test tests/portable.test.mjs tests/velocity.test.mjs
~~~

测试覆盖用户名校验、示例构建、脚本语法和本地 Markdown 图片打包。不会使用真实账号，也不代表线上各组件通过验收。

原创部分采用 [MIT 许可证](LICENSE)。再分发时请保留版权及许可声明。第三方库和图标等的来源与许可见 [第三方声明](THIRD_PARTY.md)。

### 可选的离线浏览器测试

已安装 Playwright 和 Chromium 时，在仓库根目录执行以下命令。测试使用临时浏览器资料和模拟时间线，检查新帖初始高度、滚动时的读取次数、快速反向滚动时的榜单同步、计数变化、帖子复用和账号切换。无需登录 X。

```sh
node scripts/build.mjs xops_example
node tests/scroll.cjs
node tests/identity.cjs
```
