# 让本机 Agent 处理 Markdown 稿件

Agent 只需能在本机运行 Node.js 并读取指定的稿件目录。模型服务负责写作，交稿入口是已构建目录中的 `studio/agent.cjs`。本项目没有面向远程 Agent 的常驻 HTTP 或 MCP 服务。

## 默认方式 · 离线交接

在项目根目录运行以下 PowerShell 命令。把 `your_handle` 换成目标 X 用户名。

~~~powershell
node scripts/build.mjs your_handle
$cli = (Resolve-Path '.\dist\your_handle\studio\agent.cjs').Path
node $cli '.\examples\article.md'
~~~

标准输出是一条 JSON。`status` 为 `prepared_locally` 时，`file` 指向本机的 `.xops.zip`。默认目录为当前用户主目录下的 `X-Operations/Inbox`。它不会自动上传或触发浏览器操作。也可把素材根目录和输出目录作为第二、三个位置参数传入。

~~~powershell
node $cli '.\examples\article.md' '.\examples' '.\work\inbox'
~~~

- 按 UTF-8 保存正文，使用 `![说明](images/photo.png)` 引用相对路径。正文与素材都应在指定根目录中。隐藏路径、越界路径和指向根目录外的文件会被拒绝。
- 正文最多 8 MiB，单张图片最多 32 MiB，最多 250 张，正文与本地图片合计最多 60 MiB。离线归档不下载网络图片，不打包视频。
- 远端 Agent 可以把稿件和素材发到用户指定的本机目录，再由本机受信任的工具执行上述命令。无需给远端 Agent 浏览器访问权或登录信息。

可直接交给 Agent 的任务说明：

> 在指定目录整理 UTF-8 Markdown 和相对路径图片，调用本机 agent.cjs 离线打包。只报告 status、images 和 file。禁止使用 --direct，禁止发布、回复、读取私信或改变扩展权限。失败时报告错误，保留原稿。

## 实验性网页交稿

**注意**　[X 自动化规则](https://help.x.com/en/rules-and-policies/x-automation)禁止用脚本等非 API 方式自动操作 X 网站，可能导致账号被永久停用。以下仅记录已有接口行为，建议日常采用上面的离线方式。`--direct` 会操作真实网页，可能创建或修改服务器上的草稿。

扩展与 CLI 必须来自同一个 `dist/your_handle` 目录。在同一桌面用户下，浏览器需已加载此扩展、登录目标 X 账号并具有文章编辑权限。检查「智能体」是否在接单，并按需授予本机回环访问权限。同一安装目录一次只处理一个任务。

| 模式 | 接口与行为 |
| --- | --- |
| EGO | `node $cli --direct --browser ego '.\examples\article.md'`。要求本机可调用 `ego-browser`，在 `XOps Community Desk` 中优先复用可用的文章页，没有时尝试创建。 |
| Chrome | `node $cli --direct --browser chrome --profile 'Profile 1' '.\examples\article.md'`。将示例目录名换成 `chrome://version` 个人资料路径的最后一级，例如 `Default`。 |
| 手动选页 | Chrome 模式可加 `--manual`。如终端给出 `waiting_for_tab`，在同一浏览器配置的空闲页使用这次给出的扩展链接。在文章列表也可检查「智能体 → 使用当前页」。请勿公开连接信息。 |

视频可用独立一行 `![video](media/clip.mp4)` 指定位置。`--root` 可指定单篇稿件使用的素材根目录。不要把整个用户主目录交给不受信任的稿件。控制中心的六项权限不会把这个命令转换为通用账号控制接口。

### 按结果判断

程序会输出多行 JSON。应按 `stage` 逐条解析并等待进程结束。不要把最后一行当作唯一结果，EGO 之后还可能输出工作区状态。

| 阶段 | 含义 |
| --- | --- |
| `waiting_for_tab`、`claimed`、`dispatched` | 等待或交接中，尚未验收 |
| `draft_created`、`editor_verified` | 已创建或已在编辑器检查，仍需区分重新打开后的结果 |
| `verified`、`draft_reopened` | 结合非空 `draftUrl` 和退出码 0 判断重开验收。涉及媒体时另核实播放记录 |
| `wrong_account`、`not_claimed`、`workbench_busy` | 停止，核对账号、接单状态、使用中的工作页与安装目录 |

中断后先检查已有草稿。若已留有可用记录，保持相同文件和参数，使用 `--verify` 尝试核验，或 `--resume` 尝试继续。两者互斥。不要盲目再次新建，也不要把未确认的结果自动重试为发布操作。

[返回安装说明](../README.md)
