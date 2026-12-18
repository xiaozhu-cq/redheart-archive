#!/bin/bash
# 生成可直接发给别人的分享包：
#   dist/红心归档-macOS-通用版.zip   （内置 Node，Mac 双击即用；Intel + Apple Silicon）
#   dist/红心归档-跨平台源码.zip     （Windows / Linux / 已有 Node 的 Mac 用户）
#   dist/SHA256SUMS.txt
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
STAGE="$DIST/.share-staging"
MAC_ZIP="$DIST/红心归档-macOS-通用版.zip"
SRC_ZIP="$DIST/红心归档-跨平台源码.zip"
APP="$DIST/红心归档.app"
VERSION="$(cd "$ROOT" && node -p "require('./package.json').version")"

if [ ! -f "$ROOT/docs/使用说明.txt" ]; then
  echo "缺少 docs/使用说明.txt。"
  exit 1
fi
if [ ! -f "$ROOT/design/first-open.command" ]; then
  echo "缺少 design/first-open.command。"
  exit 1
fi
if [ ! -f "$ROOT/design/Node-LICENSE.txt" ]; then
  echo "缺少 design/Node-LICENSE.txt。"
  exit 1
fi

echo "== 1/4 构建内置 Node 运行时的 macOS App（v${VERSION}） =="
HEART_ARCHIVE_BUNDLE_NODE=1 bash "$ROOT/scripts/build-app.sh"

rm -rf "$STAGE"
mkdir -p "$STAGE"
rm -f "$MAC_ZIP" "$SRC_ZIP" "$DIST/SHA256SUMS.txt"

echo "== 2/4 组装 macOS 通用版 =="
MAC_STAGE="$STAGE/红心归档-macOS"
mkdir -p "$MAC_STAGE"
ditto "$APP" "$MAC_STAGE/红心归档.app"
cp "$ROOT/design/first-open.command" "$MAC_STAGE/首次打开.command"
chmod 755 "$MAC_STAGE/首次打开.command"
cp "$ROOT/docs/使用说明.txt" "$MAC_STAGE/使用说明.txt"
find "$MAC_STAGE" -name '.DS_Store' -delete 2>/dev/null || true
xattr -cr "$MAC_STAGE" 2>/dev/null || true
python3 "$ROOT/scripts/make-zip.py" "$MAC_STAGE" "$MAC_ZIP"

echo "== 3/4 组装跨平台源码包 =="
SRC_STAGE="$STAGE/红心归档-跨平台源码"
mkdir -p "$SRC_STAGE/data"
for f in README.md package.json package-lock.json .gitignore 红心归档.command start.sh start.bat; do
  if [ -f "$ROOT/$f" ]; then
    cp "$ROOT/$f" "$SRC_STAGE/$f"
  fi
done
chmod 755 "$SRC_STAGE/红心归档.command" "$SRC_STAGE/start.sh" 2>/dev/null || true
cp "$ROOT/docs/使用说明.txt" "$SRC_STAGE/使用说明.txt"
cp "$ROOT/data/demo-tracks.json" "$SRC_STAGE/data/demo-tracks.json"

for d in server public scripts test docs design node_modules; do
  if [ -d "$ROOT/$d" ]; then
    cp -R "$ROOT/$d" "$SRC_STAGE/$d"
  fi
done

# 分享包绝不携带任何人的登录凭据、缓存、分析结果或歌单状态。
rm -rf "$SRC_STAGE/data/session.json" "$SRC_STAGE/data/users" "$SRC_STAGE/data/cache" "$SRC_STAGE/data/demo"
rm -f "$SRC_STAGE/data/"*.log 2>/dev/null || true
find "$SRC_STAGE" -name '.DS_Store' -delete 2>/dev/null || true
find "$SRC_STAGE" -name '*.tmp' -delete 2>/dev/null || true
xattr -cr "$SRC_STAGE" 2>/dev/null || true
python3 "$ROOT/scripts/make-zip.py" "$SRC_STAGE" "$SRC_ZIP"

echo "== 4/4 校验和与清理 =="
rm -rf "$STAGE"
(
  cd "$DIST"
  shasum -a 256 "红心归档-macOS-通用版.zip" "红心归档-跨平台源码.zip" > SHA256SUMS.txt
)

echo
echo "分享包已生成（v${VERSION}）："
ls -lh "$MAC_ZIP" "$SRC_ZIP" "$DIST/SHA256SUMS.txt"
echo
echo "提示："
echo "  - 发给 Mac 用户：红心归档-macOS-通用版.zip（解压后双击 红心归档.app；无需安装 Node）。"
echo "  - 发给 Windows/Linux 或已装 Node 的用户：红心归档-跨平台源码.zip。"
echo "  - 两个压缩包均不含任何登录状态或个人歌单数据。"
