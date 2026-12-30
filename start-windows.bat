@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
echo.
echo Starting Moodle Assistant...
echo Open http://localhost:3210
echo.
call npm start
pause
