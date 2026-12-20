package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"os"
	"time"
	_ "time/tzdata"
)

// Only provision an empty volume. A partial or unreadable TLS pair needs operator attention.
func ensureTLS(dir, listen string) error {
	host, _, err := net.SplitHostPort(listen)
	if err != nil {
		return err
	}
	ip := net.ParseIP(host)
	if ip == nil || !(ip.IsPrivate() || ip.IsLoopback()) {
		return errors.New("LISTEN must specify a private or loopback address and port")
	}
	certPath, keyPath := dir+"/cert.pem", dir+"/key.pem"
	_, c := os.Stat(certPath)
	_, k := os.Stat(keyPath)
	if c == nil && k == nil {
		return nil
	}
	if !os.IsNotExist(c) || !os.IsNotExist(k) {
		return errors.New("check cert.pem and key.pem in the data volume")
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return err
	}
	now := time.Now()
	cert := &x509.Certificate{SerialNumber: serial, Subject: pkix.Name{CommonName: "LinkAtlas"}, IPAddresses: []net.IP{ip}, NotBefore: now.Add(-5 * time.Minute), NotAfter: now.AddDate(1, 0, 0), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, &key.PublicKey, key)
	if err != nil {
		return err
	}
	raw, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return err
	}
	write := func(path, kind string, data []byte) error {
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			return e
		}
		if e = pem.Encode(f, &pem.Block{Type: kind, Bytes: data}); e != nil {
			f.Close()
			return e
		}
		return f.Close()
	}
	if err = write(keyPath, "PRIVATE KEY", raw); err != nil {
		return err
	}
	return write(certPath, "CERTIFICATE", der)
}
