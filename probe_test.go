package main

import "testing"

func TestRouteProbe(t *testing.T) {
	for raw, want := range map[string]string{
		`[{"sent":"3","received":"3","avg-rtt":"1ms59us"}]`:               "在线",
		`[{"sent":"3","received":"1","avg-rtt":"1ms59us"}]`:               "异常",
		`[{"sent":"3","received":"0"}]`:                                   "离线",
		`[{"sent":"1","received":"0"}]`:                                   "采集失败",
		`[{"sent":"3","received":"3","host":"10.0.0.8","avg-rtt":"3ms"}]`: "采集失败",
		`{"error":403}`: "采集失败"} {
		r := M{"status": "采集失败"}
		parseProbe([]byte(raw), M{"ip": "10.0.0.7"}, r)
		if r["status"] != want {
			t.Fatal(r, want)
		}
	}
	if probe(M{"ip": "10.0.0.7", "driver": "ping", "probeFrom": "absent"}, M{}, M{})["status"] != "采集失败" {
		t.Fatal("unexpected fallback")
	}
}
