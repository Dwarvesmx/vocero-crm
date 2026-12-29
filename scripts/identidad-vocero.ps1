param([string]$Lote,[string]$Organizacion,[switch]$Rotar)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'ModoNext/Vocero'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$archivo = Join-Path $dir 'servicio.dpapi'
if (!(Test-Path $archivo) -or $Rotar) {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
    $secure = ConvertTo-SecureString -String ([BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()) -AsPlainText -Force
    $secure | ConvertFrom-SecureString | Set-Content -LiteralPath "$archivo.nuevo" -Encoding ascii
    Move-Item -LiteralPath "$archivo.nuevo" -Destination $archivo -Force
  } finally {
    $rng.Dispose()
    [Array]::Clear($bytes,0,32)
    if($secure){$secure.Dispose()}
  }
}
if($Lote){Copy-Item -LiteralPath $Lote -Destination (Join-Path $dir 'moto01.json') -Force}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'vocero-registro.mjs') -Destination (Join-Path $dir 'vocero-registro.mjs') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'moto01.mjs') -Destination (Join-Path $dir 'moto01.mjs') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'vocero-mcp.mjs') -Destination (Join-Path $dir 'vocero-mcp.mjs') -Force
& node (Join-Path $dir 'vocero-mcp.mjs') --configurar $Organizacion
if($LASTEXITCODE -ne 0){throw 'No se pudo generar la politica'}
Write-Host "Configuracion protegida para Vocero en $dir/VOCERO_CODEX_V1.txt"
