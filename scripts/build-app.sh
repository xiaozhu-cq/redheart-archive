#!/bin/bash
# 重新构建 macOS 应用包：dist/红心归档.app
# 默认把当前 Node.js 运行时一起打包，生成「解压即用、无需安装 Node」的完整 App。
# 如只想构建轻量版（依赖对方已安装 Node）：
#   HEART_ARCHIVE_BUNDLE_NODE=0 bash scripts/build-app.sh
# 如需指定要内置的 Node 二进制（例如通用版 / 指定版本）：
#   HEART_ARCHIVE_NODE_BIN=/path/to/node bash scripts/build-app.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
APP="$DIST/红心归档.app"
BUNDLE_NODE="${HEART_ARCHIVE_BUNDLE_NODE:-1}"
NODE_SRC="${HEART_ARCHIVE_NODE_BIN:-}"

if [ ! -d "$ROOT/node_modules/NeteaseCloudMusicApi" ] || [ ! -d "$ROOT/node_modules/express" ]; then
  echo "缺少依赖。请先在项目根目录执行：npm install"
  exit 1
fi

if [ ! -f "$ROOT/design/AppIcon.icns" ]; then
  echo "缺少 design/AppIcon.icns，无法构建应用图标。"
  exit 1
fi

if [ "$BUNDLE_NODE" = "1" ]; then
  if [ -z "$NODE_SRC" ]; then
    for candidate in "/usr/local/bin/node" "/opt/homebrew/bin/node" "/usr/bin/node"; do
      if [ -x "$candidate" ]; then
        NODE_SRC="$candidate"
        break
      fi
    done
  fi
  if [ -z "$NODE_SRC" ] || [ ! -x "$NODE_SRC" ]; then
    echo "未找到可用于内置的 Node.js（需要 20+）。请安装 Node，或通过 HEART_ARCHIVE_NODE_BIN 指定路径。"
    exit 1
  fi
fi

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app/data"

cp "$ROOT/design/Info.plist" "$APP/Contents/Info.plist"
cp "$ROOT/design/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
cp "$ROOT/design/launcher.sh" "$APP/Contents/MacOS/launcher"
chmod 755 "$APP/Contents/MacOS/launcher"

cp -R "$ROOT/server" "$APP/Contents/Resources/app/server"
cp -R "$ROOT/public" "$APP/Contents/Resources/app/public"
cp -R "$ROOT/node_modules" "$APP/Contents/Resources/app/node_modules"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$APP/Contents/Resources/app/"
if [ -f "$ROOT/README.md" ]; then
  cp "$ROOT/README.md" "$APP/Contents/Resources/app/README.md"
fi
cp "$ROOT/data/demo-tracks.json" "$APP/Contents/Resources/app/data/demo-tracks.json"

if [ "$BUNDLE_NODE" = "1" ]; then
  mkdir -p "$APP/Contents/Resources/runtime"
  cp "$NODE_SRC" "$APP/Contents/Resources/runtime/node"
  chmod 755 "$APP/Contents/Resources/runtime/node"
  cp "$ROOT/design/Node-LICENSE.txt" "$APP/Contents/Resources/runtime/Node-LICENSE.txt"
  NODE_VERSION="$("$NODE_SRC" -v 2>/dev/null || echo unknown)"
  NODE_ARCHS="$(lipo -archs "$NODE_SRC" 2>/dev/null || uname -m)"
  echo "已内置 Node.js ${NODE_VERSION}（架构：${NODE_ARCHS}）"
else
  echo "轻量版：不内置 Node.js，启动时使用本机 Node 20+"
fi

find "$APP" -name '.DS_Store' -delete 2>/dev/null || true

# 清除本机构建时可能附带的扩展属性；再做一次 ad-hoc 本地签名，降低 Gatekeeper 拦截概率。
xattr -cr "$APP" 2>/dev/null || true
if command -v codesign >/dev/null 2>&1; then
  if codesign --force --sign - "$APP" >/dev/null 2>&1; then
    echo "已进行 ad-hoc 本地签名"
  elif codesign --force --deep --sign - "$APP" >/dev/null 2>&1; then
    echo "已进行 ad-hoc 本地签名（deep）"
  else
    echo "提示：ad-hoc 签名失败，但不影响在本机直接运行。"
  fi
fi

echo "已生成：$APP"
du -sh "$APP"
