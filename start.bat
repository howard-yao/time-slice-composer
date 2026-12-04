@echo off
cd /d "%~dp0"
echo Time Slice: http://localhost:8000  (Ctrl+C to stop)
where py >nul 2>nul && (py -m http.server 8000 & goto :end)
where python >nul 2>nul && (python -m http.server 8000 & goto :end)
where npx >nul 2>nul && (npx --yes serve -l 8000 . & goto :end)
echo Python / Node not found. Please install Python: https://www.python.org/downloads/
:end
pause
