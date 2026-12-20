"""LinkAtlas host telemetry. A local pairing file selects outbound HTTPS mode."""
import os, json, ssl, time, hmac, platform
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
try:
    import psutil
except ImportError:
    psutil = None


def linux_metrics():
    from pathlib import Path
    def ticks():
        fields = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
        return sum(fields), fields[3] + fields[4]
    total, idle = ticks()
    time.sleep(0.3)
    end, idle_end = ticks()
    mem = {a: int(b.split()[0]) for a, b in
           (line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())}
    rx = tx = 0
    for dev in Path("/sys/class/net").iterdir():
        if not (dev/"device").exists():
            continue
        rx += int((dev/"statistics/rx_bytes").read_text())
        tx += int((dev/"statistics/tx_bytes").read_text())
    drives = []
    seen = set()
    for line in Path("/proc/mounts").read_text().splitlines():
        source, mount, kind = line.split()[:3]
        if mount != "/" and (not source.startswith("/dev/") or kind in ("squashfs","iso9660") or mount.startswith(("/var/lib/docker/", "/run/"))):
            continue
        if source in seen or len(drives)>=64 or len(mount)>240:
            continue
        try:
            st = os.statvfs(mount)
        except OSError:
            continue
        if st.f_blocks:
            drives.append(dict(name=mount,total=st.f_blocks*st.f_frsize,used=(st.f_blocks-st.f_bfree)*st.f_frsize))
            seen.add(source)
    arrays = []
    for md in Path("/sys/block").glob("md*/md"):
        try:
            arrays.append(dict(name=md.parent.name,level=(md/"level").read_text().strip(),
                               degraded=int((md/"degraded").read_text())))
        except (OSError,ValueError):
            continue
    return {"model":"Linux","version":platform.release(),"uptime":int(float(Path("/proc/uptime").read_text().split()[0])),
            "cpu":round(100*max(0,1-(idle_end-idle)/max(1,end-total)),2),
            "memory":round(100*(1-mem["MemAvailable"]/mem["MemTotal"]),2),
            "in":rx,"out":tx,"drives":drives,"raid":arrays,"ports":{}}


def metrics():
    if platform.system() == "Linux" and (not psutil or os.environ.get("ATLAS_PROC") == "1"):
        return linux_metrics()
    net = psutil.net_io_counters()
    ports = {}
    info = psutil.net_if_stats()
    for nic, io in psutil.net_io_counters(pernic=True).items():
        if nic in info:
            ports[nic] = {"name":nic, "up":info[nic].isup, "rate":str(info[nic].speed)+"M", "in":io.bytes_recv, "out":io.bytes_sent}
    drives = []
    for disk in psutil.disk_partitions():
        try:
            u = psutil.disk_usage(disk.mountpoint)
            drives.append({"name":disk.mountpoint, "total":u.total, "used":u.used, "percent":u.percent})
        except OSError:
            continue
    return {"model": platform.system(), "version":platform.release(), "uptime":int(time.time()-psutil.boot_time()), "cpu":psutil.cpu_percent(interval=0.3), "memory":psutil.virtual_memory().percent,"in":net.bytes_recv, "out":net.bytes_sent,"ports":ports,"drives":drives}
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 8
    def do_GET(self):
        if self.path != "/metrics" or self.client_address[0] != allowed or not hmac.compare_digest(self.headers.get("Authorization",""), "Bearer "+token):
            return self.send_error(403)
        b=json.dumps(metrics()).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(b)))
        self.end_headers()
        self.wfile.write(b)
        self.wfile.flush()
        if self.close_connection:
            try:
                self.connection.settimeout(1)
                self.connection.unwrap().close()
            except OSError:
                pass
def push(config, once):
    import http.client
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.load_verify_locations(cadata=config["certificate"])
    headers = {"X-Atlas":"1", "X-Atlas-Device":config["id"],
               "Authorization":"Bearer "+config["token"],"Content-Type":"application/json"}
    while True:
        client = http.client.HTTPSConnection(config["server"],timeout=12,context=ctx,
                                              source_address=(config["ip"],0))
        try:
            data = metrics()
            del data["ports"]
            client.request("POST","/report",json.dumps(data),headers)
            response = client.getresponse()
            response.read(4096)
            if response.status in (401,403):
                raise SystemExit("Pairing rejected or revoked")
            if response.status != 200:
                raise RuntimeError("Upload HTTP %d" % response.status)
            if once:
                print("LinkAtlas report accepted")
                return
        except (OSError, http.client.HTTPException, RuntimeError) as exc:
            if once:
                raise
            print("Agent upload failed:",type(exc).__name__,flush=True)
        finally:
            client.close()
        time.sleep(30)

if __name__=="__main__":
    import sys
    from pathlib import Path
    cfg = Path(os.environ.get("CREDENTIALS_DIRECTORY", Path(__file__).parent)) / "linkatlas.json"
    if cfg.is_file():
        push(json.loads(cfg.read_text(encoding="utf-8")), "--once" in sys.argv)
        sys.exit(0)
    token = os.environ["ATLAS_AGENT_TOKEN"]
    if len(token) < 24:
        raise SystemExit("ATLAS_AGENT_TOKEN must be at least 24 characters")
    allowed = os.environ["ATLAS_COLLECTOR"]
    server=ThreadingHTTPServer((os.environ["ATLAS_AGENT_IP"],int(os.getenv("ATLAS_AGENT_PORT","9123"))),Handler)
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(os.environ["ATLAS_AGENT_CERT"],os.environ["ATLAS_AGENT_KEY"])
    server.socket=ctx.wrap_socket(server.socket, server_side=True)
    server.serve_forever()
