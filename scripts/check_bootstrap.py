"""Restart only this project's n8n and verify publication identity."""

import subprocess


def run(*args):
    return subprocess.check_output(["docker", "compose", *args], text=True)


def ids():
    result = run(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "n8n",
        "-d",
        "n8n",
        "-Atc",
        """select id,"versionId","activeVersionId" from workflow_entity where id='StudioRouteFlow1'""",
    )
    assert result.count("StudioRouteFlow1") == 1
    return result


if __name__ == "__main__":
    before = ids()
    for _ in range(2):
        run("restart", "n8n")
        print(run("exec", "-T", "api", "python", "-m", "scripts.ready"))
        assert ids() == before
    print("OK · draft and published IDs unchanged after two restarts")
