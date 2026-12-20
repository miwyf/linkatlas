package main

import (
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestIkuaiSession(t *testing.T) {
	var loggedOut atomic.Bool
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		m := decode(string(b))
		switch r.URL.Path {
		case "/Action/login":
			if m["username"] != "reader" || m["pass"] == nil || m["passwd"] == nil {
				t.Error("missing login fields")
			}
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "ok"})
			io.WriteString(w, `{"Result":10000}`)
		case "/Action/call":
			if _, err := r.Cookie("session"); err != nil || m["action"] != "show" || m["func_name"] != "homepage" {
				t.Error("invalid read")
			}
			io.WriteString(w, `{"Data":{"sysstat":{"cpu":["13%"],"memory":{"used":"45%"},"cputemp":[52]}}}`)
		case "/Action/logout":
			loggedOut.Store(true)
		}
	}))
	defer s.Close()
	out := M{}
	if !service("ikuai", s.URL, M{}, M{"user": "reader", "password": "example"}, out) || n(out["cpu"]) != 13 || n(out["memory"]) != 45 || !loggedOut.Load() {
		t.Fatal(out)
	}
}
func TestSignalHandling(t *testing.T) {
	old := M{"status": "在线"}
	for _, s := range []string{"异常", "在线"} {
		r := M{"status": s}
		statusCheck(r, old, M{})
		if r["status"] != old["status"] || r["pending"] != s {
			t.Fatal(r)
		}
		next := M{"status": s}
		statusCheck(next, r, M{})
		if next["status"] != s {
			t.Fatal(next)
		}
		old = next
	}
	if len(arr([]M{{"address": "example"}})) != 1 {
		t.Fatal("typed rows discarded")
	}
	mac := stationMAC("6.2.0.0.0.17.34")
	if mac != "02:00:00:00:11:22" || stationMAC("1.2.3") != "" || stations(M{"wifi": M{"1": M{"mac-address": mac, "AP": "hall"}}})[mac] != "hall" {
		t.Fatal(mac)
	}
	if n(obj(storageRows(M{"1": M{"units": 1024, "size": 100, "used": 55}})[0])["使用率 %"]) != 55 {
		t.Fatal("capacity")
	}
}

func TestDelivery(t *testing.T) {
	if delivered("企业微信", []byte(`{"errcode":40001}`)) || delivered("Telegram", []byte(`{"ok":false}`)) || !delivered("企业微信", []byte(`{"errcode":0}`)) || !delivered("Telegram", []byte(`{"ok":true}`)) {
		t.Fatal("provider response")
	}
}

func TestOpticalSamples(t *testing.T) {
	for _, unit := range []string{"", "微瓦", "dBm"} {
		p := M{}
		r := M{"ports": M{"XGE": p}, "optics": M{"1": M{"name": "XGE", "RX raw": 100, "TX raw": -1}, "2": M{"name": "other", "TX raw": 32}}}
		opticalSamples(M{"powerUnit": unit}, r)
		if math.Abs(n(p["rxDbm"])-map[string]float64{"": 1, "微瓦": -10, "dBm": 100}[unit]) > 1e-9 || p["txDbm"] != nil || len(obj(r["ports"])) != 1 {
			t.Fatal(p)
		}
	}
}

func TestCounterWindow(t *testing.T) {
	sample := func(at, bytes int) M {
		return M{"at": at, "ports": M{"a": M{"up": true, "in": bytes, "out": 0}, "b": M{"up": true, "in": 42, "out": 2}}}
	}
	a, b, c := sample(100, 0), sample(130, 0), sample(160, 600)
	if counterWindow(b, a) != 0 || counterWindow(c, b) != 60 {
		t.Fatal(b, c)
	}
	p := obj(obj(c["ports"])["a"])
	rates(p, obj(obj(b["ports"])["a"]), 60)
	if n(p["rx"]) != 80 || n(p["bytesin"]) != 600 {
		t.Fatal(p)
	}
	previous := c
	for _, at := range []int{190, 220, 250} {
		next := sample(at, 600)
		if counterWindow(next, previous) != 0 {
			t.Fatal(next)
		}
		port := obj(obj(next["ports"])["a"])
		if n(port["recentRx"]) != 80 || port["recentTx"] == nil || n(port["recentTx"]) != 0 || port["tx"] != nil || port["rx"] != nil || port["bytesin"] != nil {
			t.Fatal(port)
		}
		previous = next
	}
	idle := sample(280, 600)
	if counterWindow(idle, previous) != 120 || obj(obj(idle["ports"])["a"])["recentRx"] != nil {
		t.Fatal(idle)
	}
	d := sample(190, 600)
	obj(obj(d["ports"])["b"])["up"] = false
	if counterWindow(d, c) != 30 {
		t.Fatal(d)
	}
	if counterWindow(sample(220, 0), b) != 120 {
		t.Fatal("idle limit")
	}
}

func TestReferencePower(t *testing.T) {
	x := M{"name": "XGE2", "RX raw": 431, "TX raw": 471, "rxReference": "-365.32", "txReference": "-326.24"}
	p := M{}
	r := M{"ports": M{"XGE2": p}, "optics": M{"1": x}}
	opticalSamples(M{}, r)
	if p["powerUnit"] != "微瓦" || math.Abs(n(p["rxDbm"])+3.6552) > .001 || math.Abs(n(p["txDbm"])+3.2698) > .001 || p["rxDbm"] != x["rxDbm"] {
		t.Fatal(r)
	}
	opticalSamples(M{"powerUnit": "百分之一 dBm"}, r)
	if n(p["rxDbm"]) != 4.31 {
		t.Fatal(p)
	}
	x["txReference"] = "-2000"
	opticalSamples(M{}, r)
	if p["powerUnit"] == "微瓦" {
		t.Fatal(p)
	}
}
