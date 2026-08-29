@echo off
cd /d D:\Bill
pm2 resurrect
pm2 describe bill >nul 2>&1
if errorlevel 1 pm2 start server.js --name bill
pm2 save
