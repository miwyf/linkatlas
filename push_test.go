package main

import (
	"archive/zip"
	"bytes"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestMiniPCPush(t *testing.T) {
	d := M{"uid": "mini", "ip": "10.1.2.3", "type": "小主机"}
	if pushDevices(M{"maps": A{M{"nodes": A{d}}}})["mini"] != d["ip"] {
		t.Fatal("mini PC should support host reports")
	}
}

func TestPush(t *testing.T) {
	dir := t.TempDir()
	must(os.WriteFile(dir+"/initial", []byte("this-is-test-password"), 0600))
	initDB(dir)
	defer db.Close()
	must(os.WriteFile(dir+"/cert.pem", pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: []byte("fixture")}), 0600))
	d := M{"uid": "pc", "ip": "10.1.2.3", "type": "PC"}
	g := M{"maps": A{M{"nodes": A{d}}}}
	put("graph", g)
	req := httptest.NewRequest("POST", "https://test/api/pair", nil)
	rec := httptest.NewRecorder()
	pairAgent(rec, req, M{"id": "pc", "ip": d["ip"]})
	b := rec.Body.Bytes()
	z, e := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	must(e)
	f, e := z.Open("linkatlas.json")
	must(e)
	raw, e := io.ReadAll(f)
	must(e)
	f.Close()
	secret := str(decode(string(raw))["token"])
	if len(secret) != 43 || strings.Contains(encode(get("push")), secret) {
		t.Fatal("token")
	}
	sample := M{"model": "Windows", "version": "11", "cpu": 12.3, "memory": 47.2, "uptime": 3600, "in": 250, "out": 200, "drives": A{M{"name": "C", "total": 100, "used": 25}}, "secret": "not-allowed"}
	send := func(host, key string, want int) {
		r := httptest.NewRequest("POST", "https://test/report", strings.NewReader(encode(sample)))
		r.Header.Set("X-Atlas", "1")
		r.Header.Set("X-Atlas-Device", "pc")
		r.Header.Set("Authorization", "Bearer "+key)
		r.RemoteAddr = host + ":4242"
		w := httptest.NewRecorder()
		receiveAgent(w, r)
		if w.Code != want {
			t.Fatalf("%d expected %d", w.Code, want)
		}
	}
	send("10.1.2.4", secret, 403)
	send("10.1.2.3", token(), 403)
	sample["cpu"] = 150
	send("10.1.2.3", secret, 400)
	sample["cpu"] = 25
	send("10.1.2.3", secret, http.StatusOK)
	send("10.1.2.3", secret, 429)
	result := encode(pushSnapshot())
	if strings.Contains(result, "not-allowed") || strings.Contains(result, "digest") || !strings.Contains(result, "Windows") {
		t.Fatal("snapshot")
	}
	if len(query("select * from history where id='pc/@host'")) != 1 {
		t.Fatal("history")
	}
	pairAgent(httptest.NewRecorder(), req, M{"id": "pc", "ip": d["ip"], "remove": true})
	send("10.1.2.3", secret, 403)
	pairAgent(httptest.NewRecorder(), req, M{"id": "pc", "ip": d["ip"]})
	d["ip"] = "10.1.2.5"
	prunePush(g)
	if len(pushSnapshot()) != 0 {
		t.Fatal("binding not cleared")
	}
}
