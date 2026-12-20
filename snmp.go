package main

import (
	"bytes"
	"context"
	"fmt"
	sn "github.com/gosnmp/gosnmp"
	"golang.org/x/crypto/ssh"
	"net"
	"strings"
	"time"
	"unicode/utf8"
)

func value(v sn.SnmpPDU) any {
	switch x := v.Value.(type) {
	case []byte:
		if utf8.Valid(x) && !bytes.ContainsRune(x, 0) {
			return string(x)
		}
		return fmt.Sprintf("%x", x)
	default:
		return x
	}
}
func snmpPrivacy(p M) (sn.SnmpV3PrivProtocol, bool) {
	switch str(p["privacyProtocol"]) {
	case "", "AES128":
		return sn.AES, true
	case "AES256":
		return sn.AES256, true
	case "AES256C":
		return sn.AES256C, true
	default:
		return sn.NoPriv, false
	}
}

func snmp(d, p, out M) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 22*time.Second)
	defer cancel()
	g := &sn.GoSNMP{Target: str(d["ip"]), Port: uint16(threshold(p, "port", threshold(d, "port", 161))), Community: str(p["password"]), Version: sn.Version2c, Timeout: 1500 * time.Millisecond, Retries: 1, MaxRepetitions: 24, Context: ctx}
	if p["version"] == "1" {
		g.Version = sn.Version1
	}
	if p["version"] == "3" {
		privacy, valid := snmpPrivacy(p)
		if !valid || (privacy != sn.AES && (str(p["privacy"]) == "" || str(p["password"]) == "")) {
			out["error"] = "请检查 SNMPv3 加密协议和两项密码"
			return false
		}
		g.Version = sn.Version3
		g.SecurityModel = sn.UserSecurityModel
		g.MsgFlags = sn.AuthPriv
		u := &sn.UsmSecurityParameters{UserName: str(p["user"]), AuthenticationProtocol: sn.SHA, AuthenticationPassphrase: str(p["password"]), PrivacyProtocol: privacy, PrivacyPassphrase: str(p["privacy"])}
		if p["auth"] == "SHA256" {
			u.AuthenticationProtocol = sn.SHA256
		}
		if str(p["privacy"]) == "" {
			g.MsgFlags = sn.AuthNoPriv
			u.PrivacyProtocol = sn.NoPriv
		}
		if str(p["password"]) == "" {
			g.MsgFlags = sn.NoAuthNoPriv
			u.AuthenticationProtocol = sn.NoAuth
		}
		g.SecurityParameters = u
	}
	if g.Connect() != nil {
		return false
	}
	defer g.Conn.Close()
	r, e := g.Get([]string{".1.3.6.1.2.1.1.1.0", ".1.3.6.1.2.1.1.3.0", ".1.3.6.1.2.1.1.5.0"})
	if e != nil || len(r.Variables) < 3 || r.Error != 0 {
		return false
	}
	out["model"] = value(r.Variables[0])
	out["uptime"] = n(value(r.Variables[1])) / 100
	out["identity"] = value(r.Variables[2])
	walk := func(oid string, cb func(string, any)) {
		if !strings.HasPrefix(oid, ".") {
			oid = "." + oid
		}
		count := 0
		visit := func(v sn.SnmpPDU) error {
			count++
			if count > 2048 {
				return fmt.Errorf("limit")
			}
			cb(strings.TrimPrefix(v.Name, oid+"."), value(v))
			return nil
		}
		if g.Version == sn.Version1 {
			g.Walk(oid, visit)
		} else {
			g.BulkWalk(oid, visit)
		}
	}
	tables := map[string]M{}
	table := func(name, field, oid string) {
		if tables[name] == nil {
			tables[name] = M{}
		}
		walk(oid, func(idx string, v any) { a := obj(tables[name][idx]); a[field] = v; tables[name][idx] = a })
	}
	for _, q := range strings.Split("if desc 2.2.1.2;if name 31.1.1.1.1;if state 2.2.1.8;if mbps 31.1.1.1.15;if in 31.1.1.1.6;if out 31.1.1.1.10;if errorsIn 2.2.1.14;if errorsOut 2.2.1.20;if drops 2.2.1.13;if alias 31.1.1.1.18;vlans name 17.7.1.4.3.1.1;vlans tagged 17.7.1.4.3.1.2;vlans untagged 17.7.1.4.3.1.4;sensors name 47.1.1.1.1.7;sensors type 99.1.1.1.1.1;sensors value 99.1.1.1.1.4;sensors precision 99.1.1.1.1.3;poe status 105.1.1.1.6;poe class 105.1.1.1.10;poe watts 105.1.3.1.4", ";") {
		f := strings.Fields(q)
		table(f[0], f[1], ".1.3.6.1.2.1."+f[2])
	}
	if len(tables["if"]) > 0 {
		for _, v := range tables["if"] {
			if obj(v)["in"] == nil {
				table("if", "in", ".1.3.6.1.2.1.2.2.1.10")
				table("if", "out", ".1.3.6.1.2.1.2.2.1.16")
			}
			break
		}
	}
	ports := M{}
	byIndex := M{}
	for i, v := range tables["if"] {
		port := obj(v)
		name := first(port["name"], port["desc"], i)
		port["index"] = i
		if state := n(port["state"]); state == 1 || state == 2 || state == 7 {
			port["up"] = state == 1
		}
		port["name"] = name
		port["rate"] = fmt.Sprintf("%gM", n(port["mbps"]))
		byIndex[i] = name
		ports[name] = port
	}
	out["ports"] = ports
	for field, suffix := range map[string]string{"identity": "9", "interface-name": "7", "system-description": "10", "chassis": "5"} {
		table("neighbors", field, ".1.0.8802.1.1.2.1.4.1.1."+suffix)
	}
	for _, v := range []string{"sensors", "vlans", "poe", "neighbors"} {
		rows := []M{}
		for k, x := range tables[v] {
			a := obj(x)
			a["index"] = k
			f := strings.Split(k, ".")
			if v == "neighbors" && len(f) > 1 {
				a["interface"] = first(byIndex[f[1]], f[1])
			}
			rows = append(rows, a)
		}
		out[v] = rows
	}
	bridge := M{}
	walk(".1.3.6.1.2.1.17.1.4.1.2", func(i string, v any) { bridge[i] = byIndex[str(v)] })
	fdb := []M{}
	mac := func(idx string, v any) {
		parts := strings.Split(idx, ".")
		if len(parts) < 6 {
			return
		}
		hw := make(net.HardwareAddr, 6)
		for j, z := range parts[len(parts)-6:] {
			hw[j] = byte(n(z))
		}
		fdb = append(fdb, M{"mac-address": hw.String(), "on-interface": first(bridge[str(v)], v), "vid": strings.Join(parts[:len(parts)-6], ".")})
	}
	walk(".1.3.6.1.2.1.17.7.1.2.2.1.2", mac)
	if len(fdb) == 0 {
		walk(".1.3.6.1.2.1.17.4.3.1.2", mac)
	}
	out["fdb"] = fdb
	walk(".1.3.6.1.2.1.25.3.3.1.2", func(i string, v any) { out["cpu"] = max(n(out["cpu"]), n(v)) })
	if d["type"] == "NAS" || d["type"] == "PC" || d["type"] == "小主机" || d["type"] == "笔记本" || d["type"] == "工控机" {
		for field, col := range map[string]string{"name": "3", "units": "4", "size": "5", "used": "6"} {
			table("storage", field, ".1.3.6.1.2.1.25.2.3.1."+col)
		}
		out["volumes"] = storageRows(tables["storage"])
	}
	if strings.Contains(strings.ToLower(str(out["model"])), "huawei") || d["vendor"] == "Huawei" {
		for f, id := range map[string]string{"cpu": "5", "memory": "7", "temp": "11"} {
			table("hw", f, ".1.3.6.1.4.1.2011.5.25.31.1.1.1.1."+id)
			for i, row := range tables["hw"] {
				a := obj(row)
				a["index"] = i
				v := n(a[f])
				if a[f] != nil && v >= 0 && (v <= 100 || f == "temp" && v < 160) {
					out[f] = max(v, n(out[f]))
				}
			}
		}
		table("moduleVendors", "vendor", ".1.3.6.1.2.1.47.1.1.1.1.12")
		for f, id := range map[string]string{"RX raw": "8", "TX raw": "9", "rxReference": "32", "txReference": "33", "part": "25", "wavelength": "47", "reach": "45", "moduleTemp": "5", "voltageMV": "6", "biasMA": "31", "ddmCode": "18"} {
			table("optics", f, ".1.3.6.1.4.1.2011.5.25.31.1.1.3.1."+id)
		}
		for f, id := range map[string]string{"model": "3", "name": "4", "state": "6", "version": "7", "address": "13"} {
			table("aps", f, ".1.3.6.1.4.1.2011.6.139.13.3.3.1."+id)
		}
		for f, id := range map[string]string{"AP": "4", "channel": "9", "band": "7", "rxRate": "14", "txRate": "15", "roaming": "23", "vid": "24", "address": "25", "SSID": "18", "RSSI": "42", "noise": "43"} {
			table("wifi", f, ".1.3.6.1.4.1.2011.6.139.18.1.2.1."+id)
		}
		for _, k := range []string{"aps", "optics", "hw", "wifi"} {
			for i, r := range tables[k] {
				obj(r)["index"] = i
				if k == "wifi" {
					obj(r)["mac-address"] = stationMAC(i)
				}
				if k == "optics" {
					a := obj(r)
					a["name"] = obj(tables["sensors"][i])["name"]
					a["vendor"] = strings.TrimSpace(str(obj(tables["moduleVendors"][i])["vendor"]))
					for _, key := range []string{"part", "wavelength", "reach", "biasMA", "rxReference", "txReference"} {
						v := strings.TrimSpace(str(a[key]))
						if v == "" || v == "-" {
							delete(a, key)
						} else {
							a[key] = v
						}
					}
					if str(a["moduleTemp"]) == "-255" {
						delete(a, "moduleTemp")
					}
					if n(a["voltageMV"]) <= 0 {
						delete(a, "voltageMV")
					}
					if a["part"] == nil && a["reach"] == nil && a["wavelength"] == nil && n(a["RX raw"]) == -1 && n(a["TX raw"]) == -1 {
						delete(tables[k], i)
						continue
					}
					if a["part"] != nil {
						switch n(a["ddmCode"]) {
						case 1:
							a["ddm"] = false
						case 2:
							a["ddm"] = true
						}
					}

				}
			}
			out[k] = tables[k]
		}
	}
	if strings.Contains(strings.ToLower(str(out["model"])), "cisco") {
		for field, id := range map[string]string{"identity": "6", "interface-name": "7", "platform": "8"} {
			table("cdp", field, ".1.3.6.1.4.1.9.9.23.1.2.1.1."+id)
		}
		for i, row := range tables["cdp"] {
			a := obj(row)
			a["interface"] = byIndex[strings.Split(i, ".")[0]]
			out["neighbors"] = append(out["neighbors"].([]M), a)
		}
	}
	for field, oid := range obj(d["oids"]) {
		if strings.Contains(field, ".") {
			f := strings.SplitN(field, ".", 2)
			table(f[0], f[1], str(oid))
			out[f[0]] = tables[f[0]]
		} else {
			if strings.HasSuffix(str(oid), ".0") {
				if packet, err := g.Get([]string{str(oid)}); err == nil && len(packet.Variables) > 0 {
					out[field] = value(packet.Variables[0])
				}
			} else {
				walk(str(oid), func(i string, v any) { out[field] = v })
			}
		}
	}
	return true
}
func sshProbe(d, p, out M) bool {
	if str(p["fingerprint"]) == "" {
		out["error"] = "需配置 SSH 主机公钥 SHA256 指纹"
		return false
	}
	addr := net.JoinHostPort(str(d["ip"]), first(d["port"], "22"))
	raw, e := net.DialTimeout("tcp", addr, 4*time.Second)
	if e != nil {
		return false
	}
	defer raw.Close()
	raw.SetDeadline(time.Now().Add(8 * time.Second))
	cfg := &ssh.ClientConfig{User: str(p["user"]), Auth: []ssh.AuthMethod{ssh.Password(str(p["password"]))}, HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
		if ssh.FingerprintSHA256(k) != p["fingerprint"] {
			return fmt.Errorf("fingerprint")
		}
		return nil
	}}
	cc, ch, req, e := ssh.NewClientConn(raw, addr, cfg)
	if e != nil {
		return false
	}
	c := ssh.NewClient(cc, ch, req)
	defer c.Close()
	s, e := c.NewSession()
	if e != nil {
		return false
	}
	defer s.Close()
	b, e := s.Output(`uname -sr;cut -d' ' -f1 /proc/uptime;awk '/MemTotal/{t=$2}/MemAvailable/{if(t>0)print (t-$2)*100/t}' /proc/meminfo; LC_ALL=C top -bn2 -d0.3 | awk '/Cpu.s./{x=100-$8} END{print x}'`)
	f := strings.Split(strings.TrimSpace(string(b)), "\n")
	if e != nil || len(f) < 3 {
		return false
	}
	out["model"] = f[0]
	out["uptime"] = f[1]
	out["memory"] = n(f[2])
	if len(f) > 3 {
		out["cpu"] = n(f[3])
	}
	return true
}
