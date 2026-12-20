# LinkAtlas

自托管网络拓扑与实时监控系统 · Self-hosted Network Topology & Monitoring

## Docker 镜像部署（推荐 1Panel 编排）

默认使用镜像 `ghcr.io/miwyf/linkatlas:latest`，支持 Linux x86-64 和 ARM64。Go 服务内嵌前端和 SQLite，无需安装 Node.js、Go 或外部数据库。使用宿主机网络，请选择一台能访问待监控设备的 Linux 主机，确认 HTTPS 端口 `18443` 空闲。仅向可信管理网络开放。

### 准备数据目录

所有模板均将编排目录下的 `./data` 挂载到容器的 `/data`，数据库、密钥和证书保存在同一目录。

**首次安装** 在宿主机进入编排文件所在目录，执行以下命令。1Panel 用户请先确认编排的实际保存目录，在启动容器前创建子目录并授权。

```sh
sudo install -d -m 700 -o 65532 -g 65532 ./data
```

**已有部署** 先核对原容器的 `/data` 挂载。原来使用 `./data` 的实例在原目录升级即可，删除旧模板的 `ATLAS_DATA` 变量，沿用已有账号。使用其他路径或 Docker 命名卷的实例，请先停机并完整备份，将原数据复制到空的 `./data`，保留文件权限和所有者，确认 `atlas.db`、`key`、`cert.pem`、`key.pem` 齐全后再启动。验证登录和拓扑数据后再处理旧卷。

### 1Panel

1. 打开 **容器 → 编排 → 创建编排**，名称填 `linkatlas`，选择编辑 Compose 内容。
2. 粘贴以下 YAML。在编排的环境变量中填写下方两个变量。若面板没有环境变量输入框，可直接把 `LISTEN` 的整个值改为 `"服务器内网地址:18443"`，把 `ATLAS_ADMIN_PASSWORD` 的整个值替换为随机密码。请勿保留占位文字。
3. 启动编排，访问 `https://服务器内网地址:18443`。首次启动自动生成自签名证书，浏览器会提示证书未受信任。确认访问的是自己的主机后，使用 `admin` 和设置的初始密码登录。
4. 在 **系统设置 → 用户权限** 重设 admin 密码。删除编排中的初始密码变量或清空该值，保留原编排名和数据卷，重新部署。后续重建不会重设已有账号。

```yaml
services:
  linkatlas:
    image: ghcr.io/miwyf/linkatlas:latest
    network_mode: host
    environment:
      LISTEN: "${ATLAS_BIND:?Set ATLAS_BIND to the server LAN address}:18443"
      ATLAS_ADMIN_PASSWORD: "${ATLAS_ADMIN_PASSWORD:-}"
      TZ: Asia/Shanghai
    volumes:
      - ./data:/data
    read_only: true
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    mem_limit: 512m
    restart: unless-stopped
    logging:
      options:
        max-size: "5m"
        max-file: "3"
```

**首次启动的环境变量**（命令行部署时写入同目录的 `.env`）

```dotenv
ATLAS_BIND=替换为宿主机的内网IPv4地址
ATLAS_ADMIN_PASSWORD=CHANGE_ME_FIRST
```

- `ATLAS_BIND` 填宿主机已有的私网地址，不带协议和端口。host 模式无需添加 `ports`。需要改端口时同时修改 `LISTEN` 末尾的端口和访问网址。
- 用全新随机密码替换 `CHANGE_ME_FIRST`，长度为 12 至 72 字节，可用 `openssl rand -hex 24` 生成。模板占位值无法登录。不要将密码、编排环境文件或数据卷分享给别人。
- 容器以 UID/GID `65532:65532` 运行。请确认该用户能读写编排目录下的 `data`。ICMP 探测需要宿主机允许该组使用非特权 ping。

### Docker Compose 命令行

新安装时将 [compose.latest.yaml](https://raw.githubusercontent.com/miwyf/linkatlas/main/compose.latest.yaml) 下载到独立目录，保存为 `compose.yaml`，并在同目录创建上面的 `.env`。首次登录并修改密码后，从 `.env` 删除 `ATLAS_ADMIN_PASSWORD`，再执行一次 `docker compose up -d`。

启动前按上文准备 `./data`。官方镜像已内置 CA 证书和时区数据。

在编排目录执行以下命令。

```sh
chmod 600 .env
docker compose config -q
docker compose pull
docker compose up -d
docker compose logs --tail=30
```

### 离线部署、升级和备份

从 1.6.20 起，管理员在「系统设置 → 数据库」可查看主库、写入日志和共享内存文件的大小及合计，每 30 秒刷新。合计不含备份文件。

以下在线命令按文件名 `compose.yaml` 编写。若继续使用原文件名，请在 `docker compose` 后加 `-f compose.latest.yaml`。镜像部署无需 `active`、`backups/` 或部署脚本。Compose 不会自动备份数据库。

- 无法访问 GHCR 时，从 [GitHub Releases](https://github.com/miwyf/linkatlas/releases/latest) 下载同一版本的 `compose.image.yaml`、对应架构的镜像归档和 `SHA256SUMS`。用 `sha256sum --ignore-missing -c SHA256SUMS` 核对，然后执行 `docker load -i linkatlas-1.6.20-linux-amd64.tar.gz`（按下载版本替换版本号，ARM64 改为 `arm64`）。请使用 1.6.20 及以上版本的模板并先准备 `./data`。在 1Panel 使用本地镜像，关闭强制拉取；命令行使用 `docker compose -f compose.image.yaml up -d --pull never`。
- 数据卷 `/data` 包含数据库、凭据加密密钥及证书。升级前停止容器并完整备份数据卷，保留原编排名。**不要执行 `down -v`**。已有脚本版用户应沿用原来的数据目录挂载，避免启动空库或两个实例共写数据库。
- **在线升级** 使用 `latest` 时无需改版本号。备份后，在 1Panel 拉取最新镜像并重新部署编排，或依次执行 `docker compose pull` 和 `docker compose up -d`。仅重启容器不会拉取新镜像。
- 自签名证书有效期一年。正式部署可停机后将受信任的证书和私钥写入卷内 `cert.pem` 和 `key.pem`，保留读取权限。仅在两者均不存在时自动生成。不要混淆 TLS 私钥和数据库凭据密钥 `key`。
- 健康检查路径为 `/health`。无法访问时检查端口占用、内网地址、主机防火墙及编排日志。

## 源码构建与脚本部署（可选）

以下为独立的源码构建方式，使用仓库根目录的 `compose.yaml` 和本地二进制，适用于 Linux x86-64。主机需要 Docker Compose、OpenSSL、Python 3 和 curl。

使用 go.mod 对应的 Go 工具链、Node 26 和 npm。先构建前端，Go 会将 web 目录编进二进制。

```sh
npm ci
npm run build
go test ./...
go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags '-s -w' -o linkatlas .
tar czf atlas.tgz Dockerfile compose.yaml .dockerignore deploy.sh restore.sh update.sh linkatlas
```

把包送到受控主机的独立目录，校验 SHA256，解压后运行 `sh deploy.sh <管理网IP>`。首次安装会生成自签名证书和随机管理员密码。若未预置 data/initial，从主机本地 admin-initial 读取初始密码，首次登录后在「系统设置 → 用户权限」重设 admin，并将初始文件移出服务目录。限制管理来源，凭据仅保存在受限位置。正式环境可替换 data/cert.pem 和 data/key.pem，保留容器 UID 65532 的读取权限。部署目录仅允许主机管理员访问。

## 使用

- 在「外观」选择深色、浅色、云白、霓虹、曜金、极光或星舰。主题同时调整导航、面板、设备卡片、线路、速率标签和底部图例。线宽随链路速率分档，灰色虚线表示链路不可用。切换主题不会改动布局或采集设置。
- 在「外观 → 流量动效」中预览并选择流光、箭头、小蝌蚪、小鱼或粒子，标记大小可选小、中、大。光晕可关闭或选择柔和、明亮，默认柔和。设置即时生效并保存在当前浏览器，暂停动效也会暂停预览和背景特效。曜金的金属扫光、极光的光幕和星舰的雷达扫描仅作装饰，跟随系统的减少动态效果偏好。
- 拓扑连线以下级设备为参照，蓝色表示接收，紫色表示发送。两方向按最新有效采样分别调整速度与标记密度。超过 1 Mbps 后逐渐加快，100 Mbps 起提速 20%。短线和多分支线路限制标记数量。优先使用端口采样，缺少端口速率时可使用单上联主机上报的合计值。交换机等待计数更新期间短暂沿用上次动效。空心圆仅表示在线。
- 顶栏切换设备、历史、告警、设置。画布左上可切换多张拓扑、流量、端口、VLAN 和分区。右上更多可导入导出、全屏及切换主题。
- 默认适应屏幕。单击 IP 在新标签访问管理地址，卡片其他区域打开详情。自定义地址优先，未填则使用 HTTP。SSH、WinBox、SMB 需要本机注册处理程序，RDP 生成连接文件。WoL 仅发广播，不能确认对端开机。
- 在「设备管理」中添加设备，画布左上角的「拓扑管理」可新建拓扑、导入 JSON 或导出图片。右上角「我的账号」可查看角色和退出登录。
- 编辑布局后拖设备图标到目标可连线，或点连线按钮再点两个端点。点线配置两端口、介质、速率、VLAN、聚合、PoE、拐点和锁定。环路使用冗余边，避免形成循环依赖。锁定位置不随自动排列移动。拖空白框选，按 Alt 平移，Ctrl+Z / Ctrl+Y 撤销和重做。
- 设备管理中的发现列表来自已配置设备的 DHCP、ARP、LLDP 和 FDB。ARP、租约和邻居关系不直接判在线。人工确认后才加入监控。启用跟随 MAC 时只更新单一 LLDP 上联或无凭据且无自定义 URL 的 Ping / 未监测设备地址，锁定或多上联会优先保留。
- 先在「系统设置 → 凭据与通知」添加加密模板，再在设备中选择相同协议及模板。除共享 SNMP 模板外，凭据绑定目标 IP。只使用只读、最小权限账户。优先 HTTPS 和 SNMPv3，传统 HTTP Basic、RouterOS API 8728 和 SNMPv1/v2c 无传输加密，仅适合隔离管理网。不要把账号口令放进网址、备注、JSON 字段映射。
- 监控最小间隔 10 秒，首次采样只记录计数器，下一次计算速率。SNMP 至少两个活动接口的整表计数同时不变时，最多等待 120 秒再统计零流量。计数更新时使用两次变化间隔计算平均速率。断电、计数器复位或采集停顿会影响累计流量。历史日界为 UTC+8，统计从开始监控算起。无真实端口数据的连线不会播放模拟流量。端口在线无法确认下游业务服务及非网管 PoE 供电。
- ROS 自动读取 PPPoE。多 WAN JSON 示例为 `[{"name":"pppoe-out1","provider":"运营商 A","target":"223.5.5.5","domain":"example.org","httpsCheck":false}]`。ICMP 使用指定接口。域名由路由器解析，HTTPS 可选，源地址绑定仍取决于策略路由。没有独立 DNS 路由证据时，不可推断各运营商 DNS 状态。
- 爱快服务路径留空时调用管理接口读取 homepage / sysstat，固件需兼容该登录方式。也可用 SNMP 或配置授权的只读 JSON 接口及指标映射，例如 `{"cpu":"data.cpu"}`。光猫、NAS 和监控设备按实际开放接口选择。ONVIF、WinRM 的当前实现仅做 SOAP 识别，RTSP 发送 OPTIONS。厂商私有登录、WS-Security、NTLM、视频解码不在当前适配范围。ESXi 主机使用 SOAP，vCenter 使用 REST。
- 华为交换机和 AC 使用 SNMP 自动识别或选择 Huawei 扩展。OID 扩展可按 `{"cpu":"完整标量OID.0","wifi.signal":"表列OID"}` 映射。华为模块在自动模式下比较原值和同一模块的参考列。微瓦换算与可用参考值相差不超过 0.15 dB 时使用微瓦，否则沿用百分之一 dBm 默认值。可手动指定单位。选择端口可查看模块厂商、部件编码与 DDM 读数，设备须提供对应指标。参考 [华为实体资源 MIB](https://mibs.observium.org/mib/HUAWEI-ENTITY-EXTENT-MIB/)、[AP 表](https://mibs.observium.org/mib/HUAWEI-WLAN-AP-MIB/) 和 [无线终端表](https://mibs.observium.org/mib/HUAWEI-WLAN-STATION-MIB/)。
- 可选 agent.py 需要 Python 3 和 psutil。设置 ATLAS_AGENT_TOKEN、ATLAS_COLLECTOR、ATLAS_AGENT_IP、ATLAS_AGENT_CERT、ATLAS_AGENT_KEY，默认端口 9123。仅允许指定采集器地址使用 Bearer Token 读取 /metrics。
- 告警通道需配置凭据和接收方。邮件使用 STARTTLS，Home Assistant 填写服务 URL 与 Token，Webhook 接收 JSON。测试按钮会实际投递。配置前不会向第三方发送通知。

## 开放 API 与 AI 接入

管理员在「系统设置 → 开放 API」创建独立密钥，选择额外权限，下载 [Agent Skill](skills/linkatlas/SKILL.md) 或复制 OpenAPI 导入地址。密钥默认只读，只显示一次，手动撤销后失效。参见 [API 与自动安装说明](docs/open-api.md)。从 1.6.19 起，发布镜像已包含开放 API 和 AI Skill。

## 主机主动上报

在设备详情展开「主机主动上报 · 一键安装 / 卸载」。选择目标平台后复制完整命令，由使用者在对应主机执行。命令从 LinkAtlas 直接获取安装脚本，每 30 秒主动上报，无需下载或解压配对包。已有通用命令时，也可选择「仅复制安装码」，按终端提示粘贴。

主机指标和 Ping 分开存储。超过 100 秒未更新时隐藏实时数值，保留上次时间与历史。重新配对或解除配对后，旧令牌失效。用户修改设备 IP 后重新配对。服务端更换自签证书后，请重新生成命令并手动更新。

## 端口、终端与质量

- 在使用 Ping 的设备详情中选择「接入监测」，选用对应凭据并测试成功后启用。保存凭据和切换采集方式是两个独立操作。
- 设备详情显示最近可见的上联路径和端口合计流量。没有证据时不推断终端所在端口。华为光模块的实体名称匹配接口名称时记录收发功率历史，历史值采用采集时的单位设置，调整换算不会重算既有样本。

- 在设备管理展开终端与接入位置，按 IP、MAC、SSID 或端口过滤。邻居和端口学习表提供路径证据。点设备详情的端口查看该分支记录。端口总速率不代表单一终端的流量。
- 发现未绑定线路时，在接线建议里核对并保存。多 MAC、重复地址、已绑定端口和锁定线路不会按 FDB 自动改线。多级交换机需要分别配置采集。非网管交换机下游需人工确认。
- 多 WAN 卡片可直接设置域名与 HTTPS。抖动取相邻有效采样平均 RTT 差的绝对值。出口断开和全丢包计为不可用，连接正常但缺少丢包样本时不纳入统计。
- 连续确认次数默认 2。告警页显示上游故障线索。无线漫游依据同一采集器连续两次记录中的 AP 变化，采样间隔内短暂切换可能遗漏。
- NAS 可用 SNMP HOST-RESOURCES-MIB 读取容量表。光猫通过自定义 JSON 或 SNMP 映射 rxDbm、txDbm 与 lineState，输入功率要求为 dBm。设备须实际开放对应指标。

## 更新、恢复与迁移

使用受信任的 HTTPS 包地址和独立核验的 SHA256，执行 `sh update.sh URL SHA256`，或上传经校验的构建包使用部署脚本。升级前自动在 backups 下创建数据库副本。升级失败尝试恢复前一个容器版本。没有公共更新源，不会自动拉取未知包。

在「系统设置 → 数据库」导出 SQLite 快照。另在安全位置保管 data/key，勿与快照共同发布。需要恢复时先核对备份及原始密钥，执行 `sh restore.sh /absolute/path/snapshot.db`。恢复会中断服务并替换当前数据库，保留旧文件以便回退。跨机迁移同时需要 TLS 文件和数据卷权限。画布 JSON 不含凭据模板、历史和用户，仍包含私有网络信息。

## 验证范围

Go 测试使用隔离 SQLite、合成 SNMP 报文和模拟 HTTP/SOAP 服务。它们覆盖解析、认证、历史、自动发现、加密备份恢复等逻辑，无法替代特定设备实测。正式接入前应逐台测试模板，核对接口名称及计数器方向。

## RouterOS 原生采集（1.0.5）

- 在 RouterOS 启用 API-SSL，绑定含管理 IP 的服务器证书，限制来源为采集服务器。专用账户使用 read、test、api 权限，并限制来源地址。
- 在「系统设置 → 凭据与通知」中新建 RouterOS API-SSL 模板，绑定设备 IP，端口默认为 8729。证书指纹留空时校验系统信任链。私有证书需从可信管理渠道核对并填写服务器证书 SHA-256 指纹。两种方式都校验 IP 和有效期。更换证书后同步更新指纹。
- 在路由器设备选择相同的采集方式和模板，测试通过后保存。原生 API 和 API-SSL 都支持代理 Ping，已有探测源按设备标识保留。每个模板分别复用采集与 Ping 连接，空闲 3 分钟后释放。TLS 失败不自动切换到明文。
- 如需回退，手动选回原有的 REST 模板和采集方式。切换前确认原服务仍可用。

## 1.0.1 新增

- 选择 Ping 时可以指定同一拓扑中已配置的 RouterOS REST 设备作为探测源。路由器探测接口失败、响应不完整或目标不匹配时标为采集失败。设备历史详情包含探测来源。
- 无管理地址的光猫可显示路由器端口或 PPPoE 状态，指示灯仍表示光猫自身是否受监测。
- 发现列表按地址合并证据，默认筛选近期记录。历史租约另列，多个 MAC 的候选需核对。点击无 IP 的设备可从发现列表绑定，保留既有位置和连线。
- 在设备管理的 VLAN 与无线页选择子网，可查看 ROS 该接口的地址记录。过滤仅基于已采集信息，无地址段主动扫描。

## ESXi 宿主机与虚拟机

在设备编辑页选择 ESXi，或在已有 ESXi 服务器卡片上点击 VM。两种接入方式可以共用。

- 手动管理时选择「添加虚拟机」。可设置名称、内网 IPv4、管理网址、MAC、系统、端口组、VLAN 和独立 Ping。点击 IP 打开管理网址。移除手工记录只影响本地拓扑。
- 使用 Ping 的宿主机可选择「连接 ESXi」，添加绑定到该宿主机的只读凭据。默认使用 HTTPS 443 和 /sdk。测试成功后点「启用采集」。无需虚拟机系统密码。授权范围决定可见清单。自动同步读取虚拟机电源、资源、网卡、标准 vSwitch、端口组、物理网卡及数据存储。
- 自动记录优先使用实例 UUID，其次使用 BIOS UUID 或对象 ID。已有手工记录可通过唯一 MAC 匹配。手填 IP 优先，其次取 Tools 上报的内网地址，运行中的虚拟机还可通过同一拓扑内唯一匹配的 ARP 或 DHCP 地址补全。关机和挂起时跳过 Ping。采集失败时上一份清单标为过期。
- 默认混合视图每台宿主机最多展示 4 台，可改为 0、1、2、6 或全部。置顶优先，隐藏仅影响混合视图。点击数量展开或收起，编辑布局时可拖动虚拟机，在详情页可恢复自动位置。虚拟视图按首张网卡的网络分组，详情列出其他网卡。物理视图仅保留宿主机。

## 自动布局与运行诊断（1.4 至 1.6）

- 新增设备按上联、相邻同类设备和当前可见的虚拟机区域选择空位，每行最多尝试七列再换行。现有卡片不重排，显式点击纵向排列仍会整理未锁定的设备。
- SNMP 端口详情显示已采集的最高活动速率。重启时从保留历史重建基准。低于峰值、十分钟窗口至少四次通断、错误计数增长都会提示检查。更换接入设备或休眠也可能降速。
- 主机上报支持 Linux 标准库读取 /proc、网卡统计、挂载点及 Linux MD 阵列缺盘数。设置 ATLAS_PROC=1 强制使用这条路径。使用 systemd 时可用 LoadCredential=linkatlas.json:/opt/linkatlas-agent/linkatlas.json，仅给服务提供该设备的配置。客户端默认每 30 秒上报，无需开放客户端入站端口。
- Home Assistant 使用 HTTPS、绑定主机的 API Token 及指定 sensor 实体，要求单位为百分比。通过反向代理访问时请设置实际的主机与 HTTPS 端口。仅采集所选实体，CPU、内存和磁盘指标由对应集成提供。
- 告警中心按北京时间汇总运行日报，正常率按有效采样次数加权。事件数包括对应设备和端口，复核中、休眠及未采样不计入正常率。报告按当前拓扑查询，保留期内可切换日期。
- 终端变化跟踪每台观察设备的 MAC 学习表，连续两次同一位置才确认移动或新增，连续三次且至少 180 秒未出现才提示消失。空表或采集失败不触发批量消失。移动接线建议需核对后保存。FDB 老化也会导致记录消失。
- 同一设备或端口连续相同告警五分钟内合并。所有主上联都不可用时保留下游离线事件，抑制重复外发。只有已经配置的通知通道才会收到消息。

## 一键安装指令（1.6.1）

管理员在设备详情展开「主机主动上报 · 一键安装」，选择 Windows 或 Linux 后复制命令。页面只生成指令，不远程执行，也不调整防火墙。由使用者在 IP 对应的主机手动运行。该主机必须能直达 LinkAtlas 的 HTTPS 监听地址，不能经改变源 IP 的代理或 NAT。

- Windows 需 Windows PowerShell、支持公钥固定的 curl.exe 和允许本地脚本运行的策略。使用系统性能计数器，安装到当前用户的 LocalAppData 下 LinkAtlas/WindowsAgent，使用当前用户登录启动项。无需 Python。状态记录在 status.txt。
- Linux 需 Bash、curl、sha256sum、Python 3、systemd 247 及以上，使用 root 或 sudo。安装到 /opt/linkatlas-agent，启用 linkatlas-agent.service。只支持同一服务端和同一设备的原位更新。
- 命令含敏感的一次性安装码，绑定来源 IP、平台和设备。十分钟到期，服务端重启、重新生成或撤销后失效。下载时核对服务端公钥和脚本 SHA256，安装码只用于换取专用上报凭据。首次有效上报才替换原凭据，旧客户端需自行停止。请勿分享命令、截图、终端历史或安装码。
- 卸载时切换到「卸载客户端」，选择系统并复制专属卸载命令，由使用者在对应设备执行。Windows 需使用安装时的账户，旧版 Python 客户端依赖原 Python 环境和 psutil 核对进程路径。Linux 需 systemd 与 Python 3.8+，使用 root 或 sudo。命令校验脚本、设备编号和服务器，移除客户端、自启动和对应本地配置，保留其他文件、设备、历史和服务端配对。需要撤销凭据时再点「解除配对」，不会远程卸载程序。
