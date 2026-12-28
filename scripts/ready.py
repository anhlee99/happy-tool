import time
from urllib.request import urlopen

for _ in range(45):
    try:
        with urlopen("http://api:8000/health/ready", timeout=6) as res:
            if res.status == 200:
                print("Content Studio · http://localhost:8000/studio")
                break
    except OSError:
        pass
    time.sleep(2)
else:
    raise SystemExit(
        "Chưa sẵn sàng. Xem docker compose ps -a và docker compose logs --tail 30 n8n api worker."
    )
