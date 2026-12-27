@echo off
node "%~dp0gateway-cli.js" start %*
exit /b %errorlevel%
