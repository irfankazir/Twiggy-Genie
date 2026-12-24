# Start all Twiggy Genie services locally (Windows PowerShell)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Py = Join-Path $Root "backend\.venv\Scripts\python.exe"
$Uvicorn = Join-Path $Root "backend\.venv\Scripts\uvicorn.exe"

Write-Host "1/4 Seeding database (idempotent)..." -ForegroundColor Green
& $Py -m backend.scripts.seed_db

Write-Host "2/4 Starting Twiggy Commerce API on http://localhost:8000 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$Root'; & '$Uvicorn' backend.app.main:app --host 0.0.0.0 --port 8000"

Write-Host "3/4 Starting Twiggy MCP Server on http://localhost:8001/mcp ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$Root'; & '$Uvicorn' backend.mcp_server.server:app --host 0.0.0.0 --port 8001"

Write-Host "4/4 Starting Next.js Frontend on http://localhost:3000 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$Root\frontend'; npm run dev"

Write-Host "`nAll services launching!" -ForegroundColor Cyan
Write-Host "  Web App:      http://localhost:3000"
Write-Host "  Commerce API: http://localhost:8000/docs"
Write-Host "  MCP Server:   http://localhost:8001/mcp"
