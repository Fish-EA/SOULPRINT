# SOULPRINT 人格拓印机

**上游项目** [God-ATian/persona-mirror](https://github.com/God-ATian/persona-mirror) · [MIT 许可](LICENSE)

本项目基于 persona-mirror 二次开发，保留原作者版权声明。在自助问卷的基础上，SOULPRINT 加入了专属邀请、站主管理后台、材料校对与版本管理。

SOULPRINT 通过自述问卷和可选的对话材料，生成可编辑、可导出的人格提示词。适合为虚构角色设计语气与边界，也可以整理自己希望助手理解的表达习惯。结果是对输入材料的归纳，不能用于心理诊断。

| 使用方式 | 可以做什么 |
| --- | --- |
| 自助问卷 | 在 7 章里选择 52 项速写或 204 项深描，保存本地草稿，审阅后生成，导出文本、JSON 或压缩包。 |
| 专属邀请 | 站主为一个档案创建专属问卷，收集回答、选填追问、聊天记录和图片。支持上传进度、重试和重复交卷识别。 |
| 管理后台 | 整理档案，校对发言人，配置模型和额度，生成人格版本，试聊并导出备份。 |

## 快速开始

在 Linux 上用 Node.js 24、npm 和 Python 3 测试。Python 脚本只用标准库。先在仓库根目录执行以下命令。

```sh
cd v2
npm ci --no-audit --no-fund
npm run build
npm run release:check
```

构建会在仓库根目录生成 **SOULPRINT-前台预览版.html** 和八个演示页面，同时更新 `v2/survey.mjs`。用浏览器打开单文件预览即可体验自助问卷。预览内的容量与站点状态使用模拟值。若自行配置外部模型并点击生成，浏览器会向该服务发出真实请求，费用取决于服务商。

测试使用虚构材料、临时数据库、模拟邮件和模型响应，无需提供云端账号。首次安装需要联网下载依赖。修改页面或问卷模板后请重新执行构建。若本机 Python 3 的命令名为 `python`，可用 `PYTHON=python npm run build`。

## 项目结构

| 路径 | 用途 |
| --- | --- |
| [v2/public](v2/public) | 自助前台、题库、生成与导出 |
| [v2/worker.mjs](v2/worker.mjs) | Cloudflare Worker 入口，按前后台域名分流 |
| [v2/login.mjs](v2/login.mjs) 和 [v2/auth.mjs](v2/auth.mjs) | 站主登录页面和服务端验证 |
| [v2/people.mjs](v2/people.mjs) 和 [v2/invite.js](v2/invite.js) | 专属邀请及答卷 |
| [v2/schema.sql](v2/schema.sql) | 空白 D1 数据库的初始结构 |
| [v2/panel.mjs](v2/panel.mjs) | 档案、模型、版本、测试室和站点设置 |
| [v2/test.mjs](v2/test.mjs) 和 `v2/release-*.test.mjs` | 业务回归、浏览器交互和打包运行验收 |

## 独立部署

部署前请准备自己的两个域名、D1 数据库和所需外部服务。按需配置模型、邮件、对象存储和额度。仓库只提供通用模板。示例值无法连接真实站点。

1. 从 `v2/` 运行命令。仅为新建的空数据库应用 `schema.sql`。已有数据库请先备份、核对结构和旧迁移的适用范围。
2. 在本机新建 `v2/.env.cloud`，参考下方示例填入自己环境的值。用 `npm run cloud:config` 生成忽略提交的 `wrangler.cloud.toml`。检查 Worker 名称、数据库、路由和定时任务。
3. 用 `npm run cloud:check` 在本机预演双域名打包。这一步使用模拟资源，不会发布站点。
4. 通过 Cloudflare 的机密变量管理功能配置下表的服务端凭据。邮箱登录使用 Resend，发件地址可用 `MAIL_FROM` 配置。先在自己的测试环境验证收信、刷新、退出和档案写入。
5. 确认部署目标后，在自己的环境执行 `npx wrangler deploy --config wrangler.cloud.toml`。上线前核对前台声明、托管模型的预算和后台容量。公开托管生成和付费服务请按实际需要开启。

```dotenv
AUTH_MODE=email
PUBLIC_HOST=app.example.test
ADMIN_HOST=admin.example.test
OWNER=owner@example.test
D1_ID=11111111-1111-1111-1111-111111111111
BUCKET=example-bucket
REGION=local
S3_HOST=storage.example.test
```

| 服务端变量 | 用途 |
| --- | --- |
| `LOGIN_SECRET` 和 `RESEND_API_KEY` | 独立的登录校验密钥（至少 40 字符）和邮件发送服务 |
| `AI_MASTER_KEY` 和 `BACKUP_KEY` | 分别用于保存模型配置与加密档案备份，各自使用独立的 32 字节随机值并以 Base64 编码 |
| `S3_KEY`、`S3_SECRET` 和 `BITIFUL_TOKEN` | S3 兼容的文件存储和缤纷云用量查询。换用其他厂商时需相应调整用量同步。 |

## 使用边界

- 自助问卷的草稿保存在当前浏览器。共享设备上请先导出需要保留的内容，再清理本地记录。直连模型和站主托管模型的接收方不同，生成前请核对题单、聊天内容与发送目标。
- 专属问卷的材料会交给对应站主。请先取得相关人员同意，移除不必要的个人信息。上传材料时请留意页面上的站点说明。
- 站主邮箱登录最长 8 小时。浏览器禁用 Cookie 时，支持的设备可通过本地加密记录恢复登录。页面会显示当前可用范围，恢复时由服务端核验，刷新不会延长有效期。共用设备使用后请点退出并确认已返回登录页。
- 请将部署配置、密钥、个人材料、邀请链接和备份保留在私有环境。不要将这些内容放入提交、截图、公开问题或测试样例中。

## 许可

遵循 [MIT 许可](LICENSE)。保留原作者 God-ATian 的版权声明。
