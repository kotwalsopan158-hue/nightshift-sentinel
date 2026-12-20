@echo off
cd /d "%~dp0"

rem Check Node.js
where node >nul 2>&1
if errorlevel 1 (
  echo Error: Node.js not found on PATH.
  pause
  exit /b 1
)

rem Check npm
where npm >nul 2>&1
if errorlevel 1 (
  echo Error: npm not found on PATH.
  pause
  exit /b 1
)

rem Check Node version >= 22.18
node -e "var v=require('process').version.slice(1).split('.'); if (parseInt(v[0])>22 || (parseInt(v[0])===22 && parseInt(v[1])>=18)) process.exit(0); else process.exit(1);"
if errorlevel 1 (
  echo Error: Node.js version 22.18 or higher required.
  pause
  exit /b 1
)

rem Ensure omega-sdk is installed
if not exist "node_modules\@future-agi\omega-sdk\package.json" (
  echo Installing dependencies...
  call npm ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo Error: npm ci failed.
    pause
    exit /b 1
  )
)

rem Check for an active shift
if not exist state/checkpoint.json goto DEMO
node -e "try{const fs=require('fs');const data=JSON.parse(fs.readFileSync('./state/checkpoint.json','utf8'));if(data.active_step==='done')process.exit(0);else process.exit(2);}catch(e){process.exit(2);}"
if errorlevel 1 goto RUNNING
goto DEMO
rem Unexpected exit code
echo Error: Unable to determine shift status.
pause
exit /b 1

:RUNNING
echo Shift is already running. Opening report if available.
if exist "runs\morning-report.html" (
  start "" "%~dp0runs\morning-report.html"
)
pause
exit /b 0

:DEMO
echo Running offline fixture demonstration...
call npm run demo
if errorlevel 1 (
  echo Error: npm run demo failed.
  pause
  exit /b 1
)

rem Open report if it exists
if exist "runs\morning-report.html" (
  start "" "%~dp0runs\morning-report.html"
) else (
  echo Report not found.
)
pause
exit /b 0
