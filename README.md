<p align="center">
  <img src="frontend/public/mark.svg" width="62" height="56" alt="">
</p>

<h1 align="center">Media Desk</h1>

<p align="center">
  自托管的微信公众号创作工作台<br>
  跟踪领域动态，比较选题角度，把带封面的文章送进微信草稿箱。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#写出第一篇草稿">第一篇草稿</a> ·
  <a href="docs/guide.md">使用指南</a> ·
  <a href="docs/deployment.md">部署与配置</a> ·
  <a href="CONTRIBUTING.md">参与开发</a>
</p>

同一份模型更新公告，开发者关心接口怎么迁移，团队负责人关心成本会怎么变。Media Desk 根据账号的读者、文风和写作目标，给出至少三个角度，列出各自的依据与风险。你可以改好标题和大纲再起稿，也可以用定时规则自动成稿。

![选题示例：从一份模型更新公告中比较迁移、成本和使用场景三个角度，选定后完成图文并存入微信草稿箱](docs/assets/editorial-flow.svg)

**自动化止于微信草稿箱。** 正式发布由作者在微信完成。工作台将提交回执和正式发文分开记录，只有登记过的文章才进入效果复盘。

## 快速开始

> [!IMPORTANT]
> 默认配置适合在可信的本地网络试用。单用户模式会自动进入管理员工作区，Compose 也会映射 API 和数据库端口。团队部署请**在首次启动前**设置登录、密钥和网络访问范围，见[部署指南](docs/deployment.md#团队部署)。

安装 Git、Docker 和 Docker Compose 后，在准备存放项目的目录中运行以下命令。

```bash
git clone https://github.com/zhanggc2019/media-desk.git
cd media-desk
docker compose up -d --build
docker compose ps
```

打开 [工作台](http://localhost:5173) · [API 文档](http://localhost:8000/docs) · [健康检查](http://localhost:8000/api/health)

默认启动 Web、API、调度器和 PostgreSQL 16。首次启动会建立管理员、AI 科技领域和模型预设，选题与稿件列表为空。

轻量体验可以在同一目录改用 `docker compose -f docker-compose.sqlite.yml up -d --build`。两种模式使用不同的数据库，占用相同的 Web 和 API 端口。也可按[本地开发指南](CONTRIBUTING.md#本地开发)直接运行源码。

## 写出第一篇草稿

**只需一个可用的文本模型就能起稿。** 公众号和图片模型都可以稍后再接入。

1. 在 **工作区设置 → 文本模型** 选择 DeepSeek、智谱 GLM、TokenPlus 或 OpenAI 兼容接口。填入 API Key，选择可用的模型 ID，启用并保存。
2. 在 **热点选题 → 新建选题** 选择领域，填写标题，把公告里的关键事实粘贴到摘要，附上原文链接。也可从 **信息来源** 抓取已有报道。
3. 点击 **策划文章**，设置写作目标，选择 **比较角度后再起稿** 和 **工作台草稿**，关闭自动生成封面。查看候选标题、证据和风险，调整大纲后点击 **确认角度并起稿**。
4. 在 **文章草稿** 对照初稿与润色稿，编辑正文，上传或生成封面。需要提交微信时，在 **账号监控** 连接公众号，回到编辑器点击 **创建公众号草稿**。

想让工作台每天自动选题？先[设置来源监控和自动化规则](docs/guide.md#自动化与排期)。遇到来源冲突、证据不足或提交结果不明时，任务会保留已有进度，等待核对。

## 工作台能做什么

| 环节 | 可用能力 |
| --- | --- |
| 发现 | 按领域跟踪 RSS、公开网页和授权 JSON 接口，过滤关键词，归并转载，关联读者问题 |
| 策划 | 区分热点分与账号推荐度，对照事实、推论和待核验项，分别编辑各角度的标题与大纲 |
| 写作 | 拆解参考文章的开场、举证与收尾，用当前材料创作，检查相似表达、数字和第一人称经历 |
| 编辑 | 在文章里制作封面、段落配图、短视频脚本和视频，裁切或复用获授权的素材，恢复历史版本 |
| 交付 | 用周历、月历管理排期，从失败阶段继续，微信回执不明时先核对再重试 |
| 复盘 | 手动登记正式发布与效果数据，按写作目标比较历史表现，经作者确认后写入账号偏好 |

当前支持提交到微信公众号，正文视频以公开 HTTPS 链接插入。依赖扫码登录或专有签名的数据源需要单独适配。详见[接入范围与常见问题](docs/guide.md#常见问题)。

## 技术架构

| 组件 | 技术与职责 |
| --- | --- |
| [Web](frontend/src) | React 19、TypeScript、Vite、Tailwind CSS、Base UI 与 shadcn 风格组件 |
| [API](backend/app/main.py) | FastAPI 与 SQLAlchemy，管理成员、账号、来源、稿件版本和素材 |
| [创作工作流](backend/app/workflow.py) | LangGraph 编排分析、结构拆解、起稿、审校和检查，应用将每个阶段的结果持久化 |
| [调度器](backend/app/scheduler.py) | 独立进程处理定时采集、授权检查、创作排期和异步封面查询 |
| [平台适配](backend/app/platforms.py) | 封装微信授权、素材上传与草稿创建，[提交记录](backend/app/delivery.py)用于防止重复提交和核对回执 |
| [效果复盘](backend/app/review.py) | 按账号、主题、目标和观察时长计算历史基线，生成下一篇可验证的建议 |

管理员维护工作区共用的领域与模型。成员之间隔离来源、账号、稿件、素材、任务和复盘记录。数据库同时保存业务数据和媒体文件。

## 参与开发

欢迎通过 [Issues](https://github.com/zhanggc2019/media-desk/issues) 提交问题或建议。提交改动前请阅读[贡献指南](CONTRIBUTING.md)，其中包括环境搭建、SQLite 与 PostgreSQL 测试、前端构建和扩展入口。

[工作流设计与参考项目](docs/workflow-review.md) · [图片素材署名](frontend/public/topics/credits.md)

仓库尚未指定项目许可证。
