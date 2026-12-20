package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"github.com/gorilla/websocket"
	"golang.org/x/crypto/bcrypt"
	"io/fs"
	"log"
	_ "modernc.org/sqlite"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed web/*
var files embed.FS

type M = map[string]any
type A = []any

func str(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func n(v any) float64 { f, _ := strconv.ParseFloat(str(v), 64); return f }
func obj(v any) M {
	m, _ := v.(M)
	if m == nil {
		return M{}
	}
	return m
}
func arr(v any) A {
	if rows, ok := v.([]M); ok {
		a := make(A, len(rows))
		for i, row := range rows {
			a[i] = row
		}
		return a
	}
	a, _ := v.(A)
	return a
}
func encode(v any) string {
	b, e := json.Marshal(v)
	if e != nil {
		panic(e)
	}
	return string(b)
}
func decode(v string) M { m := M{}; json.Unmarshal([]byte(v), &m); return m }
func now() int64        { return time.Now().Unix() }
func token() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

var db *sql.DB
var vault cipher.AEAD
var mu sync.Mutex
var live = M{}
var sessions = M{}
var fails = map[string][]int64{}
var kick = make(chan bool, 1)

func refresh() {
	select {
	case kick <- true:
	default:
	}
}
func must(e error) {
	if e != nil {
		panic(e)
	}
}

var dataDir string

func databaseSize(dir string) (M, error) {
	sizes := M{}
	var total int64
	for _, suffix := range []string{"", "-wal", "-shm"} {
		name := "atlas.db" + suffix
		info, err := os.Stat(dir + "/" + name)
		if suffix != "" && os.IsNotExist(err) {
			sizes[name] = int64(0)
			continue
		}
		if err != nil {
			return nil, err
		}
		sizes[name] = info.Size()
		total += info.Size()
	}
	sizes["total"] = total
	return sizes, nil
}

func initDB(path string) {
	dataDir = path
	var e error
	db, e = sql.Open("sqlite", path+"/atlas.db")
	must(e)
	db.SetMaxOpenConns(1)
	_, e = db.Exec(`pragma journal_mode=WAL;pragma busy_timeout=6000;
create table if not exists kv(k text primary key,v text not null);
create table if not exists history(id text,t integer,status text,ms real,loss real,rx real,tx real,cpu real,temp real,bytesin real,bytesout real,details text);
create index if not exists h1 on history(id,t);
create table if not exists events(t integer,id text,msg text,ack integer default 0);
create index if not exists event_device on events(id,t);
create table if not exists users(name text primary key,pw text,role text);`)
	must(e)
	_, e = db.Exec(keySchema)
	must(e)
	k, e := os.ReadFile(path + "/key")
	if os.IsNotExist(e) {
		k = make([]byte, 32)
		rand.Read(k)
		must(os.WriteFile(path+"/key", k, 0600))
	} else {
		must(e)
	}
	b, e := aes.NewCipher(k)
	must(e)
	vault, e = cipher.NewGCMWithRandomNonce(b)
	must(e)
	var count int
	must(db.QueryRow("select count(*) from users").Scan(&count))
	if count == 0 {
		pw, e := os.ReadFile(path + "/initial")
		if os.IsNotExist(e) {
			password := os.Getenv("ATLAS_ADMIN_PASSWORD")
			if password == "" || password == "CHANGE_ME_FIRST" {
				log.Fatal("Set ATLAS_ADMIN_PASSWORD for the first start")
			}
			must(user("admin", password, "admin"))
		} else {
			must(e)
			must(user("admin", strings.TrimSpace(string(pw)), "admin"))
			must(os.Remove(path + "/initial"))
		}
	}
	if get("graph")["maps"] == nil {
		put("graph", M{"maps": A{M{"name": "主网络", "nodes": A{}, "edges": A{}}}, "rev": 1, "interval": 30, "retention": 90})
	}
}
func user(name, pw, role string) error {
	if name == "" || len(pw) < 12 || len(pw) > 72 || !(role == "viewer" || role == "admin") || name == "admin" && role != "admin" {
		return fmt.Errorf("用户或密码格式错误")
	}
	hash, e := bcrypt.GenerateFromPassword([]byte(pw), 12)
	if e != nil {
		return e
	}
	_, e = db.Exec("insert or replace into users values(?,?,?)", name, string(hash), role)
	return e
}
func put(k string, v any) {
	s := encode(v)
	if k == "secrets" {
		s = base64.StdEncoding.EncodeToString(vault.Seal(nil, nil, []byte(s), []byte(k)))
	}
	_, e := db.Exec("insert or replace into kv values(?,?)", k, s)
	must(e)
}
func get(k string) M {
	var v string
	if db.QueryRow("select v from kv where k=?", k).Scan(&v) != nil {
		return M{}
	}
	if k == "secrets" {
		b, e := base64.StdEncoding.DecodeString(v)
		must(e)
		b, e = vault.Open(nil, nil, b, []byte(k))
		must(e)
		v = string(b)
	}
	return decode(v)
}
func query(q string, a ...any) A {
	rows, e := db.Query(q, a...)
	must(e)
	defer rows.Close()
	out := A{}
	cols, _ := rows.Columns()
	for rows.Next() {
		m := M{}
		vs := make([]any, len(cols))
		for i := range cols {
			vs[i] = new(any)
		}
		must(rows.Scan(vs...))
		for i, c := range cols {
			m[c] = *(vs[i].(*any))
		}
		out = append(out, m)
	}
	return out
}
func event(id, msg string) {
	_, e := db.Exec("insert into events(t,id,msg) values(?,?,?)", now(), id, msg)
	must(e)
}
func respond(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func denied(w http.ResponseWriter, msg string, code int) { http.Error(w, msg, code) }
func login(w http.ResponseWriter, r *http.Request, x M) {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	mu.Lock()
	ts := fails[ip]
	if len(ts) > 0 && now()-ts[0] > 300 {
		ts = nil
	}
	if len(ts) >= 8 {
		mu.Unlock()
		denied(w, "稍后重试", 429)
		return
	}
	fails[ip] = append(ts, now())
	mu.Unlock()
	var pw, role string
	name := str(x["name"])
	if db.QueryRow("select pw,role from users where name=?", name).Scan(&pw, &role) != nil || bcrypt.CompareHashAndPassword([]byte(pw), []byte(str(x["password"]))) != nil {
		denied(w, "登录失败", 401)
		return
	}
	t := token()
	mu.Lock()
	delete(fails, ip)
	sessions[t] = M{"name": name, "role": role, "until": now() + 86400}
	mu.Unlock()
	http.SetCookie(w, &http.Cookie{Name: "atlas", Value: t, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/", MaxAge: 86400})
	respond(w, true)
}
func session(r *http.Request) M {
	c, e := r.Cookie("atlas")
	if e != nil {
		return nil
	}
	mu.Lock()
	defer mu.Unlock()
	s := obj(sessions[c.Value])
	if n(s["until"]) < float64(now()) {
		delete(sessions, c.Value)
		return nil
	}
	return s
}
func snapshot() M {
	mu.Lock()
	defer mu.Unlock()
	return M{"reports": pushSnapshot(), "live": live, "at": now(), "rev": get("graph")["rev"]}
}
func publicProfile(id string, p M) M {
	view := keep(p, "driver host user port version auth privacyProtocol scheme selfSigned fingerprint kind chat")
	view["id"] = id
	return view
}

func api(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != "POST" || r.Header.Get("X-Atlas") != "1" || r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "https://"+r.Host {
		denied(w, "无效来源", 403)
		return
	}
	x := M{}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<20)).Decode(&x) != nil {
		denied(w, "无效请求", 400)
		return
	}
	op := strings.TrimPrefix(r.URL.Path, "/api/")
	if op == "login" {
		login(w, r, x)
		return
	}
	s := session(r)
	if s == nil {
		denied(w, "请登录", 401)
		return
	}
	admin := s["role"] == "admin"
	id := str(x["id"])
	switch op {
	case "logout":
		c, _ := r.Cookie("atlas")
		mu.Lock()
		delete(sessions, c.Value)
		mu.Unlock()
		respond(w, true)
	case "init":
		g := get("graph")
		profiles := A{}
		if admin {
			for k, v := range get("secrets") {
				profiles = append(profiles, publicProfile(k, obj(v)))
			}
		}
		respond(w, M{"session": s, "graph": g, "runtime": snapshot(), "profiles": profiles, "version": "1.6.21"})
	case "daily":
		respond(w, dayReport(get("graph"), int(n(x["index"])), int(n(x["days"])), now()))
	case "events":
		respond(w, query("select rowid as num,* from events order by rowid desc limit 400"))
	case "wanHealth":
		respond(w, M{"trend": wanTrend(id)})
	case "history":
		days := max(1, min(366, int(n(x["days"]))))
		since := now() - int64(days)*86400
		var oldest int64
		_ = db.QueryRow("select coalesce(min(t),?) from history where id=? and t>?", now(), id, since).Scan(&oldest)
		step := max(int64(1), (now()-oldest)/600)
		respond(w, M{"series": query("select t,status,ms,loss,rx,tx,cpu,temp,details from history where id=? and t>? order by t desc limit 720", id, since), "days": query("select date(t,'unixepoch','+8 hours') as day,sum(bytesin) as rx,sum(bytesout) as tx,round(100*avg(case when status='离线' or loss>=100 then 0 when loss is not null or json_extract(details,'$.wan') is not 1 then status in ('在线','异常') end),2) as uptime,round(avg(ms),1) as latency from history where id=? and t>? group by day order by day desc", id, since), "trend": query("select max(t) as t,avg(ms) as ms,avg(loss) as loss,avg(rx) as rx,avg(tx) as tx,avg(cpu) as cpu,avg(json_extract(details,'$.memory')) as memory,avg(temp) as temp,avg(json_extract(details,'$.jitter')) as jitter,avg(json_extract(details,'$.rxDbm')) as rxDbm,avg(json_extract(details,'$.txDbm')) as txDbm,round(100*avg(case when status='离线' or loss>=100 then 0 when loss is not null or json_extract(details,'$.wan') is not 1 then status in ('在线','异常') end),2) as availability from history where id=? and t>? group by cast(t/? as integer) order by t", id, since, step)})
	default:
		if !admin {
			denied(w, "只读账户", 403)
			return
		}
		switch op {
		case "install", "uninstall":
			issueCommand(w, r, x)
		case "pair":
			pairAgent(w, r, x)
		case "save":
			mu.Lock()
			defer mu.Unlock()
			g := get("graph")
			if n(x["rev"]) != n(g["rev"]) {
				denied(w, "配置已更新，请刷新后重试", 409)
				return
			}
			for _, raw := range arr(x["maps"]) {
				links := arr(obj(raw)["edges"])
				for _, l := range links {
					edge := obj(l)
					if edge["aux"] != true && cycle(links, edge["to"], edge["from"], map[string]bool{}) {
						denied(w, "请把环路标记为冗余链路", 400)
						return
					}
				}
			}
			if !valid(x) {
				denied(w, "拓扑数据无效，请检查设备、线路及地址", 400)
				return
			}
			x["rev"] = n(g["rev"]) + 1
			put("graph", x)
			prunePush(x)
			event("system", "更新拓扑或监测设置 · "+str(s["name"]))
			respond(w, x["rev"])
			refresh()
		case "profile":
			mu.Lock()
			defer mu.Unlock()
			p := get("secrets")
			if id == "" || (x["remove"] != true && x["driver"] != "notify" && x["driver"] != "snmp" && !local(str(x["host"]))) {
				denied(w, "缺少模板名", 400)
				return
			}
			if x["remove"] == true {
				delete(p, id)
			} else {
				if x["edit"] == true {
					old, ok := p[id].(M)
					if !ok || old["driver"] != x["driver"] {
						denied(w, "模板已删除或类型已改变，请刷新", 409)
						return
					}
					for _, key := range []string{"password", "privacy", "token", "url"} {
						if str(old[key]) != "" && str(x[key]) == "" && (str(old["host"]) != str(x["host"]) || str(old["kind"]) != str(x["kind"]) || (key == "token" && str(x["url"]) != "" && x["url"] != old["url"])) {
							denied(w, "更换目标时请重新填写相关密码、令牌或通知地址", 400)
							return
						}
						if str(x[key]) == "" {
							delete(x, key)
						}
					}
					for key, val := range old {
						if _, ok := x[key]; !ok {
							x[key] = val
						}
					}
				} else if _, exists := p[id]; exists {
					denied(w, "同名模板已存在，请使用编辑", 409)
					return
				}
				delete(x, "edit")
				if x["driver"] == "ros-api-ssl" {
					if _, err := routerTLS(str(x["host"]), pinText(x)); err != nil {
						denied(w, err.Error(), 400)
						return
					}
				}
				if x["driver"] == "snmp" && x["version"] == "3" {
					if _, ok := snmpPrivacy(x); !ok || (strings.HasPrefix(str(x["privacyProtocol"]), "AES256") && (str(x["privacy"]) == "" || str(x["password"]) == "")) {
						denied(w, "请检查 SNMPv3 加密协议和两项密码", 400)
						return
					}
				}
				if port := str(x["port"]); port != "" {
					if v, err := strconv.Atoi(port); err != nil || v < 1 || v > 65535 {
						denied(w, "端口范围为 1–65535", 400)
						return
					}
				}
				p[id] = x
			}
			put("secrets", p)
			event("system", "更新采集或通知模板 · "+id)
			respond(w, true)
			refresh()
		case "keys", "createKey", "revokeKey":
			manageKeys(w, op, x)
		case "users":
			respond(w, query("select name,role from users"))
		case "user":
			if x["remove"] == true && id != "admin" && id != s["name"] {
				db.Exec("delete from users where name=?", id)
			} else if user(id, str(x["password"]), str(x["role"])) != nil {
				denied(w, "密码须为 12 至 72 字节，admin 必须保留管理员角色", 400)
				return
			}
			mu.Lock()
			for k, v := range sessions {
				if obj(v)["name"] == id {
					delete(sessions, k)
				}
			}
			mu.Unlock()
			respond(w, true)
		case "ack":
			db.Exec("update events set ack=1 where rowid=?", int(n(x["num"])))
			respond(w, true)
		case "refresh":
			refresh()
			respond(w, true)
		case "test":
			respond(w, probe(x, get("graph"), get("secrets")))
		case "notify":
			respond(w, notify("LinkAtlas 通知测试"))
		case "wol":
			respond(w, wake(str(x["mac"])))
		case "databaseSize":
			sizes, err := databaseSize(dataDir)
			if err != nil {
				denied(w, "无法读取数据库大小", 500)
				return
			}
			respond(w, sizes)
		case "backup":
			backup(w)
		default:
			denied(w, "无此操作", 404)
		}
	}
}
func main() {
	path := os.Getenv("ATLAS_DATA")
	if path == "" {
		path = "/data"
	}
	if os.Getenv("ATLAS_AUTO_TLS") == "1" {
		must(ensureTLS(path, os.Getenv("LISTEN")))
	}
	initDB(path)
	os.Unsetenv("ATLAS_ADMIN_PASSWORD")
	_ = get("secrets")
	defer db.Close()
	sub, _ := fs.Sub(files, "web")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/v1/", readAPI)
	mux.HandleFunc("/api/v1/linkatlas-skill.zip", downloadSkill)
	mux.HandleFunc("/api/v1/SKILL.md", downloadSkill)
	mux.HandleFunc("/api/", api)
	mux.HandleFunc("/install/claim", claim)
	mux.HandleFunc("/install/", installer)
	mux.HandleFunc("/report", receiveAgent)
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) { respond(w, M{"ok": db.Ping() == nil}) })
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		if session(r) == nil {
			denied(w, "", 401)
			return
		}
		up := websocket.Upgrader{}
		c, e := up.Upgrade(w, r, nil)
		if e != nil {
			return
		}
		defer c.Close()
		for session(r) != nil {
			c.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if c.WriteJSON(snapshot()) != nil {
				return
			}
			time.Sleep(5 * time.Second)
		}
	})
	go poll()
	server := http.Server{Addr: os.Getenv("LISTEN"), Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		mux.ServeHTTP(w, r)
	}), ReadHeaderTimeout: 6 * time.Second, ReadTimeout: 25 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServeTLS(path+"/cert.pem", path+"/key.pem"))
}

func wanTrend(id string) A {
	since := now() - 86400
	return query("select max(t) as t,avg(ms) as ms,count(case when status='离线' or loss is not null then 1 end) as samples,sum(case when status!='离线' and loss<100 then 1 else 0 end) as passed from history where id=? and t>? group by cast(t/600 as integer) order by t", id, since)
}
