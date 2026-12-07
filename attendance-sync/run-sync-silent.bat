@echo off
cd /d "%~dp0"
node --env-file=.env sync.mjs --once >> "%~dp0sync.log" 2>&1
