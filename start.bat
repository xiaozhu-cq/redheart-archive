@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 红心归档 · Heart Archive

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo 未找到 Node.js。
  echo 请先安装 Node.js 20 或更高版本：https://nodejs.org/zh-cn
  echo 安装完成后重新双击本文件。
  echo.
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) < 20 ? 1 : 0)"
if errorlevel 1 (
  echo.
  echo 当前 Node.js 版本过低，需要 20 或更高版本。
  echo 请升级 Node.js 后重试：https://nodejs.org/zh-cn
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\NeteaseCloudMusicApi" (
  echo.
  echo 首次运行，正在安装依赖，请稍候...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo.
echo 正在启动红心归档，浏览器会自动打开。
echo 保持这个窗口打开；关闭窗口或按 Ctrl+C 即可退出。
echo.
node server\index.js --open
if errorlevel 1 pause
