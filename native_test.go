package main

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"net/http/httptest"
	"testing"
)

func TestRouterCertificate(t *testing.T) {
	s := httptest.NewTLSServer(nil)
	defer s.Close()
	h := sha256.Sum256(s.Certificate().Raw)
	pin := hex.EncodeToString(h[:])
	for _, tc := range []struct {
		host, pin string
		valid     bool
	}{
		{"127.0.0.1", pin, true},
		{"127.0.0.2", pin, false},
		{"127.0.0.1", "", false},
		{"127.0.0.1", hex.EncodeToString(make([]byte, 32)), false},
		{"127.0.0.1", "abcd", false},
	} {
		cfg, err := routerTLS(tc.host, tc.pin)
		if err == nil {
			conn, e := tls.Dial("tcp", s.Listener.Addr().String(), cfg)
			if e == nil {
				conn.Close()
			}
			err = e
		}
		if (err == nil) != tc.valid {
			t.Fatalf("%s: %v", tc.host, err)
		}
	}
}

func TestNativeProbeNoDowngrade(t *testing.T) {
	src := M{"uid": "r", "driver": "ros-api-ssl", "profile": "p", "ip": "10.0.0.1"}
	d := M{"driver": "ping", "probeFrom": "r", "ip": "10.0.0.2"}
	g := M{"maps": A{M{"nodes": A{src, d}}}}
	for _, p := range []M{{"driver": "ros-api", "host": "10.0.0.1"}, {"driver": "ros-api-ssl", "host": "10.0.0.3"}} {
		got := probe(d, g, M{"p": p})
		if got["status"] != "采集失败" || got["probeSource"] != nil {
			t.Fatal(got)
		}
	}
}
