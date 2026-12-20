package main

import "fmt"

// Use only observed, active Ethernet speeds. A different peer may also explain a decrease.
func portHealth(id string, p, o M) {
	peak := n(o["peakMbps"])
	if o["peakMbps"] == nil {
		rows := query("select max(cast(json_extract(details,'$.rate') as real)) as peak from history where id=? and json_extract(details,'$.up')=1 and json_extract(details,'$.rate') glob '[0-9]*M'", id)
		if len(rows) > 0 {
			peak = n(obj(rows[0])["peak"])
		}
	}
	up := isTrue(p["up"])
	speed := n(p["mbps"])
	if up {
		peak = max(peak, speed)
	}
	p["peakMbps"] = peak
	t := n(p["at"])
	start := n(o["windowStart"])
	flips := n(o["flips"])
	if start == 0 || t-start >= 600 {
		start = t
		flips = 0
	}
	if o["up"] != nil && isTrue(o["up"]) != up {
		flips++
	}
	p["windowStart"] = start
	p["flips"] = flips
	issues := ""
	if up && speed > 0 && speed < peak {
		issues = fmt.Sprintf("速率低于历史峰值 %gM → %gM，核对对端、节能模式和线缆。", peak, speed)
	}
	if flips >= 4 {
		issues += "10 分钟内多次通断，检查接头、供电和对端重启记录。"
	}
	delta := 0.
	for _, k := range []string{"errorsIn", "errorsOut"} {
		if p[k] != nil && o[k] != nil {
			delta += max(0, n(p[k])-n(o[k]))
		}
	}
	if delta > 0 {
		issues += "错误计数增长，检查链路质量和双工设置。"
		p["newErrors"] = delta
	}
	if issues != "" {
		p["diagnosis"] = issues
	}
}
