"""Publication confirmation and per-window outcome reviews. No remote publishing operations."""

from statistics import median
from typing import TypedDict

from fastapi import APIRouter, Depends, HTTPException
from langgraph.graph import END, START, StateGraph
from pydantic import AwareDatetime, BaseModel, Field, NonNegativeInt
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import get_current_user
from .db import get_db
from .models import ArticleDraft, PlatformAccount, PlatformPublication, User, now_utc
from .records import Edition, Observation, Release, mine, owned, ownership

router = APIRouter(prefix="/api")
MAIN = {
    "brand": "read_seconds",
    "comments": "comments",
    "traffic": "visits",
    "followers": "follows",
    "conversion": "conversions",
}
LABELS = {
    "opens": "标题与封面点击",
    "read_seconds": "平均阅读时长（秒）",
    "comments": "有效评论",
    "visits": "链接访问",
    "follows": "新增关注",
    "conversions": "目标转化",
    "reads": "阅读量",
    "impressions": "曝光量",
}


class Confirmation(BaseModel):
    edition_id: int
    account_id: int
    external_id: str = Field(min_length=1, max_length=500)
    published_at: AwareDatetime
    topic: str = Field(min_length=1, max_length=120)
    confirmed: bool = False


class Metrics(BaseModel):
    hours: int = Field(24, ge=1, le=8760)
    impressions: NonNegativeInt | None = None
    opens: NonNegativeInt | None = None
    reads: NonNegativeInt | None = None
    read_seconds: float | None = Field(None, ge=0, allow_inf_nan=False)
    comments: NonNegativeInt | None = None
    visits: NonNegativeInt | None = None
    follows: NonNegativeInt | None = None
    conversions: NonNegativeInt | None = None
    feedback: str = Field("", max_length=4000)


class ReviewState(TypedDict, total=False):
    goal: str
    observations: list[dict]
    current: dict
    baseline: dict
    key: str
    suggestion: str
    delta: float | None
    samples: int


def benchmark(state):
    key = MAIN.get(state["goal"], "read_seconds")
    baseline = {}
    for metric in LABELS:
        values = [x[metric] for x in state["observations"] if x.get(metric) is not None]
        baseline[metric] = {"median": median(values) if values else None, "count": len(values)}
    return {"baseline": baseline, "key": key, "samples": baseline[key]["count"]}


def interpret(state):
    key = state["key"]
    value = state["current"].get(key)
    row = state["baseline"][key]
    if value is None or row["count"] < 2:
        return {"delta": None, "suggestion": "主指标缺失或可比历史不足两篇，保留原始反馈，待补齐后再判断。"}
    difference = value - row["median"]
    action = {
        "traffic": "调整链接前的价值说明",
        "comments": "把结尾改成有明确情境的开放问题",
        "followers": "补充系列选题和后续内容预告",
        "conversion": "缩短操作步骤并明确下一步",
        "brand": "前移关键证据，缩短开头",
    }.get(state["goal"], "前移关键证据")
    direction = "高于" if difference > 0 else "低于" if difference < 0 else "持平于"
    experiment = "沿用本次结构，再用同主题稿件验证" if difference > 0 else action
    return {
        "delta": difference,
        "suggestion": f"{LABELS[key]}{direction}历史中位数。下一篇可{experiment}，保持其他条件相近，观察主指标变化。",
    }


def review_graph():
    graph = StateGraph(ReviewState)
    graph.add_node("benchmark", benchmark)
    graph.add_node("interpret", interpret)
    graph.add_edge(START, "benchmark")
    graph.add_edge("benchmark", "interpret")
    graph.add_edge("interpret", END)
    return graph.compile()


reports = review_graph()


@router.post("/drafts/{draft_id}/published")
def confirm(
    draft_id: int,
    payload: Confirmation,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    draft = owned(db, ArticleDraft, draft_id, user)
    account = owned(db, PlatformAccount, payload.account_id, user)
    version = owned(db, Edition, payload.edition_id, user)
    if version.draft_id != draft.id or draft.account_id not in (None, account.id):
        raise HTTPException(422, "稿件版本或账号不匹配")
    if (
        not payload.confirmed
        or payload.published_at > now_utc()
        or not payload.topic.strip()
        or not payload.external_id.strip()
    ):
        raise HTTPException(422, "请核实正式发布的文章标识、主题和发布时间")
    if db.scalar(
        mine(PlatformPublication, user).where(
            PlatformPublication.account_id == account.id,
            PlatformPublication.external_id == payload.external_id.strip(),
        )
    ) or payload.external_id.strip() == draft.platform_payloads.get("wechat", {}).get("media_id"):
        raise HTTPException(422, "微信草稿编号不能作为正式文章标识")
    record = Release(
        **ownership(draft),
        account_id=account.id,
        draft_id=draft.id,
        edition_id=version.id,
        external_id=payload.external_id.strip(),
        published_at=payload.published_at,
        topic=payload.topic.strip(),
        goal=version.snapshot["content_goal"],
    )
    db.add(record)
    if not draft.account_id:
        draft.platform_payloads = {**draft.platform_payloads, "account_id": account.id}
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "此文章已登记，请勿重复确认") from None
    return {"id": record.id}


def calculate(db, release, obs):
    previous = db.scalars(
        select(Observation)
        .join(Release, Release.id == Observation.release_id)
        .where(
            Release.account_id == release.account_id,
            Release.owner_id == release.owner_id,
            Release.workspace_id == release.workspace_id,
            Release.topic == release.topic,
            Release.goal == release.goal,
            Release.published_at < release.published_at,
            Observation.hours == obs.hours,
        )
        .order_by(Release.published_at.desc())
        .limit(20)
    )
    report = reports.invoke(
        {"goal": release.goal, "observations": [i.metrics for i in previous], "current": obs.metrics}
    )
    return {k: report[k] for k in ("key", "delta", "samples", "suggestion", "baseline")}


@router.put("/releases/{release_id}/metrics")
def measure(
    release_id: int, payload: Metrics, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    release = owned(db, Release, release_id, user)
    if not payload.feedback.strip() and not any(
        v is not None for v in payload.model_dump(exclude={"hours", "feedback"}).values()
    ):
        raise HTTPException(422, "至少填写一项指标或原始反馈")
    obs = db.scalar(
        mine(Observation, user).where(
            Observation.release_id == release.id, Observation.hours == payload.hours
        )
    )
    if not obs:
        obs = Observation(**ownership(release), release_id=release.id, hours=payload.hours, metrics={})
        db.add(obs)
    obs.metrics = payload.model_dump(exclude={"hours", "feedback"})
    obs.feedback = payload.feedback
    db.flush()
    # Recalculate later articles as well if the editor backfilled an older window.
    for other, article in db.execute(
        select(Observation, Release)
        .join(Release, Release.id == Observation.release_id)
        .where(
            Release.account_id == release.account_id,
            Release.owner_id == user.id,
            Release.workspace_id == user.workspace_id,
            Release.topic == release.topic,
            Release.goal == release.goal,
            Release.published_at >= release.published_at,
            Observation.hours == payload.hours,
        )
    ):
        other.report = calculate(db, article, other)
    db.commit()
    return {"id": obs.id, "report": obs.report}


@router.get("/releases")
def releases(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    result = []
    for row, edition in db.execute(
        mine(Release, user)
        .add_columns(Edition)
        .join(Edition, Edition.id == Release.edition_id)
        .order_by(Release.published_at.desc())
    ):
        observations = db.scalars(
            mine(Observation, user).where(Observation.release_id == row.id).order_by(Observation.hours)
        )
        result.append(
            {
                "id": row.id,
                "draft_id": row.draft_id,
                "title": edition.snapshot["title"],
                "number": edition.number,
                "account_id": row.account_id,
                "goal": row.goal,
                "published_at": row.published_at,
                "external_id": row.external_id,
                "topic": row.topic,
                "observations": [
                    dict(id=x.id, metrics=x.metrics, hours=x.hours, feedback=x.feedback, report=x.report)
                    for x in observations
                ],
            }
        )
    return result
