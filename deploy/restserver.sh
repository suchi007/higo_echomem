#!/bin/bash

# ============================================================
# HIGO Office 服务管理脚本
# ============================================================

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# 项目根目录（脚本所在目录的上一级）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# 默认工作目录（项目根目录下的 data 目录）
DEFAULT_WORKING_DIR="$PROJECT_ROOT/data"

# 工作目录（可通过参数指定）
WORKING_DIR=""

# 服务目录
BACKEND_DIR="$PROJECT_ROOT/dev/backend"
FRONTEND_DIR="$PROJECT_ROOT/dev/frontend"

# 服务进程 PID 文件目录
PID_DIR=""

# ============================================================
# 辅助函数
# ============================================================

log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

log_debug() {
    echo -e "${BLUE}[DEBUG]${NC} $1"
}

resolve_frontend_build_version() {
    if [ -n "${FE_BUILD_VERSION:-}" ]; then
        echo "$FE_BUILD_VERSION"
        return
    fi

    if git -C "$PROJECT_ROOT" rev-parse --short HEAD >/dev/null 2>&1; then
        git -C "$PROJECT_ROOT" rev-parse --short HEAD
        return
    fi

    date +%Y%m%d%H%M%S
}

show_log_tail() {
    local log_file=$1
    local lines=${2:-40}

    if [ -f "$log_file" ]; then
        log_info "最近 ${lines} 行日志: $log_file"
        tail -n "$lines" "$log_file"
    else
        log_warn "日志文件不存在: $log_file"
    fi
}

is_port_listening() {
    local port=$1
    # 使用全量监听表匹配尾部端口，兼容不同 ss 版本的过滤语法差异。
    ss -H -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "(:|\.)${port}$"
}

verify_service_started() {
    local service=$1
    local pid=$2
    local port=$3
    local log_file=$4
    local wait_seconds=${5:-8}

    local elapsed=0
    while [ $elapsed -lt $wait_seconds ]; do
        # 以端口就绪作为启动成功判定，避免启动链中的进程替换导致 PID 短暂变化产生误报。
        if is_port_listening "$port"; then
            return 0
        fi
        sleep 1
        elapsed=$((elapsed + 1))
    done

    # 兜底：在超时后再给一个短暂缓冲窗口，避免刚好卡在启动临界点产生假失败。
    local grace=0
    while [ $grace -lt 3 ]; do
        if is_port_listening "$port"; then
            return 0
        fi
        sleep 1
        grace=$((grace + 1))
    done

    log_error "$service 启动校验失败（进程或端口未就绪）"
    if ! is_port_listening "$port"; then
        log_error "$service 端口 $port 未监听"
    fi
    if ! is_running "$service"; then
        log_warn "$service PID 可能已切换（常见于 npm/npx 启动链），请以端口监听状态为准"
    fi
    show_log_tail "$log_file" 10
    return 1
}

show_help() {
    cat << EOF
HIGO Office 服务管理脚本

用法:
    $0 [选项] <命令> [参数]

选项:
    --working-dir <path>   指定工作目录（默认: ./data）
    --help                 显示帮助信息

服务管理命令:
    start [service]        启动服务（不指定则启动所有服务）
    stop [service]         停止服务（不指定则停止所有服务）
    restart [service]      重启服务（不指定则重启所有服务）
    status [service]       查看服务状态（不指定则查看所有服务状态）

数据库管理命令:
    db:init                初始化数据库（创建表结构）
    db:migrate             执行数据库迁移
    db:backup [filename]   备份数据库
    db:restore <filename>  从备份文件恢复数据库
    db:reset               重置数据库（删除所有数据并重新初始化）

支持的服务:
    backend                后端 API 服务（端口 31020）
    frontend               前端服务（端口 31010）

示例:
    $0 start                    # 启动所有服务
    $0 start backend            # 启动后端服务
    $0 start frontend           # 启动前端服务
    $0 --working-dir /opt/data start  # 指定工作目录启动
    $0 stop                     # 停止所有服务
    $0 status                   # 查看所有服务状态
    $0 db:init                  # 初始化数据库
    $0 db:backup                # 备份数据库
    $0 db:restore backup.sql    # 恢复数据库

EOF
}

# 解析命令行参数
parse_args() {
    while [[ $# -gt 0 ]]; do
        case $1 in
            --working-dir)
                WORKING_DIR="$2"
                shift 2
                ;;
            --help|-h)
                show_help
                exit 0
                ;;
            *)
                break
                ;;
        esac
    done

    # 设置默认工作目录
    if [ -z "$WORKING_DIR" ]; then
        WORKING_DIR="$DEFAULT_WORKING_DIR"
    fi

    # 转换为绝对路径
    if [[ "$WORKING_DIR" != /* ]]; then
        WORKING_DIR="$PROJECT_ROOT/$WORKING_DIR"
    fi

    # 设置 PID 目录
    PID_DIR="$WORKING_DIR/pids"

    # 剩余参数
    COMMAND="$1"
    SERVICE="$2"
}

# 确保工作目录存在
ensure_working_dir() {
    mkdir -p "$WORKING_DIR"
    mkdir -p "$WORKING_DIR/frontend/logs"
    mkdir -p "$WORKING_DIR/frontend/cache"
    mkdir -p "$WORKING_DIR/backend/logs"
    mkdir -p "$WORKING_DIR/backend/uploads"
    mkdir -p "$WORKING_DIR/backend/sessions"
    mkdir -p "$WORKING_DIR/backend/skills"
    mkdir -p "$WORKING_DIR/database"
    mkdir -p "$PID_DIR"
}

# 确保环境变量文件存在
ensure_env_file() {
    local env_file="$WORKING_DIR/.env"
    if [ ! -f "$env_file" ]; then
        log_info "创建默认环境变量文件: $env_file"
        cat > "$env_file" << 'EOF'
# ==================== 共用配置 ====================

# 服务端口
PORT=31020

# 数据库配置（使用 SQLite 进行开发测试）
DB_TYPE=sqlite
DB_DATABASE=WORKING_DIR_PLACEHOLDER/database/higo_office.db

# MySQL 配置（生产环境使用）
# DB_HOST=localhost
# DB_PORT=3306
# DB_NAME=higo_office
# DB_USER=root
# DB_PASSWORD=

# JWT 配置
JWT_SECRET=higo_office_jwt_secret_key_for_development_only
JWT_EXPIRES_IN=7d

# 认证 Cookie 作用域（可选）
# 例如设置为 .www.higo.world 后，www.higo.world 与 *.www.higo.world 可共享登录态
# AUTH_COOKIE_DOMAIN=.www.higo.world

# ==================== Backend 配置 ====================

# AI 模型配置（Primary）
AI_PRIMARY_API_KEY=your_api_key_here
AI_PRIMARY_API_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
AI_PRIMARY_MODEL=qwen-plus
AI_TEMPERATURE=0.7
AI_MAX_TOKENS=2048
EOF
        # 替换占位符
        sed -i "s|WORKING_DIR_PLACEHOLDER|$WORKING_DIR|g" "$env_file"
        
        log_warn "请编辑 $env_file 配置 AI_PRIMARY_API_KEY 等敏感信息"
    fi
}

# 获取服务 PID
get_pid() {
    local service=$1
    local pid_file="$PID_DIR/${service}.pid"
    if [ -f "$pid_file" ]; then
        cat "$pid_file"
    fi
}

# 保存服务 PID
save_pid() {
    local service=$1
    local pid=$2
    echo "$pid" > "$PID_DIR/${service}.pid"
}

# 删除服务 PID 文件
remove_pid() {
    local service=$1
    rm -f "$PID_DIR/${service}.pid"
}

# 检查服务是否运行
is_running() {
    local service=$1
    local pid=$(get_pid $service)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        return 0
    fi
    return 1
}

# 获取服务端口
get_port() {
    local service=$1
    local port=""
    case $service in
        backend)
            port=$(grep -E "^PORT=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2)
            echo "${port:-31020}"
            ;;
        frontend)
            port=$(grep -E "^FRONTEND_PORT=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2)
            echo "${port:-31010}"
            ;;
        *)
            echo "unknown"
            ;;
    esac
}

# 清理被占用的端口（仅清理当前用户的进程，更安全）
kill_port() {
    local port=$1
    local current_user=$(whoami)
    
    # 使用 ss 命令查找占用端口的进程（比 lsof 更轻量，且可以过滤用户）
    local pids=$(ss -tlnp 2>/dev/null | grep ":$port " | grep -oP 'pid=\K[0-9]+' | sort -u)
    
    if [ -n "$pids" ]; then
        log_warn "端口 $port 被占用，正在清理..."
        
        for pid in $pids; do
            # 安全检查：只杀死当前用户的进程，避免误杀系统进程
            local pid_user=$(ps -o user= -p "$pid" 2>/dev/null | tr -d ' ')
            if [ "$pid_user" != "$current_user" ]; then
                log_warn "跳过非当前用户进程 (PID: $pid, 用户: $pid_user)"
                continue
            fi
            
            # 先尝试优雅终止
            kill "$pid" 2>/dev/null || true
        done
        
        # 等待进程结束（最多5秒）
        local count=0
        while [ $count -lt 5 ]; do
            sleep 1
            local remaining=$(ss -tlnp 2>/dev/null | grep ":$port " | grep -oP 'pid=\K[0-9]+' | sort -u)
            [ -z "$remaining" ] && break
            count=$((count + 1))
        done
        
        # 如果还有残留，再强制终止
        local remaining=$(ss -tlnp 2>/dev/null | grep ":$port " | grep -oP 'pid=\K[0-9]+' | sort -u)
        if [ -n "$remaining" ]; then
            log_warn "强制终止残留进程..."
            for pid in $remaining; do
                local pid_user=$(ps -o user= -p "$pid" 2>/dev/null | tr -d ' ')
                if [ "$pid_user" = "$current_user" ]; then
                    kill -9 "$pid" 2>/dev/null || true
                fi
            done
            sleep 1
        fi
        
        # 最终检查
        local final_check=$(ss -tlnp 2>/dev/null | grep ":$port ")
        if [ -n "$final_check" ]; then
            log_error "端口 $port 仍有进程占用，可能属于其他用户，请手动检查"
            return 1
        fi
        log_info "端口 $port 已释放"
    fi
    return 0
}

# 确保服务环境干净
ensure_clean_env() {
    local service=$1
    local port=$(get_port $service)
    
    # 先尝试正常停止服务
    if is_running $service; then
        log_info "停止已有的 $service 服务..."
        stop_service $service
    fi
    
    # 强制清理端口占用
    kill_port $port
    
    # 清理 PID 文件
    remove_pid $service
}

# ============================================================
# 后端服务管理
# ============================================================

start_backend() {
    log_info "启动后端服务（生产模式：build + run）..."
    
    # 确保环境干净
    ensure_clean_env backend
    
    ensure_working_dir
    ensure_env_file
    
    cd "$BACKEND_DIR"
    
    # 检查 node_modules
    if [ ! -d "node_modules" ]; then
        log_info "安装依赖..."
        npm install
    fi
    
    # 启动服务
    PORT=$(get_port backend)
    log_info "后端服务端口: $PORT"
    
    # 加载环境变量
    export ENV_FILE_ABSPATH="$WORKING_DIR/.env"
    set -a
    source "$WORKING_DIR/.env"
    set +a

    local fe_build_version
    fe_build_version=$(resolve_frontend_build_version)
    export FE_BUILD_VERSION="$fe_build_version"
    log_info "前端版本标识: $FE_BUILD_VERSION"

    # 生产启动流程：先增量编译，再运行编译产物
    log_info "增量编译后端..."
    npm run build

    nohup node dist/src/main.js > "$WORKING_DIR/backend/logs/console.log" 2>&1 &
    local pid=$!
    save_pid backend $pid
    
    local log_file="$WORKING_DIR/backend/logs/console.log"

    if verify_service_started backend "$pid" "$PORT" "$log_file" 20; then
        log_info "后端服务启动成功（生产模式） (PID: $pid)"
        log_info "API 文档: http://localhost:$PORT/api-docs"
    else
        return 1
    fi
}

stop_backend() {
    log_info "停止后端服务..."
    
    if ! is_running backend; then
        log_warn "后端服务未运行"
        remove_pid backend
        return 0
    fi
    
    local pid=$(get_pid backend)
    
    # 检查进程是否真的是我们的服务（防止 PID 被重用）
    local cmdline=$(cat /proc/$pid/cmdline 2>/dev/null | tr '\0' ' ')
    if [[ "$cmdline" != *"dist/src/main"* ]] && [[ "$cmdline" != *"node"* ]] && [[ "$cmdline" != *"npm"* ]]; then
        log_warn "PID $pid 不是后端服务进程，可能已被重用"
        remove_pid backend
        return 0
    fi
    
    # 先尝试优雅终止 (SIGTERM)
    kill "$pid" 2>/dev/null || true
    
    # 等待进程结束（最多5秒）
    local count=0
    while kill -0 "$pid" 2>/dev/null && [ $count -lt 5 ]; do
        sleep 1
        count=$((count + 1))
    done
    
    # 如果还在运行，再强制终止
    if kill -0 "$pid" 2>/dev/null; then
        log_warn "后端服务未响应，强制终止..."
        kill -9 "$pid" 2>/dev/null || true
        sleep 1
    fi
    
    remove_pid backend
    log_info "后端服务已停止"
}

status_backend() {
    local port=$(get_port backend)
    if is_running backend; then
        local pid=$(get_pid backend)
        echo -e "backend: ${GREEN}运行中${NC} (PID: $pid, 端口: $port)"
    else
        echo -e "backend: ${RED}未运行${NC}"
    fi
}

# ============================================================
# 前端服务管理
# ============================================================

start_frontend() {
    log_info "启动前端服务（生产模式：build + run）..."

    # 确保环境干净
    ensure_clean_env frontend

    ensure_working_dir
    ensure_env_file

    # 加载环境变量，确保前端编译时读取到会话配置开关等参数
    export ENV_FILE_ABSPATH="$WORKING_DIR/.env"
    set -a
    source "$WORKING_DIR/.env"
    set +a

    cd "$FRONTEND_DIR"

    # 检查 node_modules
    if [ ! -d "node_modules" ]; then
        log_info "安装前端依赖..."
        npm install
    fi

    # 启动服务
    local port=$(get_port frontend)
    log_info "前端服务端口: $port"

    # 设置后端 API 地址
    local backend_port=$(get_port backend)
    export VITE_BACKEND_API_URL="http://localhost:$backend_port"
    export VITE_SESSION_MEMORY_ENGINE_SETTINGS_ENABLED="${SESSION_MEMORY_ENGINE_SETTINGS_ENABLED:-false}"

    local fe_build_version
    fe_build_version=$(resolve_frontend_build_version)
    export FE_BUILD_VERSION="$fe_build_version"
    export VITE_APP_VERSION="$fe_build_version"
    log_info "前端编译版本: $VITE_APP_VERSION"
    log_info "前端会话配置入口开关: $VITE_SESSION_MEMORY_ENGINE_SETTINGS_ENABLED"

    # 生产启动流程：先构建前端，再以 preview 提供静态资源服务
    log_info "编译前端..."
    npm run build

    nohup npx vite preview --port $port --host > "$WORKING_DIR/frontend/logs/console.log" 2>&1 &
    local pid=$!
    save_pid frontend $pid

    local log_file="$WORKING_DIR/frontend/logs/console.log"

    if verify_service_started frontend "$pid" "$port" "$log_file" 8; then
        log_info "前端服务启动成功（生产模式） (PID: $pid)"
        log_info "前端页面: http://localhost:$port"
    else
        return 1
    fi
}

stop_frontend() {
    log_info "停止前端服务..."
    
    if ! is_running frontend; then
        log_warn "前端服务未运行"
        remove_pid frontend
        return 0
    fi
    
    local pid=$(get_pid frontend)
    
    # 检查进程是否真的是我们的服务
    local cmdline=$(cat /proc/$pid/cmdline 2>/dev/null | tr '\0' ' ')
    if [[ "$cmdline" != *"vite"* ]]; then
        log_warn "PID $pid 不是前端服务进程，可能已被重用"
        remove_pid frontend
        return 0
    fi
    
    # 先尝试优雅终止
    kill "$pid" 2>/dev/null || true
    
    # 等待进程结束（最多5秒）
    local count=0
    while kill -0 "$pid" 2>/dev/null && [ $count -lt 5 ]; do
        sleep 1
        count=$((count + 1))
    done
    
    # 如果还在运行，再强制终止
    if kill -0 "$pid" 2>/dev/null; then
        log_warn "前端服务未响应，强制终止..."
        kill -9 "$pid" 2>/dev/null || true
        sleep 1
    fi
    
    remove_pid frontend
    log_info "前端服务已停止"
}

status_frontend() {
    local port=$(get_port frontend)
    if is_running frontend; then
        local pid=$(get_pid frontend)
        echo -e "frontend: ${GREEN}运行中${NC} (PID: $pid, 端口: $port)"
    else
        echo -e "frontend: ${RED}未运行${NC}"
    fi
}

# ============================================================
# 数据库管理
# ============================================================

db_init() {
    log_info "初始化数据库..."
    
    ensure_working_dir
    ensure_env_file

    export ENV_FILE_ABSPATH="$WORKING_DIR/.env"
    set -a
    source "$WORKING_DIR/.env"
    set +a
    
    cd "$BACKEND_DIR"
    
    # 运行迁移
    npm run migration:run 2>/dev/null || {
        log_warn "迁移脚本未配置或失败，尝试直接启动服务创建表结构..."
        # TypeScript 使用 synchronize: true 自动创建表
    }
    
    log_info "数据库初始化完成"
}

db_migrate() {
    log_info "执行数据库迁移..."
    
    ensure_working_dir
    ensure_env_file

    export ENV_FILE_ABSPATH="$WORKING_DIR/.env"
    set -a
    source "$WORKING_DIR/.env"
    set +a
    
    cd "$BACKEND_DIR"
    npm run migration:run
    
    log_info "数据库迁移完成"
}

db_backup() {
    local filename="$1"
    local db_type=$(grep -E "^DB_TYPE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2 || echo "sqlite")
    
    ensure_working_dir
    
    local backup_dir="$WORKING_DIR/database/backups"
    mkdir -p "$backup_dir"
    
    if [ -z "$filename" ]; then
        filename="backup_$(date +%Y%m%d_%H%M%S).sql"
    fi
    
    local backup_file="$backup_dir/$filename"
    
    if [ "$db_type" = "sqlite" ]; then
        local db_file=$(grep -E "^DB_DATABASE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2)
        if [ -f "$db_file" ]; then
            cp "$db_file" "$backup_file"
            log_info "数据库备份成功: $backup_file"
        else
            log_error "数据库文件不存在: $db_file"
            return 1
        fi
    else
        # MySQL 备份
        local db_host=$(grep -E "^DB_HOST=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_port=$(grep -E "^DB_PORT=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_name=$(grep -E "^DB_NAME=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_user=$(grep -E "^DB_USER=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_password=$(grep -E "^DB_PASSWORD=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        
        mysqldump -h "$db_host" -P "$db_port" -u "$db_user" -p"$db_password" "$db_name" > "$backup_file"
        log_info "数据库备份成功: $backup_file"
    fi
}

db_restore() {
    local filename="$1"
    
    if [ -z "$filename" ]; then
        log_error "请指定备份文件名"
        return 1
    fi
    
    local backup_file="$WORKING_DIR/database/backups/$filename"
    
    if [ ! -f "$backup_file" ]; then
        log_error "备份文件不存在: $backup_file"
        return 1
    fi
    
    local db_type=$(grep -E "^DB_TYPE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2 || echo "sqlite")
    
    if [ "$db_type" = "sqlite" ]; then
        local db_file=$(grep -E "^DB_DATABASE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2)
        cp "$backup_file" "$db_file"
        log_info "数据库恢复成功"
    else
        # MySQL 恢复
        local db_host=$(grep -E "^DB_HOST=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_port=$(grep -E "^DB_PORT=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_name=$(grep -E "^DB_NAME=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_user=$(grep -E "^DB_USER=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        local db_password=$(grep -E "^DB_PASSWORD=" "$WORKING_DIR/.env" | cut -d'=' -f2)
        
        mysql -h "$db_host" -P "$db_port" -u "$db_user" -p"$db_password" "$db_name" < "$backup_file"
        log_info "数据库恢复成功"
    fi
}

db_reset() {
    log_warn "这将删除所有数据并重新初始化数据库！"
    read -p "确认继续？(yes/no): " confirm
    
    if [ "$confirm" != "yes" ]; then
        log_info "操作已取消"
        return 0
    fi
    
    local db_type=$(grep -E "^DB_TYPE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2 || echo "sqlite")
    
    if [ "$db_type" = "sqlite" ]; then
        local db_file=$(grep -E "^DB_DATABASE=" "$WORKING_DIR/.env" 2>/dev/null | cut -d'=' -f2)
        rm -f "$db_file"
        log_info "SQLite 数据库已删除"
    else
        log_error "MySQL 数据库重置请手动执行"
        return 1
    fi
    
    db_init
}

# ============================================================
# 通用服务管理
# ============================================================

start_service() {
    local service=$1
    case $service in
        backend)
            start_backend
            ;;
        frontend)
            start_frontend
            ;;
        "")
            start_backend
            start_frontend
            ;;
        *)
            log_error "未知服务: $service"
            return 1
            ;;
    esac
}

stop_service() {
    local service=$1
    case $service in
        backend)
            stop_backend
            ;;
        frontend)
            stop_frontend
            ;;
        "")
            stop_frontend
            stop_backend
            ;;
        *)
            log_error "未知服务: $service"
            return 1
            ;;
    esac
}

restart_service() {
    local service=$1
    stop_service "$service"
    sleep 1
    start_service "$service"
}

status_service() {
    local service=$1
    case $service in
        backend)
            status_backend
            ;;
        frontend)
            status_frontend
            ;;
        "")
            status_backend
            status_frontend
            ;;
        *)
            log_error "未知服务: $service"
            return 1
            ;;
    esac
}

# ============================================================
# 主入口
# ============================================================

main() {
    parse_args "$@"
    
    if [ -z "$COMMAND" ]; then
        show_help
        exit 0
    fi
    
    case $COMMAND in
        start)
            start_service "$SERVICE"
            ;;
        stop)
            stop_service "$SERVICE"
            ;;
        restart)
            restart_service "$SERVICE"
            ;;
        status)
            status_service "$SERVICE"
            ;;
        db:init)
            db_init
            ;;
        db:migrate)
            db_migrate
            ;;
        db:backup)
            db_backup "$SERVICE"
            ;;
        db:restore)
            db_restore "$SERVICE"
            ;;
        db:reset)
            db_reset
            ;;
        *)
            log_error "未知命令: $COMMAND"
            show_help
            exit 1
            ;;
    esac
}

main "$@"
