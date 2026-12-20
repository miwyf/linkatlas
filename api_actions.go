package main

import (
	"fmt"
	"math"
	"slices"
	"strings"
)

func (key accessKey) action(op string, x M) (M, int) {
	actor := fmt.Sprintf("API #%d · %s", key.id, op)
	switch op {
	case "refresh":
		refresh()
	case "ack":
		res, err := db.Exec("UPDATE events SET ack=1 WHERE rowid=?", int64(n(x["num"])))
		if err != nil {
			return apiProblem(503, "Storage unavailable")
		}
		if count, _ := res.RowsAffected(); count == 0 {
			return apiProblem(404, "Unknown event")
		}
	case "notify":
		if !notify("LinkAtlas 通知测试") {
			return apiProblem(502, "Notification unavailable")
		}
	case "wake":
		_, d := findNode(get("graph"), str(x["uid"]))
		if d == nil {
			return apiProblem(404, "Unknown device")
		}
		if !wake(str(d["mac"])) {
			return apiProblem(422, "Check configured MAC and broadcast availability")
		}
	default:
		mu.Lock()
		defer mu.Unlock()
		g := get("graph")
		if n(g["rev"]) != n(x["rev"]) {
			return apiProblem(409, "Revision changed; read topology again")
		}
		dry := x["dry_run"] == true
		destructive := strings.HasPrefix(op, "delete") || op == "updateSettings" && x["retention"] != nil && n(x["retention"]) < n(g["retention"])
		if destructive && !dry && x["confirm"] != true {
			return apiProblem(400, "Explicit confirmation required")
		}
		if (x["ip"] != nil || x["driver"] == "ping") && !key.has("network") {
			return apiProblem(403, "Missing scope: network")
		}
		changes, code := editGraph(g, op, x)
		if code != 200 {
			return changes, code
		}
		if !valid(g) {
			return apiProblem(422, "Invalid topology, address or grid coordinates")
		}
		if len(encode(g)) > 7<<20 {
			return apiProblem(413, "Topology too large")
		}
		changes["dry_run"] = dry
		changes["rev"] = g["rev"]
		if dry {
			return changes, 200
		}
		g["rev"] = n(g["rev"]) + 1
		put("graph", g)
		prunePush(g)
		event("system", actor+fmt.Sprintf(" · rev %.0f", n(g["rev"])))
		refresh()
		changes["rev"] = g["rev"]
		return changes, 200
	}
	event("system", actor)
	return M{"ok": true}, 200
}

func freePosition(nodes A, d M) bool {
	for _, entry := range nodes {
		p := obj(entry)
		if p["uid"] != d["uid"] && math.Abs(n(p["x"])-n(d["x"])) < 230 && math.Abs(n(p["y"])-n(d["y"])) < 100 {
			return false
		}
	}
	return true
}

func editGraph(g M, op string, x M) (M, int) {
	changes := M{}
	maps := arr(g["maps"])
	index := int(n(x["map_index"]))
	var graph, d M
	if x["map_index"] != nil {
		if index >= len(maps) {
			return apiProblem(404, "Unknown map")
		}
		graph = obj(maps[index])
	}
	if x["uid"] != nil {
		graph, d = findNode(g, str(x["uid"]))
		if d == nil {
			return apiProblem(404, "Unknown device")
		}
		changes["uid"] = d["uid"]
	}
	nodes, edges := arr(graph["nodes"]), arr(graph["edges"])
	apply := func(dst M, fields string) bool {
		patch := keep(x, fields)
		for k, v := range patch {
			dst[k] = v
		}
		changes["fields"] = patch
		return len(patch) > 0
	}
	if name, ok := x["name"].(string); ok && strings.TrimSpace(name) == "" {
		return apiProblem(400, "Empty name")
	}
	switch op {
	case "updateSettings":
		if !apply(g, "interval retention labels") {
			return apiProblem(400, "No settings specified")
		}
	case "moveDevices":
		byID := map[string]M{}
		for _, v := range nodes {
			node := obj(v)
			byID[str(node["uid"])] = node
		}
		moved := A{}
		for _, raw := range arr(x["positions"]) {
			pos := obj(raw)
			uid := str(pos["uid"])
			node := byID[uid]
			if node == nil || node["lock"] == true {
				return apiProblem(422, "Unknown, locked or duplicate device")
			}
			delete(byID, uid)
			node["x"], node["y"] = pos["x"], pos["y"]
			moved = append(moved, node)
		}
		for _, node := range moved {
			if !freePosition(nodes, obj(node)) {
				return apiProblem(409, "Position occupied")
			}
		}
		changes["positions"] = x["positions"]
	case "createMap":
		changes["map_index"] = len(maps)
		g["maps"] = append(maps, M{"name": x["name"], "nodes": A{}, "edges": A{}})
	case "renameMap":
		graph["name"] = x["name"]
	case "deleteMap":
		if len(maps) <= 1 || len(nodes) > 0 {
			return apiProblem(409, "Only empty non-final maps can be deleted")
		}
		g["maps"] = slices.Delete(maps, index, index+1)
	case "createDevice", "updateDevice":
		if op == "createDevice" {
			if x["driver"] == "ping" && x["ip"] == nil {
				return apiProblem(400, "Ping requires a private IP")
			}
			id := 0.
			for _, entry := range nodes {
				id = max(id, n(obj(entry)["id"])+1)
			}
			d = M{"id": id, "uid": token(), "type": "其他", "driver": "off"}
			graph["nodes"] = append(nodes, d)
			if x["x"] == nil && x["y"] == nil {
				for i := 0; i <= len(nodes)*9; i++ {
					d["x"], d["y"] = 40+260*(i%5), 159+120*(i/5)
					if freePosition(nodes, d) {
						break
					}
				}
			} else if x["x"] == nil || x["y"] == nil {
				return apiProblem(400, "Supply x and y together")
			}
			apply(d, deviceFields+" ip driver")
		} else {
			if d["lock"] == true && (x["x"] != nil || x["y"] != nil) {
				return apiProblem(409, "Unlock device before moving")
			}
			if !apply(d, deviceFields) {
				return apiProblem(400, "No device fields specified")
			}
		}
		if (op == "createDevice" || x["x"] != nil || x["y"] != nil) && !freePosition(nodes, d) {
			return apiProblem(409, "Position occupied")
		}
		changes["uid"], changes["id"], changes["x"], changes["y"] = d["uid"], d["id"], d["x"], d["y"]
	case "deleteDevice":
		graph["nodes"] = slices.DeleteFunc(nodes, func(v any) bool { return obj(v)["uid"] == d["uid"] })
		graph["edges"] = slices.DeleteFunc(edges, func(v any) bool { return obj(v)["from"] == d["id"] || obj(v)["to"] == d["id"] })
		changes["removed_links"] = len(edges) - len(arr(graph["edges"]))
	case "createLink", "updateLink", "deleteLink":
		var edge M
		if op == "createLink" {
			parent, a := findNode(g, str(x["from_uid"]))
			_, b := findNode(g, str(x["to_uid"]))
			if a == nil || b == nil {
				return apiProblem(404, "Unknown endpoint")
			}
			if a["uid"] == b["uid"] || !slices.ContainsFunc(arr(parent["nodes"]), func(v any) bool { return obj(v)["uid"] == b["uid"] }) {
				return apiProblem(422, "Choose distinct devices on the same map")
			}
			graph = parent
			edges = arr(graph["edges"])
			edge = M{"uid": token(), "from": a["id"], "to": b["id"], "medium": "未知", "speed": "未知"}
			graph["edges"] = append(edges, edge)
		} else {
			i := slices.IndexFunc(edges, func(v any) bool { return obj(v)["uid"] == x["link_uid"] })
			if i < 0 {
				return apiProblem(404, "Unknown link")
			}
			edge = obj(edges[i])
			if op == "deleteLink" {
				graph["edges"] = slices.Delete(edges, i, i+1)
				changes["link_uid"] = edge["uid"]
				break
			}
		}
		if !apply(edge, linkFields) && op == "updateLink" {
			return apiProblem(400, "No link fields specified")
		}
		if edge["aux"] != true && cycle(arr(graph["edges"]), edge["to"], edge["from"], map[string]bool{}) {
			return apiProblem(422, "Cycle requires aux=true")
		}
		changes["link_uid"] = edge["uid"]
	default:
		return apiProblem(404, "Unknown action")
	}
	return changes, 200
}
