@echo off
node "%~dp0gateway-cli.js" autostart %*
exit /b %errorlevel%
