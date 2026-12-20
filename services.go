package main

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"time"
)

func xmlText(s string) string { var b bytes.Buffer; xml.EscapeText(&b, []byte(s)); return b.String() }
func soapESXi(base string, p, out M) bool {
	c := client(p)
	c.Jar, _ = cookiejar.New(nil)
	callXML := func(method, body string) []byte {
		r, _ := http.NewRequest("POST", base+"/sdk", strings.NewReader(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><s:Body><`+method+` xmlns="urn:vim25">`+body+"</"+method+"></s:Body></s:Envelope>"))
		r.Header.Set("Content-Type", "text/xml; charset=utf-8")
		r.Header.Set("SOAPAction", "urn:vim25/6.5")
		resp, e := c.Do(r)
		if e != nil {
			return nil
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return nil
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 6<<20))
		return b
	}
	var info struct {
		R struct {
			Session   string `xml:"sessionManager"`
			Collector string `xml:"propertyCollector"`
			View      string `xml:"viewManager"`
			Root      string `xml:"rootFolder"`
			Name      string `xml:"about>fullName"`
		} `xml:"Body>RetrieveServiceContentResponse>returnval"`
	}
	if xml.Unmarshal(callXML("RetrieveServiceContent", `<_this type="ServiceInstance">ServiceInstance</_this>`), &info) != nil || info.R.Session == "" {
		return false
	}
	ref := func(kind, id string) string { return `<_this type="` + kind + `">` + xmlText(id) + "</_this>" }
	session := ref("SessionManager", info.R.Session)
	if len(callXML("Login", session+"<userName>"+xmlText(str(p["user"]))+"</userName><password>"+xmlText(str(p["password"]))+"</password>")) == 0 {
		return false
	}
	defer callXML("Logout", session)
	out["version"] = info.R.Name
	var view struct {
		ID string `xml:"Body>CreateContainerViewResponse>returnval"`
	}
	xml.Unmarshal(callXML("CreateContainerView", ref("ViewManager", info.R.View)+`<container type="Folder">`+xmlText(info.R.Root)+`</container><type>HostSystem</type><type>VirtualMachine</type><type>Datastore</type><recursive>true</recursive>`), &view)
	if view.ID == "" {
		return false
	}
	defer callXML("DestroyView", ref("ContainerView", view.ID))
	return retrieveInventory(callXML, ref("PropertyCollector", info.R.Collector), view.ID, out)
}
func siteProbe(read func(string, M) []M, port M, name string) {
	host := str(port["domain"])
	if !regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9.-]{1,250}$").MatchString(host) {
		return
	}
	r := read("ping", M{"address": host, "interface": name, "count": "2", "interval": "400ms"})
	port["siteICMP"] = "无结果"
	port["dnsTest"] = "无结果"
	if len(r) > 0 {
		a := r[len(r)-1]
		if net.ParseIP(str(a["host"])) != nil {
			port["dnsTest"] = "路由器已解析"
		}
		if a["received"] != nil {
			port["siteICMP"] = fmt.Sprintf("%v/%v", a["received"], a["sent"])
		}
	}
	if port["httpsCheck"] != true {
		return
	}
	localAddr := strings.Split(str(port["address"]), "/")[0]
	if net.ParseIP(localAddr) == nil {
		return
	}
	target := url.URL{Scheme: "https", Host: host, Path: "/"}
	port["httpsResult"] = "未确认"
	result := read("tool/fetch", M{"url": target.String(), "src-address": localAddr, "output": "none", "check-certificate": "yes", "http-max-redirect-count": "0", "duration": "4s"})
	for _, m := range result {
		if m["status"] == "finished" {
			port["httpsResult"] = "源地址请求成功"
		}
	}
}
func dateStamp(t int64) string { return time.Unix(t, 0).UTC().Add(8 * time.Hour).Format("2006-01-02") }
