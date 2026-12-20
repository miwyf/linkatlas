package main

import (
	"bytes"
	"math"

	"crypto/tls"
	"encoding/json"
	"fmt"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"

	"strings"
	"time"
)

func local(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsPrivate() && !ip.IsLoopback()
}
func valid(g M) bool {
	maps := arr(g["maps"])
	if len(maps) < 1 || len(maps) > 100 {
		return false
	}
	ids := map[string]bool{}
	for _, entry := range maps {
		m := obj(entry)
		seen := map[string]bool{}
		for _, raw := range arr(m["nodes"]) {
			d := obj(raw)
			id := str(d["uid"])
			i := str(d["id"])
			ip := str(d["ip"])
			if !validGuests(d) || !regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$").MatchString(id) || n(d["id"]) < 0 || str(d["id"]) != fmt.Sprint(int(n(d["id"]))) || n(d["x"]) < 20 || n(d["y"]) < 149 || math.Mod(n(d["x"]), 10) != 0 || math.Mod(n(d["y"]), 10) != 9 || ids[id] || seen[i] || i == "" || str(d["name"]) == "" || ip != "" && !local(ip) || n(d["x"]) > 50000 || n(d["y"]) > 50000 {
				return false
			}
			ids[id] = true
			seen[i] = true
		}
		for _, edge := range arr(m["edges"]) {
			e := obj(edge)
			if !regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$").MatchString(str(e["uid"])) || !seen[str(e["from"])] || !seen[str(e["to"])] || e["from"] == e["to"] {
				return false
			}
		}
	}
	return true
}
func first(v ...any) string {
	for _, a := range v {
		if str(a) != "" {
			return str(a)
		}
	}
	return ""
}
func ping(host string) (float64, float64) {
	c, e := icmp.ListenPacket("udp4", "0.0.0.0")
	if e != nil {
		return 0, 100
	}
	defer c.Close()
	var total float64
	count := 0
	for i := 0; i < 3; i++ {
		start := time.Now()
		c.SetDeadline(start.Add(850 * time.Millisecond))
		p := icmp.Message{Type: ipv4.ICMPTypeEcho, Body: &icmp.Echo{ID: os.Getpid() & 65535, Seq: i, Data: []byte("LinkAtlas")}}
		b, _ := p.Marshal(nil)
		_, e = c.WriteTo(b, &net.UDPAddr{IP: net.ParseIP(host)})
		if e != nil {
			continue
		}
		buf := make([]byte, 1500)
		k, peer, e := c.ReadFrom(buf)
		if e == nil && k > 0 && buf[0] == 0 && peer.(*net.UDPAddr).IP.Equal(net.ParseIP(host)) {
			total += float64(time.Since(start).Microseconds()) / 1000
			count++
		}
		time.Sleep(80 * time.Millisecond)
	}
	return total / float64(max(1, count)), float64(3-count) * 100 / 3
}
func client(p M) *http.Client {
	return &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }, Transport: &http.Transport{IdleConnTimeout: 8 * time.Second, TLSClientConfig: &tls.Config{InsecureSkipVerify: p["selfSigned"] == true}}}
}
func call(c *http.Client, addr, method, body, ct string, p M) ([]byte, int) {
	req, e := http.NewRequest(method, addr, bytes.NewBufferString(body))
	if e != nil {
		return nil, 0
	}
	if body != "" {
		req.Header.Set("Content-Type", ct)
	}
	if str(p["token"]) != "" {
		req.Header.Set("Authorization", "Bearer "+str(p["token"]))
	} else if str(p["user"]) != "" {
		req.SetBasicAuth(str(p["user"]), str(p["password"]))
	}
	res, e := c.Do(req)
	if e != nil {
		return nil, 0
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	return b, res.StatusCode
}
func collect(d, p M) (out M) {
	out = M{"status": "采集失败", "at": now()}
	defer func() {
		if recover() != nil {
			out["status"] = "采集失败"
			out["error"] = "响应格式异常"
		}
	}()
	host := str(d["ip"])
	kind := str(d["driver"])
	if kind == "" || kind == "off" || kind == "unmanaged" || host == "" {
		out["status"] = "未监测"
		return
	}
	if !local(host) {
		out["error"] = "仅允许已配置的内网设备"
		return
	}
	if str(p["host"]) != "" && p["host"] != host || p["driver"] != nil && p["driver"] != kind {
		out["error"] = "凭据与地址或驱动不匹配"
		return
	}
	port := first(p["port"], d["port"])
	if kind == "haos" && port == "" {
		port = "8123"
	}
	if kind == "agent" && port == "" {
		port = "9123"
	}
	if (kind == "ros" || nativeROS(kind)) && p["host"] != nil {
		port = str(p["port"])

	}
	start := time.Now()
	ok := false
	basic := false
	proto := first(p["scheme"], d["scheme"], "https")
	if kind == "esxi-host" && proto != "https" {
		out["error"] = "ESXi 仅支持 HTTPS"
		return
	}
	if proto != "http" && proto != "https" {
		return
	}
	base := proto + "://" + host
	if port != "" {
		if !regexp.MustCompile("^[0-9]{1,5}$").MatchString(port) || n(port) < 1 || n(port) > 65535 {
			return
		}
		base += ":" + port
	}
	switch kind {
	case "ping":
		ms, loss := ping(host)
		out["ms"] = ms
		out["loss"] = loss
		ok = loss < 100
		basic = true
	case "tcp", "rtsp":
		c, e := net.DialTimeout("tcp", net.JoinHostPort(host, first(port, "554")), 3*time.Second)
		if e == nil {
			defer c.Close()
			ok = true
			if kind == "rtsp" {
				c.SetDeadline(time.Now().Add(3 * time.Second))
				fmt.Fprintf(c, "OPTIONS rtsp://%s/ RTSP/1.0\r\nCSeq: 1\r\n\r\n", host)
				b := make([]byte, 256)
				k, _ := c.Read(b)
				ok = strings.HasPrefix(string(b[:k]), "RTSP/")
				if ok {
					out["protocol"] = "RTSP"
					if f := strings.Fields(string(b[:k])); len(f) > 1 {
						out["code"] = f[1]
					}
				}
			}
		}
		basic = true
	case "haos", "http", "onvif", "agent", "esxi", "synology", "openwrt", "ikuai", "qnap", "winrm", "custom":
		ok = service(kind, base, d, p, out)
		basic = kind == "http"
	case "esxi-host":
		ok = soapESXi(base, p, out)
	case "ros", "ros-api", "ros-api-ssl":
		ok = router(kind, base, d, p, out)
	case "snmp":
		ok = snmp(d, p, out)
	case "ssh":
		ok = sshProbe(d, p, out)
	default:
		out["error"] = "无此驱动"
	}
	if out["ms"] == nil {
		out["ms"] = float64(time.Since(start).Milliseconds())
	}
	if ok {
		out["status"] = "在线"
		if n(out["memory"]) > threshold(d, "memoryLimit", 90) || n(out["loss"]) > 0 || basic && n(out["ms"]) > threshold(d, "latency", 200) || n(out["cpu"]) > threshold(d, "cpuLimit", 90) || n(out["temp"]) > threshold(d, "tempLimit", 80) {
			out["status"] = "异常"
		}
	} else if basic {
		out["status"] = "离线"
		out["loss"] = 100
	} else if out["error"] == nil {
		out["error"] = "检查协议、权限、端口和证书"
	}
	return
}
func threshold(d M, k string, def float64) float64 {
	if n(d[k]) > 0 {
		return n(d[k])
	}
	return def
}
func keep(m M, keys string) M {
	r := M{}
	for _, key := range strings.Fields(keys) {
		if v, ok := m[key]; ok {
			r[key] = v
		}
	}
	return r
}
func isTrue(v any) bool { return str(v) == "true" || str(v) == "1" || str(v) == "up" }
func router(kind, base string, d, p, out M) bool {
	c := client(p)
	read := func(path string, args M) []M {
		if nativeROS(kind) {
			rows, err := nativeRead(p, false, path, args)
			if err != nil && path == "system/resource" {
				out["error"] = err.Error()
			}
			return rows
		}
		method, body := "GET", ""
		if args != nil {
			method = "POST"
			body = encode(args)
		}
		b, status := call(c, base+"/rest/"+path, method, body, "application/json", p)
		if status != 200 {
			return nil
		}
		var a []M
		if json.Unmarshal(b, &a) != nil {
			var one M
			if json.Unmarshal(b, &one) == nil {
				return []M{one}
			}
		}
		return a
	}
	resource := read("system/resource", nil)
	if len(resource) == 0 {
		return false
	}
	r := resource[0]
	out["model"] = r["board-name"]
	out["version"] = r["version"]
	out["cpu"] = n(r["cpu-load"])
	out["uptime"] = r["uptime"]
	out["uptimeSeconds"] = uptimeSeconds(str(r["uptime"]))
	out["memory"] = 100 * (1 - n(r["free-memory"])/max(1, n(r["total-memory"])))
	for _, h := range read("system/health", nil) {
		if strings.Contains(str(h["name"]), "temperature") {
			out["temp"] = max(n(out["temp"]), n(h["value"]))
		}
	}
	ports := M{}
	out["ports"] = ports
	for _, a := range read("interface", nil) {
		name := str(a["name"])
		port := keep(a, "name default-name type mac-address mtu last-link-up-time last-link-down-time link-downs")
		port["up"] = isTrue(a["running"])
		port["in"] = n(a["rx-byte"])
		port["out"] = n(a["tx-byte"])
		ports[name] = port
		if a["type"] == "ether" && isTrue(a["running"]) {
			for _, t := range read("interface/ethernet/monitor", M{"numbers": name, "once": ""}) {
				for k, v := range keep(t, "rate full-duplex sfp-type sfp-temperature sfp-tx-power sfp-rx-power sfp-vendor-name sfp-rx-loss") {
					port[k] = v
				}
			}
		}
	}
	subnets := A{}
	for _, r := range read("ip/address", nil) {
		if isTrue(r["disabled"]) {
			continue
		}
		port := obj(ports[str(r["interface"])])
		port["address"] = r["address"]
		ip, cidr, err := net.ParseCIDR(str(r["address"]))
		if err == nil && ip.IsPrivate() {
			subnets = append(subnets, M{"interface": r["interface"], "cidr": cidr.String(), "gateway": ip.String()})
		}
	}
	out["subnets"] = subnets
	for _, a := range read("interface/pppoe-client", nil) {
		name := str(a["name"])
		port := obj(ports[name])
		port["parent"] = a["interface"]
		port["wan"] = true
	}
	for _, x := range arr(d["wan"]) {
		w := obj(x)
		port := obj(ports[str(w["name"])])
		if len(port) > 0 {
			port["wan"] = true
			port["provider"] = w["provider"]
			port["target"] = w["target"]
			port["domain"] = w["domain"]
			port["httpsCheck"] = w["httpsCheck"]
		}
	}
	for name, x := range ports {
		port := obj(x)
		if port["wan"] != true {
			continue
		}
		target := first(port["target"], "223.5.5.5")
		if isTrue(port["up"]) && net.ParseIP(target) != nil {
			res := read("ping", M{"interface": name, "address": target, "count": "3", "interval": "350ms"})
			if len(res) > 0 {
				last := res[len(res)-1]
				port["target"] = target
				if last["packet-loss"] != nil {
					port["loss"] = n(last["packet-loss"])
				} else {
					port["probeError"] = "出口探测未返回丢包率"
				}
				dur, e := time.ParseDuration(str(last["avg-rtt"]))
				if e == nil {
					port["ms"] = float64(dur.Microseconds()) / 1000
				}
			}
		}
		if isTrue(port["up"]) {
			siteProbe(read, port, name)
		}
		out["in"] = n(out["in"]) + n(port["in"])
		out["out"] = n(out["out"]) + n(port["out"])
	}
	for _, spec := range [][3]string{
		{"neighbors", "ip/neighbor", "identity address address4 platform interface interface-name mac-address system-description discovered-by"},
		{"leases", "ip/dhcp-server/lease", "address active-address mac-address host-name status server last-seen"},
		{"arp", "ip/arp", "address mac-address interface status complete"},
		{"fdb", "interface/bridge/host", "mac-address on-interface vid bridge"},
		{"vlanif", "interface/vlan", "vlan-id name interface running disabled"},
		{"vlans", "interface/bridge/vlan", "bridge vlan-ids current-tagged current-untagged"},
		{"routes", "ip/route", "dst-address routing-table active gateway distance"},
		{"rules", "routing/rule", "src-address table action disabled"},
		{"dns", "ip/dns", "servers dynamic-servers cache-used"},
		{"wifi", "interface/wifi/registration-table", "interface mac-address ssid signal uptime tx-rate rx-rate"},
	} {
		rows := []M{}
		for _, a := range read(spec[1], nil) {
			if spec[0] == "arp" && a["mac-address"] == nil {
				continue
			}
			rows = append(rows, keep(a, spec[2]))
		}
		out[spec[0]] = rows
	}
	return len(ports) > 0
}
func service(kind, base string, d, p, out M) bool {
	c := client(p)
	path := "/" + strings.TrimLeft(str(d["path"]), "/")
	method, body, ct := "GET", "", "application/json"
	switch kind {
	case "haos":
		return haMetrics(c, base, p, d, out)
	case "agent":
		path = "/metrics"
	case "openwrt":
		path = "/ubus"
		method = "POST"
		b, _ := call(c, base+path, method, encode(M{"jsonrpc": "2.0", "id": 1, "method": "call", "params": A{"00000000000000000000000000000000", "session", "login", M{"username": p["user"], "password": p["password"]}}}), ct, M{})
		r := arr(decode(string(b))["result"])
		if len(r) < 2 || n(r[0]) != 0 {
			return false
		}
		sid := obj(r[1])["ubus_rpc_session"]
		body = encode(M{"jsonrpc": "2.0", "id": 2, "method": "call", "params": A{sid, "system", "info", M{}}})
		p = M{}
	case "synology":
		form := url.Values{"api": {"SYNO.API.Auth"}, "version": {"6"}, "method": {"login"}, "account": {str(p["user"])}, "passwd": {str(p["password"])}, "session": {"LinkAtlas"}, "format": {"sid"}}
		b, _ := call(c, base+"/webapi/auth.cgi", "POST", form.Encode(), "application/x-www-form-urlencoded", M{})
		sid := str(obj(decode(string(b))["data"])["sid"])
		if sid == "" {
			return false
		}
		path = "/webapi/entry.cgi"
		method = "POST"
		ct = "application/x-www-form-urlencoded"
		form = url.Values{"api": {"SYNO.Core.System.Utilization"}, "method": {"get"}, "version": {"1"}, "_sid": {sid}}
		body = form.Encode()
		form.Set("api", "SYNO.API.Auth")
		form.Set("method", "logout")
		form.Set("version", "6")
		defer call(c, base+"/webapi/auth.cgi", "POST", form.Encode(), ct, M{})
		p = M{}
	case "esxi":
		path = "/api/session"
		method = "POST"
		b, code := call(c, base+path, method, "", ct, p)
		if code < 200 || code >= 300 {
			return false
		}
		req, _ := http.NewRequest("GET", base+"/api/vcenter/vm", nil)
		req.Header.Set("vmware-api-session-id", strings.Trim(string(b), "\n\" "))
		res, e := c.Do(req)
		if e != nil {
			return false
		}
		defer res.Body.Close()
		var vms []M
		json.NewDecoder(res.Body).Decode(&vms)
		req.Method = "DELETE"
		req.URL.Path = "/api/session"
		if rr, e := c.Do(req); e == nil {
			rr.Body.Close()
		}
		out["vms"] = vms
		return res.StatusCode == 200
	case "onvif", "winrm":
		path = "/onvif/device_service"
		ct = "application/soap+xml"
		method = "POST"
		action := "<GetDeviceInformation xmlns=\"http://www.onvif.org/ver10/device/wsdl\"/>"
		if kind == "winrm" {
			path = "/wsman"
			action = "<Identify xmlns=\"http://schemas.dmtf.org/wbem/wsman/identity/1/wsmanidentity.xsd\"/>"
		}
		body = "<s:Envelope xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\"><s:Body>" + action + "</s:Body></s:Envelope>"
	case "qnap":
		if path == "/" {
			path = "/cgi-bin/sysinfoReq.cgi?subfunc=sysinfo"
		}
	case "ikuai":
		if path == "/" {
			return ikuai(c, base, p, out)
		}
	}
	b, code := call(c, base+path, method, body, ct, p)
	out["code"] = code
	baseFields := len(out)
	if code < 200 || code >= 400 {
		return false
	}
	if kind == "http" {
		return true
	}
	if kind == "onvif" || kind == "winrm" || kind == "qnap" {
		if kind == "onvif" && bytes.Contains(b, []byte("GetDeviceInformationResponse")) {
			out["protocol"] = "ONVIF"
		}
		for _, field := range []string{"Model", "Manufacturer", "FirmwareVersion", "ProductVersion", "ProductVendor", "modelName", "version"} {
			match := regexp.MustCompile("<(?:[a-zA-Z0-9]+:)?" + field + ">([^<]+)").FindSubmatch(b)
			if len(match) > 1 {
				out[field] = string(match[1])
			}
		}
		return len(out) > baseFields
	}
	m := decode(string(b))
	if len(m) == 0 {
		return false
	}
	if kind == "openwrt" {
		a := arr(m["result"])
		if len(a) < 2 || n(a[0]) != 0 {
			return false
		}
		m = obj(a[1])
		mem := obj(m["memory"])
		out["memory"] = 100 * (1 - n(mem["free"])/max(1, n(mem["total"])))
		out["uptime"] = m["uptime"]
		return true
	}
	if kind == "synology" {
		if m["success"] != true {
			return false
		}
		m = obj(m["data"])
		cpu := obj(m["cpu"])
		out["cpu"] = n(cpu["user_load"]) + n(cpu["system_load"])
		out["memory"] = obj(m["memory"])["real_usage"]
		out["drives"] = obj(m["disk"])["disk"]
		out["volumes"] = obj(m["space"])["volume"]
		out["network"] = obj(m["network"])["device"]
		return true
	}
	for k, v := range keep(m, "model cpu memory temp uptime version in out ports wifi drives volumes rxDbm txDbm lineState") {
		out[k] = v
	}
	for k, v := range obj(d["fields"]) {
		if k == "status" || k == "at" || k == "last" || k == "previous" {
			continue
		}
		var value any = m
		for _, field := range strings.Split(str(v), ".") {
			value = obj(value)[field]
		}
		if value != nil {
			out[k] = value
		}
	}
	return len(out) > baseFields
}

func uptimeSeconds(s string) float64 {
	f := map[string]float64{"w": 604800, "d": 86400, "h": 3600, "m": 60, "s": 1}
	var total float64
	for _, v := range regexp.MustCompile("([0-9]+)([wdhms])").FindAllStringSubmatch(s, -1) {
		total += n(v[1]) * f[v[2]]
	}
	return total
}
