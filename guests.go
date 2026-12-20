package main

import (
	"net"
	"regexp"
	"sync"
	"time"
)

var vmKey = regexp.MustCompile("^[A-Za-z0-9_-]{1,100}$")

func validGuests(d M) bool {
	if d["guests"] == nil {
		return true
	}
	a, ok := d["guests"].(A)
	if !ok || len(a) > 1000 {
		return false
	}
	seen := map[string]bool{}
	ids := map[string]bool{}
	for _, raw := range a {
		v := obj(raw)
		id := str(v["key"])
		ip := str(v["ip"])
		if !vmKey.MatchString(id) || seen[id] || ip != "" && (!local(ip) || net.ParseIP(ip).To4() == nil) || str(v["mac"]) != "" && normalMAC(str(v["mac"])) == "" {
			return false
		}
		if uuid := str(v["vmid"]); uuid != "" {
			if !vmKey.MatchString(uuid) || ids[uuid] {
				return false
			}
			ids[uuid] = true
		}
		if v["manual"] == true && str(v["name"]) == "" {
			return false
		}
		seen[id] = true
	}
	return true
}
func vmIPs(nodes A, next M) map[string]string {
	addresses := map[string]string{}
	for _, entry := range nodes {
		r := obj(next[str(obj(entry)["uid"])])
		for _, k := range []string{"arp", "leases"} {
			for _, v := range arr(r[k]) {
				a := obj(v)
				if k == "leases" && a["status"] != "bound" || k == "arp" && !isTrue(a["complete"]) {
					continue
				}
				ip := first(a["active-address"], a["address"])
				key := normalMAC(str(a["mac-address"]))
				if key == "" || !local(ip) || net.ParseIP(ip).To4() == nil {
					continue
				}
				if old, ok := addresses[key]; ok && old != ip {
					addresses[key] = ""
				} else {
					addresses[key] = ip
				}
			}
		}
	}
	return addresses
}
func mergeGuests(d, r M, ips map[string]string) A {
	saved, byMAC := map[string]M{}, map[string]M{}
	count := map[string]int{}
	byID := map[string]string{}
	for _, v := range arr(d["guests"]) {
		g := obj(v)
		saved[str(g["key"])] = g
		if id := str(g["vmid"]); id != "" {
			byID[id] = str(g["key"])
		}
		if mac := normalMAC(str(g["mac"])); mac != "" && g["manual"] == true && str(g["vmid"]) == "" {
			if _, found := byMAC[mac]; found {
				byMAC[mac] = nil
			} else {
				byMAC[mac] = g
			}
		}
	}
	for _, v := range arr(r["vms"]) {
		for _, nic := range arr(obj(v)["nics"]) {
			count[str(obj(nic)["mac"])]++
		}
	}
	list := A{}
	for _, v := range arr(r["vms"]) {
		a := obj(v)
		id := str(a["vmid"])
		if !vmKey.MatchString(id) {
			continue
		}
		key := first(byID[id], "vm-"+id)
		if saved[key] == nil {
			matched := ""
			for _, raw := range arr(a["nics"]) {
				mac := str(obj(raw)["mac"])
				if g := byMAC[mac]; g != nil && count[mac] == 1 {
					if matched != "" && matched != str(g["key"]) {
						matched = ""
						break
					}
					matched = str(g["key"])
				}
			}
			if matched != "" {
				key = matched
			}
		}
		a["key"] = key
		delete(saved, key)
		if a["ip"] == nil && a["powerState"] == "poweredOn" {
			candidates := map[string]bool{}
			for _, raw := range arr(a["nics"]) {
				mac := str(obj(raw)["mac"])
				if addr := ips[mac]; addr != "" && count[mac] == 1 {
					candidates[addr] = true
				}
			}
			if len(candidates) == 1 {
				for ip := range candidates {
					a["ip"] = ip
					a["ipSource"] = "ARP / DHCP"
				}
			}
		}
		list = append(list, a)
	}
	for _, v := range arr(d["guests"]) {
		g := obj(v)
		key := str(g["key"])
		if saved[key] != nil && g["manual"] == true {
			list = append(list, M{"key": key})
		}
	}
	return list
}

func guestStatus(v, config, previous M, probe func(string) (float64, float64)) M {
	result := M{}
	switch v["powerState"] {
	case "poweredOff":
		result["status"] = "已关机"
		return result
	case "suspended":
		result["status"] = "已挂起"
		return result
	case "poweredOn":
		result["status"] = "运行中"
	default:
		result["status"] = "未监测"
	}
	ip := first(config["ip"], v["ip"])
	if config["monitor"] != true || !local(ip) || net.ParseIP(ip).To4() == nil {
		return result
	}
	ms, loss := probe(ip)
	result["ip"] = ip
	result["loss"] = loss
	if loss >= 100 {
		result["status"] = "复核中"
		result["fails"] = 1
		if previous["ip"] == ip && n(previous["fails"]) >= 1 {
			result["status"] = "离线"
			result["fails"] = 2
		}
	} else {
		result["ms"] = ms
		result["status"] = "在线"
		if loss > 0 {
			result["status"] = "异常"
		}
	}
	return result
}

func monitorGuests(g, next, prev M) {
	for _, raw := range arr(g["maps"]) {
		nodes := arr(obj(raw)["nodes"])
		var ips map[string]string
		for _, entry := range nodes {
			d := obj(entry)
			id := str(d["uid"])
			r := obj(next[id])
			old := obj(prev[id])
			if n(r["at"]) == n(old["at"]) || d["driver"] != "esxi-host" && len(arr(d["guests"])) == 0 {
				continue
			}
			if d["driver"] == "esxi-host" && r["vms"] == nil {
				if old["vms"] != nil {
					r["vms"] = old["vms"]
					r["vmStale"] = true
				}
			}
			if ips == nil {
				ips = vmIPs(nodes, next)
			}
			inventory := r
			if r["vmStale"] == true {
				inventory = M{}
			}
			list := mergeGuests(d, inventory, ips)
			configs := map[string]M{}
			for _, raw := range arr(d["guests"]) {
				v := obj(raw)
				configs[str(v["key"])] = v
			}
			checks := M{}
			previous := obj(old["vmChecks"])
			var wg sync.WaitGroup
			var lock sync.Mutex
			pool := make(chan struct{}, 8)
			deadline := time.Now().Add(5 * time.Second)
			start := int(n(old["vmCursor"])) % max(len(list), 1)
			for i := range list {
				index := (i + start) % len(list)
				if time.Now().After(deadline) {
					r["vmCursor"] = index
					break
				}
				raw := list[index]
				v := obj(raw)
				key := str(v["key"])
				config := configs[key]
				if config["monitor"] != true && v["vmid"] == nil {
					continue
				}
				wg.Add(1)
				pool <- struct{}{}
				go func() {
					defer wg.Done()
					defer func() { <-pool }()
					before := obj(previous[key])
					check := guestStatus(v, config, before, ping)
					check["at"] = r["at"]
					lock.Lock()
					checks[key] = check
					lock.Unlock()
				}()
			}
			wg.Wait()
			for _, raw := range list {
				v := obj(raw)
				key := str(v["key"])
				config := configs[key]
				check := obj(checks[key])
				before := obj(previous[key])
				if check["status"] == nil {
					continue
				}
				name := str(d["name"]) + " · " + first(config["name"], v["name"], key)
				if check["status"] == "离线" && before["status"] != "离线" && r["status"] == "在线" {
					warn(id, name+" · 虚拟机 Ping 连续失败")
				}
				if v["vmid"] != nil && old["vms"] != nil && old["vmStale"] != true && old["vmCursor"] == nil && before["status"] == nil {
					event(id, name+" · 新增虚拟机")
				}
				if v["powerState"] != nil {
					check["powerState"] = v["powerState"]
				}
				if before["powerState"] != nil && check["powerState"] != nil && check["powerState"] != before["powerState"] {
					event(id, name+" · 电源状态变更 · "+str(check["status"]))
				}
				if config["monitor"] == true && check["ip"] != nil {
					record(id+"/vm/"+key, check)
				}
			}
			if r["vms"] != nil && r["vmStale"] != true && old["vmStale"] != true {
				for _, raw := range arr(old["vms"]) {
					v := obj(raw)
					found := false
					for _, curr := range arr(r["vms"]) {
						if obj(curr)["vmid"] == v["vmid"] {
							found = true
							break
						}
					}
					if !found {
						event(id, str(d["name"])+" · 清单中不再可见 · "+str(v["name"]))
					}
				}
			}
			r["vmChecks"] = checks
		}
	}
}
