package main

import (
	"crypto/sha256"
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"
)

const keySchema = `CREATE TABLE IF NOT EXISTS api_keys (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL, prefix TEXT NOT NULL, digest BLOB NOT NULL UNIQUE,
 created INTEGER NOT NULL, last_used INTEGER, scopes TEXT NOT NULL
)`

// Only called after the regular administrator session and origin checks.
func manageKeys(w http.ResponseWriter, op string, x M) {
	switch op {
	case "keys":
		respond(w, query("SELECT id,name,prefix,created,last_used,scopes FROM api_keys ORDER BY id DESC"))
	case "createKey":
		name, _ := x["name"].(string)
		name = strings.TrimSpace(name)
		if name == "" || utf8.RuneCountInString(name) > 64 || strings.ContainsAny(name, "\r\n") {
			denied(w, "请输入 1 至 64 个字符的应用名称", 400)
			return
		}
		permissions := []string{"read"}
		if x["scopes"] != nil && arr(x["scopes"]) == nil {
			denied(w, "权限格式错误", 400)
			return
		}
		for _, v := range arr(x["scopes"]) {
			perm := str(v)
			if !slices.Contains([]string{"network", "refresh", "ack", "edit", "delete", "settings", "wake", "notify"}, perm) {
				denied(w, "未知权限", 400)
				return
			}
			if !slices.Contains(permissions, perm) {
				permissions = append(permissions, perm)
			}
		}
		raw := "la_" + token()
		digest := sha256.Sum256([]byte(raw))
		res, err := db.Exec("INSERT INTO api_keys(name,prefix,digest,created,scopes) VALUES(?,?,?,?,?)", name, raw[:11], digest[:], now(), strings.Join(permissions, ","))
		if err != nil {
			denied(w, "创建密钥失败", 500)
			return
		}
		id, _ := res.LastInsertId()
		respond(w, M{"id": id, "key": raw})
	case "revokeKey":
		res, err := db.Exec("DELETE FROM api_keys WHERE id=?", str(x["id"]))
		if err != nil {
			denied(w, "撤销密钥失败", 500)
			return
		}
		if count, _ := res.RowsAffected(); count == 0 {
			denied(w, "密钥不存在或已撤销", 404)
			return
		}
		respond(w, true)
	}
}

type accessKey struct {
	id     int64
	scopes string
}

func (a accessKey) has(scope string) bool {
	return scope == "" || slices.Contains(strings.Split(a.scopes, ","), scope)
}
func keyAccess(r *http.Request) (accessKey, error) {
	headers := r.Header.Values("Authorization")
	if len(headers) != 1 {
		return accessKey{}, sql.ErrNoRows
	}
	auth := strings.Fields(headers[0])
	if len(auth) != 2 || !strings.EqualFold(auth[0], "Bearer") || len(auth[1]) != 46 || !strings.HasPrefix(auth[1], "la_") {
		return accessKey{}, sql.ErrNoRows
	}
	digest := sha256.Sum256([]byte(auth[1]))
	var scopes string
	var last, id int64
	err := db.QueryRow("SELECT id,scopes,coalesce(last_used,0) FROM api_keys WHERE digest=?", digest[:]).Scan(&id, &scopes, &last)
	if err != nil {
		return accessKey{}, err
	}
	// Track activity at minute resolution, without writing on every poll.
	t := now()
	if t-last >= 60 {
		_, err = db.Exec("UPDATE api_keys SET last_used=? WHERE id=? AND coalesce(last_used,0)=?", t, id, last)
	}
	return accessKey{id, scopes}, err
}

// Do not pass through nested driver responses or configuration objects.
func publicFields(src M, names string) M {
	out := keep(src, names)
	for k, v := range out {
		switch v.(type) {
		case string, bool, int, int32, int64, uint, uint32, uint64, float32, float64:
		default:
			delete(out, k)
		}
	}
	return out
}

func readAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	fail := func(code int, msg string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		respond(w, M{"error": msg})
	}
	name := strings.TrimPrefix(r.URL.Path, apiBase)
	if name == "openapi.json" && r.Method == "GET" {
		respond(w, openSpec(r.Host))
		return
	}
	key, err := keyAccess(r)
	if errors.Is(err, sql.ErrNoRows) {
		w.Header().Set("WWW-Authenticate", `Bearer realm="LinkAtlas"`)
		fail(401, "Missing or invalid API key")
		return
	}
	if err != nil {
		fail(503, "Storage unavailable")
		return
	}
	op, ok := operations[name]
	if !ok {
		fail(404, "Unknown endpoint")
		return
	}
	if r.Method != op.method {
		w.Header().Set("Allow", op.method)
		fail(405, op.method+" required")
		return
	}
	if !key.has(op.scope) {
		fail(403, "Missing scope: "+op.scope)
		return
	}
	x, err := op.parse(w, r)
	if err != nil {
		fail(400, err.Error())
		return
	}
	if op.method == "POST" {
		result, code := key.action(name, x)
		if code >= 400 {
			fail(code, str(result["error"]))
			return
		}
		respond(w, result)
		return
	}
	result, code := key.read(name, x)
	if code >= 400 {
		fail(code, str(result["error"]))
		return
	}
	respond(w, result)
}

func apiProblem(code int, msg string) (M, int) { return M{"error": msg}, code }
func projectList(v any, fields string) A {
	list := A{}
	for _, e := range arr(v) {
		list = append(list, publicFields(obj(e), fields))
	}
	return list
}
func findNode(g M, uid string) (M, M) {
	for _, raw := range arr(g["maps"]) {
		graph := obj(raw)
		for _, entry := range arr(graph["nodes"]) {
			if str(obj(entry)["uid"]) == uid {
				return graph, obj(entry)
			}
		}
	}
	return nil, nil
}

func (key accessKey) read(op string, x M) (M, int) {
	g := get("graph")
	mu.Lock()
	samples := live
	mu.Unlock()
	result := M{"at": now(), "rev": g["rev"]}
	uid := str(x["uid"])
	if uid != "" {
		if _, d := findNode(g, uid); d == nil {
			return apiProblem(404, "Unknown device")
		}
		result["uid"] = uid
	}
	network := key.has("network")
	sample := obj(samples[uid])
	seriesID := uid
	if port := str(x["port"]); port != "" {
		seriesID += "/" + port
	}
	switch op {
	case "capabilities":
		allowed := M{}
		for name, o := range operations {
			if key.has(o.scope) {
				allowed[name] = o.method
			}
		}
		result["scopes"] = strings.Split(key.scopes, ",")
		result["operations"] = allowed
	case "topology", "devices", "summary":
		maps, devices := A{}, A{}
		states := map[string]int{}
		count, links := 0, 0
		for i, v := range arr(g["maps"]) {
			graph := obj(v)
			nodes := A{}
			links += len(arr(graph["edges"]))
			for _, raw := range arr(graph["nodes"]) {
				d := obj(raw)
				id := str(d["uid"])
				if uid != "" && id != uid {
					continue
				}
				r := obj(samples[id])
				count++
				states[first(r["status"], "未采集")]++
				if op == "summary" {
					continue
				}
				node := publicFields(d, "id uid name type zone driver x y lock interval")
				if network {
					for k, v := range publicFields(d, "ip mac") {
						node[k] = v
					}
				}
				if op == "topology" {
					nodes = append(nodes, node)
				} else {
					node["map_index"] = i
					node["sample"] = publicFields(r, "at status ms loss rx tx cpu memory temp uptime uptimeSeconds version model jitter bytesin bytesout vmStale")
					devices = append(devices, node)
				}
			}
			if op == "topology" {
				maps = append(maps, M{"index": i, "name": str(graph["name"]), "nodes": nodes, "edges": projectList(graph["edges"], "uid from to a b medium speed vlan mode aux axis bend")})
			}
		}
		if op == "topology" {
			result["maps"] = maps
		} else if op == "devices" {
			result["devices"] = devices
		} else {
			result["maps"], result["devices"], result["links"], result["states"] = len(arr(g["maps"])), count, links, states
		}
	case "traffic":
		index := int(n(x["map_index"]))
		if index >= len(arr(g["maps"])) {
			return apiProblem(404, "Unknown map")
		}
		graph := obj(arr(g["maps"])[index])
		byID := map[string]string{}
		for _, node := range arr(graph["nodes"]) {
			byID[str(obj(node)["id"])] = str(obj(node)["uid"])
		}
		endpoint := func(id, port string) M {
			device := byID[id]
			r := obj(samples[device])
			p := obj(obj(r["ports"])[port])
			return M{"uid": device, "port": port, "device_at": r["at"], "status": r["status"], "sample": publicFields(p, "at up rate rx tx counterPending")}
		}
		links := A{}
		for _, v := range arr(graph["edges"]) {
			e := obj(v)
			links = append(links, M{"uid": e["uid"], "from": endpoint(str(e["from"]), str(e["a"])), "to": endpoint(str(e["to"]), str(e["b"]))})
		}
		result["links"] = links
	case "ports":
		ports := M{}
		for name, p := range obj(sample["ports"]) {
			fields := "at status up rate rx tx bytesin bytesout errorsIn errorsOut drops counterPending rateSeconds dnsTest httpsResult siteICMP rxDbm txDbm powerUnit sfp-temperature sfp-rx-loss wan ms loss jitter peakMbps"
			if network {
				fields += " address target"
			}
			ports[name] = publicFields(obj(p), fields)
		}
		result["ports"], result["sample_at"] = ports, sample["at"]
	case "network":
		for kind, fields := range map[string]string{
			"leases":    "address active-address mac-address host-name status server last-seen",
			"arp":       "address mac-address interface status complete",
			"neighbors": "identity address address4 platform interface interface-name mac-address discovered-by",
			"fdb":       "mac-address on-interface vid bridge",
			"vlans":     "bridge vlan-ids current-tagged current-untagged",
		} {
			result[kind] = projectList(sample[kind], fields)
		}
		result["sample_at"] = sample["at"]
	case "agents":
		agents := M{}
		for id, raw := range pushSnapshot() {
			if uid != "" && id != uid {
				continue
			}
			if _, node := findNode(g, id); node == nil {
				continue
			}
			m := obj(obj(raw)["sample"])
			v := publicFields(m, "at model version cpu memory uptime rx tx bytesin bytesout")
			v["drives"] = projectList(m["drives"], "name total used percent")
			v["raid"] = projectList(m["raid"], "name level degraded")
			agents[id] = v
		}
		result["agents"] = agents
	case "vms":
		graph, d := findNode(g, uid)
		fields := "key name vmid powerState cpu memory guestState"
		if network {
			fields += " ip ipSource"
		}
		vms := A{}
		// mergeGuests annotates VM records. Keep the published sample immutable.
		inventory := decode(encode(keep(sample, "vms")))
		for _, raw := range mergeGuests(d, inventory, vmIPs(arr(graph["nodes"]), samples)) {
			v := publicFields(obj(raw), fields)
			v["check"] = publicFields(obj(obj(sample["vmChecks"])[str(v["key"])]), "at status ms loss")
			vms = append(vms, v)
		}
		result["vms"], result["stale"] = vms, sample["vmStale"] == true
	case "history":
		limit := int(n(x["limit"]))
		if limit == 0 {
			limit = 100
		}
		start, end := int64(n(x["since"])), int64(n(x["until"]))
		if x["until"] == nil {
			end = now()
		}
		if start > end {
			return apiProblem(400, "since must not exceed until")
		}
		result["history"] = query("SELECT t AS at,status,ms,loss,rx,tx,cpu,temp,bytesin,bytesout,json_extract(details,'$.memory') AS memory,json_extract(details,'$.jitter') AS jitter,json_extract(details,'$.rxDbm') AS rxDbm,json_extract(details,'$.txDbm') AS txDbm FROM history WHERE id=? AND t BETWEEN ? AND ? ORDER BY t DESC LIMIT ?", seriesID, start, end, limit)
	case "wanHealth":
		result["trend"] = wanTrend(seriesID)
	case "daily":
		index := int(n(x["map_index"]))
		if index >= len(arr(g["maps"])) {
			return apiProblem(404, "Unknown map")
		}
		result["daily"] = dayReport(g, index, int(n(x["days"])), now())
	case "events":
		rows := query("SELECT rowid AS num,id,t AS at,msg,ack FROM events WHERE ?='' OR id=? OR substr(id,1,length(?)+1)=?||'/' ORDER BY rowid DESC LIMIT 400", uid, uid, uid, uid)
		for _, raw := range rows {
			row := obj(raw)
			if !network {
				delete(row, "msg")
				row["id"] = strings.SplitN(str(row["id"]), "/", 2)[0]
			}
		}
		result["events"] = rows
	case "settings":
		result["settings"] = keep(g, "interval retention labels")
	case "profiles":
		list := A{}
		for id, p := range get("secrets") {
			v := publicFields(obj(p), "driver port host kind version")
			v["id"] = id
			list = append(list, v)
		}
		result["profiles"] = list
	default:
		return apiProblem(404, "Unknown endpoint")
	}
	return result, 200
}
