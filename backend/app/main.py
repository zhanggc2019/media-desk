from datetime import datetime, timezone
from typing import Literal

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    HTTPException,
    Query,
    Response,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from .auth import create_token, get_current_user, verify_password
from .catalog import discover_models
from .config import get_settings
from .db import Base, SessionLocal, engine, get_db
from .delivery import active_delivery, submit
from .ingest import collect, ingest_item
from .llm import LLMClient
from .media import (
    LIMITS,
    draft_media,
    media_provider,
    new_job,
    resolved_file,
    run_generation,
    store_file,
)
from .models import (
    AccountMonitor,
    ArticleDraft,
    AutomationRule,
    Domain,
    Hotspot,
    MediaGenerationJob,
    ModelProvider,
    PlatformAccount,
    PlatformPublication,
    Source,
    TopicAnalysis,
    User,
    WorkflowRun,
)
from .platforms import (
    check_authorization,
)
from .records import Plan, owned, snapshot, upgrade
from .review import router as review_router
from .schemas import (
    AccountCreate,
    AccountOut,
    AnalysisOut,
    AutomationCreate,
    AutomationOut,
    DomainCreate,
    DomainOut,
    DraftOut,
    DraftUpdate,
    HotspotOut,
    LoginRequest,
    MediaGenerateRequest,
    MediaJobOut,
    MemberCreate,
    ModelDiscovery,
    MonitorCreate,
    MonitorOut,
    ProviderCreate,
    ProviderOut,
    RunOut,
    SourceCreate,
    SourceOut,
    UserOut,
)
from .security import encrypt_secret
from .seed import seed_defaults
from .studio import router, save_source
from .wechat import WeChatAdapter
from .workflow import StartOptions, plan_task, reassess, run_plan

settings = get_settings()
app = FastAPI(title=settings.app_name, version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(router)
app.include_router(review_router)


@app.on_event("startup")
def startup() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_defaults(db)
        upgrade(engine, db)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "media-desk-api"}


def visible(query, model, user: User, owner_scoped: bool = True):
    query = query.where(model.workspace_id == user.workspace_id)
    if owner_scoped and hasattr(model, "owner_id"):
        query = query.where(model.owner_id == user.id)
    return query


@app.post("/api/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> dict:
    user = db.scalar(select(User).where(User.email == payload.email))
    if not user or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "邮箱或密码错误")
    return {"token": create_token(user), "user": UserOut.model_validate(user)}


@app.get("/api/auth/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)) -> User:
    return user


@app.get("/api/members", response_model=list[UserOut])
def list_members(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[User]:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以查看成员")
    return list(
        db.scalars(select(User).where(User.workspace_id == user.workspace_id).order_by(User.created_at))
    )


@app.post("/api/members", response_model=UserOut)
def create_member(
    payload: MemberCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> User:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以创建成员")
    if not payload.name.strip() or not payload.email.strip() or not payload.password:
        raise HTTPException(422, "请填写成员姓名、邮箱和登录密码")
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "该邮箱已经是工作区成员")
    from .auth import hash_password

    item = User(
        workspace_id=user.workspace_id,
        email=payload.email,
        name=payload.name,
        role="member",
        password_hash=hash_password(payload.password),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.get("/api/dashboard")
def dashboard(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    return {
        "hotspots": db.scalar(
            visible(select(func.count(Hotspot.id)).where(Hotspot.status != "merged"), Hotspot, user)
        )
        or 0,
        "pending_review": db.scalar(
            visible(
                select(func.count(ArticleDraft.id)).where(ArticleDraft.status == "review"), ArticleDraft, user
            )
        )
        or 0,
        "analyses": db.scalar(visible(select(func.count(TopicAnalysis.id)), TopicAnalysis, user)) or 0,
        "published_drafts": db.scalar(
            visible(select(func.count(PlatformPublication.id)), PlatformPublication, user)
        )
        or 0,
        "runs": db.scalar(visible(select(func.count(WorkflowRun.id)), WorkflowRun, user)) or 0,
        "accounts": db.scalar(
            visible(
                select(func.count(PlatformAccount.id)).where(PlatformAccount.status == "connected"),
                PlatformAccount,
                user,
            )
        )
        or 0,
    }


@app.get("/api/domains", response_model=list[DomainOut])
def list_domains(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[Domain]:
    return list(db.scalars(visible(select(Domain).order_by(Domain.name), Domain, user, owner_scoped=False)))


@app.post("/api/domains", response_model=DomainOut)
def create_domain(
    payload: DomainCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> Domain:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以创建工作区领域")
    if db.scalar(select(Domain).where((Domain.slug == payload.slug) | (Domain.name == payload.name))):
        raise HTTPException(409, "领域名称或标识已存在")
    item = Domain(workspace_id=user.workspace_id, owner_id=user.id, **payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.get("/api/sources", response_model=list[SourceOut])
def list_sources(
    domain_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[Source]:
    query = visible(select(Source).order_by(Source.name), Source, user)
    if domain_id:
        query = query.where(Source.domain_id == domain_id)
    return list(db.scalars(query))


@app.post("/api/sources", response_model=SourceOut)
def create_source(
    payload: SourceCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> Source:
    if not db.scalar(
        visible(select(Domain).where(Domain.id == payload.domain_id), Domain, user, owner_scoped=False)
    ):
        raise HTTPException(404, "领域不存在")
    return save_source(db, user, payload)


@app.post("/api/sources/{source_id}/fetch")
async def fetch_source(
    source_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> dict:
    source = db.scalar(visible(select(Source).where(Source.id == source_id), Source, user))
    if not source:
        raise HTTPException(404, "来源不存在")
    return await collect(db, source)


@app.get("/api/hotspots", response_model=list[HotspotOut])
def list_hotspots(
    domain_id: int | None = None,
    status: str | None = None,
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[HotspotOut]:
    query = visible(
        select(Hotspot, Domain.name, Source.name)
        .join(Domain, Hotspot.domain_id == Domain.id)
        .outerjoin(Source, Hotspot.source_id == Source.id)
        .where(Hotspot.status != "merged")
        .order_by(desc(Hotspot.score), desc(Hotspot.created_at))
        .limit(limit),
        Hotspot,
        user,
    )
    if domain_id:
        query = query.where(Hotspot.domain_id == domain_id)
    if status:
        query = query.where(Hotspot.status == status)
    return [
        HotspotOut.model_validate(
            {**item.__dict__, "domain_name": domain_name, "source_name": source_name or "手动添加"}
        )
        for item, domain_name, source_name in db.execute(query).all()
    ]


@app.post("/api/hotspots/manual", response_model=HotspotOut)
def create_manual_hotspot(
    payload: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> HotspotOut:
    domain = db.scalar(
        visible(
            select(Domain).where(Domain.id == int(payload["domain_id"])), Domain, user, owner_scoped=False
        )
    )
    if not domain:
        raise HTTPException(404, "领域不存在")
    try:
        item, _ = ingest_item(
            db, domain, user.id, payload["title"], payload.get("url", ""), payload.get("summary", "")
        )
        db.commit()
    except (KeyError, ValueError) as exc:
        raise HTTPException(422, "请检查标题和来源链接") from exc
    return HotspotOut.model_validate({**item.__dict__, "domain_name": domain.name, "source_name": "手动添加"})


async def _run_workflow(run_id: int):
    with SessionLocal() as db:
        await run_plan(db, run_id)


@app.post("/api/hotspots/{hotspot_id}/analyze")
async def analyze_hotspot(
    hotspot_id: int,
    background: BackgroundTasks,
    payload: StartOptions = StartOptions(),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    hotspot = owned(db, Hotspot, hotspot_id, user)
    if hotspot.status == "processing" and not payload.scheduled_at:
        raise HTTPException(409, "该选题正在分析中")
    if not payload.scheduled_at:
        if not LLMClient(db, hotspot.workspace_id).enabled:
            raise HTTPException(422, "请先在工作区设置中配置并启用文本模型")
        if payload.generate_cover:
            media_provider(db, hotspot.workspace_id, "image")
        if payload.submit_wechat:
            if not payload.account_id:
                raise HTTPException(422, "请选择目标公众号")
            ac = owned(db, PlatformAccount, payload.account_id, user)
            WeChatAdapter.credentials(ac.config)
            if not payload.generate_cover and not ac.config.get("thumb_media_id"):
                raise HTTPException(422, "自动提交需要开启封面生成")
    run = plan_task(db, hotspot, payload)
    if not payload.scheduled_at:
        background.add_task(_run_workflow, run.id)
    return {"status": run.status, "run_id": run.id, "hotspot_id": hotspot_id}


@app.get("/api/analyses", response_model=list[AnalysisOut])
def list_analyses(
    limit: int = Query(50, le=200), db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[TopicAnalysis]:
    return list(
        db.scalars(
            visible(
                select(TopicAnalysis).order_by(desc(TopicAnalysis.created_at)).limit(limit),
                TopicAnalysis,
                user,
            )
        )
    )


@app.get("/api/analyses/{analysis_id}", response_model=AnalysisOut)
def get_analysis(
    analysis_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> TopicAnalysis:
    item = db.scalar(
        visible(select(TopicAnalysis).where(TopicAnalysis.id == analysis_id), TopicAnalysis, user)
    )
    if not item:
        raise HTTPException(404, "分析不存在")
    return item


@app.get("/api/drafts", response_model=list[DraftOut])
def list_drafts(
    status: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[ArticleDraft]:
    query = visible(select(ArticleDraft).order_by(desc(ArticleDraft.updated_at)), ArticleDraft, user)
    if status:
        query = query.where(ArticleDraft.status == status)
    return list(db.scalars(query))


@app.get("/api/drafts/{draft_id}", response_model=DraftOut)
def get_draft(
    draft_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> ArticleDraft:
    item = db.scalar(visible(select(ArticleDraft).where(ArticleDraft.id == draft_id), ArticleDraft, user))
    if not item:
        raise HTTPException(404, "草稿不存在")
    return item


@app.patch("/api/drafts/{draft_id}", response_model=DraftOut)
def update_draft(
    draft_id: int, payload: DraftUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> ArticleDraft:
    item = get_draft(draft_id, db, user)
    if active_delivery(db, item):
        raise HTTPException(409, "请先核对微信提交结果再编辑")
    changes = payload.model_dump(exclude_unset=True)
    changes.pop("status", None)
    script = changes.pop("script", item.script)
    if script is None:
        raise HTTPException(422, "脚本不能为空值")
    cover_id = changes.pop("cover_job_id", item.cover_job_id)
    if any(value is None for value in changes.values()):
        raise HTTPException(422, "稿件字段不能为 null")
    draft_media(db, item, cover_id, changes.get("content_html", item.content_html))
    revised = cover_id != item.cover_job_id or any(
        key in changes and changes[key] != getattr(item, key) for key in ("title", "digest", "content_html")
    )
    if revised and item.status == "wechat_draft_created":
        # Editing a local copy cannot update an already submitted WeChat draft.
        changes["status"] = "review"
    if cover_id != item.cover_job_id:
        item.platform_payloads = {**item.platform_payloads, "cover_job_id": cover_id}
    for key, value in changes.items():
        setattr(item, key, value)
    item.platform_payloads = {**item.platform_payloads, "script": script}
    if revised:
        reassess(item, db.scalar(select(Plan).where(Plan.draft_id == item.id)))
    snapshot(db, item, "编辑保存")
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/drafts/{draft_id}/wechat-draft")
async def create_wechat_draft(
    draft_id: int,
    account_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    draft = db.scalar(visible(select(ArticleDraft).where(ArticleDraft.id == draft_id), ArticleDraft, user))
    if not draft:
        raise HTTPException(404, "草稿不存在")
    return await submit(db, draft, account_id)


@app.get("/api/runs", response_model=list[RunOut])
def list_runs(
    limit: int = Query(50, le=200), db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[WorkflowRun]:
    return list(
        db.scalars(
            visible(
                select(WorkflowRun).order_by(desc(WorkflowRun.started_at)).limit(limit), WorkflowRun, user
            )
        )
    )


@app.get("/api/automations", response_model=list[AutomationOut])
def list_automations(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[AutomationRule]:
    return list(
        db.scalars(visible(select(AutomationRule).order_by(AutomationRule.name), AutomationRule, user))
    )


@app.post("/api/automations", response_model=AutomationOut)
def create_automation(
    payload: AutomationCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> AutomationRule:
    if not db.scalar(
        visible(select(Domain).where(Domain.id == payload.domain_id), Domain, user, owner_scoped=False)
    ):
        raise HTTPException(404, "领域不存在")
    from croniter import croniter

    if not croniter.is_valid(payload.cron) or len(payload.cron.split()) != 5:
        raise HTTPException(422, "请检查五段式 Cron 表达式")
    if payload.account_id:
        owned(db, PlatformAccount, payload.account_id, user)
    if not payload.require_review and (not payload.account_id or not payload.generate_cover):
        raise HTTPException(422, "自动提交需要指定公众号并配置封面")
    config = payload.model_dump(include={"account_id", "content_goal", "generate_cover"})
    item = AutomationRule(
        workspace_id=user.workspace_id,
        owner_id=user.id,
        config=config,
        **payload.model_dump(exclude=set(config)),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.get("/api/accounts", response_model=list[AccountOut])
def list_accounts(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[PlatformAccount]:
    return list(
        db.scalars(
            visible(
                select(PlatformAccount).order_by(PlatformAccount.platform, PlatformAccount.name),
                PlatformAccount,
                user,
            )
        )
    )


@app.post("/api/accounts", response_model=AccountOut)
async def create_account(
    payload: AccountCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> PlatformAccount:
    if payload.platform != "wechat":
        raise HTTPException(422, "当前仅支持接入微信公众号")
    app_id, secret = payload.app_id.strip(), payload.app_secret.strip()
    if not app_id or not secret:
        raise HTTPException(422, "接入公众号需要 AppID 和 App Secret")
    await WeChatAdapter().check({"app_id": app_id, "app_secret": secret})
    config = {"app_id": app_id, "app_secret": encrypt_secret(secret), "encrypted": bool(settings.fernet_key)}
    accounts = db.scalars(
        select(PlatformAccount).where(
            PlatformAccount.workspace_id == user.workspace_id,
            PlatformAccount.owner_id == user.id,
            PlatformAccount.platform == "wechat",
        )
    )
    item = next((a for a in accounts if a.config.get("app_id") == app_id), None)
    if payload.account_id:
        chosen = owned(db, PlatformAccount, payload.account_id, user)
        if (item and item.id != chosen.id) or (
            chosen.config.get("app_id") and chosen.config["app_id"] != app_id
        ):
            raise HTTPException(409, "该账号与 AppID 不匹配")
        item = chosen
    if not item:
        item = PlatformAccount(
            workspace_id=user.workspace_id, owner_id=user.id, platform=payload.platform, metrics={}
        )
        db.add(item)
    item.name = payload.name
    item.handle = payload.handle
    item.config = config
    item.status = "connected"
    item.last_synced_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(item)
    return item


@app.get("/api/monitors", response_model=list[MonitorOut])
def list_monitors(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[AccountMonitor]:
    return list(
        db.scalars(visible(select(AccountMonitor).order_by(AccountMonitor.name), AccountMonitor, user))
    )


@app.post("/api/monitors", response_model=MonitorOut)
def create_monitor(
    payload: MonitorCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> AccountMonitor:
    if not db.scalar(
        select(PlatformAccount).where(
            PlatformAccount.id == payload.account_id,
            PlatformAccount.workspace_id == user.workspace_id,
            PlatformAccount.owner_id == user.id,
        )
    ):
        raise HTTPException(404, "账号不存在")
    item = AccountMonitor(workspace_id=user.workspace_id, owner_id=user.id, **payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/monitors/{monitor_id}/check", response_model=MonitorOut)
async def check_monitor(
    monitor_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> AccountMonitor:
    monitor = db.scalar(
        visible(select(AccountMonitor).where(AccountMonitor.id == monitor_id), AccountMonitor, user)
    )
    if not monitor:
        raise HTTPException(404, "监控不存在")
    await check_authorization(db, monitor)
    db.commit()
    db.refresh(monitor)
    return monitor


@app.get("/api/providers", response_model=list[ProviderOut])
def list_providers(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[ModelProvider]:
    return list(
        db.scalars(
            visible(
                select(ModelProvider).order_by(ModelProvider.kind, ModelProvider.name),
                ModelProvider,
                user,
                owner_scoped=False,
            )
        )
    )


@app.post("/api/providers", response_model=ProviderOut)
def create_provider(
    payload: ProviderCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> ModelProvider:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以配置工作区供应商")
    item = ModelProvider(workspace_id=user.workspace_id, owner_id=user.id, **payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/providers/{provider_id}/models")
async def provider_models(
    provider_id: int,
    payload: ModelDiscovery,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以刷新模型列表")
    item = db.scalar(
        select(ModelProvider).where(
            ModelProvider.id == provider_id,
            ModelProvider.workspace_id == user.workspace_id,
        )
    )
    if not item:
        raise HTTPException(404, "模型供应商不存在")
    models = await discover_models(item, payload.api_key.get_secret_value())
    return {"models": models}


@app.patch("/api/providers/{provider_id}", response_model=ProviderOut)
def update_provider(
    provider_id: int, payload: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> ModelProvider:
    if user.role != "admin":
        raise HTTPException(403, "只有管理员可以配置工作区供应商")
    item = db.scalar(
        visible(
            select(ModelProvider).where(ModelProvider.id == provider_id),
            ModelProvider,
            user,
            owner_scoped=False,
        )
    )
    if not item:
        raise HTTPException(404, "模型供应商不存在")
    url_changed = payload.get("base_url", item.base_url).rstrip("/") != item.base_url.rstrip("/")
    if url_changed and item.api_key and not payload.get("api_key", "").strip():
        raise HTTPException(422, "更换接口地址时请重新填写 API Key")
    config = {**item.config, **(payload.get("config") or {}), "customized": True}
    if url_changed or (payload.get("api_key") and "model_options" not in payload):
        config.pop("model_options", None)
    elif "model_options" in payload:
        names = payload["model_options"]
        if not isinstance(names, list) or not all(isinstance(x, str) and 0 < len(x) <= 160 for x in names):
            raise HTTPException(422, "请重新获取模型列表")
        config["model_options"] = names
    for key in ("name", "base_url", "api_key", "default_model", "enabled"):
        if key in payload:
            setattr(item, key, payload[key])
    if item.kind == "llm":
        if "preferred" in payload:
            config["preferred"] = payload["preferred"] is True
        if not item.enabled or not item.api_key:
            config["preferred"] = False
        if config.get("preferred"):
            for other in db.scalars(
                select(ModelProvider).where(
                    ModelProvider.workspace_id == item.workspace_id,
                    ModelProvider.kind == "llm",
                    ModelProvider.id != item.id,
                )
            ):
                if other.config.get("preferred"):
                    other.config = {**other.config, "preferred": False}
    item.config = config
    db.commit()
    db.refresh(item)
    return item


@app.post("/api/media/generate", response_model=MediaJobOut)
def generate_media_endpoint(
    payload: MediaGenerateRequest,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> MediaGenerationJob:
    draft = get_draft(payload.draft_id, db, user)
    job = new_job(db, draft, payload.asset_type, payload.placement, payload.prompt, payload.provider_id)
    db.commit()
    if job.status == "running":
        background.add_task(run_generation, job.id)
    return job


@app.post("/api/drafts/{draft_id}/media/upload", response_model=MediaJobOut)
def upload_media(
    draft_id: int,
    file: UploadFile,
    asset_type: Literal["image", "video"],
    placement: Literal["cover", "body"],
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> MediaGenerationJob:
    draft = get_draft(draft_id, db, user)
    raw = file.file.read(LIMITS[asset_type] + 1)
    if len(raw) > LIMITS[asset_type]:
        raise HTTPException(413, "图片上限为 12 MB，视频上限为 32 MB")
    job = new_job(db, draft, asset_type, placement, file.filename or "上传文件", upload=True)
    try:
        store_file(db, job, raw)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return job


def get_media_job(job_id: int, db: Session, user: User) -> MediaGenerationJob:
    job = db.scalar(
        visible(select(MediaGenerationJob).where(MediaGenerationJob.id == job_id), MediaGenerationJob, user)
    )
    if not job or not job.draft_id:
        raise HTTPException(404, "素材不存在")
    get_draft(job.draft_id, db, user)
    return job


@app.post("/api/media/jobs/{job_id}/refresh", response_model=MediaJobOut)
def refresh_media(
    job_id: int,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> MediaGenerationJob:
    job = get_media_job(job_id, db, user)
    if job.status != "submitted" or not job.result.get("task_id"):
        raise HTTPException(409, "当前任务无需查询")
    job.status = "running"
    db.commit()
    background.add_task(run_generation, job.id, True)
    return job


@app.get("/api/media/jobs/{job_id}/content")
def get_media_content(
    job_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> Response:
    job = get_media_job(job_id, db, user)
    file = resolved_file(db, job)
    if not file:
        raise HTTPException(404, "暂无可下载的文件")
    return Response(
        file.content,
        media_type=file.mime,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/media/jobs", response_model=list[MediaJobOut])
def list_media_jobs(
    draft_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)
) -> list[MediaGenerationJob]:
    query = visible(
        select(MediaGenerationJob).order_by(desc(MediaGenerationJob.created_at)), MediaGenerationJob, user
    )
    if draft_id is not None:
        get_draft(draft_id, db, user)
        query = query.where(MediaGenerationJob.draft_id == draft_id)
    else:
        query = query.limit(50)
    return list(db.scalars(query))
