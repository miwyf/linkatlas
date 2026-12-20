"""Remove only the local LinkAtlas systemd agent. Leave server history intact."""
import argparse
import json
import os
from pathlib import Path
import subprocess


def uninstall(root, unit, target, server, check):
    if root.is_symlink() or unit.is_symlink():
        raise SystemExit("Unexpected symbolic link")
    if not root.exists() and not unit.exists():
        print("LinkAtlas agent not installed")
        return
    if not root.is_dir() or root.stat().st_uid != os.geteuid() or root.stat().st_mode & 0o022:
        raise SystemExit("Unsafe installation directory")
    config = root / "linkatlas.json"
    script = root / "agent.py"
    for path in (config, script, unit):
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise SystemExit("Unexpected file type: " + str(path))
    if not config.exists():
        raise SystemExit("Missing device configuration. No changes made.")
    cfg = json.loads(config.read_text())
    if not all(cfg.get(k) for k in ("id", "server", "ip", "token")):
        raise SystemExit("Unknown device configuration")
    if (target and target != cfg["id"]) or (server and server != cfg["server"]):
        raise SystemExit("Device or server mismatch")
    if unit.exists():
        if "ExecStart=/usr/bin/python3 -IBu /opt/linkatlas-agent/agent.py" not in unit.read_text().splitlines():
            raise SystemExit("Unexpected unit. No changes made.")
    print("LinkAtlas:", cfg["ip"], "->", cfg["server"])
    if check:
        return
    if unit.exists():
        subprocess.run(["systemctl", "disable", "--now", unit.name], check=True)
        unit.unlink()
        subprocess.run(["systemctl", "daemon-reload"], check=True)
    script.unlink(missing_ok=True)
    config.unlink()
    if not any(root.iterdir()):
        root.rmdir()
    print("Removed LinkAtlas agent. Server history retained.")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--device")
    p.add_argument("--server")
    p.add_argument("--check", action="store_true")
    opts = p.parse_args()
    if os.geteuid() != 0:
        raise SystemExit("Run as root or with sudo")
    uninstall(Path("/opt/linkatlas-agent"), Path("/etc/systemd/system/linkatlas-agent.service"),
              opts.device, opts.server, opts.check)
