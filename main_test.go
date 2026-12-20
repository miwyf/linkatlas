package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestSystem(t *testing.T) {
	dir := t.TempDir()
	pass := "only-test-admin-584"
	os.WriteFile(dir+"/initial", []byte(pass), 0600)
	initDB(dir)
	defer db.Close()
	var cookie *http.Cookie
	run := func(path string, data M, expected int) string {
		r := httptest.NewRequest("POST", "https://example.org/api/"+path, strings.NewReader(encode(data)))
		w := httptest.NewRecorder()
		r.Header.Set("X-Atlas", "1")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		api(w, r)
		if w.Code != expected {
			t.Fatalf("%s %d %s", path, w.Code, w.Body.String())
		}
		if len(w.Result().Cookies()) != 0 {
			cookie = w.Result().Cookies()[0]
		}
		return w.Body.String()
	}
	run("init", M{}, 401)
	run("login", M{"name": "admin", "password": pass}, 200)
	run("profile", M{"id": "p", "driver": "snmp", "password": "private-test"}, 200)
	if strings.Contains(run("init", M{}, 200), "private-test") {
		t.Fatal("secret in init")
	}
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "password": "", "privacy": "private-aes", "token": "private-token", "port": "161"}, 200)
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "password": "", "privacy": "", "token": "", "port": "1161"}, 200)
	saved := obj(get("secrets")["p"])
	if saved["password"] != "private-test" || saved["privacy"] != "private-aes" || saved["token"] != "private-token" || saved["port"] != "1161" {
		t.Fatal("edit lost credentials")
	}
	if resp := run("init", M{}, 200); strings.Contains(resp, "private-") || !strings.Contains(resp, "1161") {
		t.Fatal("profile redaction")
	}
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "port": "65536"}, 400)
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "host": "10.0.0.1"}, 400)
	run("profile", M{"id": "p", "driver": "snmp"}, 409)
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "password": "updated"}, 200)
	if obj(get("secrets")["p"])["password"] != "updated" {
		t.Fatal("password replacement")
	}
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "version": "3", "privacyProtocol": "AES256"}, 200)
	if res := run("init", M{}, 200); !strings.Contains(res, "AES256") || strings.Contains(res, "private-aes") {
		t.Fatal("privacy protocol metadata")
	}
	run("profile", M{"id": "p", "driver": "snmp", "edit": true, "privacyProtocol": "invalid"}, 400)
	run("profile", M{"id": "empty", "driver": "snmp", "version": "3", "privacyProtocol": "AES256"}, 400)
	var v string
	db.QueryRow("select v from kv where k='secrets'").Scan(&v)
	if strings.Contains(v, "private-test") {
		t.Fatal("plaintext")
	}
	record("abc/wan", M{"at": now(), "status": "在线", "wan": true, "loss": 100, "jitter": 3, "rxDbm": -3.4, "txDbm": 1.2})
	health := arr(decode(run("wanHealth", M{"id": "abc/wan"}, 200))["trend"])
	trend := arr(decode(run("history", M{"id": "abc/wan", "days": 1}, 200))["trend"])
	if len(health) != 1 || n(obj(health[0])["samples"]) != 1 || n(obj(health[0])["passed"]) != 0 || len(trend) != 1 || n(obj(trend[0])["jitter"]) != 3 || n(obj(trend[0])["rxDbm"]) != -3.4 || n(obj(trend[0])["txDbm"]) != 1.2 || str(obj(trend[0])["availability"]) != "0" {
		t.Fatal(health, trend)
	}
	g := get("graph")
	m := obj(arr(g["maps"])[0])
	m["nodes"] = A{M{"id": 1, "uid": "abc", "name": "A", "driver": "off", "ip": "10.1.2.3", "x": 40, "y": 169}}
	run("save", g, 200)
	run("save", g, 409)
	monitor(true)
	if obj(live["abc"])["status"] != "未监测" {
		t.Fatal("incorrect state")
	}
	record("abc", M{"at": now(), "status": "在线", "ms": 1.23, "rx": 50})
	if len(arr(decode(run("history", M{"id": "abc", "days": 7}, 200))["series"])) != 1 {
		t.Fatal("history")
	}
	run("user", M{"id": "audit", "password": "long-test-viewer", "role": "viewer"}, 200)
	run("login", M{"name": "audit", "password": "long-test-viewer"}, 200)
	run("save", g, 403)
	run("backup", M{}, 403)
	run("pair", M{}, 403)
	run("logout", M{}, 200)
	run("init", M{}, 401)
}
func TestRates(t *testing.T) {
	a := M{"in": 120, "out": 10}
	rates(a, M{"in": 20, "out": 800}, 10)
	if n(a["rx"]) != 80 || n(a["tx"]) != 0 {
		t.Fatal(a)
	}
	r := M{"status": "离线"}
	statusCheck(r, M{}, M{})
	if r["status"] != "复核中" {
		t.Fatal(r)
	}
	s := M{"status": "离线"}
	statusCheck(s, r, M{})
	if s["status"] != "离线" {
		t.Fatal(s)
	}
	if local("127.0.0.1") || local("8.8.8.8") || !local("10.20.30.1") {
		t.Fatal("address policy")
	}
}
func TestREST(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body any = A{}
		switch r.URL.Path {
		case "/rest/system/resource":
			body = M{"board-name": "lab", "cpu-load": "15", "total-memory": "100", "free-memory": "40"}
		case "/rest/interface":
			body = A{M{"name": "wan", "running": "true", "type": "pppoe-out", "rx-byte": "1100", "tx-byte": "10"}}
		case "/rest/interface/pppoe-client":
			body = A{M{"name": "wan", "interface": "eth1"}}
		case "/rest/ping":
			body = A{M{"packet-loss": "0", "avg-rtt": "1ms100us"}}
		}
		json.NewEncoder(w).Encode(body)
	}))
	defer server.Close()
	m := M{}
	if !router("ros", server.URL, M{}, M{"selfSigned": true}, m) || m["model"] != "lab" || n(m["in"]) != 1100 {
		t.Fatal(m)
	}
	if n(obj(obj(m["ports"])["wan"])["ms"]) != 1.1 {
		t.Fatal("WAN")
	}

}
