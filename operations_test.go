package main

import (
	"os"
	"strings"
	"testing"
)

func TestLearning(t *testing.T) {
	cache := M{}
	a := map[string]string{"a": "1", "b": "2"}
	check := func(at float64, m map[string]string, want string) {
		t.Helper()
		v := learnChanges(cache, m, at)
		if (want == "" && len(v) > 0) || (want != "" && (len(v) != 1 || !strings.Contains(v[0], want))) {
			t.Fatal(at, v)
		}
	}
	check(1, a, "")
	a["a"] = "3"
	check(30, a, "")
	check(60, a, "移动")
	delete(a, "a")
	check(120, a, "")
	check(180, a, "")
	check(300, nil, "")
	check(360, a, "消失")
	check(400, a, "")
	a["a"] = "3"
	check(430, a, "")
	check(460, a, "重新")
	a["c"] = "5"
	check(490, a, "")
	check(520, a, "新增")
}
func TestReport(t *testing.T) {
	dir := t.TempDir()
	must(os.WriteFile(dir+"/initial", []byte("test-password-only"), 0600))
	initDB(dir)
	defer db.Close()
	g := M{"maps": A{M{"nodes": A{M{"uid": "a", "name": "test", "driver": "ping"}}}}}
	for _, s := range []string{"在线", "离线", "复核中"} {
		record("a", M{"status": s, "at": now()})
	}
	event("a/p", "test")
	if !recentAlert("a/p", "test", now()) || recentAlert("a/p", "恢复", now()) {
		t.Fatal("merge")
	}
	r := dayReport(g, 0, 0, now())
	if r["score"] != "50.0%" || n(r["events"]) != 1 || n(r["samples"]) != 2 {
		t.Fatal(r)
	}
	if dayReport(g, 0, 1, now())["score"] != "—" {
		t.Fatal("empty day")
	}
}
