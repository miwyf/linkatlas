"""LinkAtlas client. All secrets stay in the environment."""
import argparse
import http.client
import json
import os
import re
import ssl
import sys
from urllib.parse import urlencode, urlsplit


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation")
    parser.add_argument("params", nargs="?", default="{}")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch("[a-zA-Z][a-zA-Z0-9]*", args.operation):
        parser.error("Invalid operation")
    params = json.loads(sys.stdin.buffer.read() if args.params == "-" else args.params)
    if not isinstance(params, dict):
        parser.error("Expected a JSON object")
    base = urlsplit(os.environ.get("LINKATLAS_URL", ""))
    if (base.scheme != "https" or not base.hostname or base.username is not None
            or base.path not in ("", "/") or base.query or base.fragment):
        parser.error("Set LINKATLAS_URL to an HTTPS origin")
    key = os.environ.get("LINKATLAS_API_KEY", "")
    if args.operation != "spec" and not re.fullmatch(r"la_[a-zA-Z0-9_-]{43}", key):
        parser.error("Set LINKATLAS_API_KEY in the runtime environment")
    ctx = ssl.create_default_context(cafile=os.environ.get("LINKATLAS_CA") or None)

    def call(method, op, data):
        path = "/api/v1/" + op
        headers = {"Accept": "application/json"}
        body = None
        if op != "openapi.json":
            headers["Authorization"] = "Bearer " + key
        if method == "GET" and data:
            path += "?" + urlencode(data)
        if method == "POST":
            headers["Content-Type"] = "application/json"
            body = json.dumps(data, allow_nan=False)
        conn = http.client.HTTPSConnection(base.hostname, base.port or 443, context=ctx, timeout=20)
        try:
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            if response.status != 200:
                sys.exit("LinkAtlas HTTP " + str(response.status) + " (" + op + ")")
            return json.load(response)
        finally:
            conn.close()

    if args.operation == "spec":
        result = call("GET", "openapi.json", {})
    else:
        caps = call("GET", "capabilities", {})
        method = caps["operations"].get(args.operation)
        if method not in ("GET", "POST"):
            parser.error("Unknown or unauthorized operation. Check capabilities.")
        if method == "POST" and not args.write:
            parser.error("POST requires --write")
        result = caps if args.operation == "capabilities" else call(method, args.operation, params)
    sys.stdout.buffer.write((json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, http.client.HTTPException) as exc:
        sys.exit("LinkAtlas: " + type(exc).__name__ + ". Check HTTPS, certificate and JSON.")
