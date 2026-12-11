@echo off
chcp 65001 >nul
title 店铺产品图采集工具 (Shop Image Collector)
cd /d "%~dp0"

if not exist "node_modules" (
  echo 首次运行，正在安装依赖...
  call npm install
)

echo.
echo 正在启动店铺产品图采集工具...
echo 启动后将自动在浏览器打开 http://localhost:3456
echo 关闭此窗口即可停止服务。
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3456"
node server/index.js
pause

