# LinkAtlas 开放 API v1

## 连接 AI

1. 在「系统设置 → 开放 API」给每个客户端创建一把密钥。首次可仅勾选需要的读取范围。完整密钥只显示一次，保存到客户端的秘密管理功能。管理员手动撤销后，后续请求立即失去访问权限。
2. 下载 `/api/v1/linkatlas-skill.zip`，完整解压。在解压目录运行 `python linkatlas/scripts/install.py both`。仅装一个客户端可将 both 换成 codex 或 claude。需要 Python 3.9+，无第三方包。已存在的同名技能会跳过，更新前请核对并备份旧目录。
3. 安装器写入当前用户的 `~/.agents/skills/linkatlas` 和 `~/.claude/skills/linkatlas`。重新启动客户端或新建会话。其他支持 Agent Skills 的工具可直接导入 ZIP 或文件夹。只有文档导入功能时用 `/api/v1/SKILL.md`。
4. 在客户端运行环境配置 `LINKATLAS_URL`（HTTPS 服务根地址和端口）和 `LINKATLAS_API_KEY`（原始密钥）。使用自签名证书时设置 `LINKATLAS_CA` 为经管理员确认的服务器 `cert.pem` 的本机路径。不要复制私钥。远程 AI 服务必须能访问该网络及信任证书，推荐本地客户端。
5. 支持 OpenAPI 3.1 的工具可直接导入 `/api/v1/openapi.json`，认证选择 HTTP Bearer，在专用的密钥字段配置。接口定义与技能文件可匿名下载，均不含账号或密钥。实例自动生成的 OpenAPI 包含当前访问地址，外发前注意脱敏。

可以对 AI 说「读取 LinkAtlas 最近的告警和出口质量，列出流量最大的三个端口。不要修改配置。」或者「帮我把实验室两台设备并排，先预演并告诉我坐标。」

## HTTP 调用

请求路径为 `/api/v1/操作名`。业务请求只接受 `Authorization: Bearer <API_KEY>`。GET 传查询参数，POST 传 JSON 对象。响应为 JSON。禁止把密钥放进查询串或公开日志。只在受信任的管理网络使用。将监控数据发送到第三方模型前核对数据范围。

| 权限 | 操作 | 用途 |
|---|---|---|
| 默认读取 | GET capabilities、summary、settings | 当前权限和可用操作、状态总览、采集设置 |
| 默认读取 | GET topology、devices、ports、traffic | 拓扑结构、设备采样、端口、链路双端采样 |
| 默认读取 | GET vms、agents、history、wanHealth、daily、events | 虚拟机、主机、历史、出口、日报和事件元数据 |
| network | GET network、profiles | 额外开放地址、MAC、事件原文、模板元数据和已采集的邻居、ARP、DHCP、FDB、VLAN |
| edit | POST createMap、renameMap、createDevice、updateDevice、moveDevices、createLink、updateLink | 新建、编辑和批量排布 |
| delete | POST deleteMap、deleteDevice、deleteLink | 删除空拓扑、设备及其连线或单条线路 |
| settings | POST updateSettings | 修改采集间隔、历史保留或速率标签 |
| refresh / ack | POST refresh / ack | 请求重新采集、按 num 确认一个事件 |
| wake / notify | POST wake / notify | 使用已存 MAC 唤醒设备、向已配置通道发送固定测试消息 |

所有密钥都可以访问全部拓扑的基础数据。非 network 密钥不提供专门的 IP / MAC 字段，但人工填写的设备名、分区及端口名可能包含敏感信息。账号、密钥管理、凭据写入或导出、数据库备份和 Agent 安装命令仍只允许管理界面处理。

### 示例

在技能目录下运行，认证信息由运行环境提供。示例参数应替换成实例实际返回的值。

```sh
python scripts/linkatlas.py capabilities
python scripts/linkatlas.py topology
python scripts/linkatlas.py traffic '{"map_index":0}'
python scripts/linkatlas.py ports '{"uid":"DEVICE_UID"}'
python scripts/linkatlas.py history '{"uid":"DEVICE_UID","port":"ether1","limit":30}'
python scripts/linkatlas.py moveDevices '{"rev":7,"map_index":0,"positions":[{"uid":"DEVICE_UID","x":300,"y":199}],"dry_run":true}' --write
```

- `uid` 是设备全局标识，`map_index` 从零开始。线路 from/to 是图内数字 ID，创建线路传设备 UID。设备采样时间 at 和历史筛选 since/until 为 Unix 秒，rx/tx 为本端 bit/s，缺值不表示零。日统计按 UTC+8。历史记录从新到旧，默认 100 条，上限 720 条。
- 新设备默认不采集，指定私网地址或 ping 需要同时授权 network。关联采集凭据仍在管理界面完成。布局一次可移动最多 100 台，x 在 20 至 50000 且为 10 的倍数，y 在 149 至 49999 且除以 10 余 9。卡片水平间距至少 230 或垂直间距至少 100。
- 修改拓扑和设置时传最新 rev。先传 dry_run=true 预演，正式请求使用同一 rev。删除和缩短历史保留还需传 confirm=true。删除设备会清除相关线路和可能的 Agent 配对。写入后重新查询核对结果。refresh、ack、wake、notify 无预演。
- 400 参数错误，401 密钥无效，403 权限不足，404 对象不存在，405 方法不匹配，409 版本或布局冲突，422 数据无效。不要自动覆盖版本冲突或在超时后重复写入。
- 数据库仅保存密钥摘要、前缀和管理信息，最近使用时间约每分钟更新。密钥独立于管理员登录会话。恢复历史数据库可能还原当时的密钥授权，恢复后请重新核对并撤销不再使用的密钥。
