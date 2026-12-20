"""LinkAtlas Linux installer. Run only from a device-specific command."""
import sys, os, subprocess, json, tempfile, shutil
from pathlib import Path

def install():
    server, ip, pin = sys.argv[1:]
    if sys.stdin.isatty():
        import getpass
        ticket = getpass.getpass("LinkAtlas installation code: ").strip()
    else:
        ticket = sys.stdin.readline().strip()
    if len(ticket) != 43:
        raise SystemExit("Invalid installation code")
    os.umask(0o077)
    root = Path("/opt/linkatlas-agent")
    unit = Path("/etc/systemd/system/linkatlas-agent.service")
    if os.geteuid() or not Path("/run/systemd/system").is_dir() or not Path("/usr/bin/python3").exists():
        raise SystemExit("Requires root, systemd and /usr/bin/python3")
    if root.is_symlink() or unit.is_symlink() or (root.exists() and (root.stat().st_uid or root.stat().st_mode & 0o022)):
        raise SystemExit("Unsafe installation path")
    if unit.exists() and "/opt/linkatlas-agent/agent.py" not in unit.read_text():
        raise SystemExit("Existing service name conflict")
    if int(subprocess.check_output(["systemctl","--version"]).split()[1]) < 247:
        raise SystemExit("Requires systemd 247+")
    cfg = json.loads(subprocess.check_output(["curl","-q","-kfsS","--max-time","15","--noproxy","*","--interface",ip,
        "--pinnedpubkey","sha256//"+pin,"-X","POST","-H","X-LinkAtlas-Platform: linux","-H","@-","https://"+server+"/install/claim"],
        input=("X-LinkAtlas-Ticket: "+ticket+"\n").encode()))
    if cfg["ip"] != ip or cfg["server"] != server:
        raise SystemExit("Target mismatch")
    config = root/"linkatlas.json"
    if config.exists():
        old = json.loads(config.read_text())
        if old["id"] != cfg["id"] or old["server"] != server:
            raise SystemExit("A different device is installed")
    root.mkdir(exist_ok=True)
    root.chmod(0o755)
    service = """[Unit]
Description=LinkAtlas local resource telemetry
After=network-online.target
Wants=network-online.target
[Service]
DynamicUser=yes
LoadCredential=linkatlas.json:/opt/linkatlas-agent/linkatlas.json
Environment=ATLAS_PROC=1
ExecStart=/usr/bin/python3 -IBu /opt/linkatlas-agent/agent.py
Restart=on-failure
RestartSec=45
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_UNIX
MemoryMax=96M
[Install]
WantedBy=multi-user.target
"""
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        p = Path(tmp)
        (p/"agent.py").write_text(AGENT)
        (p/"agent.py").chmod(0o644)
        (p/"linkatlas.json").write_text(json.dumps(cfg))
        (p/"service").write_text(service)
        subprocess.run(["/usr/bin/python3","-IB",str(p/"agent.py"),"--once"],check=True,
                     env={"ATLAS_PROC":"1","PATH":"/usr/bin:/bin","CREDENTIALS_DIRECTORY":tmp})
        os.replace(p/"linkatlas.json",config)
        os.replace(p/"agent.py",root/"agent.py")
        shutil.copyfile(p/"service",unit)
        unit.chmod(0o644)
    for args in [["daemon-reload"],["enable",unit.name],["restart",unit.name],["is-active",unit.name]]:
        subprocess.run(["systemctl"]+args,check=True)
    print("LinkAtlas: first sample accepted. Automatic startup enabled.")
