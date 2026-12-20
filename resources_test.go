package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestResources(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sample" || r.URL.Path != "/api/states/sensor.cpu" {
			t.Error("unexpected request")
		}
		fmt.Fprint(w, `{"state":"11.5","entity_id":"sensor.cpu","attributes":{"unit_of_measurement":"%"}}`)
	}))
	defer s.Close()
	p := M{"token": "sample"}
	d := M{"fields": M{"cpu": "sensor.cpu"}}
	out := M{}
	if !haMetrics(s.Client(), s.URL, p, d, out) || n(out["cpu"]) != 11.5 {
		t.Fatal(out)
	}
	if haMetrics(s.Client(), "http://example.invalid", p, d, out) {
		t.Fatal("plain")
	}
	d["fields"] = M{"cpu": "../config"}
	if haMetrics(s.Client(), s.URL, p, d, out) {
		t.Fatal("path")
	}
	src := M{"cpu": 1.0, "memory": 3.0, "in": 0.0, "out": 0.0, "uptime": 1.0, "model": "Linux", "version": "1", "raid": A{M{"name": "md0", "level": "raid1", "degraded": 1.0}}}
	if len(arr(hostMetrics(src)["raid"])) != 1 {
		t.Fatal("raid")
	}
	obj(arr(src["raid"])[0])["degraded"] = -1.0
	if hostMetrics(src) != nil {
		t.Fatal("negative")
	}
}
