@echo off
rem Start Annota on http://127.0.0.1:5180 (builds the UI on first run)
cd /d "%~dp0"
if not exist node_modules call npm install
if not exist dist\index.html call npm run build
start "" http://127.0.0.1:5180
node server/index.js
