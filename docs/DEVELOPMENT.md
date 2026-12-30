# 开发与验收

运行方式见 [README](../README.md)。

## 模块

| 路径 | 职责 |
| --- | --- |
| `cordis.patch.yml` | 装载宿主服务及独立的 NovelAI 画台预设，定义工具边界和构图规则 |
| `src/dsh` | 注册 Typert 服务和三个会话工具。宿主使用当前 Agent Session，UI 调用限制于本机所有者 |
| `src/core` | 严格的画稿、角色和提案结构，预设、双通道提示词、模型约束、请求组装、PNG 参数提取 |
| `src/server` | SQLite 事务、凭据内存存储、确认凭证、图片缩放与归一化、受限响应读取和回执恢复 |
| `src/client` | DSH 侧栏、会话视图、消息卡片、原生输入引用、画布、参数、提案、图库及独立预览 |
| `scripts` | 编译、独立预览、隔离 DSH、浏览器集成测试和发布 |
| `tests` | 纯本地模拟响应、字段校验、编辑并发、异常回执、凭据和图像授权测试 |

## 请求流程

1. UI 在同一 DSH 会话内共享一个 `Session`。写入按版本串行提交。另一窗口推进版本时拒绝静默覆盖。未保存期间不会用轮询结果覆盖编辑器。
2. `nai_read` 返回 `base`、画稿、锁定字段、已知问题和本会话素材。`nai_propose` 以同一基线校验一组候选，任一不合规时回滚整组。采纳只合并已选且未锁定、未被作者修改的字段。
3. `preview` 在服务端冻结种子、参数、底图和版本，不发送图片请求。`confirm` 检查当前会话、凭据、版本和有效期，消费一次性确认。请求落库后，才向固定域名提交一次。整个数据库最多一个进行中的请求。
4. 返回的 JSON、ZIP 或 PNG 先保存原始回执，再解析图片并在事务中写入原图和缩略图。成功后释放原始回执。多张回图按索引排序，优先使用回执的单图种子，缺失时尝试读取 PNG 中的种子。不会根据序号编造种子。
5. 明确的客户端错误可修正后重新预览。中断、超时、服务端异常和无法解析的成功回执按结果未知处理。崩溃遗留的运行记录在五分钟后再次访问时转入待核对。恢复操作只读取本地回执。

## 外部调用

统一使用 `https://image.novelai.net`，不接受自定义地址，不跟随重定向。图片生成和超分超时为 240 秒，查询超时为 20 秒。请求中不传本地文件路径。图片数据不写入插件日志。发给对话模型的数据受 DSH 及所选模型提供商的设置管辖。

| 方法 | 路径 | 触发方式 |
| --- | --- | --- |
| GET | `/ai/generate-image/suggest-tags` | 测试标签服务或手动查词 |
| GET | `/user/subscription` | 验证令牌、查询或刷新余额 |
| POST | `/ai/generate-image` | 确认文生图、图生图或局部重绘 |
| POST | `/ai/upscale` | 确认超分 |

参见 [NovelAI 图片 API](https://image.novelai.net/docs/) 和 [DSH 源码](https://github.com/deepseek-ai/deepseek-harness)。第三方接口及模型能力可能变化，先检查 `src/core/recipe.ts` 与 `src/core/protocol.ts` 中的约束和输入输出。

## 复查安装包

先执行 `npm run setup:dsh` 和 `npm run release`。然后在 PowerShell 里让集成测试直接安装压缩包。

```powershell
$env:NAI_TEST_PACKAGE = (Resolve-Path .\release\dsh-novelai-0.1.1.tgz).Path
npm run test:dsh
Remove-Item Env:NAI_TEST_PACKAGE
```

`test:dsh` 使用临时的 `DSH_HOME` 和数据库，启动本地模拟对话接口。`tests/host-fixture.mjs` 仅在这个测试进程中提供模拟 NovelAI 回执，不进入安装包。检查项包括原生预设和侧栏、工具调用、提案消息卡片、历史卡片、局部采纳、预览、单次模拟提交、看图授权和输入草稿保护。

开发调试时，`npm run test:ui` 会生成 `.lab/web-*.png`，`npm run test:dsh` 会生成 `.lab/native-*.png`。使用 `DSH_CLI` 切换其他版本的宿主入口，使用 `NAI_TEST_LABEL` 指定截图文件前缀。

## 目前的边界

- 仅提供 Web 交互界面。普通会话可手动操作，三个 AI 工具由 NovelAI 画台预设注册。独立预览没有真实 DSH 工具链。
- 已通过真实账户验证订阅及一次 V5 Full High 文生图，另做了匿名标签联网验证。自动化测试仅用本地模拟响应，不会用环境令牌发出图片请求。图生图、参考图、局部重绘和超分尚未用真实账户出图。
- 原图上传限制为 25 MB，转为 PNG 后不超过 16 MB。普通生成和超分输出的单图上限分别为 12 MB 和 20 MB。请求最大 36 MB，回执最大 64 MB。界面显示的 MB 按 1,048,576 字节计。
- 插件存储在当前主机，不同步到云端。跨会话引用图片需要先手动保存和导入。画库与生成历史会随使用增长，请定期备份并留意磁盘空间。
