# Review Workbench

运行 Windows 桌面版 `dist/review-workbench.exe`，或通过 `dev.bat` 启动开发环境。开发前先在 web 目录运行 `pnpm.cmd install`。桌面端占用本机 17890 端口，开发服务使用 34115。仓库操作依赖 PATH 中的 Git。

## 连接 Agent

1. 选择「添加仓库」，输入可信本地仓库的绝对路径。工具会识别仓库根目录。
2. 打开「MCP 与主题」，把显示的 TOML 配置加入 Codex 配置文件。复制令牌并将它保存为启动 Agent 的环境变量 `REVIEW_WORKBENCH_TOKEN`。重启 Agent。不要把令牌提交到仓库。
3. 保持工作台运行，在 Agent 中发送下列提示。

> 请审查当前仓库从 HEAD 到本地工作区的全部变更，包括未跟踪文件。自行读取 Git Diff 和相关源码。用中文解释实现思路、关键调用链、设计权衡和建议阅读顺序，标明实际测试和已发现的问题。即使没有问题也请解释实现。使用 [函数名](src/example.ts#L10-L25) 格式引用变更文件。通过 review_workbench 的 submit_review 提交 Markdown 报告。

4. 在左侧选择报告。列表每 4 秒刷新。点击报告内的代码链接查看快照，或切换到 Git Diff 查看文件列表。当前变更需手动刷新。

## 接口与存储

唯一工具 `submit_review` 需要 repository、title、content。repository 使用顶部显示的完整路径。可选 agent 和 scope。working_tree 默认从 HEAD 对比磁盘内容。commits 要提供 base_commit 和 head_commit，直接比较两个提交。工作台在收到报告时读取快照，无法确认 Agent 分析时的工作区是否已改变。建议等待提交完成后再修改代码。

仅支持本机访问。MCP 请求需要 Bearer 令牌，本机 UI 接口可读取该令牌。仅在可信单用户环境中运行。数据库沿用 GO_QUICK_DB 配置，Windows 默认在 %APPDATA%/go-quick/go-quick.db，包含明文报告和代码，请妥善保管。删除报告会一并删除快照记录。

快照仅包含变更文件。单侧文件上限 2 MiB，每份快照最多 16 MiB 源码、500 个文件，超出文件数会拒绝提交。二进制、非 UTF-8 和部分常见密钥文件会跳过。文件名过滤无法覆盖所有秘密，也不会清洗 Agent 提交的正文。请自行控制提交内容。
