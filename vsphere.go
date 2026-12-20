package main

import (
	"encoding/hex"
	"encoding/xml"
	"net"
	"sort"
	"strings"
)

type vimProperty struct {
	Name string `xml:"name"`
	Val  struct {
		Text string `xml:",chardata"`
		Nics []struct {
			MAC     string   `xml:"macAddress"`
			Network string   `xml:"network"`
			IPs     []string `xml:"ipAddress"`
		} `xml:"GuestNicInfo"`
		Devices []struct {
			MAC     string `xml:"macAddress"`
			Network string `xml:"backing>deviceName"`
		} `xml:"VirtualDevice"`
		Groups []struct {
			Name   string `xml:"spec>name"`
			Switch string `xml:"spec>vswitchName"`
			VLAN   string `xml:"spec>vlanId"`
		} `xml:"HostPortGroup"`
		Switches []struct {
			Name    string   `xml:"name"`
			Uplinks []string `xml:"pnic"`
		} `xml:"HostVirtualSwitch"`
		Ports []struct {
			Name  string `xml:"device"`
			MAC   string `xml:"mac"`
			Speed string `xml:"linkSpeed>speedMb"`
		} `xml:"PhysicalNic"`
	} `xml:"val"`
}
type vimObject struct {
	Ref struct {
		Kind string `xml:"type,attr"`
		ID   string `xml:",chardata"`
	} `xml:"obj"`
	Props []vimProperty `xml:"propSet"`
}
type vimPage struct {
	Token   string      `xml:"token"`
	Objects []vimObject `xml:"objects"`
}

func retrieveInventory(call func(string, string) []byte, collector, view string, out M) bool {
	prop := func(kind, fields string) string {
		return "<propSet><type>" + kind + "</type><pathSet>" + strings.Join(strings.Fields(fields), "</pathSet><pathSet>") + "</pathSet></propSet>"
	}
	spec := prop("VirtualMachine", "name config.instanceUuid config.uuid config.guestFullName config.hardware.device config.hardware.numCPU config.hardware.memoryMB guest.ipAddress guest.net guest.toolsRunningStatus runtime.powerState summary.quickStats.overallCpuUsage summary.quickStats.hostMemoryUsage summary.storage.committed") +
		prop("HostSystem", "name summary.hardware.model summary.hardware.numCpuCores summary.hardware.cpuMhz summary.hardware.memorySize summary.quickStats.overallCpuUsage summary.quickStats.overallMemoryUsage config.network.portgroup config.network.vswitch config.network.pnic") +
		prop("Datastore", "name summary.capacity summary.freeSpace")
	body := collector + "<specSet>" + spec + `<objectSet><obj type="ContainerView">` + xmlText(view) + `</obj><skip>true</skip><selectSet xsi:type="TraversalSpec"><type>ContainerView</type><path>view</path><skip>false</skip></selectSet></objectSet></specSet><options><maxObjects>128</maxObjects></options>`
	method := "RetrievePropertiesEx"
	objects := []vimObject{}
	seen := map[string]bool{}
	for {
		var response struct {
			Page vimPage `xml:"Body>RetrievePropertiesExResponse>returnval"`
			More vimPage `xml:"Body>ContinueRetrievePropertiesExResponse>returnval"`
		}
		if xml.Unmarshal(call(method, body), &response) != nil {
			return false
		}
		page := response.Page
		if method != "RetrievePropertiesEx" {
			page = response.More
		}
		if len(page.Objects) == 0 {
			return false
		}
		objects = append(objects, page.Objects...)
		if page.Token == "" {
			break
		}
		if seen[page.Token] || len(seen) >= 32 {
			return false
		}
		seen[page.Token] = true
		method = "ContinueRetrievePropertiesEx"
		body = collector + "<token>" + xmlText(page.Token) + "</token>"
	}
	return parseInventory(objects, out)
}

func parseInventory(objects []vimObject, out M) bool {
	guests, groups, switches, stores := A{}, A{}, A{}, A{}
	ports := M{}
	host := false
	for _, o := range objects {
		f := M{}
		nics := A{}
		seen := map[string]M{}
		add := func(mac, network string, ips []string) {
			key := normalMAC(mac)
			if key == "" {
				return
			}
			row := seen[key]
			if row == nil {
				row = M{"mac": key}
				nics = append(nics, row)
				seen[key] = row
			}
			if network != "" {
				row["network"] = network
			}
			for _, ip := range ips {
				if local(ip) && net.ParseIP(ip).To4() != nil {
					row["ip"] = ip
					break
				}
			}
		}
		for _, kv := range o.Props {
			v := kv.Val
			parts := strings.Split(kv.Name, ".")
			f[parts[len(parts)-1]] = strings.TrimSpace(v.Text)
			for _, nic := range v.Devices {
				add(nic.MAC, nic.Network, nil)
			}
			for _, nic := range v.Nics {
				add(nic.MAC, nic.Network, nic.IPs)
			}
			for _, g := range v.Groups {
				groups = append(groups, M{"name": g.Name, "vSwitch": g.Switch, "vlan": g.VLAN})
			}
			for _, s := range v.Switches {
				var ups []string
				for _, p := range s.Uplinks {
					ups = append(ups, strings.TrimPrefix(p, "key-vim.host.PhysicalNic-"))
				}
				switches = append(switches, M{"name": s.Name, "uplink": strings.Join(ups, " / ")})
			}
			for _, p := range v.Ports {
				ports[p.Name] = M{"name": p.Name, "up": n(p.Speed) > 0, "rate": first(p.Speed, "0") + "M", "mac": p.MAC}
			}
		}
		switch o.Ref.Kind {
		case "VirtualMachine":
			id := first(f["instanceUuid"], f["uuid"], o.Ref.ID)
			if id == "" || str(f["name"]) == "" {
				continue
			}
			v := keep(f, "name powerState overallCpuUsage hostMemoryUsage numCPU memoryMB toolsRunningStatus committed")
			v["vmid"] = id
			v["os"] = f["guestFullName"]
			v["nics"] = nics
			if ip := str(f["ipAddress"]); local(ip) && net.ParseIP(ip).To4() != nil {
				v["ip"] = ip
				v["ipSource"] = "Tools"
			}
			guests = append(guests, v)
		case "HostSystem":
			host = true
			out["model"] = f["model"]
			out["identity"] = f["name"]
			if capacity := n(f["numCpuCores"]) * n(f["cpuMhz"]); capacity > 0 && f["overallCpuUsage"] != nil {
				out["cpu"] = 100 * n(f["overallCpuUsage"]) / capacity
			}
			if n(f["memorySize"]) > 0 && f["overallMemoryUsage"] != nil {
				out["memory"] = 104857600 * n(f["overallMemoryUsage"]) / n(f["memorySize"])
			}
		case "Datastore":
			total := n(f["capacity"])
			if total > 0 && f["freeSpace"] != nil {
				stores = append(stores, M{"name": f["name"], "总量 GiB": total / (1 << 30), "可用 GiB": n(f["freeSpace"]) / (1 << 30), "使用率 %": 100 * (1 - n(f["freeSpace"])/total)})
			}
		}
	}
	if !host && len(guests) == 0 {
		return false
	}
	for _, a := range guests {
		v := obj(a)
		for _, nic := range arr(v["nics"]) {
			nic := obj(nic)
			for _, pg := range groups {
				g := obj(pg)
				if g["name"] == nic["network"] {
					nic["vSwitch"] = g["vSwitch"]
					nic["vlan"] = g["vlan"]
				}
			}
			if v["ip"] == nil && nic["ip"] != nil {
				v["ip"] = nic["ip"]
				v["ipSource"] = "Tools"
			}
		}
	}
	sort.SliceStable(guests, func(i, j int) bool { return str(obj(guests[i])["name"]) < str(obj(guests[j])["name"]) })
	out["vms"] = guests
	out["portGroups"] = groups
	out["vSwitches"] = switches
	out["volumes"] = stores
	out["ports"] = ports
	return true
}
func normalMAC(v string) string {
	s := strings.NewReplacer(":", "", "-", "", ".", "").Replace(v)
	if len(s) != 12 {
		return ""
	}
	buf, err := hex.DecodeString(s)
	hw := net.HardwareAddr(buf)
	if err != nil || hw[0]&1 != 0 || hw.String() == "00:00:00:00:00:00" {
		return ""
	}
	return hw.String()
}
