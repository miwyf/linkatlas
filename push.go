package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"net"
	"net/http"
	"os"
	"strings"
)

//go:embed agent.py
var agentSource []byte

func pushDevices(g M) M {
	nodes := M{}
	for _, mm := range arr(g["maps"]) {
		for _, v := range arr(obj(mm)["nodes"]) {
			d := obj(v)
			switch d["type"] {
			case "PC", "小主机", "笔记本", "服务器", "工控机", "NAS", "其他":
				if local(str(d["ip"])) {
					nodes[str(d["uid"])] = d["ip"]
				}
			}
		}
	}
	return nodes
}
func digest(s string) string { sum := sha256.Sum256([]byte(s)); return hex.EncodeToString(sum[:]) }

func prunePush(g M) {
	devices, pairs := pushDevices(g), get("push")
	for id, e := range enrollments {
		if devices[id] != e.ip || e.expires <= now() {
			delete(enrollments, id)
		}
	}
	changed := false
	for id, v := range pairs {
		if devices[id] != obj(v)["ip"] {
			delete(pairs, id)
			changed = true
		}
	}
	if changed {
		put("push", pairs)
	}
}
func pushSnapshot() M {
	result := M{}
	for id, v := range get("push") {
		p := obj(v)
		result[id] = keep(p, "ip sample")
	}
	return result
}

// Called only after the administrator session check. The clear token
// exists only in the returned local bundle, never in the graph or history.
func pairAgent(w http.ResponseWriter, r *http.Request, x M) {
	mu.Lock()
	defer mu.Unlock()
	id := str(x["id"])
	ip := str(pushDevices(get("graph"))[id])
	pairs := get("push")
	if ip == "" || x["ip"] != ip {
		denied(w, "请核对设备和地址", 409)
		return
	}
	if x["remove"] == true {
		delete(enrollments, id)
		delete(pairs, id)
		put("push", pairs)
		event(id, "已解除主机上报配对")
		respond(w, true)
		return
	}
	if pairs[id] != nil && x["replace"] != true {
		denied(w, "已有配对，重新下载前请确认更换", 409)
		return
	}
	cert, err := os.ReadFile(dataDir + "/cert.pem")
	block, _ := pem.Decode(cert)
	if err != nil || block == nil || block.Type != "CERTIFICATE" {
		denied(w, "服务器证书不可用", 500)
		return
	}
	secret := token()
	cfg := M{"id": id, "ip": ip, "token": secret, "server": r.Host, "certificate": string(pem.EncodeToMemory(block))}
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for file, b := range map[string][]byte{"agent.py": agentSource, "linkatlas.json": []byte(encode(cfg))} {
		f, e := z.Create(file)
		must(e)
		_, e = f.Write(b)
		must(e)
	}
	must(z.Close())
	delete(enrollments, id)
	pairs[id] = M{"ip": ip, "digest": digest(secret)}
	put("push", pairs)
	event(id, "已生成主机上报配对包")
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename=LinkAtlas-Agent.zip")
	w.Write(buf.Bytes())
}

func hostMetrics(src M) M {
	m := M{}
	for _, k := range []string{"model", "version"} {
		s, ok := src[k].(string)
		if !ok || len(s) > 96 {
			return nil
		}
		m[k] = s
	}
	for _, k := range []string{"cpu", "memory", "in", "out", "uptime"} {
		v, ok := src[k].(float64)
		if !ok || v < 0 || v > 1e20 || ((k == "cpu" || k == "memory") && v > 100) {
			return nil
		}
		m[k] = v
	}
	drives := A{}
	if len(arr(src["drives"])) > 64 {
		return nil
	}
	for _, v := range arr(src["drives"]) {
		a := obj(v)
		name, ok := a["name"].(string)
		if !ok || len(name) > 256 {
			return nil
		}
		total, ok1 := a["total"].(float64)
		used, ok2 := a["used"].(float64)
		if !ok1 || !ok2 || total <= 0 || total > 1e20 || used < 0 || used > total {
			return nil
		}
		drives = append(drives, M{"name": name, "total": total, "used": used, "percent": 100 * used / total})
	}
	m["drives"] = drives
	if len(arr(src["raid"])) > 32 {
		return nil
	}
	for _, v := range arr(src["raid"]) {
		a := obj(v)
		name, ok := a["name"].(string)
		level, ok2 := a["level"].(string)
		count, ok3 := a["degraded"].(float64)
		if !ok || !ok2 || !ok3 || len(name) > 40 || len(level) > 40 || count < 0 || count > 65535 {
			return nil
		}
		m["raid"] = append(arr(m["raid"]), keep(a, "name level degraded"))
	}
	return m
}

func receiveAgent(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.Header.Get("Origin") != "" || r.Header.Get("X-Atlas") != "1" {
		denied(w, "禁止访问", 403)
		return
	}
	id := r.Header.Get("X-Atlas-Device")
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	auth := r.Header.Get("Authorization")
	if err != nil || !local(ip) || !strings.HasPrefix(auth, "Bearer ") || len(auth) != 50 || len(id) > 80 {
		denied(w, "拒绝上报", 403)
		return
	}
	var sample M
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&sample) != nil {
		denied(w, "无效数据", 400)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	pairs := get("push")
	p := obj(pairs[id])
	e := enrollments[id]
	hash := digest(auth[7:])
	activating := e.ip == ip && e.expires > now() && e.previous == str(p["digest"]) && subtle.ConstantTimeCompare([]byte(e.pendingHash), []byte(hash)) == 1
	if (!activating && (p["ip"] != ip || subtle.ConstantTimeCompare([]byte(str(p["digest"])), []byte(hash)) != 1)) || pushDevices(get("graph"))[id] != ip {
		denied(w, "拒绝上报", 403)
		return
	}
	prev := obj(p["sample"])
	at := now()
	dt := float64(at) - n(prev["at"])
	if !activating && dt < 10 {
		denied(w, "上报过于频繁", 429)
		return
	}
	m := hostMetrics(sample)
	if m == nil {
		denied(w, "指标格式不正确", 400)
		return
	}
	m["at"] = at
	m["status"] = "在线"
	if !activating && dt <= 90 && n(m["uptime"]) >= n(prev["uptime"]) {
		rates(m, prev, dt)
	}
	record(id+"/@host", m)
	if activating {
		p = M{"ip": ip, "digest": hash}
		pairs[id] = p
	}
	p["sample"] = m
	put("push", pairs)
	if activating {
		delete(enrollments, id)
		event(id, "主机安装完成 · "+e.platform+" 首次上报成功")
	}
	respond(w, true)
}
