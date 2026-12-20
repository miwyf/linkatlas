package main

import (
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	ros "github.com/go-routeros/routeros/v3"
)

func nativeROS(driver any) bool { return driver == "ros-api" || driver == "ros-api-ssl" }

func pinText(p M) string {
	return strings.ToLower(strings.ReplaceAll(strings.TrimSpace(str(p["fingerprint"])), ":", ""))
}

// With a pin, trust only this exact leaf and still verify its IP, validity and usage.
func routerTLS(host, pin string) (*tls.Config, error) {
	cfg := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
	if pin == "" {
		return cfg, nil
	}
	if b, err := hex.DecodeString(pin); err != nil || len(b) != sha256.Size {
		return nil, errors.New("证书指纹格式不正确")
	}
	cfg.InsecureSkipVerify = true // replaced by pin + Verify below
	cfg.VerifyConnection = func(cs tls.ConnectionState) error {
		if len(cs.PeerCertificates) == 0 {
			return errors.New("缺少路由器证书")
		}
		leaf := cs.PeerCertificates[0]
		h := sha256.Sum256(leaf.Raw)
		if hex.EncodeToString(h[:]) != pin {
			return errors.New("路由器证书指纹不匹配")
		}
		roots := x509.NewCertPool()
		roots.AddCert(leaf)
		_, err := leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: host})
		return err
	}
	return cfg, nil
}

type routerSession struct {
	sync.Mutex
	socket    net.Conn
	client    *ros.Client
	retryAt   time.Time
	lastError error
	idle      *time.Timer
}

var sessionsROS sync.Map

func (s *routerSession) close() {
	if s.client != nil {
		s.client.Close()
		s.client = nil
		s.socket = nil
	}
}
func (s *routerSession) connect(host, port string, p M) error {
	if time.Now().Before(s.retryAt) {
		return s.lastError
	}
	raw, err := net.DialTimeout("tcp", net.JoinHostPort(host, port), 4*time.Second)
	if err != nil {
		return errors.New("RouterOS API 连接失败，请检查端口和访问来源")
	}
	raw.SetDeadline(time.Now().Add(6 * time.Second))
	var socket net.Conn = raw
	if p["driver"] == "ros-api-ssl" {
		cfg, e := routerTLS(host, pinText(p))
		if e != nil {
			raw.Close()
			return e
		}
		secure := tls.Client(raw, cfg)
		if secure.Handshake() != nil {
			raw.Close()
			return errors.New("API-SSL 握手失败，请检查证书指纹、IP 和有效期")
		}
		socket = secure
	}
	client, err := ros.NewClient(socket)
	if err != nil {
		socket.Close()
		return errors.New("RouterOS API 初始化失败")
	}
	if err = client.Login(str(p["user"]), str(p["password"])); err != nil {
		client.Close()
		return errors.New("RouterOS API 登录失败，请检查账号和 API 权限")
	}
	s.socket = socket
	s.client = client
	return nil
}

// Serialize commands on each socket. Separate proxy probes from interface collection.
func nativeRead(p M, probe bool, path string, args M) ([]M, error) {
	host := str(p["host"])
	if !nativeROS(p["driver"]) || !local(host) || str(p["user"]) == "" || str(p["password"]) == "" {
		return nil, errors.New("请绑定 RouterOS 原生 API 凭据")
	}
	fallback := "8728"
	if p["driver"] == "ros-api-ssl" {
		fallback = "8729"
	}
	port := first(p["port"], fallback)
	if v, err := strconv.Atoi(port); err != nil || v < 1 || v > 65535 {
		return nil, errors.New("无效 API 端口")
	}
	key := sha256.Sum256([]byte(encode([]any{p["id"], host, port, p["driver"], p["user"], p["password"], pinText(p), probe})))
	v, _ := sessionsROS.LoadOrStore(key, &routerSession{})
	s := v.(*routerSession)
	s.Lock()
	defer s.Unlock()
	if s.idle != nil {
		s.idle.Stop()
	}
	var timer *time.Timer
	timer = time.AfterFunc(3*time.Minute, func() {
		s.Lock()
		defer s.Unlock()
		if s.idle == timer {
			s.close()
			sessionsROS.CompareAndDelete(key, s)
		}
	})
	s.idle = timer
	cmd := []string{"/" + path}
	if args == nil {
		cmd[0] += "/print"
	}
	for k, val := range args {
		cmd = append(cmd, "="+k+"="+str(val))
	}
	for attempt := 0; attempt < 2; attempt++ {
		reused := s.client != nil
		if !reused {
			if time.Now().Before(s.retryAt) {
				return nil, s.lastError
			}
			if err := s.connect(host, port, p); err != nil {
				s.retryAt = time.Now().Add(15 * time.Second)
				s.lastError = err
				return nil, err
			}
		}
		s.socket.SetDeadline(time.Now().Add(9 * time.Second))
		r, err := s.client.RunArgs(cmd)
		if err != nil {
			var dev *ros.DeviceError
			if errors.As(err, &dev) && dev.Sentence.Word == "!trap" {
				return nil, errors.New("RouterOS 命令不受支持或权限不足")
			}
			s.close()
			if reused && path != "tool/fetch" {
				continue
			}
			return nil, errors.New("RouterOS API 通信中断")
		}
		rows := make([]M, 0, len(r.Re))
		for _, entry := range r.Re {
			row := M{}
			for k, v := range entry.Map {
				row[k] = v
			}
			rows = append(rows, row)
		}
		return rows, nil
	}
	return nil, errors.New("RouterOS API 重连失败")
}
