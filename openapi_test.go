package main

import (
	"archive/zip"
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestAPIKeys(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(dir+"/initial", []byte(token()), 0600); err != nil {
		t.Fatal(err)
	}
	initDB(dir)
	oldLive, oldSessions := live, sessions
	sessions = M{"a": M{"name": "admin", "role": "admin", "until": now() + 3600}, "v": M{"role": "viewer", "until": now() + 3600}}
	defer func() { db.Close(); live, sessions = oldLive, oldSessions }()
	admin := func(cookie, op string, x M, code int) string {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/"+op, strings.NewReader(encode(x)))
		req.Header.Set("X-Atlas", "1")
		req.AddCookie(&http.Cookie{Name: "atlas", Value: cookie})
		rec := httptest.NewRecorder()
		api(rec, req)
		if rec.Code != code {
			t.Fatalf("%s got %d want %d", op, rec.Code, code)
		}
		return rec.Body.String()
	}
	for _, op := range []string{"keys", "createKey", "revokeKey"} {
		admin("v", op, M{}, 403)
		admin("", op, M{}, 401)
	}
	admin("a", "createKey", M{"name": " "}, 400)
	admin("a", "createKey", M{"name": "test", "scopes": A{"admin"}}, 400)
	issued := decode(admin("a", "createKey", M{"name": "readonly"}, 200))
	ro := str(issued["key"])
	full := str(decode(admin("a", "createKey", M{"name": "AI", "scopes": A{"network", "notify", "refresh", "edit", "ack", "settings", "wake", "delete"}}, 200))["key"])
	listed := admin("a", "keys", M{}, 200)
	if len(ro) != 46 || strings.Contains(listed, ro) || strings.Contains(listed, "digest") || strings.Contains(listed, full) {
		t.Fatal("unsafe key list")
	}
	db.Close()
	initDB(dir)
	check := func(key, method, path string, x M, code int) M {
		t.Helper()
		r := httptest.NewRequest(method, apiBase+path, strings.NewReader(encode(x)))
		if key != "" {
			r.Header.Set("Authorization", "Bearer "+key)
		}
		rec := httptest.NewRecorder()
		readAPI(rec, r)
		if rec.Code != code || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s got %d want %d", method, strings.Split(path, "?")[0], rec.Code, code)
		}
		if strings.Contains(rec.Body.String(), "PRIVATE-MARKER") {
			t.Fatalf("unsafe field in %s", path)
		}
		return decode(rec.Body.String())
	}
	check("", "GET", "devices?api_key="+ro, nil, 401)
	check("wrong", "GET", "devices", nil, 401)
	check(ro, "POST", "devices", M{}, 405)
	check(ro, "GET", "keys", nil, 404)
	spec := check("", "GET", "openapi.json", nil, 200)
	if len(obj(spec["paths"])) != len(operations) {
		t.Fatal("missing operations")
	}
	for name, o := range operations {
		if o.scope != "" {
			check(ro, o.method, name, M{}, 403)
		}
	}
	post := func(name string, x M, code int) M { t.Helper(); return check(full, "POST", name, x, code) }
	post("createMap", M{"name": "lab", "rev": 1, "dry_run": true}, 200)
	post("createMap", M{"name": "lab", "rev": 1}, 200)
	post("renameMap", M{"name": "test", "map_index": 1, "rev": 2}, 200)
	post("deleteMap", M{"map_index": 1, "rev": 3, "confirm": false}, 400)
	post("deleteMap", M{"map_index": 1, "rev": 3, "confirm": true}, 200)
	a := post("createDevice", M{"map_index": 0, "rev": 4, "name": "a", "ip": "10.0.0.5"}, 200)
	b := post("createDevice", M{"map_index": 0, "rev": 5, "name": "b"}, 200)
	id := str(a["uid"])
	post("updateDevice", M{"uid": id, "rev": 5, "name": "stale"}, 409)
	post("updateDevice", M{"uid": id, "rev": 6, "x": 23}, 422)
	post("updateDevice", M{"uid": id, "rev": 6, "zone": "实验室", "password": "no"}, 400)
	post("updateDevice", M{"uid": id, "rev": 6, "zone": "实验室"}, 200)
	link := post("createLink", M{"from_uid": id, "to_uid": b["uid"], "rev": 7}, 200)
	post("createLink", M{"to_uid": id, "from_uid": b["uid"], "rev": 8}, 422)
	post("updateLink", M{"link_uid": link["link_uid"], "map_index": 0, "speed": "10G", "rev": 8}, 200)
	post("updateSettings", M{"retention": 5, "rev": 9}, 400)
	post("updateSettings", M{"interval": 60, "rev": 9}, 200)
	put("secrets", M{"p": M{"password": "PRIVATE-MARKER", "token": "PRIVATE-MARKER"}})
	live = M{id: M{"status": "在线", "at": now(), "ports": M{"eth1": M{"rx": 42, "error": "PRIVATE-MARKER"}}, "vms": A{M{"vmid": "guest1", "password": "PRIVATE-MARKER"}}}}
	record(id, M{"at": now(), "rx": 9, "status": "在线", "error": "PRIVATE-MARKER"})
	event(id, "test")
	for _, url := range []string{"traffic?map_index=0", "summary", "capabilities", "topology", "devices", "ports?uid=" + id, "vms?uid=" + id, "agents", "network?uid=" + id, "history?uid=" + id, "wanHealth?uid=" + id + "&port=eth1", "daily?map_index=0", "events", "settings", "profiles"} {
		result := check(full, "GET", url, nil, 200)
		if url == "devices" && !strings.Contains(encode(result), "10.0.0.5") {
			t.Fatal("missing address")
		}
	}
	if strings.Contains(encode(check(ro, "GET", "topology", nil, 200)), "10.0.0.5") {
		t.Fatal("leaked address")
	}
	if n(obj(arr(check(ro, "GET", "history?uid="+id, nil, 200)["history"])[0])["rx"]) != 9 {
		t.Fatal("missing sample")
	}
	check(ro, "GET", "ports", nil, 400)
	check(ro, "GET", "history?uid="+id+"&limit=900", nil, 400)
	check(ro, "GET", "history?uid=deleted", nil, 404)
	post("ack", M{"num": 1}, 200)
	post("refresh", M{}, 200)
	post("wake", M{"uid": "unknown"}, 404)
	post("notify", M{}, 502)
	post("deleteLink", M{"map_index": 0, "rev": 10, "link_uid": link["link_uid"], "confirm": true}, 200)
	positions := A{M{"uid": id, "x": b["x"], "y": b["y"]}, M{"uid": b["uid"], "x": a["x"], "y": a["y"]}}
	post("moveDevices", M{"map_index": 0, "rev": 11, "positions": positions[:1]}, 409)
	post("moveDevices", M{"map_index": 0, "rev": 11, "positions": positions, "dry_run": true}, 200)
	post("moveDevices", M{"map_index": 0, "rev": 11, "positions": positions}, 200)
	post("deleteDevice", M{"uid": id, "rev": 12, "confirm": true}, 200)
	admin("a", "revokeKey", M{"id": issued["id"]}, 200)
	check(ro, "GET", "devices", nil, 401)
	check(full, "GET", "devices", nil, 200)
}

func TestSkillBundle(t *testing.T) {
	data, err := skillArchive()
	if err != nil {
		t.Fatal(err)
	}
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"linkatlas/SKILL.md", "linkatlas/scripts/linkatlas.py", "linkatlas/scripts/install.py", "linkatlas/agents/openai.yaml"} {
		f, err := r.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		f.Close()
	}
}
