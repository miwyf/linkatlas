package main

import (
	"strings"
	"testing"
)

func TestPortHealth(t *testing.T) {
	o := M{"up": true, "peakMbps": 1000, "errorsIn": 3, "windowStart": 100, "flips": 4}
	p := M{"at": 111, "mbps": 100, "up": true, "errorsIn": 5}
	portHealth("", p, o)
	for _, s := range []string{"1000M → 100M", "通断", "错误"} {
		if !strings.Contains(str(p["diagnosis"]), s) {
			t.Fatal(p)
		}
	}
	r := M{"at": 800, "mbps": 1000, "up": true, "errorsIn": 0}
	portHealth("", r, p)
	if r["diagnosis"] != nil || n(r["peakMbps"]) != 1000 {
		t.Fatal(r)
	}
}
