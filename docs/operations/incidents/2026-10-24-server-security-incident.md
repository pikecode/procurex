# 2026-10-24 服务器入侵应急处置

## 结论与边界

服务器 `8.138.19.56` 确认发生root级别入侵，而非单纯历史扫描告警。已完成已知恶意程序的应急隔离及访问收口，业务保持运行；**尚不能宣布系统彻底清除或重新可信**。有root权限的攻击者能够修改系统及软件包数据库，单机检查不能排除隐藏后门或数据泄露。

应急处置之后应在干净系统恢复业务，并轮换两套应用涉及的凭据。依据[CISA事件响应手册](https://www.cisa.gov/sites/default/files/2024-08/Federal_Government_Cybersecurity_Incident_and_Vulnerability_Response_Playbooks_508C.pdf)，清除阶段需要覆盖多个持久化入口，必要时重新部署系统，随后持续监测。

## 已确认的证据（北京时间）

- SSH日志记录：2026-10-22 14:27:38，`106.75.77.231` 通过密码成功登录root。该IP与用户提供的云安全告警一致。具体密码如何泄露、是否还有更早入口尚未查明，不能直接断言是弱口令或某个应用漏洞。
- 恶意目录 `/root/.configrc7` 时间为2026-10-22 14:49左右；另外发现 `/tmp/.X291-unix/.rsync`，包含伪装crond的程序、Perl载荷及 `kthreadadd64/32` 扫描程序。
- 排查时仍有 `kthreadadd64` 向 `179.43.180.84:22` 发起连接，以及伪装 `edac0` 的Perl进程尝试连接 `179.43.139.83:443`。不是正常内核线程：它们有用户空间可执行文件、恶意工作目录和网络套接字。
- root定时任务包含恶意upd、sync启动项及重启自启项。
- `/root/.ssh` 和 `authorized_keys` 被设置immutable/append属性。文件仅剩陌生RSA密钥，指纹 `SHA256:MkYY9qiVsFGBC5WkjoClCkwEFW5iSjcGQF7m4n4H7Cw`，注释 `mdrfckr`；用户原来的ED25519密钥已被替换。这解释了此前公钥认证失败，但不能单独解释每次密码认证间歇失败。

## 已执行

1. 保留进程、网络、cron、systemd、SSH配置、登录日志、原授权密钥和恶意文件，并从 `/proc` 复制活跃可执行文件，生成SHA256清单。未执行恶意样本或其所谓stop/clean脚本。
2. 新增IPv4/IPv6规则拒绝主机及存在的Docker用户链中新建的出站TCP22连接，同时阻断两个已确认恶意目的IP。既有管理连接与正常HTTPS不受这些匹配规则影响。
3. 冻结并留证7个确认属于恶意目录的进程，然后终止；仅过滤对应路径的root恶意定时任务，没有删除整个系统cron或业务备份任务。
4. 将两个恶意目录移至 `/root/incident-20261024/quarantine-*`，保留原件，移除证据普通文件的执行权限。没有删除系统bash、Perl或合法cron程序。
5. 留存原授权密钥后，移除恶意文件属性并恢复原管理员公钥；独立新SSH连接验证通过。
6. 写入 `/etc/ssh/sshd_config.d/00-incident-key-only.conf`，通过 `sshd -t` 后reload：启用公钥，禁用密码与键盘交互认证，root仅允许公钥。随后生成新随机root密码，更新本地 `.env` 的SERVERPASSWORD，并保存在用户权限600的本地恢复文件中。凭据未写入Git或本文。
7. 新增 `/usr/local/sbin/incident-egress-guard` 及同名systemd服务，开机在Docker之后恢复上述出站规则。该措施是临时遏制，不是完整网络隔离或安全组收口。

## 验证与证据位置

- 当前公钥SSH连接成功；`ssh`、出站拦截服务均active。
- 对相关SSH、shell、cron、coreutils、Perl、e2fsprogs、iptables、passwd软件包执行 `dpkg -V` 未发现校验差异；这不是可信根验证。
- 未发现第二个authorized_keys文件、其他UID0交互账号或 `/etc/ld.so.preload`；对常见cron/systemd/启动脚本的已知指标检索未发现额外匹配。此检索不等于覆盖全部未知持久化方式。
- 多次检查已无上述恶意进程及恶意外联；防火墙有已拦截报文计数。Procurex API与数据库健康，fin-hub容器运行，未重启业务容器或修改业务单据。
- 服务器证据目录：`/root/incident-20261024`；归档：`/root/incident-20261024-evidence.tar.gz`。
- 本地离机证据：`~/.local/share/procurex/incident-20261024/evidence.tar.gz`，不解压、不执行，权限600。SHA256：`11c4e34c80b20ef16ff6c9136bcb995227009f8fcb9e77ff39e69497b26c5d3d`。
- 新root密码恢复文件在同一本地受限目录，文件名 `root-recovery.json`；已同步 `.env`。日常继续使用 `ssh fin-hub-server`，不要重新开放密码认证。

## 剩余必须完成的恢复工作

1. 用户在阿里云控制台创建系统盘与数据盘快照，保留云安全事件、登录及网络日志；当前没有云控制台权限，尚未创建快照。
2. 新建干净ECS或准备重装窗口。应同时覆盖Procurex及fin-hub；不直接在仍有业务的旧机上执行抹盘。需要新机访问方式及必要的云端配置才能继续。
3. 使用可信代码、受审阅依赖和全新镜像部署。只迁移经过检查的逻辑数据库备份及业务附件，不恢复旧系统、root目录、宿主机程序、cron或完整旧Docker文件系统。备份生成于入侵后，不能因此视为未篡改。
4. 在干净环境轮换root/数据库/应用签名与会话密钥、OSS及云AccessKey、部署令牌、可能暴露的TLS私钥，并撤销两套应用旧会话；重新建立管理员访问和最小化安全组。此次仅轮换了root密码，未擅自修改其他应用凭据、业务用户密码和数据库连接。
5. 迁移验证登录、下单、发货、收货、账单、附件和HTTPS，再切换域名；监测稳定后停用旧机。是否存在数据外传或业务篡改仍须另外审计。

## 应急配置回退注意

原防火墙快照、原SSH配置和cron都在证据目录中。**不可整体恢复原cron或authorized_keys**，其中已确认包含攻击者持久化。出站规则如确有合法业务需要调整，应按 `incident-20261024-*` 注释精确审阅和删除，不能flush整张规则表。恢复密码SSH会重新扩大风险，不作为常规回退方式。
