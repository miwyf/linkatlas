package main

import (
	"crypto/sha256"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
)

//go:embed windows-agent.ps1
var winInstaller []byte

//go:embed install_linux.py
var linuxInstaller []byte

type enrollment struct {
	ip, codeHash, pendingHash, previous, platform, server string
	expires                                               int64
}

// Access under mu. A server restart also invalidates outstanding commands.
var enrollments = map[string]enrollment{}

func installSource(platform string) []byte {
	switch platform {
	case "windows":
		return winInstaller
	case "linux":
		return append(append([]byte{}, linuxInstaller...), []byte("\nAGENT = "+fmt.Sprintf("%q", string(agentSource))+"\ninstall()\n")...)
	}
	return nil
}
func installer(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/install/")
	src := installSource(name)
	if r.Method != "GET" || len(src) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(src)
}
func installCommand(platform, server, ip, code, pin string) string {
	sum := digest(string(installSource(platform)))
	url := "https://" + server + "/install/" + platform
	if platform == "windows" {
		return fmt.Sprintf(`& { $ErrorActionPreference='Stop'; $f=Join-Path $env:TEMP ([guid]::NewGuid().ToString()+'.ps1'); try { curl.exe -q -kfsS --max-time 30 --noproxy '*' --pinnedpubkey 'sha256//%s' --interface '%s' '%s' -o $f; if($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $f).Hash -ne '%s'){throw 'LinkAtlas download failed'}; & $f -Server '%s' -Address '%s' -Pin '%s' -Ticket '%s' } finally { Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue } }`, pin, ip, url, sum, server, ip, pin, code)
	}
	return fmt.Sprintf(`(set -eu; f=$(mktemp); trap 'rm -f "$f"' EXIT; curl -q -kfsS --max-time 30 --noproxy '*' --pinnedpubkey 'sha256//%s' --interface '%s' '%s' -o "$f"; echo '%s  '"$f" | sha256sum -c -; if [ "$(id -u)" -eq 0 ]; then set --; else set -- sudo; fi; printf '%%s\n' '%s' | "$@" /usr/bin/python3 -I "$f" '%s' '%s' '%s')`, pin, ip, url, sum, code, server, ip, pin)
}
func issueCommand(w http.ResponseWriter, r *http.Request, x M) {
	mu.Lock()
	defer mu.Unlock()
	id, platform := str(x["id"]), str(x["platform"])
	if r.URL.Path == "/api/install" && x["cancel"] == true {
		delete(enrollments, id)
		respond(w, true)
		return
	}
	ip := str(pushDevices(get("graph"))[id])
	if len(installSource(platform)) == 0 || ip == "" || ip != x["ip"] || net.ParseIP(ip).To4() == nil || net.ParseIP(ip).String() != ip {
		denied(w, "请核对目标主机", 409)
		return
	}
	server := os.Getenv("LISTEN")
	if server == "" {
		server = r.Host
	}
	host, port, err := net.SplitHostPort(server)
	if err != nil || !local(host) || net.ParseIP(host).To4() == nil || port != fmt.Sprint(int(n(port))) || n(port) < 1 || n(port) > 65535 {
		denied(w, "请使用管理网 IPv4 地址及端口", 400)
		return
	}
	b, _ := os.ReadFile(dataDir + "/cert.pem")
	block, _ := pem.Decode(b)
	if block == nil {
		denied(w, "证书不可用", 500)
		return
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		denied(w, "证书不可用", 500)
		return
	}
	h := sha256.Sum256(cert.RawSubjectPublicKeyInfo)
	pin := base64.StdEncoding.EncodeToString(h[:])
	if r.URL.Path == "/api/uninstall" {
		if !regexp.MustCompile("^[A-Za-z0-9_-]{1,80}$").MatchString(id) {
			denied(w, "设备编号无效", 400)
			return
		}
		respond(w, M{"command": uninstallCommand(platform, server, id, pin)})
		return
	}
	code := token()
	expires := now() + 600
	for k, e := range enrollments {
		if e.expires <= now() {
			delete(enrollments, k)
		}
	}
	enrollments[id] = enrollment{ip: ip, codeHash: digest(code), previous: str(obj(get("push")[id])["digest"]), platform: platform, server: server, expires: expires}
	respond(w, M{"command": installCommand(platform, server, ip, code, pin), "ticket": code, "expires": expires})
}
func claim(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	code := r.Header.Get("X-LinkAtlas-Ticket")
	if r.Method != "POST" || r.Header.Get("Origin") != "" || len(code) != 43 {
		denied(w, "安装码无效", 403)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	hash := digest(code)
	for id, e := range enrollments {
		if e.codeHash != hash || e.ip != ip || e.expires <= now() || e.server != r.Host || e.platform != r.Header.Get("X-LinkAtlas-Platform") {
			continue
		}
		if pushDevices(get("graph"))[id] != ip || str(obj(get("push")[id])["digest"]) != e.previous {
			break
		}
		cert, err := os.ReadFile(dataDir + "/cert.pem")
		if err != nil {
			break
		}
		key := token()
		e.pendingHash = digest(key)
		e.codeHash = ""
		enrollments[id] = e
		respond(w, M{"id": id, "token": key, "ip": ip, "server": e.server, "certificate": string(cert)})
		return
	}
	denied(w, "安装码已使用、已过期或来源不符", 403)
}

func uninstallCommand(platform, server, id, pin string) string {
	if platform == "windows" {
		src, err := files.ReadFile("web/uninstall.ps1")
		must(err)
		return fmt.Sprintf(`& { $ErrorActionPreference='Stop'; $f=Join-Path $env:TEMP ([guid]::NewGuid().ToString()+'.ps1'); try { curl.exe -q -kfsS --max-time 30 --noproxy '*' --pinnedpubkey 'sha256//%s' 'https://%s/uninstall.ps1' -o $f; if($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $f).Hash -ne '%s'){throw 'LinkAtlas download failed'}; & $f -Server '%s' -Device '%s' } finally { Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue } }`, pin, server, digest(string(src)), server, id)
	}
	src, err := files.ReadFile("web/uninstall.py")
	must(err)
	return fmt.Sprintf(`(set -eu; f=$(mktemp); trap 'rm -f "$f"' EXIT; curl -q -kfsS --max-time 30 --noproxy '*' --pinnedpubkey 'sha256//%s' 'https://%s/uninstall.py' -o "$f"; echo '%s  '"$f" | sha256sum -c -; if [ "$(id -u)" -eq 0 ]; then set --; else set -- sudo; fi; "$@" /usr/bin/python3 -I "$f" --server='%s' --device='%s')`, pin, server, digest(string(src)), server, id)
}
