# 部署与配置

[返回首页](../README.md) · [使用指南](guide.md) · [本地开发](../CONTRIBUTING.md#本地开发)

## 选择数据库

在仓库根目录选择一种启动方式。两套配置都会启动 Web、API 和调度器。

| | PostgreSQL 16 | SQLite |
| --- | --- | --- |
| 适用场景 | 持续运行的工作区 | 本地体验、开发、测试 |
| Compose 文件 | [docker-compose.yml](../docker-compose.yml) | [docker-compose.sqlite.yml](../docker-compose.sqlite.yml) |
| 数据位置 | Compose 命名卷 `media_pgdata` | `backend/media_desk.db` |
| 对外映射的端口 | 5173、8000、5432 | 5173、8000 |

**PostgreSQL**

```bash
docker compose up -d --build
docker compose ps
```

**SQLite**

```bash
docker compose -f docker-compose.sqlite.yml up -d --build
docker compose -f docker-compose.sqlite.yml ps
```

两套配置共用宿主机端口。切换前先停止当前服务。切换配置不会在数据库之间搬迁已有数据。本地 Python 与 SQLite Compose 默认共用同一个数据库文件，请避免同时运行两套调度器。

## 团队部署

先配置，再初始化数据库。以下设置针对首次部署。已运行的工作区请先备份数据和加密密钥。

1. 在仓库根目录创建 `.env`，可参考 [环境变量示例](../.env.example)。直接运行 Python 时，设置写入 `backend/.env`，API 与调度器均从 `backend` 目录启动。
2. 设置 `AUTH_REQUIRED=true`，指定管理员邮箱与独立的初始密码。默认的 `admin@media.local` 和 `admin123` 只用于本机试用。初始凭据仅在创建管理员时读取，修改环境变量不会重置已有密码。
3. 配置稳定的会话签名密钥与 Fernet 密钥，让 API 和调度器使用同一份设置。把密钥保存在仓库以外的受控位置。
4. 对照 Compose 文件检查端口与数据库凭据。可通过 Web 服务的 `/api/` 反向代理访问后端。按部署需要限制 `8000` 和 `5432` 的访问范围。PostgreSQL 示例账号与密码写在 Compose 中，替换时要同步修改数据库服务以及 API、调度器的连接串。
5. 启动后，以管理员身份进入 **工作区设置 → 工作区成员** 添加成员。管理员维护共享模型与领域，成员的账号、来源、稿件和任务独立保存。

> [!WARNING]
> `AUTH_REQUIRED=false` 且工作区的唯一用户是启用中的管理员时，能访问 API 的人可直接使用管理员身份。创建第二个用户后，所有人都要登录。需要对外提供服务时，请先启用登录并配置访问控制。

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `AUTH_REQUIRED` | 控制单用户工作区是否也要求登录。默认 `false` |
| `DEFAULT_ADMIN_EMAIL`、`DEFAULT_ADMIN_PASSWORD` | 初始化管理员使用的邮箱与密码 |
| `SECRET_KEY` | 会话签名密钥。留空或使用示例占位值时，服务会生成进程级随机值，重启后原登录状态失效 |
| `FERNET_KEY` | 加密新保存的公众号 App Secret 和来源授权令牌。未设置时两者按原值保存 |
| `DATABASE_URL` | 本地 Python 进程的数据库连接。默认 `sqlite:///./media_desk.db`，PostgreSQL 使用 `postgresql+psycopg://` |
| `CORS_ORIGINS` | 本地 API 允许的跨域来源，多个地址用英文逗号分隔 |

Compose 直接指定了服务的 `DATABASE_URL` 和 `CORS_ORIGINS`。修改根目录同名变量不会切换容器数据库。需要自定义连接时，请同步调整 API 和调度器使用的 Compose 配置。

在已安装后端依赖的 Python 环境中，可分别生成两项密钥。第一行用于 `SECRET_KEY`，第二行用于 `FERNET_KEY`。

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

启用 Fernet 后，重新保存已有的公众号授权和来源令牌。更换密钥前保留旧密钥，已有密文不会自动重新加密。模型 API Key 在工作区设置里维护，当前数据库按原值保存。请限制对数据库、备份和 `.env` 文件的访问。

## 服务与检查

| 检查 | 预期结果 |
| --- | --- |
| [工作台](http://localhost:5173) | 显示登录页或当前工作区 |
| [API 健康检查](http://localhost:8000/api/health) | 返回 `{"status":"ok","service":"media-desk-api"}` |
| [交互式 API 文档](http://localhost:8000/docs) | 可查看请求和响应格式 |
| `docker compose ps` | `api` 通过健康检查，`web` 和 `scheduler` 处于运行状态 |

API 启动时创建缺失的表并执行兼容升级，调度器等待 API 健康检查通过后启动。调度器负责定期采集、授权检查、排期、周期规则和异步封面轮询。单次立即写作任务由 API 启动。

以下命令以默认 PostgreSQL 配置为例。使用 SQLite 时，在 `docker compose` 后加上 `-f docker-compose.sqlite.yml`。

```bash
# 查看最近的服务日志
docker compose logs --tail=100 api scheduler

# 停止服务并保留数据卷
docker compose down

# 更新代码后重建并启动
docker compose up -d --build
```

## 数据与备份

- **PostgreSQL** 使用标准 PostgreSQL 备份工具导出 `media_desk` 数据库。默认配置将数据保存在命名卷中，`docker compose down -v` 会移除该卷。
- **SQLite** 停止所有写入该文件的 API 和调度器后，使用 SQLite 备份工具备份 `backend/media_desk.db`。
- **媒体与凭据** 图片、视频文件和稿件一起保存在数据库。恢复时还需要与原工作区一致的 `FERNET_KEY`。备份后在独立环境检查稿件、封面和账号配置。

## 排查启动问题

| 现象 | 检查位置 |
| --- | --- |
| 端口被占用 | 确认本地开发服务和另一套 Compose 是否同时启动 |
| Web 页面正常但接口失败 | 检查 API 健康地址与 `docker compose logs api` |
| 手动起稿正常，排期没有运行 | 查看 `scheduler` 日志、规则是否启用、UTC 执行时间、每日上限及来源中是否有合格选题 |
| 重启后频繁要求重新登录 | 检查 `SECRET_KEY` 是否为固定值，多实例是否一致 |
| 模型或微信接口报错 | 参见[工作流中断处理](guide.md#中断后如何继续) |
