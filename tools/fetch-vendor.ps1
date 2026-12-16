# Optional: download the four libraries Margin uses into app\vendor so the app never needs the
# internet (not even on first launch). Without this, the app loads them from the jsDelivr CDN once
# and then keeps them in its offline cache, which is fine for most people.
#
# Run from the notes-drive folder:   powershell -ExecutionPolicy Bypass -File tools\fetch-vendor.ps1
$ErrorActionPreference = 'Stop'
$dest = Join-Path $PSScriptRoot '..\app\vendor'
New-Item -ItemType Directory -Force $dest | Out-Null
$files = @{
  'pouchdb.min.js'      = 'https://cdn.jsdelivr.net/npm/pouchdb@9.0.0/dist/pouchdb.min.js'
  'pdf-lib.min.js'      = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'
  'pdf.min.mjs'         = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs'
  'pdf.worker.min.mjs'  = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs'
}
foreach ($name in $files.Keys) {
  $out = Join-Path $dest $name
  Write-Host "Downloading $name ..."
  Invoke-WebRequest -Uri $files[$name] -OutFile $out -UseBasicParsing
}
# tells the app the local copies are there
Set-Content -Path (Join-Path $dest 'ok.txt') -Value 'ok' -Encoding ascii
Write-Host "Done. Files are in $dest"
