# HIGO Office 部署架构文档

## 一、系统架构概述

HIGO Office 采用微服务架构，由三个核心服务组成：

```
┌─────────────────────────────────────────────────────────┐
│                       用户访问层                          │
│              浏览器（普通用户 / 管理员）                    │
└─────────────────┬───────────────────────────────────────┘
                  │
         ┌────────┴─────────┐
         │                  │
    ┌────▼─────┐      ┌─────▼──────┐
    │ Frontend │      │ Management │
    │  :31010  │      │   :31030   │
    └────┬─────┘      └─────┬──────┘
         │                  │
         │    depends on    │
         └────────┬─────────┘
                  │
           ┌──────▼──────┐
           │   Backend   │
           │   :31020    │
           └──────┬──────┘
                  │
      ┌───────────┼──────────────┬─────────────┐
      │           │              │             │
┌─────▼─────┐ ┌───▼──────────┐ ┌─▼────────┐ ┌──▼───────┐
│ Database  │ │     SSH      │ │ AI Model │ │  Files   │
│  MySQL    │ │ Environments │ │   API    │ │ Storage  │
└───────────┘ └──────────────┘ └──────────┘ └──────────┘
```

**访问说明：**
- 普通用户通过浏览器访问 `Frontend`（端口 31010）
- 管理员通过浏览器访问 `Management`（端口 31030）
- Frontend 和 Management 都依赖 Backend 服务
- Backend 依赖数据库、SSH 环境、AI 模型 API 和文件存储

### 1.1 服务说明

| 服务名称 | 端口 | 说明 | 访问方式 |
|---------|------|------|----------|
| **frontend** | 31010 | 用户前端界面，提供会话管理、文件编辑等UI功能 | 普通用户浏览器访问 |
| **backend** | 31020 | 核心API服务，提供所有业务逻辑和数据处理 | Frontend/Management 内部调用 |
| **management** | 31030 | 管理系统，提供用户管理、环境配置、监控等管理功能 | 管理员浏览器访问 |

---

## 二、端口规划

### 2.1 端口规划

| 服务 | 端口 | 协议 | 说明 |
|------|------|------|------|
| frontend | 31010 | HTTP/WS | 用户前端服务 |
| backend | 31020 | HTTP/WS/SSE | 核心API服务 |
| management | 31030 | HTTP | 管理系统服务 |
| MySQL | 3306 | TCP | MySQL 数据库 |

---

## 三、启动与管理

### 3.1 统一管理脚本

**脚本位置：** `dev/script/restserver.sh`

**工作目录指定：**

脚本通过 `--working-dir` 参数指定工作目录，该目录将成为当前工作目录，所有服务和数据的运行都基于此目录。

- 环境变量配置文件位于：`{working-dir}/.env`
- 各服务的运行数据位于：`{working-dir}/frontend/`、`{working-dir}/backend/`、`{working-dir}/management/`
- 日志文件位于：`{working-dir}/{service}/logs/`

```bash
# 基本语法
./dev/script/restserver.sh --working-dir <path> <command> [service]

# 使用默认工作目录（项目根目录下的 data 目录）
./dev/script/restserver.sh start

# 指定工作目录
./dev/script/restserver.sh --working-dir /opt/higo-office/data start

# 使用相对路径
./dev/script/restserver.sh --working-dir ./data start
```

**使用方法：**
```bash
# 启动所有服务（使用默认工作目录 ./data）
./dev/script/restserver.sh start

# 启动所有服务（指定工作目录）
./dev/script/restserver.sh --working-dir /opt/higo-office/data start

# 启动单个服务
./dev/script/restserver.sh start backend

# 启动单个服务（指定工作目录）
./dev/script/restserver.sh --working-dir ./data start backend

# 停止所有服务
./dev/script/restserver.sh stop

# 停止单个服务
./dev/script/restserver.sh stop frontend

# 重启所有服务
./dev/script/restserver.sh restart

# 重启单个服务
./dev/script/restserver.sh restart management

# 查看所有服务状态
./dev/script/restserver.sh status

# 查看单个服务状态
./dev/script/restserver.sh status backend
```

**命令参数说明：**

| 参数 | 说明 | 示例 |
|------|------|------|
| --working-dir | 指定工作目录，所有数据和配置都基于此目录 | `--working-dir /opt/higo-office/data` |
| --help | 显示帮助信息 | `--help` |

| 命令 | 参数 | 说明 |
|------|------|------|
| start | [service] | 启动服务，不指定服务名则启动所有服务 |
| stop | [service] | 停止服务，不指定服务名则停止所有服务 |
| restart | [service] | 重启服务，不指定服务名则重启所有服务 |
| status | [service] | 查看服务状态，不指定服务名则查看所有服务状态 |

**数据库管理命令：**

| 命令 | 参数 | 说明 |
|------|------|------|
| db:init | - | 初始化数据库（创建表结构） |
| db:migrate | - | 执行数据库迁移 |
| db:backup | [filename] | 备份数据库，可选指定备份文件名 |
| db:restore | filename | 从备份文件恢复数据库 |
| db:reset | - | 重置数据库（删除所有数据并重新初始化） |

**数据库管理示例：**
```bash
# 初始化数据库
./dev/script/restserver.sh db:init

# 执行数据库迁移
./dev/script/restserver.sh db:migrate

# 备份数据库（自动生成文件名）
./dev/script/restserver.sh db:backup

# 备份数据库（指定文件名）
./dev/script/restserver.sh db:backup backup_20240315.sql

# 恢复数据库
./dev/script/restserver.sh db:restore backup_20240315.sql

# 重置数据库（慎用！）
./dev/script/restserver.sh db:reset
```

**数据库连接：**
- MySQL 连接参数通过 `{working-dir}/.env` 配置

**服务名称：**
- `frontend` - 前端服务
- `backend` - 后端服务
- `management` - 管理系统服务

### 3.2 数据目录结构

```
{working-dir}/                 # 工作目录（通过 --working-dir 参数指定）
├── .env                       # 所有服务共用的环境变量配置
├── frontend/                  # Frontend 运行数据
│   ├── logs/                 # Frontend 日志
│   │   ├── access.log        # 访问日志
│   │   ├── error.log         # 错误日志
│   │   └── combined.log      # 综合日志
│   ├── cache/                # Frontend 缓存
│   └── temp/                 # Frontend 临时文件
├── backend/                   # Backend 运行数据
│   ├── logs/                 # Backend 日志
│   │   ├── access.log        # 访问日志
│   │   ├── error.log         # 错误日志
│   │   ├── ai.log            # AI 模型调用日志
│   │   ├── ssh.log           # SSH 连接日志
│   │   └── combined.log      # 综合日志
│   ├── sessions/             # 会话数据
│   ├── uploads/              # 上传文件
│   ├── skills/               # Skill 文件存储
│   └── temp/                 # Backend 临时文件
└── management/                # Management 运行数据
    ├── logs/                 # Management 日志
    │   ├── access.log        # 访问日志
    │   ├── error.log         # 错误日志
    │   └── combined.log      # 综合日志
    ├── cache/                # Management 缓存
    └── temp/                 # Management 临时文件
```

### 3.3 启动顺序

服务按依赖关系启动：

1. **初始化数据库**（执行 `db:init` 命令，首次启动时）
2. **启动 Backend**（等待数据库连接就绪）
3. **等待 Backend 健康检查通过**
4. **启动 Frontend**
5. **启动 Management**

停止顺序（反向）：

1. **停止 Management**
2. **停止 Frontend**
3. **停止 Backend**

---

## 四、配置管理

### 4.1 环境变量配置

环境变量分为三个部分，统一配置在 `{working-dir}/.env` 文件中：

#### 4.1.1 共用环境变量

```bash
# ==================== 共用配置 ====================

# 服务端口
FRONTEND_PORT=31010
BACKEND_PORT=31020
MANAGEMENT_PORT=31030

# 数据库配置
DB_HOST=localhost                 # MySQL 主机地址
DB_PORT=3306                      # MySQL 端口
DB_NAME=higo_office               # 数据库名称
DB_USER=higo                      # MySQL 用户名
DB_PASSWORD=your_secure_password  # MySQL 密码
DB_ROOT_PASSWORD=your_root_password  # MySQL root 密码

# JWT 配置
JWT_SECRET=your_jwt_secret_key_here
JWT_EXPIRES_IN=7d

# 日志配置
LOG_LEVEL=info                    # debug/info/warn/error
LOG_MAX_SIZE=10485760            # 日志文件最大大小（字节）
LOG_MAX_FILES=30                 # 日志文件最大数量
```

#### 4.1.2 Frontend 环境变量

```bash
# ==================== Frontend 配置 ====================

# Backend API 地址
BACKEND_API_URL=http://localhost:31020
BACKEND_WS_URL=ws://localhost:31022

# 前端配置
FRONTEND_TITLE=HIGO Office
FRONTEND_THEME=light              # light/dark/auto

# CORS 配置
CORS_ORIGIN=http://localhost:31010,http://localhost:31030

# 文件上传配置
MAX_FILE_SIZE=10485760           # 最大文件大小（字节）
ALLOWED_FILE_TYPES=.pdf,.doc,.docx,.txt,.md,.json
```

#### 4.1.3 Backend 环境变量

```bash
# ==================== Backend 配置 ====================

# AI 模型配置
AI_PROVIDER=openai                # openai/anthropic/custom
AI_API_KEY=sk-your-api-key
AI_API_URL=https://api.openai.com/v1
AI_MODEL=gpt-4
AI_TEMPERATURE=0.7
AI_MAX_TOKENS=2048

# SSH 配置
SSH_CONNECTION_TIMEOUT=30000     # SSH 连接超时（毫秒）
SSH_MAX_CONNECTIONS=10           # 最大 SSH 连接数
SSH_KEEPALIVE_INTERVAL=60000     # SSH 保活间隔（毫秒）

# 文件存储配置
UPLOAD_DIR=./uploads              # 上传文件目录
SKILLS_DIR=./skills               # Skill 文件目录
SESSIONS_DIR=./sessions           # 会话数据目录

# 速率限制
RATE_LIMIT_WINDOW=60000          # 速率限制时间窗口（毫秒）
RATE_LIMIT_MAX=100               # 时间窗口内最大请求数

# API Key 配置
API_KEY_PREFIX=hgo_              # API Key 前缀
API_KEY_MAX_PER_USER=10          # 每用户最大 API Key 数量
```

#### 4.1.4 Management 环境变量

```bash
# ==================== Management 配置 ====================

# Backend API 地址
BACKEND_API_URL=http://localhost:31020

# 管理员配置
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=your_admin_password

# 监控配置
MONITOR_INTERVAL=60000           # 监控检查间隔（毫秒）
MONITOR_TIMEOUT=10000            # 监控检查超时（毫秒）

# 报表配置
REPORT_OUTPUT_DIR=./reports      # 报表输出目录
REPORT_FORMAT=pdf                # pdf/excel/html
```

### 4.2 配置文件示例

完整的环境变量配置文件示例：

```bash
# ==================== 共用配置 ====================

# 服务端口
FRONTEND_PORT=31010
BACKEND_PORT=31020
MANAGEMENT_PORT=31030

# 数据库配置
DB_HOST=localhost
DB_PORT=3306
DB_NAME=higo_office
DB_USER=higo
DB_PASSWORD=your_secure_password
DB_ROOT_PASSWORD=your_root_password

# JWT 配置
JWT_SECRET=your_jwt_secret_key_here_change_in_production
JWT_EXPIRES_IN=7d

# 日志配置
LOG_LEVEL=info
LOG_MAX_SIZE=10485760
LOG_MAX_FILES=30

# ==================== Frontend 配置 ====================

BACKEND_API_URL=http://localhost:31020
BACKEND_WS_URL=ws://localhost:31022
FRONTEND_TITLE=HIGO Office
FRONTEND_THEME=light
CORS_ORIGIN=http://localhost:31010,http://localhost:31030
MAX_FILE_SIZE=10485760
ALLOWED_FILE_TYPES=.pdf,.doc,.docx,.txt,.md,.json

# ==================== Backend 配置 ====================

AI_PROVIDER=openai
AI_API_KEY=sk-your-api-key-change-in-production
AI_API_URL=https://api.openai.com/v1
AI_MODEL=gpt-4
AI_TEMPERATURE=0.7
AI_MAX_TOKENS=2048
SSH_CONNECTION_TIMEOUT=30000
SSH_MAX_CONNECTIONS=10
SSH_KEEPALIVE_INTERVAL=60000
UPLOAD_DIR=./uploads
SKILLS_DIR=./skills
SESSIONS_DIR=./sessions
RATE_LIMIT_WINDOW=60000
RATE_LIMIT_MAX=100
API_KEY_PREFIX=hgo_
API_KEY_MAX_PER_USER=10

# ==================== Management 配置 ====================

BACKEND_API_URL=http://localhost:31020
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=your_admin_password_change_in_production
MONITOR_INTERVAL=60000
MONITOR_TIMEOUT=10000
REPORT_OUTPUT_DIR=./reports
REPORT_FORMAT=pdf
```

---

## 五、开发环境

### 5.1 开发态配置

**脚本位置：**
所有管理脚本统一位于项目根目录下的 `dev/script/` 目录：
- `dev/script/restserver.sh` - 服务启动管理脚本
- `dev/script/backup.sh` - 数据备份脚本
- `dev/script/restore.sh` - 数据恢复脚本

**数据目录：**
开发环境下，数据目录默认为项目根目录下的 `data/` 目录。

**启动方式：**

```bash
# 方式1：使用默认工作目录（项目根目录下的 data 目录）
./dev/script/restserver.sh start

# 方式2：显式指定工作目录
./dev/script/restserver.sh --working-dir ./data start

# 方式3：指定其他工作目录
./dev/script/restserver.sh --working-dir /opt/higo-office/data start
```

### 5.2 开发环境示例

**项目目录结构：**
```
higo-office/                   # 项目根目录
├── dev/                       # 开发相关文件
│   └── script/               # 管理脚本目录
│       ├── restserver.sh     # 服务启动管理脚本
│       ├── backup.sh         # 数据备份脚本
│       └── restore.sh        # 数据恢复脚本
├── data/                      # 默认数据目录
│   ├── .env                  # 环境变量配置
│   ├── frontend/             # Frontend 运行数据
│   ├── backend/              # Backend 运行数据
│   └── management/           # Management 运行数据
```