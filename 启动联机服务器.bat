@echo off
chcp 65001 >nul
title 铁皮对决 · 联机服务器
cd /d "%~dp0"
echo.
echo   正在启动 铁皮对决 联机服务器...
echo.
node server.js
echo.
echo   服务器已停止。按任意键关闭窗口。
pause >nul
