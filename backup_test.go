package main

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestBackupAndDiscovery(t *testing.T) {
	dir := t.TempDir()
	must(os.WriteFile(dir+"/initial", []byte("private-test-pass"), 0600))
	initDB(dir)
	put("secrets", M{"lab": M{"password": "secret-placeholder"}})
	g := get("graph")
	m := obj(arr(g["maps"])[0])
	m["nodes"] = A{M{"id": 0, "uid": "router", "name": "switch", "x": 40, "y": 169}, M{"id": 1, "uid": "terminal", "name": "sample", "x": 40, "y": 299, "ip": "10.0.0.1", "driver": "ping", "track": true, "mac": "00:01:02:03:04:05"}}
	r := M{"router": M{"leases": A{M{"mac-address": "00:01:02:03:04:05", "status": "bound", "address": "10.0.0.2"}}, "neighbors": A{M{"mac-address": "00:01:02:03:04:05", "interface": "sfp1"}}}}
	reconcile(g, r)
	if len(arr(m["edges"])) != 1 || obj(arr(m["nodes"])[1])["ip"] != "10.0.0.2" {
		t.Fatal("discovery")
	}
	obj(arr(m["nodes"])[1])["lock"] = true
	obj(arr(obj(r["router"])["leases"])[0])["address"] = "10.0.0.3"
	reconcile(g, r)
	if obj(arr(m["nodes"])[1])["ip"] != "10.0.0.2" {
		t.Fatal("position lock")
	}
	w := httptest.NewRecorder()
	backup(w)
	if !strings.HasPrefix(w.Body.String(), "SQLite format 3") || strings.Contains(w.Body.String(), "secret-placeholder") {
		t.Fatal("backup")
	}
	db.Close()
	other := t.TempDir()
	key, e := os.ReadFile(dir + "/key")
	must(e)
	must(os.WriteFile(other+"/key", key, 0600))
	must(os.WriteFile(other+"/atlas.db", w.Body.Bytes(), 0600))
	initDB(other)
	defer db.Close()
	if obj(get("secrets")["lab"])["password"] != "secret-placeholder" || n(get("graph")["rev"]) != 2 {
		t.Fatal("restored state")
	}
}
