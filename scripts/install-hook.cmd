@echo off
node "%~dp0gateway-cli.js" install-hook %*
exit /b %errorlevel%
