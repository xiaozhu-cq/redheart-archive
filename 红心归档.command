#!/bin/bash
# 红心归档 · macOS 双击启动
set -u

cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

pause_and_exit() {
  local code="${1:-1}"
  echo
  read -r -p "按回车键关闭这个窗口…" _
  exit "$code"
}

if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 Node.js。"
  echo "请先安装 Node.js 20 或更高版本：https://nodejs.org/zh-cn"
  echo "安装完成后重新双击本文件即可。"
  pause_and_exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  echo "当前 Node.js 版本为 $(node -v)，需要 20 或更高版本。"
  echo "请升级 Node.js 后重试：https://nodejs.org/zh-cn"
  pause_and_exit 1
fi

if [ ! -d node_modules/NeteaseCloudMusicApi ] || [ ! -d node_modules/express ]; then
  echo "首次运行，正在安装依赖（只需要一次）…"
  if ! npm install --no-audit --no-fund; then
    echo
    echo "默认 npm 缓存安装失败，尝试使用项目内缓存重试…"
    if ! npm install --no-audit --no-fund --cache ./.npm-cache; then
      echo "依赖安装失败。请检查网络后重试，或在终端执行：npm install"
      pause_and_exit 1
    fi
  fi
fi

echo
echo "正在启动红心归档，浏览器会自动打开。"
echo "保持这个窗口打开；按 Ctrl+C 或直接关闭窗口即可退出。"
echo

exec node server/index.js --open "$@"