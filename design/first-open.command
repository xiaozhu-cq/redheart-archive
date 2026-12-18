#!/bin/bash
# 红心归档 · 首次打开助手
# 当 macOS 提示「无法打开，因为来自身份不明的开发者」或「已损坏」时，双击本文件。
set -u

cd "$(dirname "$0")" || exit 1
APP="$PWD/红心归档.app"

if [ ! -d "$APP" ]; then
  echo "没有找到 红心归档.app。"
  echo "请先完整解压整个压缩包，再把本文件和 红心归档.app 放在同一个文件夹里。"
  read -r -p "按回车键关闭…" _
  exit 1
fi

# 清除下载/聊天软件附带的隔离标记，然后打开应用。
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
open "$APP"
echo "已尝试打开 红心归档.app。"
echo "如果仍被系统拦截：请右键点击 红心归档.app → 打开 → 在弹窗中再点「打开」。"
sleep 2