import httpx


def reconnect():
    with httpx.Client(base_url="http://api:8000", timeout=8) as client:
        wid = next(w["id"] for w in client.get("/v1/workflows").json() if w["status"] == "succeeded")
        url = "/v1/workflows/" + wid
        last = client.get(url).json()["seq"]
        assert last >= 3
        for after in [0, last - 2]:
            with client.stream("GET", url + "/events", headers={"Last-Event-ID": str(after)}) as r:
                r.raise_for_status()
                data = r.iter_lines()
                ids = [
                    int(line[4:])
                    for line in iter(lambda: next(data), ": heartbeat")
                    if line.startswith("id: ")
                ]
                assert ids == list(range(after + 1, last + 1))
        print("OK · SSE reconnect and heartbeat", wid, last)


if __name__ == "__main__":
    reconnect()
