import time

from fastapi.testclient import TestClient
from helpers import LONG_REQUEST

from studio import api


def wait_until_idle(client, session_id, timeout=10.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = client.get(f"/v1/sessions/{session_id}").json()
        if state["status"] != "running":
            return state
        time.sleep(0.02)
    raise AssertionError("Phiên vẫn đang chạy sau thời gian chờ.")


def test_http_flow_with_mock_provider():
    with TestClient(api.app) as client:
        assert client.get("/health").json() == {"ok": True, "provider": "mock"}
        assert client.get("/").status_code == 200
        styles = client.get("/v1/styles").json()
        voice = next(s for s in styles if s["kind"] == "voice")

        created = client.post(
            "/v1/sessions",
            json={"request": LONG_REQUEST, "topic": "Sức khỏe", "style_ids": [voice["id"]]},
        )
        assert created.status_code == 201
        sid = created.json()["id"]
        state = wait_until_idle(client, sid)
        assert state["waiting_for"] == "angle" and state["styles"][0]["id"] == voice["id"]

        chosen = client.post(f"/v1/sessions/{sid}/actions", json={"type": "choose_angle", "index": 1})
        assert chosen.status_code == 200
        state = wait_until_idle(client, sid)
        assert state["draft"]["version"] == 1 and state["waiting_for"] == "feedback"

        again = client.post(f"/v1/sessions/{sid}/actions", json={"type": "choose_angle", "index": 1})
        assert again.status_code == 409 and again.json()["detail"]

        draft = client.get(f"/v1/sessions/{sid}/drafts/1").json()
        assert draft["content"] == state["draft"]["content"]
        assert client.get(f"/v1/sessions/{sid}/drafts/9").status_code == 404
        assert [s["id"] for s in client.get("/v1/sessions").json()] == [sid]
        assert {c["purpose"] for c in client.get(f"/v1/sessions/{sid}/calls").json()} >= {
            "controller", "research", "writer", "reviewer",
        }

        accepted = client.post(
            f"/v1/sessions/{sid}/actions", json={"type": "accept", "rating": 3, "comment": "Tạm ổn."}
        )
        assert accepted.json()["status"] == "done"
        topics = client.get("/v1/topics").json()
        assert [t["name"] for t in topics] == ["Sức khỏe"]


def test_http_errors():
    with TestClient(api.app) as client:
        assert client.get("/v1/sessions/khong-co").status_code == 404
        assert client.post("/v1/sessions", json={"request": ""}).status_code == 422
        assert client.post("/v1/sessions", json={"request": "x", "la": 1}).status_code == 422
        bad_style = client.post("/v1/sessions", json={"request": LONG_REQUEST, "style_ids": ["khong-co"]})
        assert bad_style.status_code == 422
        unknown = client.post("/v1/sessions/khong-co/actions", json={"type": "bay"})
        assert unknown.status_code == 422
        foreign = client.post(
            "/v1/sessions", json={"request": LONG_REQUEST}, headers={"Origin": "http://evil.example"}
        )
        assert foreign.status_code == 403
        assert client.get("/health", headers={"Host": "evil.example"}).status_code == 400


def test_style_and_lesson_endpoints():
    with TestClient(api.app) as client:
        made = client.post("/v1/styles", json={"name": "Ngắn gọn", "kind": "voice", "body": "Câu dưới 15 chữ."})
        assert made.status_code == 201 and made.json()["version"] == 1
        style_id = made.json()["id"]
        assert client.get(f"/v1/styles/{style_id}").json()["body"] == "Câu dưới 15 chữ."
        assert client.delete(f"/v1/styles/{style_id}").status_code == 204
        assert all(s["id"] != style_id for s in client.get("/v1/styles?kind=voice").json())
        assert client.get("/v1/styles?kind=sai").status_code == 422

        sid = client.post("/v1/sessions", json={"request": LONG_REQUEST, "topic": "Nấu ăn"}).json()["id"]
        wait_until_idle(client, sid)
        topic_id = client.get("/v1/topics").json()[0]["id"]
        added = client.post(f"/v1/topics/{topic_id}/lessons", json={"content": "Ghi rõ định lượng."})
        assert added.status_code == 201
        lesson = added.json()["lessons"][0]
        assert (lesson["source"], lesson["content"]) == ("user", "Ghi rõ định lượng.")
        assert client.delete(f"/v1/lessons/{lesson['id']}").status_code == 204
        assert client.delete(f"/v1/lessons/{lesson['id']}").status_code == 404
        assert client.get(f"/v1/topics/{topic_id}").json()["lessons"] == []


def test_script_styles_and_stale_edit():
    with TestClient(api.app) as client:
        styles = client.get("/v1/styles").json()
        names = ["Truyện kể minh họa", "Manh mối và lời giải", "Người kể bí ẩn",
                 "Minh họa nhất quán", "Tăng dần căng thẳng"]
        ids = [s["id"] for s in styles if s["name"] in names]
        assert len(ids) == 5
        payload = {"request": LONG_REQUEST, "style_ids": ids, "materials": "Chiếc khóa màu đỏ"}
        sid = client.post("/v1/sessions", json=payload).json()["id"]
        url = f"/v1/sessions/{sid}"
        wait_until_idle(client, sid)
        client.post(url + "/actions", json={"type": "choose_angle", "index": 1})
        state = wait_until_idle(client, sid)
        draft = state["draft"]
        assert draft["content"].count("### Cảnh") == 2
        calls = client.get(url + "/calls").json()
        for purpose in ("writer", "reviewer"):
            messages = next(c["messages"] for c in calls if c["purpose"] == purpose)
            assert all(name in messages[0]["content"] for name in names)
            assert "Quy ước riêng cho kịch bản" in messages[0]["content"]
            assert payload["materials"] in messages[-1]["content"]
        edit = {"type": "edit_draft", "content": draft["content"] + "!", "base_version": 1}
        result = client.post(url + "/actions", json=edit).json()
        assert result["draft"]["version"] == 2
        assert client.post(url + "/actions", json=edit).status_code == 409
        assert client.get(url + "/drafts/1").json() == draft
