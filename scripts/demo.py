"""Repeatable black-box acceptance test, always in a fresh project."""

import argparse
import time

import httpx

from studio.db import fixture

client = httpx.Client(base_url="http://api:8000", timeout=12)


def post(url, body, key=None, expected=None):
    r = client.post(url, json=body, headers={"Idempotency-Key": key} if key else {})
    if expected:
        assert r.status_code == expected, (r.status_code, url)
    r.raise_for_status()
    return r.json()


def wait(url, stage):
    prev = 0
    for _ in range(120):
        r = client.get(url)
        r.raise_for_status()
        w = r.json()
        if w["seq"] != prev:
            print(w["seq"], w["status"], w["waiting_for"] or w["events"][-1]["event_type"])
            prev = w["seq"]
        if w["waiting_for"] == stage or w["status"] == stage:
            return w
        if w["waiting_for"] or w["status"] == "failed":
            raise RuntimeError(w["events"][-4:])
        time.sleep(0.4)
    raise TimeoutError(w["events"][-3:])


def asset(w, kind):
    return next(a for a in w["artifacts"] if a["kind"] == kind)


def demo(key):
    assert client.get("/health/ready").json().get("mode") == "mock", "Demo chỉ chạy ở AI_MODE=mock"
    b = fixture["branches"][key]
    p = post("/v1/projects", dict(title=f"Demo · {key}"))
    create = f"/v1/projects/{p['id']}/workflows"
    data = {"topic": fixture["brief"]["topic"]}
    idem = "noel-demo-" + key
    job = post(create, data, idem, 202)
    assert job == post(create, data, idem, 202)
    assert (
        client.post(create, json={"topic": "Khác"}, headers={"Idempotency-Key": idem}).status_code == 409
    )
    url = job["status_url"]
    print(url)
    w = wait(url, "angle")
    angles = [a for a in w["artifacts"] if a["kind"] == "angle"]
    assert len(angles) == 3
    angle = next(a for a in angles if a["title"] == key)
    body = dict(expected_seq=w["seq"], version_id=angle["latest_id"])
    response = post(url + "/approve-angle", body, "angle", 202)
    assert post(url + "/approve-angle", body, "angle") == response
    w = wait(url, "script")
    script = asset(w, "script")
    review = asset(w, "review")
    assert (
        review["subject_version_id"] == script["latest_id"] and review["payload"]["verdict"] == "revise"
    )
    idx = b["badline"] - 1
    lines = script["payload"]["lines"]
    assert lines[idx]["text"] == b["bad"]
    lines[idx]["text"] = b["scenes"][idx][1]
    new = post(
        f"/v1/artifacts/{script['artifact_id']}/versions",
        dict(parent_no=1, payload={"lines": lines}, change_note=b["comment"]),
        expected=201,
    )
    w = client.get(url).json()
    assert (
        client.post(
            url + "/approve-script",
            json=dict(expected_seq=w["seq"], version_id=script["latest_id"]),
            headers={"Idempotency-Key": "stale"},
        ).status_code
        == 409
    )
    body = dict(expected_seq=w["seq"], version_id=new["id"])
    response = post(url + "/approve-script", body, "script", 202)
    assert response == post(url + "/approve-script", body, "script")
    w = wait(url, "succeeded")
    storyboard = asset(w, "storyboard")
    scenes = storyboard["payload"]["scenes"]
    assert storyboard["subject_version_id"] == new["id"] == asset(w, "script")["approved_id"]
    assert len(scenes) == 5 and sum(s["seconds"] for s in scenes) == 45
    assert len(w["artifacts"]) == 9 and sum(a["latest_no"] for a in w["artifacts"]) == 10
    assert len(w["runs"]) == 8 and all(r["status"] == "succeeded" for r in w["runs"])
    assert (
        len(w["segments"]) == 8
        and len({s["source_id"] for s in w["segments"]}) == 4
        and w["claim_count"] == 8
    )
    assert sum(e["event_type"] == "writers.ready" for e in w["events"]) == 1
    for v, k in [(new["id"], "L"), (storyboard["latest_id"], "V")]:
        refs = client.get(f"/v1/versions/{v}/evidence", params={"block_key": k + str(idx + 1)}).json()
        assert refs and refs[0]["locator"]
    print(
        "OK", key, "· 8 agents, 4 sources, 8 segments, 8 claims, 9 artifacts, 10 versions, 5 scenes, 45s"
    )
    print("http://localhost:8000/studio?workflow=" + w["id"])
    return w


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("angle", nargs="?", default="A", choices="ABC")
    demo(parser.parse_args().angle)
