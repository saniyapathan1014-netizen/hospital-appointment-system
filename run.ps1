# run.ps1
# CareSync - Lightweight PowerShell Web Server Utility
# Serves the application files locally and launches the default browser.

$port = 8080
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "   CareSync Hospital Appointment System Server    " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

try {
    $listener.Start()
    Write-Host "Server successfully started on port $port!" -ForegroundColor Green
    Write-Host "Access CareSync at: http://localhost:$port/" -ForegroundColor Green
    Write-Host "Press Ctrl+C in this terminal window to stop the server." -ForegroundColor Yellow
    Write-Host "--------------------------------------------------" -ForegroundColor Gray

    # Launch default web browser
    Start-Process "http://localhost:$port/"

    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response
        $localPath = $request.Url.LocalPath

        # Serve index.html by default
        $servePath = $localPath
        if ($servePath -eq "/") {
            $servePath = "/index.html"
        }

        # Build absolute path to file in current directory
        $scriptPath = Split-Path -Parent $MyInvocation.MyCommand.Definition
        $fullPath = Join-Path $scriptPath $servePath.TrimStart('/')

        if (Test-Path $fullPath -PathType Leaf) {
            $bytes = [System.IO.File]::ReadAllBytes($fullPath)
            
            # Detect MIME Type
            $ext = [System.IO.Path]::GetExtension($fullPath).ToLower()
            $contentType = switch ($ext) {
                ".html" { "text/html; charset=utf-8" }
                ".css" { "text/css; charset=utf-8" }
                ".js" { "application/javascript; charset=utf-8" }
                default { "application/octet-stream" }
            }

            $response.ContentType = $contentType
            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes, 0, $bytes.Length)
            
            Write-Host "[200] GET $localPath -> $contentType" -ForegroundColor Gray
        }
        else {
            # File Not Found
            $response.StatusCode = 404
            $errHtml = "<html><head><title>404 Not Found</title></head><body><h1>404 File Not Found</h1><p>CareSync server: The path <b>$localPath</b> was not found.</p></body></html>"
            $errBytes = [System.Text.Encoding]::UTF8.GetBytes($errHtml)
            
            $response.ContentType = "text/html; charset=utf-8"
            $response.ContentLength64 = $errBytes.Length
            $response.OutputStream.Write($errBytes, 0, $errBytes.Length)
            
            Write-Host "[404] GET $localPath - NOT FOUND" -ForegroundColor Red
        }
        
        $response.OutputStream.Close()
    }
}
catch {
    Write-Host "An error occurred starting or running the server: $_" -ForegroundColor Red
}
finally {
    if ($listener.IsListening) {
        $listener.Stop()
    }
    Write-Host "`nServer terminated safely. Thank you for using CareSync!" -ForegroundColor Cyan
}
