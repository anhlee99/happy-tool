"""Start an isolated, ephemeral PG16 instance. The development database is never a test target."""

import subprocess


def compose(*args):
    subprocess.run(["docker", "compose", "--profile", "test", *args], check=True)


if __name__ == "__main__":
    try:
        compose("up", "-d", "--wait", "pg-test")
        compose(
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "-e",
            "DB_HOST=pg-test",
            "-e",
            "REDIS_HOST=127.0.0.1",
            "api",
            "python",
            "-m",
            "pytest",
            "-p",
            "no:cacheprovider",
            "--tb=short",
            "-q",
            "tests/integration.py",
        )
    finally:
        compose("stop", "pg-test")
