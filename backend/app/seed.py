from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import hash_password
from .catalog import PRESETS
from .models import Domain, ModelProvider, User, Workspace


def seed_defaults(db: Session) -> Workspace:
    workspace = db.scalar(select(Workspace).where(Workspace.slug == "default"))
    if not workspace:
        workspace = Workspace(name="默认工作区", slug="default")
        db.add(workspace)
        db.flush()
    from .config import get_settings

    settings = get_settings()
    admin = db.scalar(select(User).where(User.workspace_id == workspace.id, User.role == "admin"))
    if not admin:
        admin = User(
            workspace_id=workspace.id,
            email=settings.default_admin_email,
            name="管理员",
            role="admin",
            password_hash=hash_password(settings.default_admin_password),
        )
        db.add(admin)
        db.flush()
    domain = db.scalar(select(Domain).where(Domain.slug == "ai-tech", Domain.workspace_id == workspace.id))
    if not domain:
        domain = Domain(
            workspace_id=workspace.id,
            owner_id=admin.id,
            name="AI 科技",
            slug="ai-tech",
            description="人工智能、模型、芯片、软件和科技产业趋势",
            keywords=["AI", "人工智能", "大模型", "模型", "芯片", "算力", "机器人", "软件", "科技", "智能体"],
            exclude_keywords=["娱乐八卦", "明星", "游戏攻略"],
            audience="关注 AI 产品、技术趋势和科技商业化的产品经理、开发者与创业者",
        )
        db.add(domain)
        db.flush()
    for slug, preset in PRESETS.items():
        provider = db.scalar(
            select(ModelProvider).where(
                ModelProvider.slug == slug, ModelProvider.workspace_id == workspace.id
            )
        )
        if not provider:
            db.add(
                ModelProvider(
                    workspace_id=workspace.id,
                    owner_id=admin.id,
                    name=preset.name,
                    slug=slug,
                    kind=preset.kind,
                    base_url=preset.base,
                    default_model=preset.default,
                    config=preset.config(),
                )
            )
        elif (
            preset.previous
            and provider.config.get("preset")
            and not provider.api_key
            and provider.default_model == preset.previous
            and provider.base_url == preset.base
            and provider.kind == preset.kind
            and not provider.config.get("customized")
        ):
            provider.default_model = preset.default
    db.commit()
    return workspace
