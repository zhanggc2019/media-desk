"""Run from backend with python -m unittest discover -s tests."""

import asyncio
import base64
import io
import json
import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app import db, main, media, scheduler
from app.auth import create_token
from app.ingest import _date, _score
from app.llm import LLMClient
from app.models import ArticleDraft, AutomationRule, Domain, User
from app.wechat import WeChatAdapter

PHOTO = (Path(__file__).resolve().parents[2] / "frontend/public/topics/code.jpg").read_bytes()


class ArticleMediaTest(unittest.TestCase):
    def setUp(self):
        if postgres_url := os.getenv("MEDIA_DESK_TEST_POSTGRES"):
            schema = "media_test_" + uuid.uuid4().hex
            engine = create_engine(postgres_url, connect_args={"options": "-csearch_path=" + schema})
            self.addCleanup(engine.dispose)
            with engine.begin() as conn:
                conn.execute(CreateSchema(schema))

            def remove_test_schema():
                with engine.begin() as conn:
                    conn.execute(DropSchema(schema, cascade=True))

            self.addCleanup(remove_test_schema)
        else:
            directory = self.enterContext(tempfile.TemporaryDirectory())
            engine = create_engine(
                "sqlite:///" + (Path(directory) / "db.sqlite").as_posix(),
                connect_args={"check_same_thread": False},
            )
            self.addCleanup(engine.dispose)
        self.sessions = sessionmaker(engine, expire_on_commit=False, autoflush=False)
        self.enterContext(patch.object(main, "engine", engine))
        for module in (db, main, media, scheduler):
            self.enterContext(patch.object(module, "SessionLocal", self.sessions))
        self.client = self.enterContext(TestClient(main.app))
        with self.sessions() as session:
            member = User(
                workspace_id=1, name="member", role="member", email="member@test.invalid", password_hash=""
            )
            session.add(member)
            session.commit()
            self.member = {"Authorization": "Bearer " + create_token(member)}
            self.client.headers["Authorization"] = "Bearer " + create_token(session.get(User, 1))
        self.enterContext(patch.object(main.settings, "llm_api_key", ""))
        self.assertEqual(self.client.get("/api/accounts").json(), [])
        self.assertEqual(self.client.get("/api/hotspots").json(), [])
        self.assertEqual(self.client.get("/api/automations").json(), [])
        self.topics = [
            self.client.post(
                "/api/hotspots/manual",
                json={
                    "domain_id": 1,
                    "title": f"测试选题 {i}",
                    "url": f"https://example.invalid/{i}",
                    "summary": "AI",
                },
            )
            .raise_for_status()
            .json()
            for i in range(2)
        ]

    def configure(self, slug):
        provider = next(p for p in self.client.get("/api/providers").json() if p["slug"] == slug)
        self.client.patch(
            f"/api/providers/{provider['id']}",
            json={"api_key": "local-fixture-only", "base_url": "https://provider.invalid"},
        ).raise_for_status()
        return provider["id"]

    @staticmethod
    def upstream(url, **kwargs):
        if url.endswith("/images/generations"):
            data = {"data": [{"b64_json": base64.b64encode(PHOTO).decode()}]}
        elif url.endswith("/chat/completions"):
            analysis = {
                "recommendation_score": 77,
                "verdict": "测试判断",
                "why_now": "时间",
                "audience": "读者",
                "facts": ["AI"],
                "inferences": [],
                "unknowns": [],
                "confidence": 0.6,
                "angles": [
                    {"name": str(i), "reason": "依据", "risk": "风险", "headline": "标题"} for i in range(3)
                ],
                "recommended_angle": "1",
                "outline": [{"section": "节", "purpose": "说明"}],
                "evidence_gaps": [],
                "safety_notes": [],
            }
            article = {"title": "测试文章标题", "digest": "摘要", "content_html": "<h2>标题</h2><p>段落</p>"}
            content = analysis if "选题分析师" in kwargs["json"]["messages"][0]["content"] else article
            data = {"choices": [{"message": {"content": json.dumps(content)}}], "usage": {"total_tokens": 10}}
        else:
            raise AssertionError(url)
        return httpx.Response(200, json=data, request=httpx.Request("POST", url))

    def draft(self, n=0, cover=False):
        self.configure("deepseek")
        if cover:
            self.configure("openai-image")
        topic = self.topics[n]["id"]
        with patch.object(httpx.AsyncClient, "post", side_effect=self.upstream):
            self.client.post(
                f"/api/hotspots/{topic}/analyze", json={"generate_cover": cover}
            ).raise_for_status()
        return self.client.get("/api/drafts").json()[0]

    def upload(self, draft_id, placement="cover", content=PHOTO):
        return self.client.post(
            f"/api/drafts/{draft_id}/media/upload?placement={placement}&asset_type=image",
            files={"file": ("sample.jpg", content, "image/jpeg")},
        )

    def test_cover_and_inline_persist_and_clear(self):
        draft = self.draft()
        path = "/api/drafts/" + str(draft["id"])
        self.assertIsNone(draft["cover_job_id"])
        cover = self.upload(draft["id"]).raise_for_status().json()
        inline = self.upload(draft["id"], "body").raise_for_status().json()
        self.assertEqual(self.upload(draft["id"], content=b"broken").status_code, 422)
        content = self.client.get(cover["result_url"]).raise_for_status().content
        self.assertEqual(Image.open(io.BytesIO(content)).size, (1410, 600))
        html = f'<p>第一段</p><img data-media-job="{inline["id"]}"><p>第二段</p>'
        self.client.patch(path, json={"cover_job_id": cover["id"], "content_html": html}).raise_for_status()
        saved = self.client.get(path).json()
        self.assertEqual(saved["cover_job_id"], cover["id"])
        self.assertEqual(saved["content_html"], html)
        self.assertEqual(self.client.patch(path, json={"cover_job_id": inline["id"]}).status_code, 422)
        self.assertEqual(self.client.patch(path, json={"cover_job_id": None}).json()["cover_job_id"], None)

    def test_changing_cover_keeps_previous_publication_separate(self):
        draft_id = self.draft()["id"]
        with self.sessions() as session:
            draft = session.get(ArticleDraft, draft_id)
            draft.status = "wechat_draft_created"
            draft.platform_payloads = {"wechat": {"media_id": "fixture-id"}}
            session.commit()
        job = self.upload(draft_id).raise_for_status().json()
        updated = (
            self.client.patch(f"/api/drafts/{draft_id}", json={"cover_job_id": job["id"]})
            .raise_for_status()
            .json()
        )
        self.assertTrue(updated["has_wechat_copy"])
        self.assertEqual(updated["status"], "review")
        self.assertEqual(updated["cover_job_id"], job["id"])

    def test_draft_and_member_isolation(self):
        first = self.draft()["id"]
        other = self.draft(1)["id"]
        job = self.upload(first).json()
        self.assertEqual(self.client.get(f"/api/media/jobs?draft_id={other}").json(), [])
        self.assertEqual(
            self.client.patch(f"/api/drafts/{other}", json={"cover_job_id": job["id"]}).status_code, 422
        )
        self.assertEqual(self.client.get(job["result_url"], headers=self.member).status_code, 404)
        self.assertEqual(
            self.client.get(f"/api/media/jobs?draft_id={first}", headers=self.member).status_code, 404
        )
        self.assertEqual(
            self.client.post(
                "/api/media/generate", json={"draft_id": first, "prompt": "test"}, headers=self.member
            ).status_code,
            404,
        )
        self.assertEqual(self.client.post("/api/media/generate", json={"prompt": "test"}).status_code, 422)
        provider = self.client.get("/api/providers").json()[0]
        self.assertEqual(
            self.client.patch(
                f"/api/providers/{provider['id']}", headers=self.member, json={"enabled": False}
            ).status_code,
            403,
        )

    def test_video_and_image_jobs_are_typed(self):
        draft = self.draft(cover=True)
        self.assertIsNotNone(draft["cover_job_id"])
        payload = {"draft_id": draft["id"], "asset_type": "video", "prompt": "场景"}
        self.assertEqual(
            self.client.post("/api/media/generate", json={**payload, "placement": "cover"}).status_code, 422
        )
        self.assertEqual(self.client.post("/api/media/generate", json=payload).status_code, 422)
        file = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 12
        job = (
            self.client.post(
                f"/api/drafts/{draft['id']}/media/upload?placement=body&asset_type=video",
                files={"file": ("clip.mp4", file, "video/mp4")},
            )
            .raise_for_status()
            .json()
        )
        path = "/api/drafts/" + str(draft["id"])
        body = f'<p>开头</p><video controls data-media-job="{job["id"]}"></video>'
        self.client.patch(path, json={"content_html": body}).raise_for_status()
        self.assertEqual(self.client.get(path).json()["content_html"], body)
        self.assertEqual(
            self.client.patch(path, json={"content_html": body.replace("video", "img")}).status_code, 422
        )

    def test_provider_completion_and_async_query(self):
        draft_id = self.draft()["id"]
        p = next(item for item in self.client.get("/api/providers").json() if item["kind"] == "image")
        self.client.patch(
            "/api/providers/" + str(p["id"]),
            json={"api_key": "local-fixture-only", "base_url": "https://provider.invalid"},
        ).raise_for_status()
        path = "/api/media/jobs?draft_id=" + str(draft_id)
        with patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as post:
            post.return_value = httpx.Response(
                200, json={"id": "img-17"}, request=httpx.Request("POST", "https://provider.invalid")
            )
            self.client.post(
                "/api/media/generate", json={"draft_id": draft_id, "prompt": "cover", "placement": "cover"}
            ).raise_for_status()
        job = self.client.get(path).json()[0]
        self.assertEqual(job["status"], "submitted")
        with patch.object(httpx.AsyncClient, "get", new_callable=AsyncMock) as get:
            get.return_value = httpx.Response(
                200,
                json={"data": [{"b64_json": base64.b64encode(PHOTO).decode()}]},
                request=httpx.Request("GET", "https://provider.invalid"),
            )
            self.client.post(f"/api/media/jobs/{job['id']}/refresh").raise_for_status()
        ready = self.client.get(path).json()[0]
        self.assertEqual(ready["status"], "completed")
        self.assertNotIn("b64_json", ready["result"])
        self.assertEqual(self.client.get(ready["result_url"]).headers["content-type"], "image/jpeg")

    def test_video_provider_download_is_saved_with_article(self):
        draft_id = self.draft()["id"]
        provider = next(p for p in self.client.get("/api/providers").json() if p["kind"] == "video")
        self.client.patch(
            f"/api/providers/{provider['id']}",
            json={
                "api_key": "local-fixture-only",
                "base_url": "https://provider.invalid",
                "config": {"endpoint": "/create-video"},
            },
        ).raise_for_status()
        file_header = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 12
        with (
            patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as post,
            patch.object(media, "download", new_callable=AsyncMock) as download,
        ):
            post.return_value = httpx.Response(
                200,
                request=httpx.Request("POST", "https://provider.invalid"),
                json={"video_result": [{"url": "https://provider.invalid/temporary.mp4"}]},
            )
            download.return_value = file_header
            self.client.post(
                "/api/media/generate",
                json={
                    "draft_id": draft_id,
                    "prompt": "正文短视频",
                    "asset_type": "video",
                },
            ).raise_for_status()
            self.assertEqual(post.call_args.args[0], "https://provider.invalid/create-video")
            download.assert_awaited_once_with("https://provider.invalid/temporary.mp4", media.LIMITS["video"])
        job = self.client.get(f"/api/media/jobs?draft_id={draft_id}").json()[0]
        self.assertEqual(job["status"], "completed")
        self.assertNotIn("temporary.mp4", str(job))
        response = self.client.get(job["result_url"]).raise_for_status()
        self.assertEqual(response.content, file_header)
        self.assertEqual(response.headers["content-type"], "video/mp4")
        self.assertEqual(self.client.get(job["result_url"], headers=self.member).status_code, 404)

    def test_scheduled_article_cover(self):
        rule = (
            self.client.post(
                "/api/automations",
                json={
                    "domain_id": 1,
                    "cron": "* * * * *",
                    "name": "带封面的人工审核",
                    "min_score": 1,
                    "max_daily": 1,
                    "require_review": True,
                    "generate_cover": True,
                },
            )
            .raise_for_status()
            .json()
        )
        self.assertTrue(rule["generate_cover"])
        with self.sessions() as session:
            session.get(AutomationRule, rule["id"]).created_at = datetime.now(timezone.utc) - timedelta(
                minutes=2
            )
            session.commit()
        self.configure("deepseek")
        self.configure("openai-image")
        with patch.object(httpx.AsyncClient, "post", side_effect=self.upstream):
            asyncio.run(scheduler.tick())
        drafts = self.client.get("/api/drafts").json()
        self.assertEqual(len(drafts), 1)
        self.assertIsNotNone(drafts[0]["cover_job_id"])

    def test_missing_key_and_upstream_error_create_no_content(self):
        self.assertEqual(self.client.post("/api/demo/seed").status_code, 404)
        path = f"/api/hotspots/{self.topics[0]['id']}/analyze"
        self.assertEqual(self.client.post(path).status_code, 422)
        self.configure("token_plus")
        self.assertEqual(self.client.post(path, json={"generate_cover": True}).status_code, 422)
        with patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as post:
            post.return_value = httpx.Response(
                402,
                json={"secret": "must-not-leak"},
                request=httpx.Request("POST", "https://provider.invalid"),
            )
            self.client.post(path).raise_for_status()
        self.assertEqual(self.client.get("/api/analyses").json(), [])
        self.assertEqual(self.client.get("/api/drafts").json(), [])
        run = self.client.get("/api/runs").json()[0]
        self.assertEqual(run["status"], "failed")
        self.assertIn("402", run["error"])
        self.assertNotIn("must-not-leak", str(run))

    def test_provider_catalog_and_preferred_text_provider(self):
        items = {p["slug"]: p for p in self.client.get("/api/providers").json()}
        self.assertIn("deepseek-flash", items["deepseek"]["model_options"])
        tp = items["token_plus"]
        path = f"/api/providers/{tp['id']}"
        self.assertEqual(self.client.post(path + "/models", json={}).status_code, 422)
        self.assertEqual(self.client.post(path + "/models", json={}, headers=self.member).status_code, 403)
        with patch.object(httpx.AsyncClient, "get", new_callable=AsyncMock) as get:
            get.return_value = httpx.Response(
                200,
                request=httpx.Request("GET", "https://provider.invalid"),
                json={
                    "data": [
                        {"id": "z-ai/glm-5.4"},
                        {"id": "z-ai/glm-5.4"},
                        {"id": "gpt-image-2.6-flare"},
                        {"id": "cogvideox-3"},
                    ]
                },
            )
            result = self.client.post(
                path + "/models", json={"api_key": "local-fixture-only"}
            ).raise_for_status()
            self.assertEqual(result.json()["models"], ["z-ai/glm-5.4"])
            self.assertEqual(get.call_args.args[0], "https://api.tokenplus.cn/v1/models")
            self.assertEqual(get.call_args.kwargs["params"]["output_modalities"], "text")
        self.assertFalse(
            next(p for p in self.client.get("/api/providers").json() if p["id"] == tp["id"])["has_api_key"]
        )
        self.configure("deepseek")
        self.client.patch(
            path, json={"preferred": True, "api_key": "local-fixture-only", "default_model": "z-ai/glm-5.4"}
        ).raise_for_status()
        with self.sessions() as db_session:
            self.assertEqual(LLMClient(db_session, 1).model, "z-ai/glm-5.4")
        self.assertEqual(self.client.patch(path, json={"base_url": "https://other.invalid"}).status_code, 422)

    def test_source_freshness_uses_published_time(self):
        with self.sessions() as session:
            domain = session.get(Domain, 1)

            def freshness(dt):
                return _score(domain, "AI", "摘要", 1, dt)[1]["freshness"]

            self.assertEqual(freshness(datetime.now(timezone.utc)), 100)
            self.assertEqual(freshness(datetime.now(timezone.utc) - timedelta(days=10)), 0)
            self.assertIsNone(freshness(None))
            self.assertEqual(_date({"published": "2026-12-14T09:00:00+08:00"}).hour, 1)

    def test_wechat_authorization_and_publication(self):
        draft = self.draft(cover=True)
        self.assertEqual(draft["validation"]["calls"], 3)
        path = f"/api/drafts/{draft['id']}"
        self.assertEqual(self.client.post(path + "/wechat-draft").status_code, 400)
        self.assertEqual(self.client.post("/api/accounts", json={"name": "incomplete"}).status_code, 422)
        secret = "fixture-only-secret"
        info = {"name": "test", "app_id": "wx-local-only", "app_secret": secret}

        def response(data):
            return httpx.Response(200, json=data, request=httpx.Request("POST", "https://api.weixin.qq.com"))

        with patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as post:
            bad = response(
                {"errcode": 40164, "errmsg": "invalid ip 192.0.2.10 ipv6 ::ffff:192.0.2.10 " + secret}
            )
            post.return_value = bad
            err = self.client.post("/api/accounts", json=info)
            self.assertIn("192.0.2.10", err.text)
            self.assertNotIn(secret, err.text)
            self.assertEqual(self.client.get("/api/accounts").json(), [])
            token = response({"access_token": "token"})
            post.side_effect = [
                token,
                bad,
                token,
                response({"media_id": "cover"}),
                response({"media_id": "draft"}),
            ]
            account = self.client.post("/api/accounts", json=info).raise_for_status().json()
            self.assertNotIn(secret, str(account))
            self.assertNotIn(secret, self.client.get("/api/accounts").text)
            self.assertEqual(post.call_args.args[0], WeChatAdapter.base + "/stable_token")
            monitor = self.client.post(
                "/api/monitors", json={"account_id": account["id"], "name": "test"}
            ).json()
            self.assertEqual(monitor["last_status"], "pending")
            status = self.client.post(f"/api/monitors/{monitor['id']}/check").json()
            self.assertEqual(status["last_status"], "failed")
            self.assertIn("40164", status["last_error"])
            self.client.post(path + "/wechat-draft").raise_for_status()
            self.assertTrue(self.client.get(path).json()["has_wechat_copy"])
            self.assertEqual(self.client.post(path + "/wechat-draft").status_code, 409)
            updated = self.client.patch(path, json={"title": "x" * 40}).json()
            self.assertFalse(updated["validation"]["title_ok"])
            self.assertEqual(updated["validation"]["calls"], 3)
            self.assertEqual(self.client.get("/api/dashboard").json()["published_drafts"], 1)

    def local(self, name="科技作者"):
        return self.client.post("/api/accounts/local", json={"name": name}).raise_for_status().json()["id"]

    @staticmethod
    def json_result(system, prompt):
        if "结构编辑" in system:
            return {k: "test-" + k for k in ["question", "hook", "proof", "turn", "ending"]}
        return json.loads(
            ArticleMediaTest.upstream(
                "https://provider.invalid/chat/completions", json={"messages": [{"content": system}]}
            ).json()["choices"][0]["message"]["content"]
        )

    def test_planning_pause_and_resume_at_failed_node(self):
        from app.llm import ModelError

        account = self.local()
        profile = f"/api/accounts/{account}/profile"
        self.client.post(
            profile, json={"fields": {"tone": "冷静", "example": "私有范文原句"}}
        ).raise_for_status()
        self.assertEqual(self.client.get(profile, headers=self.member).status_code, 404)
        self.assertEqual(self.client.post(profile, json={"fields": {}}).status_code, 409)
        self.configure("deepseek")
        failed = []

        def invoke(system, prompt):
            if "选题分析师" in system:
                return {**self.json_result(system, prompt), "facts": ["未经证实的说法"]}
            if "公众号主笔" in system:
                self.assertNotIn("私有范文原句", prompt)
                self.assertIn("test-hook", prompt)
                self.assertIn("冷静", prompt)
                self.assertIn("标题由编辑选择", prompt)
            if "终审的中文编辑" in system and not failed:
                failed.append(True)
                raise ModelError("模拟终审故障")
            return self.json_result(system, prompt)

        with patch.object(LLMClient, "complete_json", side_effect=invoke) as llm:
            job = (
                self.client.post("/api/hotspots/1/analyze", json={"account_id": account, "manual": True})
                .raise_for_status()
                .json()
            )
            path = "/api/tasks/" + str(job["run_id"])
            task = self.client.get(path).json()
            self.assertEqual(task["step"], "decision")
            self.assertEqual(llm.await_count, 1)
            self.assertEqual(self.client.get(path, headers=self.member).status_code, 404)
            self.assertEqual(self.client.get("/api/drafts").json(), [])
            choice = {
                "angle": "2",
                "title": "标题由编辑选择",
                "outline": [{"section": "标题", "purpose": "依据"}],
            }
            self.assertEqual(self.client.post(path + "/continue", json=choice).status_code, 422)
            self.client.post(profile, json={"version": 1, "fields": {"tone": "改变偏好"}}).raise_for_status()
            self.client.post(
                path + "/continue", json={**choice, "confirmed": True, "note": "去掉未核实的内容"}
            ).raise_for_status()
            task = self.client.get(path).json()
            self.assertEqual(task["step"], "deai", task["error"])
            self.assertEqual(task["status"], "failed")
            self.assertEqual(task["version"], 1)
            self.assertEqual(llm.await_count, 4)
            self.client.post(path + "/continue", json={}).raise_for_status()
            self.assertEqual(llm.await_count, 5)
            self.assertEqual(self.client.get(path).json()["status"], "completed")
            self.assertEqual(self.client.post(path + "/continue", json={}).status_code, 409)
        draft = self.client.get("/api/drafts").json()[0]
        self.assertEqual(draft["title"], choice["title"])
        self.assertEqual(draft["account_id"], account)
        history = self.client.get("/api/drafts/1/history").json()
        self.assertTrue(history["initial"])
        self.assertEqual(history["structure"]["hook"], "test-hook")
        self.client.patch("/api/drafts/1", json={"script": "镜头", "title": "新版本"}).raise_for_status()
        self.assertEqual(self.client.get("/api/drafts/1").json()["script"], "镜头")
        edition = history["editions"][0]["id"]
        self.client.post(f"/api/drafts/1/restore/{edition}").raise_for_status()
        self.assertEqual(len(self.client.get("/api/drafts/1/history").json()["editions"]), 3)
        self.assertEqual(self.client.get("/api/drafts/1").json()["title"], choice["title"])

    def test_watch_scoping_and_comments(self):
        from app import ingest

        source = {
            "domain_id": 1,
            "name": "更新",
            "kind": "json",
            "url": "https://fixture.invalid/feed",
            "watch": {
                "mode": "keyword",
                "permission": "authorized",
                "token": "test-only-token",
                "keywords": ["AI"],
            },
        }
        sid = self.client.post("/api/sources", json=source).raise_for_status().json()["id"]
        path = f"/api/sources/{sid}"
        self.assertNotIn("test-only-token", self.client.get("/api/watches").text)
        self.assertEqual(self.client.get("/api/watches", headers=self.member).json(), {})
        feed = [
            {
                "title": "AI 新工具公开发布，编辑可直接使用",
                "url": "https://fixture.invalid/1",
                "summary": "新工具",
            },
            {
                "title": "转载：AI 新工具公开发布，编辑可直接使用",
                "url": "https://fixture.invalid/2",
                "summary": "转载",
            },
            {"title": "无关新闻", "url": "https://fixture.invalid/3"},
        ]
        with patch.object(ingest, "read_source", return_value=(json.dumps(feed).encode(), source["url"])):
            stats = self.client.post(path + "/fetch").raise_for_status().json()
            self.assertEqual((stats["created"], stats["merged"], stats["filtered"]), (1, 1, 1))
            self.assertEqual(self.client.post(path + "/fetch").json()["duplicate"], 2)
        self.client.patch(path + "/watch", json={"mode": "comments"}).raise_for_status()
        feedback = [{"text": "需要申请吗", "parent_url": "https://fixture.invalid/2"}]
        with patch.object(ingest, "read_source", return_value=(json.dumps(feedback).encode(), source["url"])):
            self.assertEqual(self.client.post(path + "/fetch").json()["comments"], 1)
        item = next(
            t
            for t in self.client.get("/api/hotspots").json()
            if t["url"].endswith("invalid/1") and "fixture" in t["url"]
        )
        self.assertEqual(len(item["evidence"]), 3)
        self.assertEqual(item["evidence"][-1]["type"], "comment")
        self.assertEqual(self.client.post(path + "/fetch", headers=self.member).status_code, 404)
        self.client.post(
            "/api/hotspots/manual",
            headers=self.member,
            json={"domain_id": 1, "title": "成员的选题", "url": item["url"]},
        ).raise_for_status()
        self.assertEqual(len(self.client.get("/api/hotspots", headers=self.member).json()), 1)

    def test_outcomes_scoping_backfill_and_memory(self):
        self.configure("deepseek")
        account = self.local()
        other = self.local("管理者")
        releases = []
        with patch.object(LLMClient, "complete_json", side_effect=self.json_result):
            for i in range(4):
                target = other if i == 1 else account
                self.client.post(
                    "/api/hotspots/1/analyze", json={"account_id": target, "content_goal": "comments"}
                ).raise_for_status()
                path = f"/api/drafts/{i + 1}"
                version = self.client.get(path + "/history").json()["editions"][0]
                payload = {
                    "account_id": target,
                    "topic": "AI 工具",
                    "external_id": f"post-{i}",
                    "edition_id": version["id"],
                    "published_at": (datetime.now(timezone.utc) - timedelta(days=10 - i)).isoformat(),
                }
                self.assertEqual(self.client.post(path + "/published", json=payload).status_code, 422)
                release = (
                    self.client.post(path + "/published", json={**payload, "confirmed": True})
                    .raise_for_status()
                    .json()
                )
                releases.append("/api/releases/" + str(release["id"]) + "/metrics")
        for i in [3, 0, 1, 2]:
            obs = (
                self.client.put(releases[i], json={"hours": 24, "comments": [0, 200, 4, 6][i]})
                .raise_for_status()
                .json()
            )
            self.assertIsNone(obs["report"]["delta"])
        self.client.put(releases[0], json={"hours": 48, "comments": 90}).raise_for_status()
        row = self.client.get("/api/releases").json()[0]["observations"][0]
        self.assertEqual(row["report"]["samples"], 2)
        self.assertEqual(row["report"]["delta"], 4)
        self.assertIsNone(row["metrics"]["opens"])
        self.assertEqual(self.client.get("/api/releases", headers=self.member).json(), [])
        path = f"/api/accounts/{account}/profile"
        self.assertEqual(self.client.get(path).json()["current"], {"version": 0})
        saved = (
            self.client.post(path, json={"observation_id": row["id"], "memory": "保留结尾的追问"})
            .raise_for_status()
            .json()
        )
        note = saved["current"]["memories"][0]
        self.assertIn("复盘", note["origin"])
        self.client.post(path, json={"version": 1, "remove": note["id"]}).raise_for_status()
        self.assertEqual(self.client.get(path).json()["current"]["memories"], [])

    def test_wechat_retry_and_unknown_receipt(self):
        from fastapi import HTTPException

        from app.wechat import UnknownDelivery

        self.configure("deepseek")
        self.configure("openai-image")
        with patch.object(WeChatAdapter, "check", return_value=None):
            account = (
                self.client.post(
                    "/api/accounts", json={"app_id": "test", "app_secret": "test", "name": "test"}
                )
                .raise_for_status()
                .json()["id"]
            )

        def responder(system, prompt):
            data = self.json_result(system, prompt)
            if "facts" in data:
                data["facts"] = ["AI"]
            return data

        with (
            patch.object(LLMClient, "complete_json", side_effect=responder) as llm,
            patch.object(httpx.AsyncClient, "post", side_effect=self.upstream) as image,
            patch.object(
                WeChatAdapter, "create_draft", side_effect=[HTTPException(502, "40164"), UnknownDelivery()]
            ) as wechat,
        ):
            self.client.post(
                "/api/hotspots/1/analyze",
                json={"submit_wechat": True, "generate_cover": True, "account_id": account},
            ).raise_for_status()
            task = self.client.get("/api/tasks/1").json()
            self.assertEqual(task["step"], "wechat", task["note"])
            self.assertIn("40164", task["error"])
            self.client.post("/api/tasks/1/continue", json={}).raise_for_status()
            path = "/api/drafts/1"
            draft = self.client.get(path).json()
            self.assertEqual(self.client.post(path + "/wechat-draft").status_code, 409)
            self.assertEqual(self.client.post("/api/tasks/1/continue", json={}).status_code, 409)
            self.assertEqual(self.client.patch(path, json={"title": "不能修改"}).status_code, 409)
            self.assertEqual(self.client.get("/api/releases").json(), [])
            rows = [{"title": draft["title"], "content": draft["content_html"], "media_id": "remote-draft"}]
            with patch.object(WeChatAdapter, "lookup", return_value=rows):
                self.client.post(path + "/reconcile", json={}).raise_for_status()
                self.client.post("/api/tasks/1/continue", json={}).raise_for_status()
            self.assertEqual(self.client.get("/api/tasks/1").json()["status"], "completed")
            self.assertEqual(llm.await_count, 3)
            self.assertEqual(image.await_count, 1)
            self.assertEqual(wechat.await_count, 2)
            self.assertEqual(len(self.client.get(path + "/history").json()["deliveries"]), 1)
            self.assertEqual(self.client.get("/api/calendar").json()[0]["kind"], "created")
            registration = {
                "account_id": account,
                "edition_id": self.client.get(path + "/history").json()["editions"][0]["id"],
                "topic": "AI",
                "confirmed": True,
                "external_id": "remote-draft",
                "published_at": datetime.now(timezone.utc).isoformat(),
            }
            self.assertEqual(self.client.post(path + "/published", json=registration).status_code, 422)
            self.assertEqual(self.client.get("/api/releases").json(), [])

    def test_material_crop_and_scope(self):
        self.configure("deepseek")
        account = self.local()
        with patch.object(LLMClient, "complete_json", side_effect=self.json_result):
            for target in (account, account, self.local("别的账号")):
                self.client.post("/api/hotspots/1/analyze", json={"account_id": target}).raise_for_status()
        first = self.upload(1, "body").raise_for_status().json()
        self.assertEqual(self.client.get("/api/drafts/2/library?kind=image").json(), [])
        rights = f"/api/media/jobs/{first['id']}/rights"
        self.client.patch(rights, json={"rights": "account", "origin": "自摄"}).raise_for_status()
        self.assertEqual(len(self.client.get("/api/drafts/2/library?kind=image&q=自摄").json()), 1)
        self.assertEqual(self.client.get("/api/drafts/3/library?kind=image").json(), [])
        payload = {"job_id": first["id"], "placement": "body"}
        self.assertEqual(self.client.post("/api/drafts/3/reuse", json=payload).status_code, 403)
        self.assertEqual(
            self.client.post("/api/drafts/2/reuse", headers=self.member, json=payload).status_code, 404
        )
        plain = self.client.post("/api/drafts/2/reuse", json=payload).raise_for_status().json()
        self.assertEqual(
            self.client.get(plain["result_url"]).content, self.client.get(first["result_url"]).content
        )
        crop = (
            self.client.post("/api/drafts/2/reuse", json={**payload, "ratio": "portrait", "x": 0.3})
            .raise_for_status()
            .json()
        )
        self.assertEqual(
            Image.open(io.BytesIO(self.client.get(crop["result_url"]).content)).size, (900, 1200)
        )

    def test_schedule_move_cancel_and_run_once(self):
        path = "/api/hotspots/1/analyze"
        scheduled = {"scheduled_at": (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()}
        self.client.post(path, json=scheduled).raise_for_status()
        self.client.post(path, json=scheduled).raise_for_status()
        self.client.patch("/api/tasks/1", json={"cancel": True}).raise_for_status()
        self.client.patch(
            "/api/tasks/2",
            json={"scheduled_at": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()},
        ).raise_for_status()
        self.configure("deepseek")
        with patch.object(LLMClient, "complete_json", side_effect=self.json_result) as calls:
            asyncio.run(scheduler.tick())
            asyncio.run(scheduler.tick())
            self.assertEqual(calls.await_count, 3)
        self.assertEqual(self.client.get("/api/tasks/1").json()["status"], "cancelled")
        self.assertEqual(self.client.get("/api/tasks/2").json()["status"], "completed")
        self.assertEqual(self.client.get("/api/tasks", headers=self.member).json(), [])

    def test_async_cover_polls_without_new_generation(self):
        from app.records import Plan

        self.configure("deepseek")
        self.configure("openai-image")
        pending = httpx.Response(
            200,
            json={"task_id": "task-test", "status": "pending"},
            request=httpx.Request("POST", "https://provider.invalid"),
        )
        done = self.upstream("https://provider.invalid/images/generations")
        with (
            patch.object(LLMClient, "complete_json", side_effect=self.json_result) as llm,
            patch.object(httpx.AsyncClient, "post", return_value=pending) as create,
            patch.object(httpx.AsyncClient, "get", return_value=done) as poll,
        ):
            self.client.post("/api/hotspots/1/analyze", json={"generate_cover": True}).raise_for_status()
            task = self.client.get("/api/tasks/1").json()
            self.assertEqual((task["status"], task["step"]), ("waiting", "cover"))
            with self.sessions() as db_session:
                db_session.get(Plan, 1).updated_at = datetime.now(timezone.utc) - timedelta(minutes=1)
                db_session.commit()
            asyncio.run(scheduler.tick())
            self.assertEqual((llm.await_count, create.await_count, poll.await_count), (3, 1, 1))
            self.assertTrue(self.client.get("/api/drafts/1").json()["cover_job_id"])
            self.assertEqual(self.client.get("/api/tasks/1").json()["status"], "completed")

    def test_multi_member_login_and_workspace_domains(self):
        token = self.client.headers.pop("Authorization")
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.client.headers["Authorization"] = token
        account = {
            "email": "reader@test.invalid",
            "password": "local-only-login",
            "name": "reader",
            "role": "admin",
        }
        self.assertEqual(
            self.client.post("/api/members", json=account).raise_for_status().json()["role"], "member"
        )
        session = self.client.post("/api/auth/login", json=account).raise_for_status().json()
        headers = {"Authorization": "Bearer " + session["token"]}
        self.assertEqual(self.client.get("/api/auth/me", headers=headers).json()["name"], "reader")
        self.assertEqual(self.client.get("/api/members", headers=headers).status_code, 403)
        domain = {"name": "硬件", "slug": "hw", "keywords": ["显卡"]}
        self.assertEqual(self.client.post("/api/domains", json=domain, headers=headers).status_code, 403)
        self.client.post("/api/domains", json=domain).raise_for_status()
        self.assertEqual(len(self.client.get("/api/domains", headers=headers).json()), 2)
        self.assertEqual(self.client.get("/api/hotspots", headers=headers).json(), [])

    def test_automatic_evidence_stop_and_profile_rollback(self):
        self.configure("deepseek")
        account = self.local()
        path = f"/api/accounts/{account}/profile"
        self.client.post(path, json={"fields": {"audience": "开发者"}}).raise_for_status()
        self.client.post(path, json={"version": 1, "fields": {"audience": "运营者"}}).raise_for_status()
        restored = self.client.post(path, json={"version": 2, "restore": 1}).raise_for_status().json()
        self.assertEqual(restored["current"]["audience"], "开发者")
        self.assertEqual(restored["current"]["version"], 3)

        def analysis(system, prompt):
            return {**self.json_result(system, prompt), "conflicts": ["两篇报道的发布时间冲突"]}

        with patch.object(LLMClient, "complete_json", side_effect=analysis) as calls:
            self.client.post(
                "/api/hotspots/1/analyze", json={"account_id": account, "manual": False}
            ).raise_for_status()
            task = self.client.get("/api/tasks/1").json()
            self.assertEqual((task["status"], task["step"]), ("waiting", "decision"))
            self.assertEqual(len(task["state"]["warnings"]), 1)
            self.assertEqual(self.client.get("/api/drafts").json(), [])
            self.assertEqual(calls.await_count, 1)
