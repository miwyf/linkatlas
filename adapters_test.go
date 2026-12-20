package main

import (
	sn "github.com/gosnmp/gosnmp"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSwitch(t *testing.T) {
	c, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	must(e)
	defer c.Close()
	go func() {
		decoder := &sn.GoSNMP{Version: sn.Version2c, Community: "test", Timeout: time.Second}
		for {
			b := make([]byte, 4096)
			k, a, e := c.ReadFromUDP(b)
			if e != nil {
				return
			}
			req, err := decoder.SnmpDecodePacket(b[:k])
			if err != nil {
				return
			}
			p := &sn.SnmpPacket{Community: req.Community, Version: req.Version, RequestID: req.RequestID, PDUType: sn.GetResponse}
			for _, v := range req.Variables {
				x := sn.SnmpPDU{Name: v.Name, Type: sn.EndOfMibView}
				if req.PDUType == sn.GetRequest {
					x.Type = sn.OctetString
					x.Value = "Huawei switch"
				}
				for oid, val := range map[string]any{".1.3.6.1.2.1.31.1.1.1.1": "XGE1", ".1.3.6.1.2.1.31.1.1.1.15": 10000, ".1.3.6.1.2.1.2.2.1.8": 1, ".1.3.6.1.4.1.2011.5.25.31.1.1.1.1.5": 23, ".1.3.6.1.4.1.2011.6.139.13.3.3.1.4": "AP-01"} {
					if v.Name == oid {
						x.Name = oid + ".1"
						x.Type = sn.Integer
						if _, ok := val.(string); ok {
							x.Type = sn.OctetString
						}
						x.Value = val
					}
				}
				p.Variables = append(p.Variables, x)
			}
			data, e := p.MarshalMsg()
			if e != nil {
				return
			}
			c.WriteToUDP(data, a)
		}
	}()
	out := M{}
	if !snmp(M{"ip": "127.0.0.1", "port": c.LocalAddr().(*net.UDPAddr).Port}, M{"password": "test"}, out) || n(out["cpu"]) != 23 || obj(obj(out["ports"])["XGE1"])["rate"] != "10000M" || obj(obj(out["aps"])["1"])["name"] != "AP-01" {
		t.Fatal(out)
	}
}
func TestServices(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		switch r.URL.Path {
		case "/sdk":
			var x string
			switch {
			case strings.Contains(string(b), "RetrieveServiceContent"):
				x = "<RetrieveServiceContentResponse><returnval><sessionManager>s</sessionManager><viewManager>v</viewManager><rootFolder>root</rootFolder></returnval></RetrieveServiceContentResponse>"
			case strings.Contains(string(b), "CreateContainerView"):
				x = "<CreateContainerViewResponse><returnval>v1</returnval></CreateContainerViewResponse>"
			case strings.Contains(string(b), "RetrievePropertiesEx"):
				x = "<RetrievePropertiesExResponse><returnval><objects><obj type='VirtualMachine'>vm</obj><propSet><name>name</name><val>test</val></propSet></objects></returnval></RetrievePropertiesExResponse>"
			}
			io.WriteString(w, "<Envelope><Body>"+x+"</Body></Envelope>")
		case "/webapi/auth.cgi":
			io.WriteString(w, `{"success":true,"data":{"sid":"mock"}}`)
		case "/webapi/entry.cgi":
			io.WriteString(w, `{"success":true,"data":{"cpu":{"user_load":22,"system_load":1}}}`)
		case "/onvif/device_service":
			io.WriteString(w, `<tds:Model>Cam1</tds:Model>`)
		case "/wsman":
			io.WriteString(w, `<ProductVendor>Microsoft</ProductVendor>`)
		case "/ubus":
			io.WriteString(w, `{"result":[0,{"ubus_rpc_session":"mock","memory":{"free":40,"total":100}}]}`)
		case "/cgi-bin/sysinfoReq.cgi":
			io.WriteString(w, `<modelName>NAS</modelName>`)
		default:
			io.WriteString(w, `{"cpu":44,"data":{"cpu":38}}`)
		}
	}))
	defer s.Close()
	p := M{"selfSigned": true}
	m := M{}
	if !soapESXi(s.URL, p, m) || len(arr(m["vms"])) != 1 {
		t.Fatal(m)
	}
	for _, k := range []string{"agent", "ikuai", "custom", "synology", "openwrt", "onvif", "winrm", "qnap", "http"} {
		out := M{"at": 1, "status": "采集失败"}
		if !service(k, s.URL, M{"path": map[string]string{"ikuai": "/status"}[k], "fields": M{"cpu": "data.cpu"}}, p, out) {
			t.Error(k, out)
		}
	}
}
func TestGraph(t *testing.T) {
	g := M{"maps": A{M{"nodes": A{M{"uid": "a", "id": 1, "name": "a", "x": 40, "y": 169, "ip": "192.168.1.1"}}}}}
	if !valid(g) {
		t.Fatal("valid graph rejected")
	}
	if !cycle(A{M{"from": 1, "to": 2}, M{"from": 2, "to": 3}}, 1, 3, map[string]bool{}) {
		t.Fatal("cycle")
	}
	if uptimeSeconds("2w1d3h1m5s") != 1306865 {
		t.Fatal("uptime")
	}
}

func TestSNMPPrivacy(t *testing.T) {
	for name, want := range map[string]sn.SnmpV3PrivProtocol{"": sn.AES, "AES128": sn.AES, "AES256": sn.AES256, "AES256C": sn.AES256C} {
		if got, ok := snmpPrivacy(M{"privacyProtocol": name}); !ok || got != want {
			t.Fatal(name)
		}
	}
	if _, ok := snmpPrivacy(M{"privacyProtocol": "unknown"}); ok {
		t.Fatal("unknown privacy protocol")
	}
}
