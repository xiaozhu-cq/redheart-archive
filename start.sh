#!/bin/bash
# 红心归档 · Linux / 终端启动（macOS 也可以直接用）
set -u

cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 Node.js，请先安装 Node.js 20 或更高版本。"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  echo "Node.js 版本过低（当前 $(node -v)），需要 20 或更高版本。"
  exit 1
fi

if [ ! -d node_modules/NeteaseCloudMusicApi ] || [ ! -d node_modules/express ]; then
  echo "正在安装依赖…"
  npm install --no-audit --no-fund || {
    echo "安装失败，请检查网络后重试。"
    exit 1
  }
fi

exec node server/index.js --open "$@"