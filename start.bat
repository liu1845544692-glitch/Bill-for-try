@echo off
chcp 936 >nul
title Bill 记账系统 - 一键启动
setlocal

rem 切换到脚本所在目录（兼容本地路径和 \\wsl$ 网络路径）
pushd "%~dp0"

set "APP_URL=http://127.0.0.1:18777"
set "PORT=18777"

echo ============================================================
echo   Bill 记账系统 - Windows 一键启动
echo   项目目录: %~dp0
echo ============================================================
echo.

rem ---- 1. 检查 Node.js ----
where node >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Node.js。
  echo        请先安装 Node.js 的 LTS 版本: https://nodejs.org/zh-cn/download
  echo        安装完成后请重新打开终端，再双击本文件。
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js 版本: %NODE_VER%

rem ---- 2. 检查 npm ----
where npm >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 npm，请重新安装 Node.js。
  pause
  exit /b 1
)

rem ---- 3. 确认位于项目根目录 ----
if not exist "package.json" (
  echo [错误] 未找到 package.json。
  echo        请确认 start.bat 放在 Bill 项目根目录下。
  pause
  exit /b 1
)

rem ---- 4. 检查依赖是否可用（缺失或平台不兼容时自动重装）----
set "NEED_INSTALL=0"
if not exist "node_modules\" set "NEED_INSTALL=1"
if not "%NEED_INSTALL%"=="1" (
  node -e "require('better-sqlite3');require('express');require('ejs');require('exceljs')" >nul 2>&1
  if errorlevel 1 set "NEED_INSTALL=1"
)
if "%NEED_INSTALL%"=="1" (
  echo [信息] 依赖未就绪，正在安装（首次约需几分钟，请耐心等待）...
  rmdir /s /q "node_modules" >nul 2>&1
  call npm install
  if errorlevel 1 (
    echo.
    echo [错误] 依赖安装失败。
    echo        若提示缺少编译工具，请参见:
    echo        https://github.com/WiseLibs/better-sqlite3/blob/master/docs/troubleshooting.md
    pause
    exit /b 1
  )
)
echo [OK] 依赖检查通过

rem ---- 5. 若端口已有服务器在运行，直接打开浏览器并退出 ----
netstat -ano | findstr ":%PORT%" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo [信息] 检测到 %APP_URL% 已有服务器在运行，直接打开浏览器。
  echo        如需重启，请先结束之前残留的 node 进程，再双击本文件。
  start "" "%APP_URL%"
  exit /b 0
)

rem ---- 6. 启动服务器，等端口就绪后再打开浏览器 ----
echo.
echo 服务器正在启动: %APP_URL%
echo 请保持本窗口打开，关闭窗口即停止服务。按 Ctrl + C 可停止。
echo ------------------------------------------------------------
rem 后台等待端口就绪（最多约 15 秒），就绪后自动打开浏览器
start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 30;$i++){try{$c=New-Object Net.Sockets.TcpClient;$c.Connect('127.0.0.1',18777);$c.Close();Start-Process 'http://127.0.0.1:18777';exit}catch{Start-Sleep -Milliseconds 500}}"
call npm start

echo.
echo [信息] 服务器已停止或启动失败，请查看上方日志。
pause
