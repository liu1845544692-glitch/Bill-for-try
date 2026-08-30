#!/bin/bash
# ============================================================
#  Bill 记账系统 — macOS 一键安装依赖 + 启动脚本
#
#  功能：自动完成以下步骤并启动服务器
#    1. 检查/安装 Xcode 命令行工具（编译 better-sqlite3 必需）
#    2. 检查 Node.js（需 >= 20；未装才装 Homebrew + Node）
#    3. 安装项目依赖（原生模块不匹配当前系统时自动重装）
#    4. 检查数据库与端口；已有服务器在运行则直接打开浏览器
#    5. 启动服务器，端口就绪后自动打开浏览器
#
#  用法：Finder 中双击本文件运行；或在终端执行  ./start.command
#  停止服务：在运行窗口按 Ctrl + C
# ============================================================

# 切换到脚本所在目录（即项目根目录）
cd "$(dirname "$0")" || exit 1

PORT=18777
APP_URL="http://127.0.0.1:${PORT}"
PROJECT_DIR="$(pwd)"

echo "============================================================"
echo "  Bill 记账系统 — macOS 一键启动"
echo "  项目目录: $PROJECT_DIR"
echo "============================================================"

# ---- 判断 CPU 架构，确定 Homebrew 安装位置 ----
if [ "$(uname -m)" = "arm64" ]; then
  BREW_PREFIX="/opt/homebrew"          # Apple Silicon (M 系列芯片)
else
  BREW_PREFIX="/usr/local"             # Intel Mac
fi
export PATH="$BREW_PREFIX/bin:$PATH"

# ============================================================
# 第 1 步：Xcode 命令行工具（better-sqlite3 原生模块编译必需）
# ============================================================
echo ""
echo "[1/5] 检查 Xcode 命令行工具 ..."

if xcode-select -p >/dev/null 2>&1; then
  echo "  [OK] 已安装: $(xcode-select -p)"
else
  echo "  [..] 未安装，正在弹出安装窗口 ..."
  echo "       请在弹窗中点击【安装】，等待下载完成（通常 1~5 分钟）。"
  echo "       如果没看到弹窗，请手动执行：xcode-select --install"
  xcode-select --install
  read -r -p "       安装好了吗？按回车继续 ... "
  if ! xcode-select -p >/dev/null 2>&1; then
    echo "  [!!] 仍未检测到 Xcode 命令行工具，请手动安装后重新运行本脚本。"
    echo "       终端执行：xcode-select --install"
    read -r -p "按回车键退出..."
    exit 1
  fi
  echo "  [OK] 安装完成"
fi

# ============================================================
# 第 2 步：检查 Node.js（需 >= 20）
#         仅在此步确实需要 Node 时才安装 Homebrew；
#         系统已有 Node 则完全跳过 Homebrew。
# ============================================================
echo ""
echo "[2/5] 检查 Node.js ..."

node_exists() { command -v node >/dev/null 2>&1; }
node_major()  { node -v 2>/dev/null | sed 's/^v//;s/\..*//'; }

if node_exists && [ "$(node_major)" -ge 20 ]; then
  echo "  [OK] 已安装: $(node -v)"
else
  echo "  [..] 需要安装或升级 Node.js（需 >= 20）"

  # --- 仅在需要装 Node 时才使用 Homebrew ---
  if [ -x "$BREW_PREFIX/bin/brew" ]; then
    echo "  [OK] 检测到 Homebrew"
  else
    echo "  [..] 未检测到 Homebrew，尝试安装 ..."
    echo "       需要联网，耗时约 2~10 分钟，中途可能要求输入 Mac 登录密码。"
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    if [ ! -x "$BREW_PREFIX/bin/brew" ]; then
      echo "  [!!] Homebrew 安装失败。"
      echo "       国内网络建议先配置清华镜像源："
      echo "         export HOMEBREW_BREW_GIT_REMOTE=\"https://mirrors.tuna.tsinghua.edu.cn/git/homebrew/brew.git\""
      echo "         export HOMEBREW_BOTTLE_DOMAIN=\"https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles\""
      echo ""
      echo "  >>> 备选方案：请手动安装 Node.js，完全绕开 Homebrew <<<"
      echo "   1. 浏览器打开 https://nodejs.org ，下载 LTS 版的 macOS 安装包"
      echo "   2. Apple 芯片(M1/M2/M3)选 ARM64 版；Intel 芯片选 x64 版"
      echo "   3. 双击 .pkg 安装，完成后重新运行本脚本即可"
      echo ""
      read -r -p "按回车键退出..."
      exit 1
    fi
    echo "  [OK] Homebrew 安装完成"
  fi

  # --- 用 Homebrew 安装/升级 Node ---
  if node_exists && [ "$(node_major)" -ge 20 ]; then
    echo "  [OK] Node.js 已就绪: $(node -v)"
  else
    echo "  [..] 用 Homebrew 安装/升级 Node.js（约 1~3 分钟）..."
    "$BREW_PREFIX/bin/brew" install node >/dev/null 2>&1 || "$BREW_PREFIX/bin/brew" upgrade node >/dev/null 2>&1
    hash -r
    if ! node_exists || [ "$(node_major)" -lt 20 ]; then
      echo "  [!!] Node.js 安装失败，请手动安装：https://nodejs.org"
      echo "       下载 .pkg 双击安装后，重新运行本脚本。"
      read -r -p "按回车键退出..."
      exit 1
    fi
    echo "  [OK] Node.js 已安装: $(node -v)"
  fi
fi

# --- 检查 npm ---
if ! command -v npm >/dev/null 2>&1; then
  echo "[错误] 未检测到 npm，请重新安装 Node.js。"
  read -r -p "按回车键退出..."
  exit 1
fi

# ============================================================
# 第 3 步：安装项目依赖
#         通过 require() 实测判断：缺失，或原生模块与当前系统
#         不匹配（如从 Windows/其他架构拷贝过来）时自动重装。
# ============================================================
echo ""
echo "[3/5] 安装项目依赖 ..."

if [ ! -d "$PROJECT_DIR/node_modules" ] || ! node -e "require('better-sqlite3');require('express');require('ejs');require('exceljs')" >/dev/null 2>&1; then
  echo "  [..] 依赖未就绪（缺失或与当前系统不匹配），执行 npm install ..."
  echo "       需要联网，约 1~3 分钟。"
  if ! npm install; then
    echo "  [!!] npm install 失败。"
    echo "       常见原因：网络不稳定（可配置代理后重试），"
    echo "       或 better-sqlite3 编译失败（确认第 1 步 Xcode 工具已装）。"
    read -r -p "按回车键退出..."
    exit 1
  fi
  echo "  [OK] 依赖安装完成"
else
  echo "  [OK] 依赖已就绪"
fi

# ============================================================
# 第 4 步：检查数据库与端口
# ============================================================
echo ""
echo "[4/5] 检查数据库与端口 ..."

if [ -f "$PROJECT_DIR/data/account.db" ]; then
  echo "  [OK] 数据库文件存在: data/account.db"
else
  echo "  [..] 未找到 data/account.db"
  echo "       如果是从旧电脑迁移，请把旧的 data/ 目录一并拷贝过来；"
  echo "       否则首次启动会自动创建空数据库。"
fi

if lsof -i ":$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "  [信息] 检测到 $APP_URL 已有服务器在运行，直接打开浏览器。"
  echo "         如需重启，请先结束旧进程：lsof -ti :$PORT | xargs kill"
  open "$APP_URL"
  exit 0
fi

# ============================================================
# 第 5 步：启动服务器，端口就绪后自动打开浏览器
# ============================================================
echo ""
echo "============================================================"
echo "  即将启动服务器：$APP_URL"
echo "  保持本终端窗口打开，关闭即停止；按 Ctrl + C 可停止。"
echo "============================================================"
echo ""

# 后台等待端口就绪（最多 20 秒），就绪后自动打开浏览器
(
  for i in $(seq 1 40); do
    if nc -z 127.0.0.1 "$PORT" >/dev/null 2>&1; then
      open "$APP_URL"
      exit 0
    fi
    sleep 0.5
  done
) &

npm start

echo ""
echo "[信息] 服务器已停止或启动失败，请查看上方日志。"
read -r -p "按回车键退出..."
