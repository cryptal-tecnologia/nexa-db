@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0guarda.ps1"
if errorlevel 1 exit /b 0
:loop
echo ==== inicio %DATE% %TIME% ====>> logs\worker.log
node worker-alertas.js>> logs\worker.log 2>&1
echo ==== saiu com codigo %ERRORLEVEL% ====>> logs\worker.log
timeout /t 15 /nobreak >nul
goto loop
