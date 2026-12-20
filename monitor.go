package main

import (
	"crypto/tls"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/smtp"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

func rates(m, prev M, dt float64) {
	if dt <= 0 || prev["in"] == nil || m["in"] == nil {
		return
	}
	for _, pair := range [][2]string{{"in", "rx"}, {"out", "tx"}} {
		v := max(0, n(m[pair[0]])-n(prev[pair[0]]))
		m[pair[1]] = 8 * v / dt
		m["bytes"+pair[0]] = v
	}
}
func record(id string, r M) {
	details := keep(r, "uptime address rate up memory errorsIn errorsOut drops target wan loss probeSource error jitter dnsTest httpsResult siteICMP domain rxDbm txDbm powerUnit counterPending rateSeconds peakMbps diagnosis newErrors")
	for _, key := range []string{"RX raw", "TX raw"} {
		if r[key] != nil {
			details[key] = r[key]
		}
	}
	_, e := db.Exec("insert into history values(?,?,?,?,?,?,?,?,?,?,?,?)", id, r["at"], r["status"], r["ms"], r["loss"], r["rx"], r["tx"], r["cpu"], r["temp"], r["bytesin"], r["bytesout"], encode(details))
	must(e)
}
func warn(id, msg string) {
	if recentAlert(id, msg, now()) {
		return
	}
	event(id, msg)
	go notify(msg)
}
func notify(msg string) bool {
	ok := false
	for _, v := range get("secrets") {
		p := obj(v)
		if p["driver"] != "notify" {
			continue
		}
		kind := str(p["kind"])
		addr := str(p["url"])
		payload := M{"text": msg}
		switch kind {
		case "Telegram":
			addr = "https://api.telegram.org/bot" + str(p["token"]) + "/sendMessage"
			payload["chat_id"] = p["chat"]
		case "企业微信":
			payload = M{"msgtype": "text", "text": M{"content": msg}}
		case "Home Assistant":
			payload = M{"title": "LinkAtlas", "message": msg}
		case "Email":
			host := str(p["host"])
			from := str(p["user"])
			to := str(p["chat"])
			if strings.ContainsAny(from+to, "\r\n") {
				continue
			}
			c, e := net.DialTimeout("tcp", host+":"+first(p["port"], "587"), 5*time.Second)
			if e != nil {
				continue
			}
			c.SetDeadline(time.Now().Add(12 * time.Second))
			s, e := smtp.NewClient(c, host)
			if e != nil {
				c.Close()
				continue
			}
			defer s.Close()
			if s.StartTLS(&tls.Config{ServerName: host}) != nil || s.Auth(smtp.PlainAuth("", from, str(p["password"]), host)) != nil || s.Mail(from) != nil || s.Rcpt(to) != nil {
				continue
			}
			w, e := s.Data()
			if e != nil {
				continue
			}
			fmt.Fprintf(w, "From: %s\r\nTo: %s\r\nSubject: LinkAtlas\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s", from, to, msg)
			if w.Close() == nil {
				ok = true
			}
			continue
		}
		u, e := url.Parse(addr)
		if e != nil || u.Scheme != "https" && !local(u.Hostname()) {
			continue
		}
		auth := M{}
		if kind == "Home Assistant" {
			auth["token"] = p["token"]
		}
		body, status := call(client(M{}), addr, "POST", encode(payload), "application/json", auth)
		if status >= 200 && status < 300 && delivered(kind, body) {
			ok = true
		}
	}
	return ok
}
func delivered(kind string, body []byte) bool {
	switch kind {
	case "企业微信":
		return str(decode(string(body))["errcode"]) == "0"
	case "Telegram":
		return decode(string(body))["ok"] == true
	}
	return true
}
func wake(mac string) bool {
	hw, e := net.ParseMAC(mac)
	if e != nil || len(hw) != 6 {
		return false
	}
	packet := []byte{255, 255, 255, 255, 255, 255}
	for i := 0; i < 16; i++ {
		packet = append(packet, hw...)
	}
	c, e := net.Dial("udp4", "255.255.255.255:9")
	if e != nil {
		return false
	}
	defer c.Close()
	_, e = c.Write(packet)
	return e == nil
}
func backup(w http.ResponseWriter) {
	f, e := os.CreateTemp(dataDir, "snapshot-*.db")
	must(e)
	f.Close()
	defer os.Remove(f.Name())
	_, e = db.Exec("VACUUM INTO ?", f.Name())
	must(e)
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename=linkatlas.db")
	b, e := os.Open(f.Name())
	must(e)
	defer b.Close()
	io.Copy(w, b)
}
func statusCheck(r, old, d M) {
	if r["status"] == "离线" && d["sleep"] == true {
		r["status"] = "休眠"
	}
	if r["status"] == "离线" || r["status"] == "采集失败" {
		r["fails"] = n(old["fails"]) + 1
		if n(r["fails"]) < threshold(d, "failures", 2) {
			r["status"] = "复核中"
		}
	}
	if r["status"] == "在线" || r["status"] == "异常" {
		r["last"] = r["at"]
	} else {
		r["last"] = old["last"]
	}
	if old["status"] != nil && old["status"] != "复核中" {
		r["previous"] = old["status"]
	} else {
		r["previous"] = old["previous"]
	}
	stabilize(r, old, d)
}
func stabilize(r, old, d M) {
	current := r["status"]
	prev := old["status"]
	if current == prev || (current != "异常" && !(current == "在线" && prev == "异常")) || (prev != "在线" && prev != "异常") {
		return
	}
	count := 1.0
	if old["pending"] == current {
		count += n(old["samples"])
	}
	if count < threshold(d, "failures", 2) {
		r["pending"] = current
		r["samples"] = count
		r["status"] = prev
	}
}
func monitor(force bool) {
	g := get("graph")
	secrets := get("secrets")
	interval := max(10, threshold(g, "interval", 30))
	mu.Lock()
	prev := live
	mu.Unlock()
	next := M{}
	nodes := M{}
	var wg sync.WaitGroup
	var lock sync.Mutex
	limit := make(chan bool, 10)
	for _, raw := range arr(g["maps"]) {
		for _, x := range arr(obj(raw)["nodes"]) {
			d := obj(x)
			id := str(d["uid"])
			nodes[id] = d
		}
	}
	for id, x := range nodes {
		d := obj(x)
		old := obj(prev[id])
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() {
				if recover() != nil {
					lock.Lock()
					next[id] = M{"status": "采集失败", "at": now(), "error": "采集或数据库异常"}
					lock.Unlock()
				}
			}()
			limit <- true
			defer func() { <-limit }()
			r := old
			if force || float64(now())-n(old["at"]) >= max(10, threshold(d, "interval", interval)) {
				r = probe(d, g, secrets)
				statusCheck(r, old, d)
				opticalSamples(d, r)
				dt := n(r["at"]) - n(old["at"])
				rates(r, old, dt)
				portDT := dt
				if d["driver"] == "snmp" {
					portDT = counterWindow(r, old)
				}
				for name, v := range obj(r["ports"]) {
					p := obj(v)
					o := obj(obj(old["ports"])[name])
					rates(p, o, portDT)
					if d["driver"] == "snmp" && p["up"] == true && p["in"] != nil && o["in"] != nil {
						if portDT == 0 {
							p["counterPending"] = true
						} else {
							p["rateSeconds"] = portDT
						}
					}
					p["at"] = r["at"]
					if p["wan"] == true {
						if p["ms"] != nil && o["ms"] != nil && dt > 0 && dt <= 2*max(10, threshold(d, "interval", interval)) {
							p["jitter"] = math.Abs(n(p["ms"]) - n(o["ms"]))
						}
						today := dateStamp(now())
						if dateStamp(int64(n(o["at"]))) != today || o["monthIn"] == nil {
							q := query("select coalesce(sum(bytesin),0) as a,coalesce(sum(bytesout),0) as b,coalesce(sum(case when date(t,'unixepoch','+8 hours')=? then bytesin end),0) as c,coalesce(sum(case when date(t,'unixepoch','+8 hours')=? then bytesout end),0) as d from history where id=? and t>=strftime('%s',?,'-8 hours')", today, today, id+"/"+name, today[:7]+"-01")
							if len(q) > 0 {
								row := obj(q[0])
								p["monthIn"] = row["a"]
								p["monthOut"] = row["b"]
								p["dayIn"] = row["c"]
								p["dayOut"] = row["d"]
							}
						} else {
							for _, k := range []string{"monthIn", "monthOut", "dayIn", "dayOut"} {
								p[k] = o[k]
							}
						}
						for _, k := range []string{"day", "month"} {
							p[k+"In"] = n(p[k+"In"]) + n(p["bytesin"])
							p[k+"Out"] = n(p[k+"Out"]) + n(p["bytesout"])
						}
					}
					p["status"] = "在线"
					if !isTrue(p["up"]) {
						p["status"] = "离线"
					} else if n(p["loss"]) > 0 || n(p["ms"]) > threshold(d, "latency", 200) || isTrue(p["sfp-rx-loss"]) || n(p["sfp-temperature"]) > threshold(d, "tempLimit", 80) {
						p["status"] = "异常"
					}
					stabilize(p, o, d)
					if d["driver"] == "snmp" && p["mbps"] != nil {
						portHealth(id+"/"+name, p, o)
						if o["up"] != nil && p["diagnosis"] != o["diagnosis"] {
							if p["diagnosis"] != nil {
								warn(id+"/"+name, str(d["name"])+" · "+name+" "+str(p["diagnosis"]))
							} else if p["up"] == true {
								event(id+"/"+name, str(d["name"])+" · "+name+" 端口提示解除")
							}
						}
					}
					for _, k := range []string{"up", "rate", "address", "status"} {
						if o[k] != nil && p[k] != nil && str(p[k]) != str(o[k]) && k != "status" || k == "status" && p[k] == "异常" && o[k] != "异常" {
							warn(id+"/"+name, fmt.Sprintf("%s · %s %s %v → %v", d["name"], name, map[string]string{"up": "连接", "rate": "协商速率", "address": "地址", "status": "状态"}[k], o[k], p[k]))
						}
					}
					record(id+"/"+name, p)
				}
				if n(first(r["uptimeSeconds"], r["uptime"])) > 0 && n(first(r["uptimeSeconds"], r["uptime"])) < n(first(old["uptimeSeconds"], old["uptime"])) {
					warn(id, str(d["name"])+" · 系统重新启动")
				}
				if r["status"] != "未监测" {
					record(id, r)
				}
			}
			lock.Lock()
			next[id] = r
			lock.Unlock()
		}()
	}
	wg.Wait()
	for _, raw := range arr(g["maps"]) {
		m := obj(raw)
		byID := M{}
		parents := map[string][]string{}
		cut := map[string]bool{}
		for _, x := range arr(m["nodes"]) {
			d := obj(x)
			byID[str(d["id"])] = str(d["uid"])
		}
		for _, e := range arr(m["edges"]) {
			a := obj(e)
			if a["aux"] == true {
				continue
			}
			to := str(byID[str(a["to"])])
			parent := str(byID[str(a["from"])])
			parents[to] = append(parents[to], parent)
			if str(a["a"]) != "" && obj(obj(obj(next[parent])["ports"])[str(a["a"])])["up"] == false {
				cut[parent+"/"+to] = true
			}
		}
		var down func(string, int) bool
		down = func(id string, depth int) bool {
			if depth > len(byID) {
				return false
			}
			if obj(next[id])["status"] == "离线" {
				return true
			}
			if len(parents[id]) == 0 {
				return false
			}
			for _, p := range parents[id] {
				if !cut[p+"/"+id] && !down(p, depth+1) {
					return false
				}
			}
			return true
		}
		for _, uid := range byID {
			id := str(uid)
			r := obj(next[id])
			if n(r["at"]) == n(obj(prev[id])["at"]) || r["status"] == "复核中" || r["status"] == "未监测" || r["previous"] == r["status"] {
				continue
			}
			blocked := len(parents[id]) > 0
			for _, p := range parents[id] {
				if !cut[p+"/"+id] && !down(p, 0) {
					blocked = false
				}
			}
			if r["status"] == "休眠" || r["previous"] == "休眠" && r["status"] == "在线" {
				continue
			}
			if blocked && r["status"] == "离线" {
				event(id, str(obj(nodes[id])["name"])+" · 上游中断，合并下游离线告警")
				continue
			}
			if !blocked && (r["previous"] != nil || r["status"] != "在线") {
				warn(id, stateMessage(first(obj(nodes[id])["name"], id), r))
			}
		}
	}
	for id, x := range next {
		r := obj(x)
		if n(r["at"]) == n(obj(prev[id])["at"]) {
			continue
		}
		observeRoaming(id, r, obj(prev[id]))
		arp := M{}
		conflicts := M{}
		for _, v := range arr(r["arp"]) {
			a := obj(v)
			ip := str(a["address"])
			mac := str(a["mac-address"])
			if isTrue(a["complete"]) && mac != "" {
				if arp[ip] != nil && arp[ip] != mac {
					if conflicts[ip] == nil && obj(obj(prev[id])["conflicts"])[ip] == nil {
						warn(id, "IP 冲突候选 · "+ip)
					}
					conflicts[ip] = true
				}
				arp[ip] = mac
			}
		}
		if len(conflicts) > 0 {
			r["conflicts"] = conflicts
		}
		seen := map[string]bool{}
		old := arr(obj(prev[id])["leases"])
		for _, v := range old {
			seen[str(obj(v)["mac-address"])] = true
		}
		if len(old) > 0 {
			for _, v := range arr(r["leases"]) {
				a := obj(v)
				if !seen[str(a["mac-address"])] && str(a["status"]) == "bound" {
					warn(id, "新增 DHCP 租约 · "+str(a["address"]))
				}
			}
		}
	}
	observePaths(nodes, next, prev)
	monitorGuests(g, next, prev)
	reconcile(g, next)
	mu.Lock()
	live = next
	mu.Unlock()
}
func poll() {
	force := true
	last := int64(0)
	for {
		func() {
			defer func() {
				if recover() != nil {
					fmt.Println("collection interrupted")
				}
			}()
			monitor(force)
		}()
		if now()-last >= 86400 {
			last = now()
			cut := last - int64(max(1, threshold(get("graph"), "retention", 90)))*86400
			db.Exec("delete from history where t<?", cut)
			db.Exec("delete from events where t<?", cut)
		}
		select {
		case <-kick:
			force = true
		case <-time.After(3 * time.Second):
			force = false
		}
	}
}
