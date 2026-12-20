package main

import (
	"fmt"
	"net"
	"strings"
	"time"
)

// Compare a single observer only against its own successful, nonempty polls.
func learned(r M) map[string]string {
	result := map[string]string{}
	for _, v := range arr(r["fdb"]) {
		a := obj(v)
		hw, err := net.ParseMAC(str(a["mac-address"]))
		port := str(a["on-interface"])
		if err != nil || len(hw) != 6 || hw[0]&1 != 0 || hw.String() == "00:00:00:00:00:00" || port == "" {
			continue
		}
		key := hw.String()
		if old, ok := result[key]; ok && old != port {
			result[key] = ""
		} else {
			result[key] = port
		}
	}
	return result
}
func learnChanges(state M, seen map[string]string, t float64) []string {
	if len(seen) == 0 {
		return nil
	}
	firstPoll := len(state) == 0
	changes := []string{}
	for mac, port := range seen {
		a := obj(state[mac])
		state[mac] = a
		a["seen"] = t
		delete(a, "miss")
		if port == "" {
			delete(a, "candidate")
			continue
		}
		if a["port"] == port && a["gone"] != true {
			delete(a, "candidate")
			continue
		}
		if !firstPoll && a["candidate"] != port {
			a["candidate"] = port
			continue
		}
		old := str(a["port"])
		if !firstPoll {
			kind := "新增学习"
			if old != "" && old != port {
				kind = "路径移动 " + old + " →"
			} else if a["gone"] == true {
				kind = "重新学习"
			}
			changes = append(changes, kind+" "+port+" · "+mac)
		}
		a["port"] = port
		delete(a, "candidate")
		delete(a, "gone")
	}
	for key, v := range state {
		if _, exists := seen[key]; exists {
			continue
		}
		a := obj(v)
		delete(a, "candidate")
		a["miss"] = n(a["miss"]) + 1
		age := t - n(a["seen"])
		if age > 7*86400 || a["port"] == nil {
			delete(state, key)
			continue
		}
		if n(a["miss"]) >= 3 && age >= 180 && a["gone"] != true {
			changes = append(changes, "学习记录消失 "+str(a["port"])+" · "+key)
			a["gone"] = true
		}
	}
	return changes
}
func observePaths(nodes, next, prev M) {
	all := get("pathCache")
	changed := false
	for id := range all {
		if nodes[id] == nil {
			delete(all, id)
			changed = true
		}
	}
	for id, d := range nodes {
		r := obj(next[id])
		if n(r["at"]) <= n(obj(prev[id])["at"]) || (r["status"] != "在线" && r["status"] != "异常") {
			continue
		}
		seen := learned(r)
		if len(seen) == 0 {
			continue
		}
		state := obj(all[id])
		all[id] = state
		changed = true
		for _, change := range learnChanges(state, seen, n(r["at"])) {
			event(id, str(obj(d)["name"])+" · 终端变化 · "+change)
		}
	}
	if changed {
		put("pathCache", all)
	}
}
func dayReport(g M, index, ago int, t int64) M {
	maps := arr(g["maps"])
	if index < 0 || index >= len(maps) {
		return M{}
	}
	start := (t+28800)/86400*86400 - 28800 - int64(min(89, max(0, ago)))*86400
	end := start + 86400
	rows := A{}
	total, healthy, events := 0., 0., 0.
	for _, x := range arr(obj(maps[index])["nodes"]) {
		d := obj(x)
		id := str(d["uid"])
		if d["driver"] == "off" || d["driver"] == "unmanaged" {
			continue
		}
		a := obj(query("select count(*) as samples,sum(status='在线') as ok,sum(status='离线') as offline,sum(status='异常') as issues,sum(status='采集失败') as failed,round(avg(ms),1) as latency,max(cpu) as cpu from history where id=? and t>=? and t<? and status in ('在线','异常','离线','采集失败')", id, start, end)[0])
		a["name"] = d["name"]
		a["id"] = id
		a["events"] = obj(query("select count(*) as amount from events where t>=? and t<? and (id=? or substr(id,1,length(?)+1)=?||'/')", start, end, id, id, id)[0])["amount"]
		events += n(a["events"])
		total += n(a["samples"])
		healthy += n(a["ok"])
		rows = append(rows, a)
	}
	score := "—"
	if total > 0 {
		score = fmt.Sprintf("%.1f%%", 100*healthy/total)
	}
	return M{"date": time.Unix(start+28800, 0).UTC().Format("2006-01-02"), "rows": rows, "score": score, "events": events, "samples": total}
}

// Coalesce matching notifications without suppressing a later recovery.
func recentAlert(id, msg string, t int64) bool {
	last := query("select msg,t from events where id=? order by rowid desc limit 1", id)
	if len(last) == 0 {
		return false
	}
	a := obj(last[0])
	return str(a["msg"]) == msg && t-int64(n(a["t"])) < 300
}
func stateMessage(name string, r M) string {
	s := first(r["previous"], "首次检测") + " → " + str(r["status"])
	if r["status"] == "在线" {
		s = "恢复 · " + s
	}
	return strings.Join([]string{name, s}, " · ")
}
