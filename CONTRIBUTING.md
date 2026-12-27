# 参与开发

[项目首页](README.md) · [使用指南](docs/guide.md) · [部署与配置](docs/deployment.md) · [工作流设计](docs/workflow-review.md)

## 本地开发

建议使用 Python 3.13、Node.js 22 和 npm，与项目的 Docker 构建环境保持一致。本地默认使用 SQLite，无需单独安装数据库。请先在仓库根目录打开终端。

### 1. 创建 Python 环境

```bash
cd backend
python -m venv .venv
```

在 macOS 或 Linux 上执行 `source .venv/bin/activate`，在 Windows PowerShell 中执行 `.\.venv\Scripts\Activate.ps1`。每次打开新的后端终端都要激活该环境。

```bash
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

打开 [API 健康检查](http://127.0.0.1:8000/api/health) 确认服务已启动。首次启动会初始化数据库。

### 2. 启动前端

另开一个终端。

```bash
cd frontend
npm ci
npm run dev -- --host 127.0.0.1
```

访问 [本地工作台](http://127.0.0.1:5173)。Vite 将 `/api` 请求转发至 `http://127.0.0.1:8000`。需要测试真实生成时，在工作区设置中配置自己的供应商。

### 3. 按需启动调度器

在第三个终端进入 `backend`，激活上述虚拟环境后执行以下命令。

```bash
python -m app.scheduler
```

调度器会执行当前数据库中已经启用的规则。开发时请使用独立数据库，避免触发工作区里的实际任务。

## 项目结构

| 目录或模块 | 修改入口 |
| --- | --- |
| [frontend/src/pages](frontend/src/pages) | 选题、编辑器、排期、账号、复盘和工作区设置 |
| [frontend/src/components](frontend/src/components) | 稿件媒体、版本管理、账号偏好、登录和基础组件 |
| [frontend/src/lib](frontend/src/lib) | API 请求、缓存、模型分类、时区和展示工具 |
| [backend/app/ingest.py](backend/app/ingest.py) | 采集、解析、筛选、归并和热度评分 |
| [backend/app/workflow.py](backend/app/workflow.py) | LangGraph 创作节点、人工确认和阶段恢复 |
| [backend/app/records.py](backend/app/records.py) | 持久化记录、版本快照和兼容升级 |
| [backend/app/platforms.py](backend/app/platforms.py) | 平台适配接口与账号选择 |
| [backend/app/delivery.py](backend/app/delivery.py) | 提交防重、回执核对与重试 |
| [backend/app/review.py](backend/app/review.py) | 正式发布、效果记录与历史比较 |
| [backend/tests](backend/tests) | 跨成员隔离、工作流、素材与外部接口回归测试 |

添加新节点时，请明确成功后保存哪些结果、失败时从哪里恢复，以及重复执行是否会产生外部副作用。新增平台时通过 `PlatformAdapter` 接入，单独处理平台授权、媒体格式、返回错误和回执。

## 验证改动

在已激活虚拟环境的 `backend` 目录运行后端测试。

```bash
python -m unittest discover -s tests -v
```

默认每个用例使用独立的临时 SQLite 数据库。需要覆盖 PostgreSQL 时，将环境变量 `MEDIA_DESK_TEST_POSTGRES` 指向专用测试库，连接格式为 `postgresql+psycopg://用户名:密码@主机:端口/数据库`。同一条命令会为每个测试创建独立 schema，结束时清理。测试用户需要创建 schema 的权限。

测试使用预设的外部接口响应，无需真实模型密钥或微信凭据。修改微信提交、模型调用或任务恢复逻辑时，请同时检查外部请求次数和最终保存的状态。

在 `frontend` 目录检查类型并构建生产包。

```bash
npm run lint
npm run build
```

界面改动请同时检查桌面和窄屏，覆盖空列表、长标题、加载与失败状态。修改日历时，确认每周仍有七列，跨月日期和本地时间显示正确。

## 提交问题和改动

- [报告问题](https://github.com/zhanggc2019/media-desk/issues/new)时，请附运行方式、复现步骤、预期和实际结果。日志与截图先移除凭据、账号标识和私有稿件。
- 一个 Pull Request 聚焦一个改动，说明影响范围、验证方法，以及是否涉及数据库或配置升级。
- 请勿提交 `.env`、本地数据库、账号令牌、生成媒体或构建目录。新增测试优先使用最小化的独立输入。
