"""Isolated release smoke test. Never use against a live installation."""
import http.client
import json
import os
import ssl
import time

ctx = ssl._create_unverified_context()
for attempt in range(20):
    try:
        conn = http.client.HTTPSConnection("127.0.0.1", int(os.getenv("SMOKE_PORT", "18443")), context=ctx, timeout=3)
        conn.connect()
        break
    except OSError:
        if attempt == 19:
            raise
        time.sleep(0.5)

cert = conn.sock.getpeercert(binary_form=True)
conn.request("GET", "/health")
assert json.load(conn.getresponse())["ok"]
headers = {"Content-Type": "application/json", "X-Atlas": "1"}
body = json.dumps({"name": "admin", "password": os.environ["TEST_PASSWORD"]})
conn.request("POST", "/api/login", body, headers)
result = conn.getresponse()
assert result.status == 200 and json.load(result) is True
headers["Cookie"] = result.getheader("Set-Cookie").split(";")[0]
conn.request("POST", "/api/init", "{}", headers)
state = json.load(conn.getresponse())
assert state["session"]["role"] == "admin" and state["graph"]["maps"]
assert state["version"] == os.environ["TEST_VERSION"]
conn.request("POST", "/api/databaseSize", "{}", headers)
sizes = json.load(conn.getresponse())
assert sizes["total"] > 0 and sizes["total"] == sum(sizes["atlas.db" + suffix] for suffix in ("", "-wal", "-shm"))
print("HTTPS, admin login and initial graph OK", state["version"])
