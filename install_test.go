package main

import (
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestInstaller(t *testing.T) {
	t.Setenv("LISTEN", "10.1.2.1:18443")
	dir := t.TempDir()
	must(os.WriteFile(dir+"/initial", []byte("example-only-test"), 0600))
	initDB(dir)
	defer db.Close()
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()
	must(os.WriteFile(dir+"/cert.pem", pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw}), 0600))
	defer func() { enrollments = map[string]enrollment{} }()
	const ip = "10.1.2.3"
	d := M{"ip": ip, "uid": "pc", "type": "PC"}
	put("graph", M{"maps": A{M{"nodes": A{d}}}})
	old := token()
	put("push", M{"pc": M{"ip": ip, "digest": digest(old)}})
	request := func(path string) *http.Request {
		return httptest.NewRequest("POST", "https://10.1.2.1:18443/"+path, nil)
	}
	gen := func(platform string) string {
		w := httptest.NewRecorder()
		issueCommand(w, request("api/install"), M{"id": "pc", "ip": ip, "platform": platform})
		cmd := str(decode(w.Body.String())["command"])
		if w.Code != 200 || !strings.Contains(cmd, digest(string(installSource(platform)))) || strings.Contains(cmd, old) || strings.Contains(cmd, "%!") {
			t.Fatal("command")
		}
		code := regexp.MustCompile("'([A-Za-z0-9_-]{43})'").FindStringSubmatch(cmd)
		if len(code) != 2 || decode(w.Body.String())["ticket"] != code[1] {
			t.Fatal("missing code")
		}
		return code[1]
	}
	redeem := func(code, platform, ip string, want int) string {
		r := request("install/claim")
		r.RemoteAddr = ip + ":4567"
		r.Header.Set("X-LinkAtlas-Ticket", code)
		r.Header.Set("X-LinkAtlas-Platform", platform)
		w := httptest.NewRecorder()
		claim(w, r)
		if w.Code != want {
			t.Fatalf("claim %d wanted %d", w.Code, want)
		}
		return str(decode(w.Body.String())["token"])
	}
	a := gen("linux")
	b := gen("windows")
	for _, platform := range []string{"windows", "linux"} {
		w := httptest.NewRecorder()
		issueCommand(w, request("api/uninstall"), M{"id": "pc", "ip": ip, "platform": platform})
		cmd := str(decode(w.Body.String())["command"])
		if w.Code != 200 || !strings.Contains(cmd, "/uninstall.") || !strings.Contains(cmd, "'pc'") || strings.Contains(cmd, old) || strings.Contains(cmd, "%!") || enrollments["pc"].codeHash != digest(b) {
			t.Fatal("uninstall must not change enrollment")
		}
	}
	redeem(a, "linux", ip, 403)
	redeem(b, "windows", "10.1.2.4", 403)
	redeem(b, "linux", ip, 403)
	e := enrollments["pc"]
	e.expires = now()
	enrollments["pc"] = e
	redeem(b, "windows", ip, 403)
	c := gen("linux")
	issueCommand(httptest.NewRecorder(), request("api/install"), M{"id": "pc", "cancel": true})
	redeem(c, "linux", ip, 403)
	code := gen("windows")
	key := redeem(code, "windows", ip, 200)
	redeem(code, "windows", ip, 403)
	send := func(k, body string, want int) {
		r := httptest.NewRequest("POST", "https://10.1.2.1:18443/report", strings.NewReader(body))
		r.RemoteAddr = ip + ":2222"
		r.Header.Set("X-Atlas", "1")
		r.Header.Set("X-Atlas-Device", "pc")
		r.Header.Set("Authorization", "Bearer "+k)
		w := httptest.NewRecorder()
		receiveAgent(w, r)
		if w.Code != want {
			t.Fatalf("report %d wanted %d", w.Code, want)
		}
	}
	sample := `{"model":"Windows","version":"11","cpu":10,"memory":20,"uptime":30,"in":40,"out":50}`
	send(key, "{}", 400)
	send(old, sample, 200)
	send(key, sample, 200)
	send(old, sample, 403)
	if len(enrollments) > 0 || strings.Contains(encode(get("push")), key) {
		t.Fatal("secret retained")
	}
	for _, p := range []string{"linux", "windows"} {
		w := httptest.NewRecorder()
		installer(w, httptest.NewRequest("GET", "/install/"+p, nil))
		if w.Code != 200 || strings.Contains(w.Body.String(), key) || !strings.Contains(w.Body.String(), "install/claim") {
			t.Fatal("installer")
		}
	}
}
