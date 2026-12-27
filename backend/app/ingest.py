import asyncio
import hashlib
import ipaddress
import json
import re
import socket
from datetime import datetime, timezone
from difflib import SequenceMatcher
from email.utils import parsedate_to_datetime
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import feedparser
import httpx
from bs4 import BeautifulSoup
from fastapi import HTTPException
from sqlalchemy import select

from .models import Domain, Hotspot, now_utc
from .records import Watch, ownership
from .security import decrypt_secret


def _date(entry) -> datetime | None:
    raw = entry.get("published") or entry.get("updated")
    if not raw:
        return None
    try:
        value = parsedate_to_datetime(raw)
    except (TypeError, ValueError, OverflowError):
        try:
            value = datetime.fromisoformat(raw)
        except (TypeError, ValueError, OverflowError):
            return None
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _text(value: str) -> str:
    return re.sub(r"\s+", " ", BeautifulSoup(value or "", "html.parser").get_text(" ")).strip()


def _score(
    domain: Domain, title: str, summary: str, source_weight: float, published_at: datetime | None = None
) -> tuple[float, dict[str, float | None]]:
    corpus = f"{title} {summary}".lower()
    keywords = [item.lower() for item in (domain.keywords or [])]
    excluded = [item.lower() for item in (domain.exclude_keywords or [])]
    matched = sum(1 for keyword in keywords if keyword and keyword in corpus)
    blocked = sum(1 for keyword in excluded if keyword and keyword in corpus)
    relevance = min(100, 48 + matched * 12 - blocked * 24)
    freshness = None
    if published_at:
        timestamp = published_at if published_at.tzinfo else published_at.replace(tzinfo=timezone.utc)
        age_days = (now_utc() - timestamp).total_seconds() / 86400
        freshness = round(max(0, min(100, 100 * (1 - age_days / 7))), 1)
    evidence = min(100, len(summary) / 6)
    score = relevance * 0.4 + evidence * 0.2 + min(1, max(0, source_weight)) * 15
    score = score / 0.75 if freshness is None else score + freshness * 0.25
    return round(max(0, min(100, score)), 1), {
        "domain_relevance": round(relevance, 1),
        "freshness": freshness,
        "evidence": round(evidence, 1),
        "source_weight": source_weight,
    }


def clean_url(value):
    parts = urlsplit(value.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password:
        raise ValueError("只支持公开的 HTTP(S) 链接")
    query = sorted(
        (k, v)
        for k, v in parse_qsl(parts.query)
        if not k.lower().startswith("utm_") and k not in {"from", "spm", "fbclid", "gclid"}
    )
    return urlunsplit((parts.scheme, parts.netloc.lower(), parts.path or "/", urlencode(query), ""))


async def read_source(source, options):
    url = clean_url(source.url)
    headers = {"User-Agent": "MediaDesk/1.0"}
    if options.get("token"):
        if not url.startswith("https://"):
            raise ValueError("带授权的来源需要 HTTPS")
        headers["Authorization"] = "Bearer " + decrypt_secret(options["token"])
    async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
        for _ in range(5):
            parts = urlsplit(url)
            addresses = await asyncio.get_running_loop().getaddrinfo(
                parts.hostname, parts.port or 443, type=socket.SOCK_STREAM
            )
            if not addresses or any(not ipaddress.ip_address(x[4][0]).is_global for x in addresses):
                raise ValueError("仅支持可公开访问的来源地址")
            async with client.stream("GET", url, headers=headers) as res:
                if res.is_redirect:
                    if "Authorization" in headers:
                        raise ValueError("请为授权来源填写最终地址")
                    url = clean_url(urljoin(url, res.headers["location"]))
                    continue
                res.raise_for_status()
                data = bytearray()
                async for block in res.aiter_bytes():
                    data.extend(block)
                    if len(data) > 5 * 1024 * 1024:
                        raise ValueError("来源内容超过 5 MB")
                return bytes(data), url
    raise ValueError("来源跳转过多")


def parse_source(data, url, kind, options):
    rows = []
    if kind == "rss":
        feed = feedparser.parse(data)
        if not feed.entries and feed.bozo:
            raise ValueError("无法识别订阅内容")
        for item in feed.entries[:80]:
            rows.append(
                dict(
                    title=_text(item.get("title", "")),
                    url=item.get("link", ""),
                    summary=_text(item.get("summary", "")),
                    published_at=_date(item),
                    parent_url=item.get("comments_parent", ""),
                )
            )
    elif kind == "json":
        parsed = json.loads(data)
        listing = parsed if isinstance(parsed, list) else parsed.get("items")
        if not isinstance(listing, list):
            raise ValueError("JSON 来源必须为数组或包含 items 数组")
        for item in listing[:80]:
            rows.append(
                dict(
                    title=_text(item.get("title") or item.get("text", ""))[:500],
                    summary=_text(item.get("summary") or item.get("text", "")),
                    url=item.get("url") or item.get("parent_url", ""),
                    published_at=_date({"published": item.get("published_at")}),
                    parent_url=item.get("parent_url", ""),
                )
            )
    else:
        soup = BeautifulSoup(data, "html.parser")
        selector = options.get("selector", "")
        if selector:
            for tag in soup.select(selector, limit=80):
                link = tag if tag.name == "a" else tag.find("a", href=True)
                title = tag.get_text(" ", strip=True)
                if not link and options.get("mode") != "comments":
                    continue
                rows.append(
                    dict(
                        title=title[:200],
                        url=link.get("href") if link else url,
                        summary=title,
                        published_at=None,
                    )
                )
        else:
            article = soup.select_one("article, #js_content, [itemprop='articleBody']")
            heading = soup.select_one("article h1,#activity-name") or soup.title
            title = heading.get_text(" ", strip=True).replace("\u200b", "") if heading else ""
            description = soup.find("meta", attrs={"name": "description"})
            intro = _text(description.get("content", "")) if description else ""
            body = " ".join(p.get_text(" ", strip=True) for p in article.select("p")) if article else ""
            summary = (_text(body) if len(body) > len(intro) else intro) or _text(soup.get_text(" "))
            date = soup.select_one(
                'meta[property="article:published_time"],meta[itemprop="datePublished"],article time[datetime]'
            )
            published = _date({"published": date.get("content") or date.get("datetime")}) if date else None
            if title:
                rows.append(dict(title=title, url=url, summary=summary, published_at=published))
        if not rows:
            raise ValueError("未找到正文或匹配的列表，请检查来源和选择器")
    return rows


def normalized(title):
    return re.sub(r"[\W_]+", "", re.sub(r"^(转载|转发|快讯|深度|首发)[：:｜| ]*", "", title.lower()))


def same_event(a, b):
    x, y = normalized(a), normalized(b)
    if min(len(x), len(y)) < 8:
        return False
    if x == y:
        return True
    return (
        re.findall(r"\d+", x) == re.findall(r"\d+", y)
        and SequenceMatcher(None, x, y, autojunk=False).ratio() >= 0.91
    )


def ingest_item(
    db, domain, owner_id, title, url, summary, source=None, published_at=None, comment=False, parent_url=""
):
    title = title.strip()[:500]
    summary = summary.strip()[:6000]
    if not title:
        raise ValueError("标题不能为空")
    url = clean_url(url) if url else f"manual://{hashlib.sha256(title.encode()).hexdigest()}"
    if len(url) > 1000:
        raise ValueError("来源链接过长")
    now = now_utc()
    kind = "comment" if comment else source.kind if source else "manual"
    evidence = dict(
        type=kind,
        source=source.name if source else "手动添加",
        source_id=source.id if source else None,
        url=url,
        quote=(summary or title)[:1400],
        collected_at=now.isoformat(),
        published_at=published_at.isoformat() if published_at else None,
    )
    base = select(Hotspot).where(
        Hotspot.workspace_id == domain.workspace_id,
        Hotspot.owner_id == owner_id,
        Hotspot.domain_id == domain.id,
        Hotspot.status != "merged",
    )
    target = clean_url(parent_url) if parent_url else url
    item = db.scalar(base.where(Hotspot.url == target))
    if not item:
        for candidate in db.scalars(base.order_by(Hotspot.id.desc()).limit(500)):
            if any(e.get("url") == target and e.get("type") != "comment" for e in candidate.evidence):
                item = candidate
                break
            if not comment and same_event(candidate.title, title):
                item = candidate
                break
    if item:
        if any(
            e.get("url") == url and e.get("quote") == evidence["quote"] and e.get("type") == kind
            for e in item.evidence
        ):
            return item, "duplicate"
        item.evidence = [*item.evidence, evidence]
        db.flush()
        return item, "comments" if comment else "merged"
    if comment:
        title = f"读者问题 · {title}"[:500]
        url = target
    score, breakdown = _score(domain, title, summary, source.weight if source else 1.0, published_at)
    item = Hotspot(
        workspace_id=domain.workspace_id,
        owner_id=owner_id,
        domain_id=domain.id,
        source_id=source.id if source else None,
        title=title,
        url=url,
        summary=summary[:800],
        content=summary,
        published_at=published_at,
        score=score,
        score_breakdown=breakdown,
        evidence=[evidence],
    )
    db.add(item)
    db.flush()
    return item, "created"


async def collect(db, source):
    watch = db.get(Watch, source.id)
    if not watch:
        watch = Watch(id=source.id, **ownership(source), settings={})
        db.add(watch)
    now = now_utc()
    watch.last_attempt = now
    db.commit()
    settings = watch.settings
    counts = {"created": 0, "merged": 0, "comments": 0, "duplicate": 0, "filtered": 0}
    try:
        data, url = await read_source(source, settings)
        rows = parse_source(data, url, source.kind, settings)
        for row in rows:
            if settings.get("mode") == "comments" and not row["url"]:
                row["url"] = settings.get("parent_url") or ""
            if not row["title"] or not row["url"]:
                continue
            corpus = (row["title"] + " " + row["summary"]).lower()
            filters = settings.get("keywords") or []
            if (filters and not any(k.lower() in corpus for k in filters)) or any(
                k and k.lower() in corpus for k in source.domain.exclude_keywords
            ):
                counts["filtered"] += 1
                continue
            link = urljoin(url, row["url"])
            if urlsplit(link).scheme not in ("http", "https"):
                continue
            comment = settings.get("mode") == "comments"
            parent = row.get("parent_url") or settings.get("parent_url") if comment else ""
            _, action = ingest_item(
                db,
                source.domain,
                source.owner_id,
                row["title"],
                link,
                row["summary"],
                source,
                row.get("published_at"),
                comment,
                urljoin(url, parent) if parent else "",
            )
            counts[action] += 1
        watch.counts = counts
        watch.last_error = ""
        source.last_fetched_at = now_utc()
        db.commit()
        return counts
    except Exception as exc:
        db.rollback()
        error = "采集失败，请检查链接、权限和内容格式"
        if isinstance(exc, httpx.HTTPStatusError):
            error = f"来源拒绝请求或不可用（HTTP {exc.response.status_code}）"
        elif isinstance(exc, httpx.TimeoutException):
            error = "采集超时"
        elif type(exc) is ValueError and str(exc).startswith(
            ("请", "来源", "无法", "仅", "带授权", "JSON", "未找到", "只支持")
        ):
            error = str(exc)[:120]
        watch.last_error = error
        watch.counts = {}
        db.commit()
        raise HTTPException(502, error) from None
