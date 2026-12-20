package main

import (
	"crypto/tls"
	"crypto/x509"
	"os"
	"testing"
)

func TestImageTLS(t *testing.T) {
	d := t.TempDir()
	for _, v := range []string{"", ":18443", "0.0.0.0:18443", "CHANGE_ME:18443"} {
		if ensureTLS(d, v) == nil {
			t.Fatal("accepted invalid bind")
		}
	}
	addr := "127.0.0.1:18443"
	if err := ensureTLS(d, addr); err != nil {
		t.Fatal(err)
	}
	pair, err := tls.LoadX509KeyPair(d+"/cert.pem", d+"/key.pem")
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil || cert.VerifyHostname("127.0.0.1") != nil {
		t.Fatal("invalid SAN")
	}
	if err = ensureTLS(d, addr); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(d + "/cert.pem")
	if err = os.Remove(d + "/key.pem"); err != nil {
		t.Fatal(err)
	}
	if ensureTLS(d, addr) == nil {
		t.Fatal("replaced partial pair")
	}
	after, _ := os.ReadFile(d + "/cert.pem")
	if string(b) != string(after) {
		t.Fatal("changed existing certificate")
	}
}
