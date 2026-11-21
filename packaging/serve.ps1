# Wexley Space Corporation - local launcher for Windows.
# Serves the game folder on http://localhost:8173 and opens it in the default browser.
# Nothing is installed and nothing leaves this computer. Close this window to stop.

$ErrorActionPreference = 'Stop'
$port = 8173
$root = Join-Path $PSScriptRoot 'game'
$prefix = "http://localhost:$port/"

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.map'  = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.wasm' = 'application/wasm'
  '.txt'  = 'text/plain; charset=utf-8'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
try {
  $listener.Start()
} catch {
  Write-Host "Could not start on port $port. Is the game already running in another window?" -ForegroundColor Yellow
  Write-Host "If so, just open $prefix in your browser."
  Read-Host 'Press Enter to close'
  exit 1
}

Write-Host ''
Write-Host '  Wexley Space Corporation' -ForegroundColor DarkYellow
Write-Host "  Running at $prefix"
Write-Host '  Leave this window open while you play. Close it to stop.'
Write-Host ''
if (-not $env:WEXLEY_NO_BROWSER) { Start-Process $prefix }

$rootFull = [System.IO.Path]::GetFullPath($root)
try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $response = $context.Response
    try {
      $relative = [System.Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
      if ([string]::IsNullOrEmpty($relative)) { $relative = 'index.html' }
      $path = [System.IO.Path]::GetFullPath((Join-Path $rootFull $relative))
      # Only ever serve files inside the game folder.
      if (-not $path.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        $response.StatusCode = 403
      } elseif (Test-Path -LiteralPath $path -PathType Leaf) {
        $bytes = [System.IO.File]::ReadAllBytes($path)
        $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
        if ($mime.ContainsKey($ext)) { $response.ContentType = $mime[$ext] } else { $response.ContentType = 'application/octet-stream' }
        $response.Headers.Add('Cache-Control', 'no-cache')
        $response.ContentLength64 = $bytes.Length
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $response.StatusCode = 404
      }
    } catch {
      try { $response.StatusCode = 500 } catch {}
    } finally {
      try { $response.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
}
