# Levanta el frontend Vite en http://localhost:5173
Set-Location "$PSScriptRoot\frontend"
if (-not (Test-Path "node_modules")) {
    npm install
}
npm run dev
