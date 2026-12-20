package main

import (
	"strings"
	"testing"
)

func TestESXiInventoryPages(t *testing.T) {
	out := M{}
	page := func(name, body string) []byte {
		return []byte("<Envelope><Body><" + name + "Response><returnval>" + body + "</returnval></" + name + "Response></Body></Envelope>")
	}
	call := func(name, body string) []byte {
		if name == "RetrievePropertiesEx" {
			return page(name, `<token>a&amp;b</token><objects><obj type="VirtualMachine">vm-7</obj>
 <propSet><name>name</name><val>Lab</val></propSet>
 <propSet><name>config.instanceUuid</name><val>abc-123</val></propSet>
 <propSet><name>runtime.powerState</name><val>poweredOn</val></propSet>
 <propSet><name>config.hardware.device</name><val><VirtualDevice><backing><deviceName>LabPG</deviceName></backing><macAddress>00:50:56:01:02:ab</macAddress></VirtualDevice></val></propSet>
 <propSet><name>guest.net</name><val><GuestNicInfo><macAddress>00:50:56:01:02:AB</macAddress><ipAddress>fe80::1</ipAddress><ipAddress>192.168.0.3</ipAddress></GuestNicInfo></val></propSet></objects>`)
		}
		if name != "ContinueRetrievePropertiesEx" || !strings.Contains(body, "a&amp;b") {
			t.Fatal(name, body)
		}
		return page(name, `<objects><obj type="HostSystem">host-1</obj>
 <propSet><name>summary.hardware.numCpuCores</name><val>4</val></propSet>
 <propSet><name>summary.hardware.cpuMhz</name><val>2000</val></propSet>
 <propSet><name>summary.quickStats.overallCpuUsage</name><val>2000</val></propSet>
 <propSet><name>summary.hardware.memorySize</name><val>2147483648</val></propSet>
 <propSet><name>summary.quickStats.overallMemoryUsage</name><val>1024</val></propSet>
 <propSet><name>config.network.portgroup</name><val><HostPortGroup><spec><name>LabPG</name><vswitchName>vSwitch0</vswitchName><vlanId>0</vlanId></spec></HostPortGroup></val></propSet>
 <propSet><name>config.network.pnic</name><val><PhysicalNic><device>vmnic0</device><linkSpeed><speedMb>10000</speedMb></linkSpeed></PhysicalNic></val></propSet>
 <propSet><name>config.network.vswitch</name><val><HostVirtualSwitch><name>vSwitch0</name><pnic>key-vim.host.PhysicalNic-vmnic0</pnic></HostVirtualSwitch></val></propSet></objects>
 <objects><obj type="Datastore">ds</obj><propSet><name>summary.capacity</name><val>100</val></propSet><propSet><name>summary.freeSpace</name><val>20</val></propSet></objects>`)
	}
	if !retrieveInventory(call, "", "view", out) {
		t.Fatal(out)
	}
	v := obj(arr(out["vms"])[0])
	nic := obj(arr(v["nics"])[0])
	if n(out["cpu"]) != 25 || n(out["memory"]) != 50 || v["vmid"] != "abc-123" || v["ip"] != "192.168.0.3" || len(arr(v["nics"])) != 1 || nic["vlan"] != "0" || nic["vSwitch"] != "vSwitch0" || obj(obj(out["ports"])["vmnic0"])["up"] != true || obj(arr(out["vSwitches"])[0])["uplink"] != "vmnic0" || n(obj(arr(out["volumes"])[0])["使用率 %"]) != 80 {
		t.Fatal(out)
	}
	if retrieveInventory(func(a, b string) []byte { return call("RetrievePropertiesEx", b) }, "", "", M{}) {
		t.Fatal("incomplete page accepted")
	}
}
func TestVMMatch(t *testing.T) {
	mac := "00:50:56:01:02:ab"
	saved := M{"key": "manual", "manual": true, "mac": "0050.5601.02AB"}
	host := M{"guests": A{saved}}
	vm := func(id string) M { return M{"vmid": id, "powerState": "poweredOn", "nics": A{M{"mac": mac}}} }
	a := mergeGuests(host, M{"vms": A{vm("1")}}, map[string]string{mac: "192.168.1.2"})
	if len(a) != 1 || obj(a[0])["key"] != "manual" || obj(a[0])["ip"] != "192.168.1.2" {
		t.Fatal(a)
	}
	a = mergeGuests(host, M{"vms": A{vm("1"), vm("2")}}, nil)
	if len(a) != 3 {
		t.Fatal(a)
	}
	saved["vmid"] = "1"
	delete(saved, "mac")
	a = mergeGuests(host, M{"vms": A{vm("1")}}, nil)
	if len(a) != 1 || obj(a[0])["key"] != "manual" {
		t.Fatal(a)
	}
	if normalMAC("00:50:56:01:02:1x") != "" {
		t.Fatal("invalid MAC")
	}
}
func TestVMPowerAndPing(t *testing.T) {
	cfg := M{"ip": "192.168.1.2", "monitor": true}
	calls := 0
	fail := func(string) (float64, float64) { calls++; return 0, 100 }
	for p, s := range map[string]string{"poweredOff": "已关机", "suspended": "已挂起"} {
		if guestStatus(M{"powerState": p}, cfg, nil, fail)["status"] != s || calls != 0 {
			t.Fatal(p)
		}
	}
	a := guestStatus(M{}, cfg, nil, fail)
	b := guestStatus(M{}, cfg, a, fail)
	if a["status"] != "复核中" || b["status"] != "离线" {
		t.Fatal(a, b)
	}
	cfg["ip"] = "192.168.1.3"
	if guestStatus(M{}, cfg, b, fail)["status"] != "复核中" {
		t.Fatal("IP changed")
	}
}
