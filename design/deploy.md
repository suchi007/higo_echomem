# HIGO 部署说明（生产）

本文描述在 Linux 服务器上部署 HIGO 的推荐流程，包含反向代理、HTTPS、服务管理、数据库运维与回滚。

说明：
- 本文不包含任何真实密钥、密码、令牌等敏感信息。
- 请仅通过项目脚本管理服务，不要直接使用 npm start、node、nohup 等方式启动业务服务。

## 1. 部署架构

推荐拓扑：
- 前端服务：本机 31010
- 后端服务：本机 31020
- Nginx：80/443 对外，反向代理到前后端
- SQLite：data/database/higo_office.db

推荐域名：
- 主站域名：www.example.com -> 前端
- API 域名：api.example.com -> 后端
- 映射子域名：*.www.example.com -> 后端映射网关

## 2. 目录与脚本约定

项目根目录示例：
- /opt/higo2

核心脚本：
- deploy/restserver.sh

常用命令：
- 启动：bash deploy/restserver.sh start
- 停止：bash deploy/restserver.sh stop
- 重启：bash deploy/restserver.sh restart
- 状态：bash deploy/restserver.sh status
- 数据库迁移：bash deploy/restserver.sh db:migrate
- 数据库备份：bash deploy/restserver.sh db:backup

## 3. 服务器准备

以 Ubuntu 为例，安装依赖：

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential nginx sqlite3
```

安装 Node.js（建议 LTS，如 20.x）：

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

## 4. 拉取代码与初始化

```bash
cd /opt
git clone <your-repo-url> higo2
cd /opt/higo2
```

初始化运行目录与环境：

```bash
bash deploy/restserver.sh status
```

首次运行脚本会创建 data 目录及 data/.env 模板。

## 5. 环境变量配置（不填真实敏感信息）

编辑 data/.env，至少确认以下项：

```dotenv
# 域名基础配置
BASE_DOMAIN=www.example.com

# 服务端口
PORT=31020
FRONTEND_PORT=31010

# 数据库（建议使用项目内路径）
DB_TYPE=sqlite
DB_DATABASE=/opt/higo2/data/database/higo_office.db

# JWT
JWT_SECRET=<replace-with-strong-random-secret>
JWT_EXPIRES_IN=7d

# 可选：数据加密密钥
ENCRYPTION_KEY=<replace-with-strong-random-secret>

# AI 配置（示例占位）
AI_PRIMARY_API_KEY=<replace-with-provider-api-key>
AI_PRIMARY_API_URL=https://api.example.ai/v1
AI_PRIMARY_MODEL=<replace-with-model-name>
# 可选：为标题、摘要等低成本场景指定 Fast 模型
# AI_FAST_API_KEY=<replace-with-provider-api-key>
# AI_FAST_API_URL=https://api.example.ai/v1
# AI_FAST_MODEL=<replace-with-fast-model-name>
AI_TEMPERATURE=0.7
AI_MAX_TOKENS=8192
AI_MODEL_CONTEXT_WINDOW=128000
```

安全要求：
- 不要提交 data/.env 到代码仓库。
- 为 JWT_SECRET/ENCRYPTION_KEY 使用高强度随机值。
- 服务器只保留最小权限账号与最小开放端口。

## 6. 启动与验证

启动：

```bash
cd /opt/higo2
bash deploy/restserver.sh start
bash deploy/restserver.sh status
```

健康检查（示例）：

```bash
curl -I http://127.0.0.1:31010
curl -I http://127.0.0.1:31020/v1/health || true
curl -I http://127.0.0.1:31020/api-docs || true
```

## 7. Nginx 配置

### 7.1 主站与 API 反向代理

创建 Nginx 配置（示例：/etc/nginx/conf.d/higo.conf）：

```nginx
# 前端站点
server {
    listen 80;
    server_name www.example.com;

    location / {
        proxy_pass http://127.0.0.1:31010;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# API 站点
server {
    listen 80;
    server_name api.example.com;

    # 可按需限制来源、限流、鉴权
    location / {
        proxy_pass http://127.0.0.1:31020;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # SSE/长连接推荐
        proxy_buffering off;
        proxy_read_timeout 3600;
        proxy_send_timeout 3600;
    }
}
```

### 7.2 端口映射子域网关（可选）

若你启用 access mapping（例如 p3000-xxxx.www.example.com）：

```nginx
server {
    listen 80;
    server_name ~^(?<sub>.+)\.www\.example\.com$;

    location / {
        proxy_pass http://127.0.0.1:31020;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        proxy_read_timeout 3600;
    }
}
```

启用并重载：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

## 8. HTTPS（Let's Encrypt）

安装 certbot：

```bash
sudo apt install -y certbot python3-certbot-nginx
```

签发证书（示例）：

```bash
sudo certbot --nginx -d www.example.com -d api.example.com
```

如果使用通配子域（*.www.example.com），通常需要 DNS 验证签发通配证书。

## 9. 开机自启（systemd）

创建服务文件：/etc/systemd/system/higo.service

```ini
[Unit]
Description=HIGO Service Manager
After=network.target

[Service]
Type=oneshot
RemainAfterExit=yes
User=root
WorkingDirectory=/opt/higo2
ExecStart=/bin/bash /opt/higo2/deploy/restserver.sh start
ExecStop=/bin/bash /opt/higo2/deploy/restserver.sh stop
TimeoutStartSec=600
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
```

启用：

```bash
sudo systemctl daemon-reload
sudo systemctl enable higo
sudo systemctl start higo
sudo systemctl status higo
```

## 10. 数据库运维

备份：

```bash
cd /opt/higo2
bash deploy/restserver.sh db:backup
```

迁移：

```bash
cd /opt/higo2
bash deploy/restserver.sh db:migrate
```

恢复（先停服务再恢复）：

```bash
cd /opt/higo2
bash deploy/restserver.sh stop
bash deploy/restserver.sh db:restore <backup-file>
bash deploy/restserver.sh start
```

## 11. 发布与回滚建议

发布建议：
1. git pull 最新代码
2. 检查 data/.env 是否正确
3. 先备份数据库
4. 执行 db:migrate
5. 执行 restart
6. 验证前端、API、登录、会话流式能力

回滚建议：
1. 回退到上一版本代码
2. 恢复数据库备份
3. 重启服务

## 12. 安全检查清单

- 关闭不必要端口，仅开放 80/443（以及必要管理端口）
- 禁止将 data/.env、数据库备份目录暴露到公网
- Nginx 层开启限流与基础防护（按需）
- 定期轮换 JWT_SECRET、API_KEY 等敏感信息
- 日志中避免打印密钥、令牌、完整凭据

## 13. 常见问题

1) 服务启动失败
- 查看状态：bash deploy/restserver.sh status
- 查看日志：data/backend/logs/console.log 与 data/frontend/logs

2) 前端可访问但 API 失败
- 检查 Nginx api.example.com 是否代理到 31020
- 检查后端端口是否监听

3) 数据不一致
- 确认 data/.env 中 DB_DATABASE 指向的是项目内目标文件
- 使用 db:backup 和 db:restore 做标准化恢复
