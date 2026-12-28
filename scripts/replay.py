"""Smoke-test the original and latest release without editing a user's prompt."""

import argparse

from scripts.demo import asset, client, post, wait


def replay(wid, changed=False):
    url = "/v1/workflows/" + wid
    w = client.get(url).json()
    assert w["mode"] == "mock" and w["status"] == "succeeded"
    original = next(r for r in w["runs"] if r["agent_key"] == "script_writer")
    src = "/v1/agent-runs/" + original["id"]
    inputs = client.get(src).json()["inputs"]
    for prompt in ["original", "latest"]:
        test = wait(post(src + "/replay", dict(prompt=prompt))["status_url"], "succeeded")
        assert len(test["runs"]) == 1 and not test["artifacts"]
        run = test["runs"][0]
        assert client.get("/v1/agent-runs/" + run["id"]).json()["inputs"] == inputs
        if prompt == "original":
            assert run["release_id"] == original["release_id"]
        elif changed:
            assert run["prompt_version"] > original["prompt_version"]
        print(prompt, run["prompt_version"], run["model_name"], run["elapsed_ms"], "ms")
    current = client.get(url).json()
    assert current["seq"] == w["seq"] and len(current["runs"]) == 8
    assert asset(w, "script")["approved_id"] == asset(current, "script")["approved_id"]
    print("OK · frozen inputs, independent replays, approved version unchanged")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("workflow")
    parser.add_argument("--changed", action="store_true")
    args = parser.parse_args()
    replay(args.workflow, args.changed)
