# @dsh-external/dsh-work-environment

## 0.5.1 · Windows / WSL

面向 DSH 0.4.0-rc.1。桌面端编辑项目、侧边栏、会话首页和工作区选择器均可浏览 WSL。最近选择的 8 个目录按发行版保存在浏览器本地存储。

### 选择执行位置

- 在已打开会话的输入框旁选择 Windows、WSL 或自动。手动选择只在当前会话实例存活期间有效。文件工具仍使用原工作区。跨发行版请打开对应工作区。
- 自动模式优先识别 WSL 工作目录，其余目录沿用全局默认设置。工具 work_environment 的切换动作修改默认值，status 显示当前会话真正使用的 Shell。
- WSL 命令使用 Linux 用户权限，不受 Windows 沙箱限制。仅在可信项目使用。诊断按钮会在已保存的目录（本地模式使用 WSL /tmp）创建并清理临时文件。
- 后台执行示例为 `{"description":"Start local preview","command":"npm run dev","run_in_background":true}`。需要宿主提供 jobs 服务，使用 job_output 和 job_kill 管理任务。后台模式默认无超时，显式 timeoutMs 最大 600 秒。切换默认值不会迁移运行中的任务。

### 安装和测试

克隆仓库后将根目录作为本地 bundle 安装。源码安装需要保留该目录。使用 npm test 运行基础测试，用 npm run test:wsl 运行 Ubuntu 集成测试。桌面端完整交互仍需在实际 DSH 中验证。

为 DSH 增加 **工作环境（Work environment）** 选择：让用户决定 Agent 在 **本地 Windows 电脑** 还是 **WSL 发行版** 里工作。选择 WSL 后：

- 模型执行的 shell 命令在 WSL 内运行（新的 `wsl_bash` 工具，经宿主进程启动 `wsl.exe`）；
- WSL 里的文件可以**直接读写编辑**：所选 Linux 目录会以它的 Windows UNC 拼写（`\\wsl.localhost\<发行版>\...`）注册为工作区，现有的 `read` / `write` / `edit` / `glob` / `grep` 工具不需要任何新 Provider 即可操作同一批文件；
- WSL 会话中 `pwsh`、`bash` 以及主机终端工具 `terminal_open` / `terminal_send` 被守卫拒绝（防止命令仍然落在 Windows 上），模型改为使用 `wsl_bash`；
- 会话环境按**工作区**判定：在 WSL 工作区里新建的会话自动使用 WSL，Windows 工作区的会话保持本地；切回默认本地后恢复原状。

设置位置：**Settings → General → 工作环境 / Work environment**。也可以在对话里让 Agent 调用 `work_environment` 工具切换（切换需要用户批准）。

**新建会话 / 添加工作区时会直接询问环境**：Hero 的「选择工作区」和侧边栏「添加工作区」现在先弹出选择 —— **本地文件夹…**（仍走系统目录选择器）或 **WSL 文件夹…**（发行版 + 主机侧目录浏览器）。选中的 WSL 目录会以 `\\wsl.localhost\<发行版>\...` 成为工作区；在该工作区新建的会话**自动使用 WSL 环境**（shell 命令在 WSL 内执行），无论默认工作环境是什么。

## 功能

- **两种默认环境**：本地电脑 / WSL。状态持久化在 `$DSH_HOME/work-environment.json`，重启后恢复。
- **环境随会话的工作区生效**：会话的工作目录是 `\\wsl.localhost\<发行版>\...` 时自动使用 WSL（发行版取自该路径），否则使用保存的默认环境。因此可以在同一个 Host 里同时运行 Windows 会话和 WSL 会话。
- **新建会话时选 WSL 目录**：Hero 工作区选择器与侧边栏添加工作区共享同一个环境选择对话框；本地分支仍调用系统目录选择器，WSL 分支经 Host 浏览发行版目录（`POST /work-environment/list`）。
- **WSL 自动探测**：`wsl.exe --version`、`wsl.exe -l -q`，诊断快照写入 `$DSH_HOME/work-environment.diagnostics.json`；设置行展示可用发行版与版本。
- **选择发行版与工作目录**：发行版下拉（探测结果），工作目录为绝对 Linux 路径（如 `/home/me/project`）。
- **自动创建工作区**：在设置里应用 WSL 时先确认发行版在线、目录真实存在且是目录，再调用 `workspaceRegistry.create()` 打开 `\\wsl.localhost\<发行版>\<目录>`；只登记工作区，不改动文件。创建失败会返回 `apply-failed` 并把运行时状态回滚到切换前。
- **`wsl_bash` 工具**：`wsl.exe -d <distro> --cd <linuxDir> -- bash -lc <command>`，每次调用都是全新的 bash；支持 `workdir` 与 `timeoutMs`（前台默认 120s，上限 600s），输出超限时落盘并回报完整路径。
- **路径翻译**：`C:\Users\me\proj` → `/mnt/c/Users/me/proj`；`\\wsl.localhost\Ubuntu\home\me` → `/home/me`；已经是 Linux 绝对路径则原样使用；挂载根通过 `wslpath -u C:\` 探测（默认 `/mnt`）；WSL 浏览器的起始目录通过 `$HOME` 探测。
- **环境守卫**：某会话有效环境为 WSL 时拒绝 `pwsh`、`bash`、`terminal_open`、`terminal_send` 并提示改用 `wsl_bash`；本地时拒绝 `wsl_bash` 并提示改用 `pwsh`。DSH 0.3.x 的 `tools.register(tool)` 只接受工具定义、没有按会话隐藏工具的 `when` 参数，因此 `wsl_bash` 在每个会话的 schema 中都会出现，是否可用由守卫决定；环境变化不改变请求里的工具 schema。
- **运行时上下文**：一条静态说明（`order 1020`）向模型解释两种环境、路径对应关系以及「按会话工作区选择工具」的规则。
- **`work_environment` 工具**：`status` 只读，并按调用会话的工作目录报告实际生效的环境（`environment` 与 `tools.activeShell`）；`use-local` / `use-wsl` 会先解析默认发行版、默认目录（已有 WSL 目录或该发行版的 `$HOME`）并校验请求格式，再经 `ctx.approval` 批准，批准后才保存。
- **诊断路由**：`POST /work-environment/check` 在目标目录写入一个临时探针文件（结束后无论成败都清理），验证 WSL 在线、UNC 可访问、`ctx.fs` 经 UNC 写入、WSL 双向读写同一文件。

## 结构

```
package.json          插件包；dsh.bundle.patch + dsh.client（Web 客户端半）
cordis.patch.yml      bundle 补丁：插入 Host 插件行 `work-environment`
lib/index.js          Host 半：状态、WSL 探测、wsl_bash / work_environment 工具、
                      按会话解析环境、静态运行时上下文、工作区、HTTP 路由
lib/paths.js          纯路径翻译（Windows ↔ WSL）
lib/state.js          持久化状态（原子写入）、工作区所有权记录与请求校验
lib/client.js         浏览器 bundle：Settings → General 工作环境行 +
                      新建会话/添加工作区的「本地 / WSL」目录选择器
locale/{zh,en}.json   插件管理器展示元数据
icon.svg              插件图标
test/                 路径、状态、Host、Client 四组单测 + 真实 WSL 集成测试
```

## HTTP 路由（Host 半）

七条路由都以 `auth: 'required'` 注册：DSH 0.3.x 的 `webServer` 在调用处理器前完成 Host/Origin + 浏览器会话认证，并把通过认证的 `peer` 传入处理器。插件再确认请求确实带有 `peer`（旧版组合则回退到 `connection.requestRejection`）；两者都拿不到时**默认拒绝**并返回 401（fail closed），不再放行。所有 `POST` 路由都要求 `content-type: application/json`，否则返回 415；`refresh` / `check` / `reset-workspace` 不读请求体，但仍需发送 JSON 头和 `{}`。

| 路由 | 说明 |
|---|---|
| `POST /work-environment/session` | {id, mode?, distro?} 查询或临时切换当前活动会话，mode 取 auto、local 或 wsl |
| `GET /work-environment/state` | 当前状态、平台、WSL 探测、工作区 |
| `POST /work-environment/apply` | `{ mode: "local" }` 或 `{ mode: "wsl", distro, linuxPath, openWorkspace? }`（`openWorkspace: false` 只切换默认环境、不创建工作区）；先校验发行版与 UNC 目录，后落盘 |
| `POST /work-environment/refresh` | 重新探测 WSL（JSON 请求体 `{}`） |
| `POST /work-environment/list` | `{ distro, linuxPath? }`（省略 path 用 `$HOME`）：返回绝对路径、父目录与子目录名，供新建会话的 WSL 浏览器使用 |
| `POST /work-environment/check` | 文件系统 + shell 双向诊断（结果在 `checks[]`；JSON 请求体 `{}`） |
| `POST /work-environment/reset-workspace` | 只删除本插件创建的工作区登记（不碰文件；JSON 请求体 `{}`）。所有权落在 `$DSH_HOME/work-environment.workspaces.json`，切回本地后须传入明确的 id 并通过路径核验 |

状态文件用「同目录临时文件 + 原子重命名」写入，崩溃不会留下半截 JSON；若启动时状态文件损坏、不可读或形状不受支持，会回退到本地电脑，并在设置行显示 `stateProblem` 警告，重新保存即可覆盖。

`apply` 的错误码：`bad-request`、`missing-distro`、`missing-path`、`unknown-distro`、`invalid-distro`（发行版名必须是安全的单段名称）、`unsupported-platform`、`invalid-path`、`wsl-unavailable`、`directory-unavailable`、`not-a-directory`、`apply-failed`。其中 `unsupported-platform`、`wsl-unavailable`、`apply-failed` 返回 HTTP 409，其余为 400；`list` 额外返回 `not-found`（目录不可读）。

## 安装

把包目录作为本地插件 bundle 安装进 profile（插件管理器会 `pnpm add <目录>` 并把包追加到 `dsh.profile.bundles`），profile 实时重组后页面经 HMR/刷新拿到客户端半：

```text
plugin_manager: install_bundle, target = <本包绝对路径>
```

也可手工写入 profile 的 `package.json`（`dependencies` link + `dsh.profile.bundles`）。linked 包在磁盘上的修改会在下一次 profile 重组（例如 Plugin Manager 操作）时被 HMR 检测并替换运行中的代码，无需重启进程；纯客户端改动刷新页面即可。

## 验证

```bash
npm test          # paths / state / host / client 四组单测
npm run test:wsl  # 用本机真实 wsl.exe 跑 wsl_bash / 超时清理 / 目录浏览（需 Ubuntu 发行版）
```

单元测试全部在进程内用假的 Cordis 接缝驱动真实的 `apply()`、路由处理器与工具实现。`npm run test:wsl` 针对真实 `wsl.exe` 验证：输出与工作目录翻译、stderr/退出码、超时标记、**超时后 WSL 内后台子进程确实退出（不会在超时后写出文件）**、真实 UNC 列目录。

## 安全边界与已知限制

- **WSL 内的命令不经 DSH 的 Windows 沙箱**。DSH 的 Windows 沙箱通过受限令牌限制文件写入，而 WSL 服务拒绝受限令牌（`E_ACCESSDENIED`），所以 `wsl_bash` 由宿主进程直接启动 `wsl.exe`：它在 WSL 内以当前 Linux 用户身份运行，不受 DSH 文件策略约束。设置行与文档都会提示这一点，请只在信任的项目中启用 WSL 环境。
- **文件工具仍走 Windows 侧**：`read`/`write`/`edit` 等经 `\\wsl.localhost` UNC 访问 WSL 文件；`wsl_bash` 里用 Linux 路径访问同一批文件。两条路径指向同一份数据，但路径拼写不同，运行时上下文会说明这一点。
- **目录选择器由本插件接管**：四个 directory-flow 槽位（Hero、侧边栏、workspace picker、编辑项目）以 `priority: -1000` 覆盖自带的原生选择器（槽位规则：同优先级不可重复注册，最低优先级渲染，取消安装后原生选择器自动恢复）。本地分支仍调用系统目录选择器，因此「添加工作区」的能力不变。WSL 环境列表加载失败时对话框会显示错误并允许重试，本地分支不受影响；目录请求只采纳最后一次发出的结果；焦点限制在对话框内，Tab 可循环，Esc 关闭并归还焦点。
- **需要一个存在的 Linux 目录**：应用 WSL 时该目录必须存在且可经 UNC 访问，否则返回 `directory-unavailable` / `not-a-directory`，不会写入状态文件，也不会改动当前环境。工作区登记本身失败则返回 `apply-failed` 并回滚。
- **默认 preset 之外的工具**：`wsl_bash` 是全局工具。若某个 Agent preset 自己挂载了 Windows 侧 `bash`（例如 minimal preset 的持久 shell），该 preset 作用域内的 `bash` 会覆盖同名全局工具；WSL 环境下守卫会拒绝名为 `bash` 的调用并提示改用 `wsl_bash`。
- **默认环境仍是进程级设置**：设置里的「本地电脑 / WSL」是**默认值**；具体会话优先按自己的工作目录判定（WSL 工作区 → WSL）。在 Windows 会话里运行 `wsl_bash` 需要默认环境是 WSL。
- **没有 Linux 运行时**：本插件把命令与文件操作送进 WSL，但 DSH 宿主本身仍运行在 Windows 上（本安装只带 win32 运行时）。
- **守卫按工具名工作**：它覆盖 `pwsh`、`bash`、`terminal_open`、`terminal_send` 与 `wsl_bash`；其它主机侧工具（例如桌面控制 `cua_run_code`、子代理/工作流工具自身继承的工具集）不属于 shell 家族，不在守卫范围内。`tools.restrict` 只能作用于单个 Agent 的上下文，而默认环境可在会话中途切换，因此本版仍以守卫作为唯一执行边界。
- **超时语义**：超时时宿主终止 `wsl.exe` 进程，WSL 随之结束该会话的命令及其子进程；真实集成测试验证了超时后后台子进程不会继续写文件。中止路径使用同一个 `terminate` 机制，但没有单独的集成断言。

## 更新记录

### 0.5.1

- 历史会话连接期间自动重试加载 Shell 选择器，失败后可手动重试。
- 区分诊断与保存状态。Linux 端发现探针丢失时重新做一次双向验证，核对随机标记。
- 增加会话延迟加载和真实 WSL 双向诊断测试。

### 0.4.0（适配 DSH 0.3.0-rc.4）

- **修复工具可见性**：实测 0.3.0-rc.4 的 `tools.register(tool)` 只接受一个参数，`when` 第二参数被静默忽略，Windows 会话仍能看到 `wsl_bash`。现按真实契约注册（只传 ToolDefinition），文档与工具描述不再声称「只在 WSL 会话出现」；执行边界以守卫为准，且 `work_environment` 工具的 `status` 会按调用会话报告实际生效环境。
- **扩大守卫面**：WSL 会话同时拒绝 `terminal_open`、`terminal_send`，避免绕过 `pwsh`/`bash` 在主机上开终端。
- **HTTP 路由改为 fail closed**：六条路由显式声明 `auth: 'required'`，处理器只接受 webServer 已认证并传入 `peer` 的请求（旧版回退 `connection.requestRejection`；两者皆无则 401）。所有 POST 统一要求 JSON 头。
- **先验证后持久化、失败回滚**：`apply` 先刷新探测、校验发行版属于已安装列表、Linux 目录经 UNC 存在且为目录；`workspaceRegistry` 打开失败返回 `apply-failed` 并恢复切换前的状态且不写状态文件。未探测到列表时也不再接受任意发行版名，而是校验为安全的单段名称（`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`）。
- **工具切换不再先问一个注定失败的审批**：`use-wsl` 在请求批准前解析默认发行版、默认目录（已有目录或 `$HOME`）并校验格式；取消或拒绝审批不会改变状态。
- **状态文件原子写入与损坏提示**：临时文件 + 重命名；写入成功后清除 `stateProblem`；设置行显示损坏回退警告。
- **工作区所有权持久化**：新建的工作区 id 记录在 `$DSH_HOME/work-environment.workspaces.json`，重启或切回本地后 `reset-workspace` 仍能只删除本插件创建的那条登记。
- **目录选择器加固**：`loadEnvironment` 失败不再被吞掉，显示错误并提供重试；`refresh` 发送 JSON 并使用新发行版列表修正表单选择；目录请求带序号只采纳最后一次响应；对话框初始聚焦、Tab 焦点陷阱、关闭后恢复焦点。
- **超时清理可验证**：真实 WSL 集成测试确认终止 `wsl.exe` 后后台子进程不会继续写文件；tool 描述与文档同步。
- **文档与包元数据**：移除不存在的 `../verify-live-work-environment.mjs` 引用；修正「check 不改文件」「两个槽位」等过时描述；`package.json` 增加 `engines.dsh: "^0.3.0-rc.4"`。

### 0.3.0（适配 DSH 0.2.2-rc.5）

- **修复：插件在部分 DSH 版本上永远不启动**。0.2.0 把 `workingDirectory` 列为硬依赖（`inject`），而有的 DSH 版本不提供该服务，Cordis 会无限等待、插件静默不激活。现在只硬依赖始终存在的 `webServer` / `subprocess` / `tools` / `systemPrompt`，`workingDirectory` 改为按需查找，缺失时回退到会话头里的 `cwd`。
- ~~工具可见性：`tools.register(def, { when })` 支持按步骤激活~~ —— 该描述与 0.3.0-rc.4 的实际 API 不符，已在 0.4.0 更正。
- **修复：相对 `workdir`**（如 `src`、`../lib`）现在相对会话目录解析，不再报「不是绝对路径」。
- **完整输出落盘**：`wsl_bash` 的 stdout/stderr 超过 64KB 时完整内容写入 spill 文件，并在结果里报告路径（stderr 截断也会提示）。
- **新建会话选择器覆盖 0.2.2 新增的 `workspace.picker.directoryFlow` 槽位**；当时的三个槽位各自独立注入，旧版本缺失某个槽位不会连带其它槽位失效。
- `dsh.client.inject` 声明客户端加载顺序（renderer / workspace / settings-general / locale）。
