package main

import "strings"

// Reconcile only explicitly opted-in devices. Never move credentials to a new host.
func reconcile(g, next M) {
	changes := []string{}
	for _, mm := range arr(g["maps"]) {
		m := obj(mm)
		nodes := arr(m["nodes"])
		es := arr(m["edges"])
		for _, node := range nodes {
			d := obj(node)
			mac := strings.ToLower(str(d["mac"]))
			if d["track"] != true || d["lock"] == true || mac == "" {
				continue
			}
			hosts := map[string]bool{}
			links := []M{}
			for _, peer := range nodes {
				a := obj(peer)
				if a["uid"] == d["uid"] {
					continue
				}
				r := obj(next[str(a["uid"])])
				for _, x := range arr(r["leases"]) {
					l := obj(x)
					ip := first(l["active-address"], l["address"])
					if strings.EqualFold(str(l["mac-address"]), mac) && l["status"] == "bound" && local(ip) {
						hosts[ip] = true
					}
				}
				for _, x := range arr(r["neighbors"]) {
					l := obj(x)
					if strings.EqualFold(str(l["mac-address"]), mac) {
						links = append(links, M{"from": a["id"], "a": strings.Split(str(l["interface"]), ",")[0], "b": str(l["interface-name"])})
					}
				}
			}
			if len(hosts) == 1 && (d["driver"] == "ping" || d["driver"] == "off") && str(d["url"]) == "" && str(d["profile"]) == "" {
				for ip := range hosts {
					if str(d["ip"]) != ip {
						changes = append(changes, str(d["name"])+" · DHCP 地址变更")
						d["ip"] = ip
					}
				}
			}
			if len(links) != 1 {
				continue
			}
			link := links[0]
			var old M
			count := 0
			for _, x := range es {
				l := obj(x)
				if l["to"] == d["id"] && l["aux"] != true {
					count++
					old = l
				}
			}
			if count > 1 || old != nil && old["lock"] == true {
				continue
			}
			if old != nil && old["from"] == link["from"] && old["a"] == link["a"] && old["b"] == link["b"] {
				continue
			}
			if cycle(es, d["id"], link["from"], map[string]bool{}) {
				continue
			}
			if old == nil {
				old = M{"uid": token(), "to": d["id"], "medium": "未知"}
				es = append(es, old)
			}
			if old["from"] != link["from"] {
				old["speed"] = "未知"
				old["medium"] = "未知"
			}
			for k, v := range link {
				old[k] = v
			}
			changes = append(changes, str(d["name"])+" · LLDP 上联变更")
		}
		m["edges"] = es
	}
	if len(changes) == 0 {
		return
	}
	mu.Lock()
	defer mu.Unlock()
	if n(get("graph")["rev"]) != n(g["rev"]) || !valid(g) {
		return
	}
	g["rev"] = n(g["rev"]) + 1
	put("graph", g)
	for _, v := range changes {
		event("discovery", v)
	}
}
func cycle(edges A, from, to any, seen map[string]bool) bool {
	if from == to {
		return true
	}
	if seen[str(from)] {
		return false
	}
	seen[str(from)] = true
	for _, raw := range edges {
		e := obj(raw)
		if e["aux"] != true && e["from"] == from && cycle(edges, e["to"], to, seen) {
			return true
		}
	}
	return false
}
