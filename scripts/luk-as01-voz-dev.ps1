param(
    [Parameter(Mandatory = $true)]
    [string]$Salida
)

$ErrorActionPreference = 'Stop'
if ([System.IO.Path]::GetExtension($Salida) -ne '.ogg') {
    throw 'La salida debe tener extensión .ogg'
}
Add-Type -AssemblyName System.Speech
$sintesis = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$voz = $sintesis.GetInstalledVoices() |
    Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'es-MX' -and $_.VoiceInfo.Gender -eq 'Male' } |
    Select-Object -First 1
if (-not $voz) {
    $sintesis.Dispose()
    throw 'Se requiere una voz local masculina es-MX para esta muestra'
}

$wav = New-TemporaryFile
try {
    $sintesis.SelectVoice($voz.VoiceInfo.Name)
    $sintesis.SetOutputToWaveFile($wav.FullName)
    $sintesis.Speak('Hola, soy Lukas, asistente virtual de ModoNext. Para organizar tu menú, podemos agrupar tus productos por categoría y dar prioridad a los que más te piden.')
    $sintesis.SetOutputToNull()
    & ffmpeg -nostdin -loglevel error -n -i $wav.FullName -ac 1 -ar 48000 -c:a libopus $Salida
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg no generó la nota de voz' }
    $formato = & ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,channels -of json $Salida | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $formato.streams[0].codec_name -ne 'opus' -or $formato.streams[0].channels -ne 1) {
        throw 'La salida no cumple el formato Opus mono'
    }
    [pscustomobject]@{ ruta = (Resolve-Path -LiteralPath $Salida).Path; voz = $voz.VoiceInfo.Name; formato = 'Ogg/Opus mono' } |
        ConvertTo-Json -Compress
} finally {
    $sintesis.Dispose()
    Remove-Item -LiteralPath $wav.FullName
}
