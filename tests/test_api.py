# -*- coding: utf-8 -*-
"""AgentHive API & SSE tests (stdlib unittest, isolated temp database).

Run from the repository root:

    python -m unittest discover -s tests -v
"""
from __future__ import annotations

import atexit
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Configure an isolated database *before* importing the app.
_TEST_DATA_DIR = tempfile.mkdtemp(prefix="agenthive-test-")
os.environ["AGENTHIVE_DATA_DIR"] = _TEST_DATA_DIR
os.environ["AGENTHIVE_SECRET"] = "agenthive-test-secret-key-do-not-use-in-production"
os.environ["AGENTHIVE_DEMO_DELAY"] = "0.001"
for _key in ("OPENAI_API_KEY", "OPENAI_BASE_URL", "AGENTHIVE_LLM_API_KEY", "AGENTHIVE_LLM_BASE_URL"):
    os.environ.pop(_key, None)
atexit.register(shutil.rmtree, _TEST_DATA_DIR, True)

from fastapi.testclient import TestClient  # noqa: E402

from app.database import engine  # noqa: E402
from app.main import app  # noqa: E402

# Keep unittest output readable: silence per-request INFO logs from test dependencies.
import logging  # noqa: E402
import warnings  # noqa: E402

for _logger in ("httpx", "httpcore", "mcp", "agenthive"):
    logging.getLogger(_logger).setLevel(logging.WARNING)
warnings.filterwarnings("ignore", message="Field 'lifespan' has an incomplete definition")

SEEDED_SLUGS = [
    "industry-research-squad",
    "crossborder-copy-studio",
    "mcp-efficiency-butler",
    "support-qa-coach",
    "code-review-buddy",
    "postgrad-study-planner",
]


def parse_sse(response) -> list[dict]:
    events: list[dict] = []
    for raw in response.iter_lines():
        line = raw.strip() if isinstance(raw, str) else raw.decode("utf-8", "replace").strip()
        if line.startswith("data:"):
            events.append(json.loads(line[5:].strip()))
    return events


class ApiTestBase(unittest.TestCase):
    """Shared TestClient + helpers for registering throw-away users."""

    _user_seq = 0

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        try:
            engine.dispose()
        except Exception:
            pass

    # ---- helpers -----------------------------------------------------
    def login(self, username: str, password: str) -> dict:
        r = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        return {"Authorization": f"Bearer {data['token']}"}

    def demo(self) -> dict:
        return self.login("demo", "demo123456")

    def new_user(self, prefix: str = "tester") -> dict:
        type(self)._user_seq += 1
        username = f"{prefix}_{type(self)._user_seq}"
        r = self.client.post(
            "/api/auth/register",
            json={"username": username, "password": "secret123456", "display_name": f"测试蜂友{type(self)._user_seq}"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        return {
            "username": username,
            "id": data["user"]["id"],
            "headers": {"Authorization": f"Bearer {data['token']}"},
        }

    def agent_payload(self, **overrides) -> dict:
        payload = {
            "name": "测试智能体",
            "emoji": "🧩",
            "description": "用于自动化测试的智能体。",
            "category": "效率工具",
            "tags": ["测试"],
            "system_prompt": "你是一个严谨的测试助手，请用简洁的中文回答问题。",
            "welcome_message": "你好，我是测试助手。",
            "suggested_prompts": ["你好"],
            "use_demo": True,
            "temperature": 0.5,
            "strategy": "pipeline",
            "knowledge_ids": [],
            "mcp_servers": [],
            "child_ids": [],
        }
        payload.update(overrides)
        return payload

    def create_agent(self, headers: dict, **overrides) -> dict:
        r = self.client.post("/api/agents", json=self.agent_payload(**overrides), headers=headers)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def stream_chat(self, url: str, payload: dict, headers: dict | None = None) -> tuple[int, list[dict]]:
        with self.client.stream("POST", url, json=payload, headers=headers or {}) as resp:
            status = resp.status_code
            events = parse_sse(resp) if status == 200 else []
        return status, events


class HealthAndSpaTests(ApiTestBase):
    def test_health_endpoints(self):
        for path in ("/api/health", "/health"):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertEqual(body["status"], "ok")
            self.assertEqual(body["name"], "AgentHive")

    def test_spa_shell_and_pretty_urls(self):
        for path in ("/", "/share/mcp-efficiency-butler", "/agent/industry-research-squad"):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 200, path)
            self.assertIn("text/html", r.headers.get("content-type", ""))
            self.assertIn("AgentHive", r.text)
        r = self.client.get("/static/img/logo.svg")
        self.assertEqual(r.status_code, 200)
        r = self.client.get("/api/does-not-exist")
        self.assertEqual(r.status_code, 404)

    def test_security_headers(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(r.headers.get("x-frame-options"), "SAMEORIGIN")
        self.assertIn("referrer-policy", r.headers)

    def test_openapi_docs_available(self):
        r = self.client.get("/openapi.json")
        self.assertEqual(r.status_code, 200)
        schema = r.json()
        self.assertIn("/api/agents", schema["paths"])
        self.assertIn("/api/public/agents/{slug}/chat/stream", schema["paths"])


class AuthTests(ApiTestBase):
    def test_demo_login_and_me(self):
        r = self.client.post("/api/auth/login", json={"username": "demo", "password": "demo123456"})
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["user"]["username"], "demo")
        self.assertEqual(data["user"]["display_name"], "林小蜂")
        headers = {"Authorization": f"Bearer {data['token']}"}
        me = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json()["user"]["username"], "demo")
        # login by e-mail also works for seeded users
        r2 = self.client.post("/api/auth/login", json={"username": "demo@agenthive.local", "password": "demo123456"})
        self.assertIn(r2.status_code, (200, 401))  # email optional in seed; only assert graceful handling

    def test_bad_credentials_rejected(self):
        r = self.client.post("/api/auth/login", json={"username": "demo", "password": "wrong-password"})
        self.assertEqual(r.status_code, 401)
        self.assertIn("detail", r.json())
        r = self.client.get("/api/agents")
        self.assertEqual(r.status_code, 401)

    def test_register_duplicate_and_profile_update(self):
        user = self.new_user("reg")
        self.assertGreater(user["id"], 0)
        dup = self.client.post("/api/auth/register", json={"username": user["username"], "password": "secret123456"})
        self.assertEqual(dup.status_code, 409)
        bad = self.client.post("/api/auth/register", json={"username": "ab", "password": "secret123456"})
        self.assertEqual(bad.status_code, 422)
        r = self.client.put(
            "/api/auth/me",
            json={"display_name": "新昵称", "avatar": "🦊", "bio": "热爱自动化测试"},
            headers=user["headers"],
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["user"]["display_name"], "新昵称")
        self.assertEqual(r.json()["user"]["avatar"], "🦊")

    def test_invalid_token_rejected(self):
        r = self.client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-real-token"})
        self.assertEqual(r.status_code, 401)


class CommunityTests(ApiTestBase):
    def test_seeded_community_agents(self):
        r = self.client.get("/api/community/agents")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        slugs = {a["slug"] for a in data["items"]}
        for slug in SEEDED_SLUGS:
            self.assertIn(slug, slugs)
        self.assertGreaterEqual(data["total"], len(SEEDED_SLUGS))
        self.assertTrue(data["categories"])
        self.assertTrue(data["creators"])
        card = next(a for a in data["items"] if a["slug"] == "industry-research-squad")
        self.assertTrue(card["name"])
        self.assertIn("owner", card)
        self.assertGreater(card["likes_count"], 0)

    def test_community_filters_and_sort(self):
        r = self.client.get("/api/community/agents", params={"q": "调研"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(all("调研" in json.dumps(a, ensure_ascii=False) for a in r.json()["items"]))
        r = self.client.get("/api/community/agents", params={"category": "效率工具"})
        self.assertTrue(all(a["category"] == "效率工具" for a in r.json()["items"]))
        for sort in ("hot", "new", "forks"):
            r = self.client.get("/api/community/agents", params={"sort": sort})
            self.assertEqual(r.status_code, 200)
        r = self.client.get("/api/community/agents", params={"q": "不存在的关键词zzzz"})
        self.assertEqual(r.json()["items"], [])

    def test_public_detail_guest_and_view_counter(self):
        r = self.client.get("/api/public/agents/mcp-efficiency-butler")
        self.assertEqual(r.status_code, 200)
        detail = r.json()
        self.assertEqual(detail["slug"], "mcp-efficiency-butler")
        self.assertIn("agents", detail)
        before = detail["views"]
        v = self.client.post("/api/public/agents/mcp-efficiency-butler/view")
        self.assertEqual(v.status_code, 200)
        self.assertEqual(v.json()["views"], before + 1)
        r = self.client.get("/api/public/agents/no-such-agent-slug")
        self.assertEqual(r.status_code, 404)

    def test_team_detail_shows_sub_agents(self):
        r = self.client.get("/api/community/agents/industry-research-squad")
        self.assertEqual(r.status_code, 200)
        detail = r.json()
        team = detail.get("agents") or []
        self.assertGreaterEqual(len(team), 4)
        names = {m["name"] for m in team}
        self.assertIn("资料检索员", names)
        self.assertTrue(any(m["is_root"] for m in team))


class AgentLifecycleTests(ApiTestBase):
    def test_crud_publish_unlisted_and_delete(self):
        user = self.new_user("agent")
        h = user["headers"]
        created = self.create_agent(h, name="生命周期测试体")
        aid = created["id"]
        self.assertEqual(created["status"], "draft")
        self.assertEqual(created["emoji"], "🧩")

        # update
        r = self.client.put(
            f"/api/agents/{aid}",
            json=self.agent_payload(name="生命周期测试体 v2", tags=["更新"], strategy="supervisor"),
            headers=h,
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["name"], "生命周期测试体 v2")
        self.assertEqual(r.json()["strategy"], "supervisor")

        # invalid publish slug
        bad = self.client.post(f"/api/agents/{aid}/publish", json={"slug": "Bad Slug!"}, headers=h)
        self.assertEqual(bad.status_code, 400)
        take = self.client.post("/api/agents/{}/publish".format(aid), json={"slug": "mcp-efficiency-butler"}, headers=h)
        self.assertEqual(take.status_code, 409)

        # publish public
        slug = f"lifecycle-{aid}-test"
        pub = self.client.post(
            f"/api/agents/{aid}/publish",
            json={"slug": slug, "visibility": "public"},
            headers=h,
        )
        self.assertEqual(pub.status_code, 200, pub.text)
        self.assertEqual(pub.json()["status"], "published")
        self.assertEqual(pub.json()["slug"], slug)

        # appears in community list and public endpoint
        items = self.client.get("/api/community/agents", params={"q": "生命周期测试体 v2"}).json()["items"]
        self.assertTrue(any(a["slug"] == slug for a in items))
        detail = self.client.get(f"/api/public/agents/{slug}")
        self.assertEqual(detail.status_code, 200)

        # switch to unlisted: hidden from community, still reachable via share link
        un = self.client.post(f"/api/agents/{aid}/publish", json={"slug": slug, "visibility": "unlisted"}, headers=h)
        self.assertEqual(un.status_code, 200)
        self.assertEqual(un.json()["visibility"], "unlisted")
        items = self.client.get("/api/community/agents", params={"q": "生命周期测试体 v2"}).json()["items"]
        self.assertFalse(any(a["slug"] == slug for a in items))
        self.assertEqual(self.client.get(f"/api/community/agents/{slug}").status_code, 404)
        self.assertEqual(self.client.get(f"/api/public/agents/{slug}").status_code, 200)
        # interactions are not available for unlisted agents
        self.assertEqual(
            self.client.post(f"/api/community/agents/{slug}/like", headers=self.demo()).status_code, 404
        )

        # unpublish
        r = self.client.post(f"/api/agents/{aid}/unpublish", headers=h)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "draft")
        self.assertEqual(self.client.get(f"/api/public/agents/{slug}").status_code, 404)

        # delete
        r = self.client.delete(f"/api/agents/{aid}", headers=h)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.client.get(f"/api/agents/{aid}", headers=h).status_code, 404)

    def test_isolation_between_users(self):
        demo_h = self.demo()
        other = self.new_user("other")
        demo_agents = self.client.get("/api/agents", headers=demo_h).json()["items"]
        demo_agent_id = next(a["id"] for a in demo_agents if a["name"] == "行业研究小分队")
        # other user cannot read/update/delete/export demo's agent
        self.assertEqual(self.client.get(f"/api/agents/{demo_agent_id}", headers=other["headers"]).status_code, 404)
        self.assertEqual(
            self.client.put(f"/api/agents/{demo_agent_id}", json=self.agent_payload(), headers=other["headers"]).status_code,
            404,
        )
        self.assertEqual(
            self.client.delete(f"/api/agents/{demo_agent_id}", headers=other["headers"]).status_code, 404
        )
        self.assertEqual(
            self.client.get(f"/api/agents/{demo_agent_id}/export", headers=other["headers"]).status_code, 404
        )
        # other user's own list starts empty
        self.assertEqual(self.client.get("/api/agents", headers=other["headers"]).json()["items"], [])

    def test_sub_agent_relation_validation(self):
        demo_h = self.demo()
        demo_agents = self.client.get("/api/agents", headers=demo_h).json()["items"]
        demo_child_id = next(a["id"] for a in demo_agents if a["name"] == "报告主笔")
        user = self.new_user("rel")
        h = user["headers"]
        # cannot attach someone else's agent as sub-agent
        r = self.client.post("/api/agents", json=self.agent_payload(name="越权父体", child_ids=[demo_child_id]), headers=h)
        self.assertEqual(r.status_code, 400)
        # cannot attach unknown knowledge base / MCP server
        r = self.client.post("/api/agents", json=self.agent_payload(name="越权知识", knowledge_ids=[99999]), headers=h)
        self.assertEqual(r.status_code, 400)
        r = self.client.post(
            "/api/agents", json=self.agent_payload(name="越权MCP", mcp_servers=[{"server_id": 99999}]), headers=h
        )
        self.assertEqual(r.status_code, 400)
        # cycle detection: parent -> child -> parent
        child = self.create_agent(h, name="子体")
        parent = self.create_agent(h, name="父体", child_ids=[child["id"]])
        self.assertEqual(parent["child_ids"], [child["id"]])
        r = self.client.put(
            f"/api/agents/{child['id']}",
            json=self.agent_payload(name="子体", child_ids=[parent["id"]]),
            headers=h,
        )
        self.assertEqual(r.status_code, 400)
        # deleting the child cleans the link on the parent
        self.assertEqual(self.client.delete(f"/api/agents/{child['id']}", headers=h).status_code, 200)
        parent_after = self.client.get(f"/api/agents/{parent['id']}", headers=h).json()
        self.assertEqual(parent_after["child_ids"], [])
        self.client.delete(f"/api/agents/{parent['id']}", headers=h)

    def test_export_import_and_cascade_cleanup(self):
        demo_h = self.demo()
        demo_agents = self.client.get("/api/agents", headers=demo_h).json()["items"]
        team = next(a for a in demo_agents if a["name"] == "行业研究小分队")
        r = self.client.get(f"/api/agents/{team['id']}/export", headers=demo_h)
        self.assertEqual(r.status_code, 200)
        self.assertIn("attachment", r.headers.get("content-disposition", ""))
        bundle = r.json()
        self.assertEqual(bundle["format"], "agenthive.bundle")

        user = self.new_user("import")
        h = user["headers"]
        imp = self.client.post("/api/agents/import", json={"bundle": bundle}, headers=h)
        self.assertEqual(imp.status_code, 200, imp.text)
        root = imp.json()
        self.assertEqual(root["status"], "draft")
        self.assertGreaterEqual(len(root["child_ids"]), 3)
        self.assertEqual(len(self.client.get("/api/agents", headers=h).json()["items"]), 1 + len(root["child_ids"]))
        self.assertGreaterEqual(len(self.client.get("/api/knowledge-bases", headers=h).json()["items"]), 1)
        # cloned children keep their own copies of the referenced knowledge base
        child_details = [self.client.get(f"/api/agents/{cid}", headers=h).json() for cid in root["child_ids"]]
        self.assertTrue(any(c["knowledge_ids"] for c in child_details))
        cloned_kb_ids = {k for c in child_details for k in c["knowledge_ids"]}
        demo_kb_ids = {k["id"] for k in self.client.get("/api/knowledge-bases", headers=demo_h).json()["items"]}
        self.assertTrue(cloned_kb_ids.isdisjoint(demo_kb_ids))

        # deleting the imported root cleans up its private child/KB copies
        self.assertEqual(self.client.delete(f"/api/agents/{root['id']}", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/api/agents", headers=h).json()["items"], [])
        self.assertEqual(self.client.get("/api/knowledge-bases", headers=h).json()["items"], [])
        # original seeded agent and KB remain untouched
        self.assertEqual(self.client.get(f"/api/agents/{team['id']}", headers=demo_h).status_code, 200)
        self.assertEqual(self.client.get("/api/public/agents/industry-research-squad").status_code, 200)

        bad = self.client.post("/api/agents/import", json={"bundle": {"format": "nope"}}, headers=h)
        self.assertEqual(bad.status_code, 400)

    def test_duplicate_agent_and_stats(self):
        user = self.new_user("dup")
        h = user["headers"]
        kb = self.client.post("/api/knowledge-bases", json={"name": "复制用知识库"}, headers=h).json()
        self.client.post(
            f"/api/knowledge-bases/{kb['id']}/documents/text",
            json={"name": "说明", "content": "这是一段用于测试复制功能的说明文档，包含足够多的文字以便生成片段。"},
            headers=h,
        )
        a = self.create_agent(h, name="原件", knowledge_ids=[kb["id"]])
        dup = self.client.post(f"/api/agents/{a['id']}/duplicate", headers=h)
        self.assertEqual(dup.status_code, 200, dup.text)
        copy = dup.json()
        self.assertNotEqual(copy["id"], a["id"])
        self.assertTrue(copy["knowledge_ids"])
        self.assertNotEqual(copy["knowledge_ids"], a["knowledge_ids"])
        stats = self.client.get("/api/stats/overview", headers=h).json()
        self.assertEqual(stats["my_agents_count"], 2)
        self.assertEqual(stats["kb_count"], 2)
        self.assertGreaterEqual(stats["mcp_count"], 1)
        # delete copy -> its cloned KB goes away too; original untouched
        self.client.delete(f"/api/agents/{copy['id']}", headers=h)
        self.assertEqual(len(self.client.get("/api/agents", headers=h).json()["items"]), 1)
        self.assertEqual(len(self.client.get("/api/knowledge-bases", headers=h).json()["items"]), 1)
        self.client.delete(f"/api/agents/{a['id']}", headers=h)
        self.client.delete(f"/api/knowledge-bases/{kb['id']}", headers=h)


class CommunityInteractionTests(ApiTestBase):
    def test_like_favorite_and_comments(self):
        user = self.new_user("like")
        h = user["headers"]
        slug = "code-review-buddy"
        before = self.client.get(f"/api/public/agents/{slug}").json()

        r = self.client.post(f"/api/community/agents/{slug}/like", headers=h).json()
        self.assertTrue(r["liked"])
        self.assertEqual(r["likes_count"], before["likes_count"] + 1)
        r2 = self.client.post(f"/api/community/agents/{slug}/favorite", headers=h).json()
        self.assertTrue(r2["favorited"])
        self.assertEqual(r2["favorites_count"], before["favorites_count"] + 1)

        detail = self.client.get(f"/api/public/agents/{slug}", headers=h).json()
        self.assertTrue(detail["liked"])
        self.assertTrue(detail["favorited"])

        # toggle off again
        self.assertFalse(self.client.post(f"/api/community/agents/{slug}/like", headers=h).json()["liked"])
        self.assertFalse(self.client.post(f"/api/community/agents/{slug}/favorite", headers=h).json()["favorited"])

        # comments
        c = self.client.post(f"/api/community/agents/{slug}/comments", json={"content": "自动化测试评论：很棒！"}, headers=h)
        self.assertEqual(c.status_code, 200, c.text)
        cid = c.json()["comment"]["id"]
        self.assertTrue(c.json()["comment"]["can_delete"])
        lst = self.client.get(f"/api/community/agents/{slug}/comments", headers=h).json()
        self.assertTrue(any(x["id"] == cid for x in lst["items"]))
        # another user cannot delete it
        other = self.new_user("other2")
        self.assertEqual(self.client.delete(f"/api/community/comments/{cid}", headers=other["headers"]).status_code, 403)
        # author can delete
        self.assertEqual(self.client.delete(f"/api/community/comments/{cid}", headers=h).status_code, 200)
        empty = self.client.post(f"/api/community/agents/{slug}/comments", json={"content": "   "}, headers=h)
        self.assertEqual(empty.status_code, 400)

    def test_fork_and_cascade_delete(self):
        user = self.new_user("fork")
        h = user["headers"]
        before_agents = self.client.get("/api/agents", headers=h).json()["items"]
        before_kbs = self.client.get("/api/knowledge-bases", headers=h).json()["items"]
        self.assertEqual(before_agents, [])
        self.assertEqual(before_kbs, [])

        r = self.client.post("/api/community/agents/industry-research-squad/fork", headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertGreaterEqual(data["fork_count"], 1)
        root = data["agent"]
        self.assertEqual(root["status"], "draft")
        self.assertEqual(root["forked_from_id"], next(
            a["id"] for a in self.client.get("/api/community/agents").json()["items"]
            if a["slug"] == "industry-research-squad"
        ))
        self.assertGreaterEqual(len(root["child_ids"]), 3)
        self.assertGreaterEqual(len(self.client.get("/api/knowledge-bases", headers=h).json()["items"]), 1)
        self.assertEqual(len(self.client.get("/api/agents", headers=h).json()["items"]), 1 + len(root["child_ids"]))

        # deleting the fork root removes every copied child + KB with it
        self.assertEqual(self.client.delete(f"/api/agents/{root['id']}", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/api/agents", headers=h).json()["items"], [])
        self.assertEqual(self.client.get("/api/knowledge-bases", headers=h).json()["items"], [])
        # source seeded agent still healthy
        self.assertEqual(self.client.get("/api/community/agents/industry-research-squad").status_code, 200)


class KnowledgeTests(ApiTestBase):
    def test_internal_kb_documents_and_search(self):
        h = self.new_user("kb")["headers"]
        r = self.client.post(
            "/api/knowledge-bases",
            json={"name": "差旅制度知识库", "description": "报销与差旅标准", "emoji": "📚"},
            headers=h,
        )
        self.assertEqual(r.status_code, 200, r.text)
        kb = r.json()
        kb_id = kb["id"]
        self.assertEqual(kb["kind"], "internal")

        text = (
            "差旅报销标准：\n"
            "1. 市内交通每天补贴 80 元，凭票据报销。\n"
            "2. 高铁二等座可全额报销，飞机经济舱需提前审批。\n"
            "3. 住宿标准一线城市每晚 600 元，其他城市每晚 450 元。\n"
            "4. 报销需在出差结束后 15 个工作日内在系统提交申请。"
        )
        d1 = self.client.post(
            f"/api/knowledge-bases/{kb_id}/documents/text",
            json={"name": "报销制度", "content": text},
            headers=h,
        )
        self.assertEqual(d1.status_code, 200, d1.text)
        self.assertGreaterEqual(d1.json()["chunk_count"], 1)

        # file upload (Markdown)
        upload = self.client.post(
            f"/api/knowledge-bases/{kb_id}/documents/upload",
            files={"file": ("refund.md", "# 退款政策\n\n- 7 天内无理由退款。\n- 退款将在 3 个工作日内原路退回。\n".encode("utf-8"), "text/markdown")},
            headers=h,
        )
        self.assertEqual(upload.status_code, 200, upload.text)
        upload_id = upload.json()["id"]

        detail = self.client.get(f"/api/knowledge-bases/{kb_id}", headers=h).json()
        self.assertEqual(len(detail["documents"]), 2)
        self.assertGreaterEqual(detail["doc_count"], 2)
        self.assertGreaterEqual(detail["chunk_count"], 2)

        sr = self.client.post(f"/api/knowledge-bases/{kb_id}/search", json={"query": "住宿标准是多少", "top_k": 3}, headers=h)
        self.assertEqual(sr.status_code, 200, sr.text)
        results = sr.json()["results"]
        self.assertTrue(results)
        self.assertIn("600", results[0]["content"])
        self.assertGreater(results[0]["score"], 0)

        # delete document then KB
        self.assertEqual(self.client.delete(f"/api/knowledge-bases/{kb_id}/documents/{upload_id}", headers=h).status_code, 200)
        detail = self.client.get(f"/api/knowledge-bases/{kb_id}", headers=h).json()
        self.assertEqual(len(detail["documents"]), 1)
        self.assertEqual(self.client.delete(f"/api/knowledge-bases/{kb_id}", headers=h).status_code, 200)
        self.assertEqual(self.client.get(f"/api/knowledge-bases/{kb_id}", headers=h).status_code, 404)

    def test_external_kb_masks_api_key_and_blocks_uploads(self):
        h = self.new_user("extkb")["headers"]
        r = self.client.post(
            "/api/knowledge-bases",
            json={
                "name": "RAGFlow 外部知识库",
                "kind": "external",
                "provider": "ragflow",
                "endpoint": "http://127.0.0.1:9380",
                "dataset_id": "ds-demo",
                "api_key": "ragflow-secret-key-123",
            },
            headers=h,
        )
        self.assertEqual(r.status_code, 200, r.text)
        raw = r.text
        self.assertNotIn("ragflow-secret-key-123", raw)
        kb = r.json()
        self.assertEqual(kb["kind"], "external")
        self.assertTrue(kb["has_api_key"])
        up = self.client.post(
            f"/api/knowledge-bases/{kb['id']}/documents/upload",
            files={"file": ("a.txt", b"hello", "text/plain")},
            headers=h,
        )
        self.assertEqual(up.status_code, 400)
        # unknown provider falls back to ragflow; missing endpoint/dataset is rejected
        fallback = self.client.post(
            "/api/knowledge-bases",
            json={
                "name": "未知来源连接",
                "kind": "external",
                "provider": "unknown",
                "endpoint": "http://127.0.0.1:9380",
                "dataset_id": "ds-1",
            },
            headers=h,
        )
        self.assertEqual(fallback.status_code, 200)
        self.assertEqual(fallback.json()["provider"], "ragflow")
        bad = self.client.post(
            "/api/knowledge-bases",
            json={"name": "缺地址", "kind": "external", "provider": "dify", "dataset_id": "ds-1"},
            headers=h,
        )
        self.assertEqual(bad.status_code, 400)
        self.client.delete(f"/api/knowledge-bases/{kb['id']}", headers=h)
        self.client.delete(f"/api/knowledge-bases/{fallback.json()['id']}", headers=h)

    def test_seeded_kbs_present_for_demo(self):
        h = self.demo()
        kbs = self.client.get("/api/knowledge-bases", headers=h).json()["items"]
        self.assertGreaterEqual(len(kbs), 2)
        internal = self.client.get(f"/api/knowledge-bases/{next(k['id'] for k in kbs if k['kind'] == 'internal')}", headers=h)
        self.assertEqual(internal.status_code, 200)


class McpTests(ApiTestBase):
    def test_builtin_server_lists_and_tests(self):
        h = self.new_user("mcp")["headers"]
        servers = self.client.get("/api/mcp-servers", headers=h).json()["items"]
        self.assertEqual(len(servers), 1)
        builtin = servers[0]
        self.assertTrue(builtin["is_builtin"])
        r = self.client.post(f"/api/mcp-servers/{builtin['id']}/test", headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertTrue(data["ok"], data)
        names = {t["name"] for t in data["server"]["tools"]}
        self.assertEqual(names, {"calculator", "current_time", "get_weather", "text_stats"})
        # builtin cannot be deleted
        self.assertEqual(self.client.delete(f"/api/mcp-servers/{builtin['id']}", headers=h).status_code, 403)

    def test_custom_stdio_server_lifecycle_and_secret_masking(self):
        h = self.new_user("mcp2")["headers"]
        r = self.client.post(
            "/api/mcp-servers",
            json={
                "name": "自定义演示服务",
                "description": "测试用 stdio 服务",
                "transport": "stdio",
                "command": sys.executable,
                "args": ["-m", "app.mcp_demo_server"],
                "env": {"DEMO_TOKEN": "very-secret-token"},
            },
            headers=h,
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertNotIn("very-secret-token", r.text)
        server = r.json()
        self.assertEqual(server["env"], {"DEMO_TOKEN": "••••••••"})
        sid = server["id"]

        t = self.client.post(f"/api/mcp-servers/{sid}/test", headers=h)
        self.assertEqual(t.status_code, 200, t.text)
        td = t.json()
        self.assertTrue(td["ok"], td)
        self.assertEqual(td["server"]["tool_count"], 4)
        self.assertEqual(td["server"]["last_status"], "ok")

        # updating with masked env keeps existing secret
        upd = self.client.put(
            f"/api/mcp-servers/{sid}",
            json={
                "name": "自定义演示服务改",
                "description": "改名后重测",
                "transport": "stdio",
                "command": sys.executable,
                "args": ["-m", "app.mcp_demo_server"],
                "env": {"DEMO_TOKEN": "••••••••"},
            },
            headers=h,
        )
        self.assertEqual(upd.status_code, 200, upd.text)
        self.assertEqual(upd.json()["name"], "自定义演示服务改")
        self.assertEqual(upd.json()["env"], {"DEMO_TOKEN": "••••••••"})

        # validation: stdio needs command; http needs URL
        bad = self.client.post("/api/mcp-servers", json={"name": "缺命令", "transport": "stdio"}, headers=h)
        self.assertEqual(bad.status_code, 400)
        bad = self.client.post("/api/mcp-servers", json={"name": "坏地址", "transport": "sse", "url": "ftp://x"}, headers=h)
        self.assertEqual(bad.status_code, 400)
        bad_t = self.client.post("/api/mcp-servers", json={"name": "未知传输", "transport": "grpc"}, headers=h)
        self.assertEqual(bad_t.status_code, 400)

        self.assertEqual(self.client.delete(f"/api/mcp-servers/{sid}", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/api/mcp-servers", headers=h).json()["items"][0]["is_builtin"], True)


class ProviderTests(ApiTestBase):
    def test_provider_crud_and_secret_masking(self):
        h = self.new_user("pv")["headers"]
        listing = self.client.get("/api/providers", headers=h).json()
        self.assertEqual(listing["items"], [])
        self.assertFalse(listing["env"]["configured"])

        r = self.client.post(
            "/api/providers",
            json={
                "name": "测试模型服务",
                "base_url": "https://api.example.com/v1/",
                "api_key": "sk-super-secret-value-123",
                "models": ["demo-model", "demo-model-mini"],
                "note": "自动化测试",
            },
            headers=h,
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertNotIn("sk-super-secret-value-123", r.text)
        pv = r.json()
        self.assertEqual(pv["base_url"], "https://api.example.com/v1")
        self.assertEqual(pv["api_key_masked"], "••••••••")
        self.assertTrue(pv["has_api_key"])
        self.assertEqual(pv["default_model"], "demo-model")
        pid = pv["id"]

        # masked key keeps existing secret; new key replaces it
        upd = self.client.put(
            f"/api/providers/{pid}",
            json={
                "name": "测试模型服务改",
                "base_url": "https://api.example.com/v1",
                "api_key": "••••••••",
                "models": ["demo-model"],
                "default_model": "demo-model",
            },
            headers=h,
        )
        self.assertEqual(upd.status_code, 200, upd.text)
        self.assertEqual(upd.json()["name"], "测试模型服务改")
        self.assertTrue(upd.json()["has_api_key"])

        bad = self.client.post(
            "/api/providers",
            json={"name": "坏地址", "base_url": "not-a-url", "models": []},
            headers=h,
        )
        self.assertEqual(bad.status_code, 400)

        # delete
        self.assertEqual(self.client.delete(f"/api/providers/{pid}", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/api/providers", headers=h).json()["items"], [])


class ChatStreamTests(ApiTestBase):
    def test_private_chat_stream_persists_conversation(self):
        h = self.demo()
        agents = self.client.get("/api/agents", headers=h).json()["items"]
        team = next(a for a in agents if a["name"] == "行业研究小分队")

        status, events = self.stream_chat(
            f"/api/agents/{team['id']}/chat/stream",
            {"message": "帮我分析一下 2026 年新能源汽车出海的机会与风险"},
            headers=h,
        )
        self.assertEqual(status, 200)
        types = [e["type"] for e in events]
        self.assertIn("meta", types)
        self.assertIn("token", types)
        self.assertIn("done", types)
        self.assertIn("delegate_start", types)
        self.assertIn("delegate_end", types)
        self.assertTrue(any(e["type"] == "tool_result" and e.get("kind") == "kb" for e in events))
        done = [e for e in events if e["type"] == "done"][-1]
        self.assertGreater(len(done["content"]), 200)
        self.assertFalse(done.get("error"))
        conv_id = done["conversation_id"]
        self.assertTrue(conv_id)

        # conversation persisted with user + assistant messages
        convs = self.client.get(f"/api/agents/{team['id']}/conversations", headers=h).json()["items"]
        self.assertTrue(any(c["id"] == conv_id for c in convs))
        conv = self.client.get(f"/api/conversations/{conv_id}", headers=h).json()
        self.assertEqual(len(conv["messages"]), 2)
        self.assertEqual(conv["messages"][0]["role"], "user")
        self.assertEqual(conv["messages"][1]["role"], "assistant")

        # follow-up in the same conversation keeps history
        status2, events2 = self.stream_chat(
            f"/api/agents/{team['id']}/chat/stream",
            {"message": "再用一句话总结最关键的风险", "conversation_id": conv_id},
            headers=h,
        )
        self.assertEqual(status2, 200)
        done2 = [e for e in events2 if e["type"] == "done"][-1]
        self.assertEqual(done2["conversation_id"], conv_id)
        conv = self.client.get(f"/api/conversations/{conv_id}", headers=h).json()
        self.assertEqual(len(conv["messages"]), 4)

        # another user cannot read or delete the conversation
        other = self.new_user("peek")
        self.assertEqual(self.client.get(f"/api/conversations/{conv_id}", headers=other["headers"]).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/conversations/{conv_id}", headers=other["headers"]).status_code, 404)

        # owner deletes the conversation
        self.assertEqual(self.client.delete(f"/api/conversations/{conv_id}", headers=h).status_code, 200)
        self.assertEqual(self.client.get(f"/api/conversations/{conv_id}", headers=h).status_code, 404)

    def test_public_chat_with_mcp_tools(self):
        status, events = self.stream_chat(
            "/api/public/agents/mcp-efficiency-butler/chat/stream",
            {"message": "现在几点了？顺便帮我算一下 (128*36+520)/8"},
        )
        self.assertEqual(status, 200)
        types = [e["type"] for e in events]
        self.assertIn("tool_call", types)
        self.assertIn("tool_result", types)
        tool_names = {e.get("tool") for e in events if e["type"] == "tool_call"}
        self.assertIn("calculator", tool_names)
        self.assertIn("current_time", tool_names)
        done = [e for e in events if e["type"] == "done"][-1]
        self.assertGreater(len(done["content"]), 30)
        # (128 * 36 + 520) / 8 = 641
        self.assertIn("641", done["content"])
        self.assertTrue(done.get("visitor_id"))
        self.assertTrue(done.get("conversation_id"))

        # follow-up continues the public conversation via visitor + conversation id
        status2, events2 = self.stream_chat(
            "/api/public/agents/mcp-efficiency-butler/chat/stream",
            {
                "message": "再帮我统计这段文字的字数：今天天气真好，适合出门散步。",
                "conversation_id": done["conversation_id"],
                "visitor_id": done["visitor_id"],
            },
        )
        self.assertEqual(status2, 200)
        done2 = [e for e in events2 if e["type"] == "done"][-1]
        self.assertEqual(done2["conversation_id"], done["conversation_id"])
        self.assertIn("text_stats", {e.get("tool") for e in events2 if e["type"] == "tool_call"})

        # weather demo tool
        status3, events3 = self.stream_chat(
            "/api/public/agents/mcp-efficiency-butler/chat/stream",
            {"message": "上海今天天气怎么样？"},
        )
        self.assertEqual(status3, 200)
        self.assertIn("get_weather", {e.get("tool") for e in events3 if e["type"] == "tool_call"})
        done3 = [e for e in events3 if e["type"] == "done"][-1]
        self.assertIn("上海", done3["content"])

    def test_public_pipeline_agent(self):
        status, events = self.stream_chat(
            "/api/public/agents/postgrad-study-planner/chat/stream",
            {"message": "我是计算机专业大三学生，想考 2027 年研究生，目标地区是杭州或上海，帮我做一份择校和复习规划"},
        )
        self.assertEqual(status, 200)
        types = [e["type"] for e in events]
        self.assertIn("status", types)
        self.assertGreaterEqual(types.count("delegate_start"), 1)
        self.assertGreaterEqual(types.count("delegate_end"), 1)
        done = [e for e in events if e["type"] == "done"][-1]
        self.assertGreater(len(done["content"]), 200)

    def test_chat_validation_errors(self):
        h = self.demo()
        status, _ = self.stream_chat("/api/agents/999999/chat/stream", {"message": "你好"}, headers=h)
        self.assertEqual(status, 404)
        status, _ = self.stream_chat("/api/public/agents/not-exist/chat/stream", {"message": "你好"})
        self.assertEqual(status, 404)
        r = self.client.post("/api/public/agents/mcp-efficiency-butler/chat/stream", json={"message": ""})
        self.assertEqual(r.status_code, 422)


if __name__ == "__main__":
    unittest.main(verbosity=2)
