#!/bin/bash
# 红心归档 · macOS .app 启动器
set -u

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RES="$APP_ROOT/Resources/app"
APP_VERSION="1.1.1"
PORT="${HEART_ARCHIVE_APP_PORT:-5210}"
DATA_DIR="${HEART_ARCHIVE_APP_DATA_DIR:-$HOME/Library/Application Support/RedHeartArchive}"
LOG="$DATA_DIR/server.log"
DEFAULT_URL="http://127.0.0.1:${PORT}"
NO_OPEN="${HEART_ARCHIVE_NO_OPEN:-0}"

mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR" 2>/dev/null || true

# 演示数据随应用更新，登录与归档状态保留在 Application Support。
if [ -f "$RES/data/demo-tracks.json" ]; then
  cp -f "$RES/data/demo-tracks.json" "$DATA_DIR/demo-tracks.json"
fi

alert() {
  if [ "$NO_OPEN" = "1" ]; then
    echo "$1" >&2
  else
    /usr/bin/osascript -e "display alert \"红心归档\" message \"$1\" as critical" >/dev/null 2>&1 || true
  fi
}

# 如果本机已经有同一版本在运行，直接打开页面；旧版在运行时提示先退出，避免打开旧界面。
HEALTH="$(/usr/bin/curl -fsS --max-time 2 "$DEFAULT_URL/api/health" 2>/dev/null || true)"
if echo "$HEALTH" | /usr/bin/grep -q '红心归档'; then
  if echo "$HEALTH" | /usr/bin/grep -q "\"version\":\"${APP_VERSION}\""; then
    if [ "$NO_OPEN" = "1" ]; then
      echo "$DEFAULT_URL"
    else
      /usr/bin/open "$DEFAULT_URL"
    fi
    exit 0
  fi
  alert "检测到旧版红心归档正在运行。请先退出旧版（在 Dock 中退出，或在终端按 Ctrl+C），再重新打开新版。你的登录与归档数据会保留。"
  exit 1
fi

NODE_BIN=""
# 分享版应用内置了 Node.js 运行时（Intel + Apple Silicon 通用），优先使用。
BUNDLED_NODE="$APP_ROOT/Resources/runtime/node"
if [ -x "$BUNDLED_NODE" ]; then
  NODE_BIN="$BUNDLED_NODE"
fi
if [ -z "$NODE_BIN" ]; then
  for candidate in \
    "/usr/local/bin/node" \
    "/opt/homebrew/bin/node" \
    "/usr/bin/node" \
    "$HOME/.volta/bin/node" \
    "$HOME/.local/bin/node" \
    "$HOME/.nvm/versions/node/"*/bin/node; do
    if [ -x "$candidate" ]; then
      NODE_BIN="$candidate"
      break
    fi
  done
fi
if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node 2>/dev/null || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  alert "未找到 Node.js。请先安装 Node.js 20 或更高版本（https://nodejs.org/zh-cn），再重新打开红心归档。"
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  alert "当前 Node.js 版本过低（需要 20 或更高版本）。请升级后重试。"
  exit 1
fi

export HEART_ARCHIVE_DATA_DIR="$DATA_DIR"
cd "$RES" || {
  alert "应用资源不完整，请重新运行 scripts/build-app.sh 构建应用。"
  exit 1
}

: > "$LOG"
"$NODE_BIN" server/index.js --port "$PORT" >>"$LOG" 2>&1 &
SERVER_PID=$!

cleanup() {
  if [ -n "${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP

URL=""
for _ in $(/usr/bin/seq 1 80); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  URL="$(/usr/bin/grep -Eo 'http://127\.0\.0\.1:[0-9]+' "$LOG" 2>/dev/null | /usr/bin/tail -1)"
  if [ -n "$URL" ]; then
    break
  fi
  sleep 0.25
done

if [ -z "$URL" ]; then
  alert "本地服务启动失败。日志位于：$LOG"
  exit 1
fi

if [ "$NO_OPEN" = "1" ]; then
  echo "$URL"
else
  /usr/bin/open "$URL"
fi

wait "$SERVER_PID"
