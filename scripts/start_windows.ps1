# Start FinAlly in Docker (Windows). Safe to run repeatedly: an existing
# container is replaced, so .env changes apply; data stays in the volume.
#
#   -Build    Rebuild the image (needed after code changes)
#   -NoOpen   Do not open the browser
#
# Environment overrides: FINALLY_PORT, FINALLY_CONTAINER, FINALLY_IMAGE, FINALLY_VOLUME
param(
    [switch]$Build,
    [switch]$NoOpen
)

# Native commands are checked through $LASTEXITCODE. 'Stop' would make Windows
# PowerShell 5.1 treat anything docker writes to stderr as fatal.
$ErrorActionPreference = 'Continue'

function Fail([string]$Message) {
    [Console]::Error.WriteLine("Error: $Message")
    exit 1
}

function Get-Setting([string]$Name, [string]$Default) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ($value) { $value } else { $Default }
}

$Root = Split-Path -Parent $PSScriptRoot
$Port = Get-Setting 'FINALLY_PORT' '8000'
$Container = Get-Setting 'FINALLY_CONTAINER' 'finally'
$Image = Get-Setting 'FINALLY_IMAGE' 'finally'
$Volume = Get-Setting 'FINALLY_VOLUME' 'finally-data'
$Url = "http://localhost:$Port"
$EnvFile = Join-Path $Root '.env'

function Test-PortInUse {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        return ($client.ConnectAsync('127.0.0.1', [int]$Port).Wait(1000) -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Test-Healthy {
    try {
        $null = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 2 -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail 'Docker is not installed. Get it from https://docs.docker.com/get-docker/'
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Fail 'Docker is not running. Start Docker Desktop and try again.'
}

# Build before touching a running container, so a failed build leaves it up.
docker image inspect $Image *> $null
if ($Build -or $LASTEXITCODE -ne 0) {
    Write-Host "Building image '$Image' (the first build takes a few minutes)..."
    docker build -t $Image $Root
    if ($LASTEXITCODE -ne 0) { Fail 'the image build failed; see the output above.' }
}

docker container inspect $Container *> $null
if ($LASTEXITCODE -eq 0) {
    Write-Host "Replacing the existing '$Container' container (data is kept)..."
    docker stop $Container | Out-Null
    docker rm $Container | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "could not remove the existing '$Container' container." }
    # Docker can take a moment to release the port.
    for ($i = 0; $i -lt 6 -and (Test-PortInUse); $i++) { Start-Sleep -Milliseconds 500 }
}

if (Test-PortInUse) {
    $holder = docker ps --filter "publish=$Port" --format '{{.Names}}' | Select-Object -First 1
    $by = if ($holder) { " by Docker container '$holder'" } else { '' }
    Fail "port $Port is already in use$by. Free it, or choose another port first: `$env:FINALLY_PORT = '8080'"
}

$runArgs = @('run', '-d', '--name', $Container, '-p', "127.0.0.1:${Port}:8000", '-v', "${Volume}:/app/db")
$hasEnvFile = Test-Path -LiteralPath $EnvFile -PathType Leaf
if ($hasEnvFile) { $runArgs += @('--env-file', $EnvFile) }
$runArgs += $Image

docker @runArgs | Out-Null
if ($LASTEXITCODE -ne 0) {
    docker rm -f $Container *> $null
    Fail 'the container could not be started; see the message above.'
}

Write-Host 'Waiting for FinAlly to be ready' -NoNewline
$deadline = (Get-Date).AddSeconds(90)
while (-not (Test-Healthy)) {
    $running = docker inspect -f '{{.State.Running}}' $Container
    if ($running -ne 'true') {
        Write-Host ''
        docker logs --tail 40 $Container
        Fail 'the container exited during startup; its last log lines are above.'
    }
    if ((Get-Date) -ge $deadline) {
        Write-Host ''
        docker logs --tail 40 $Container
        Fail "no healthy response within 90 seconds. Full logs: docker logs $Container"
    }
    Write-Host '.' -NoNewline
    Start-Sleep -Milliseconds 500
}
Write-Host ''

if (-not $hasEnvFile) {
    Write-Host 'Note: there is no .env file, so AI chat is off. Everything else works.'
    Write-Host '      To enable chat: copy .env.example to .env, set OPENROUTER_API_KEY, run this script again.'
} else {
    $envLines = @(Get-Content -LiteralPath $EnvFile)
    if ($envLines -match '^LLM_MOCK=true\s*$') {
        Write-Host 'Note: LLM_MOCK=true, so chat gives mock responses.'
    } elseif (-not ($envLines -match '^OPENROUTER_API_KEY=\S')) {
        Write-Host 'Note: OPENROUTER_API_KEY is not set in .env, so AI chat is off. Everything else works.'
    } elseif ($envLines -match '^OPENROUTER_API_KEY=["'']') {
        Write-Host 'Note: OPENROUTER_API_KEY is quoted in .env. Remove the quotes: Docker passes them on as part of the key.'
    }
}

Write-Host "FinAlly is running at $Url"
Write-Host "Stop it with: $(Join-Path $PSScriptRoot 'stop_windows.ps1')"

if (-not $NoOpen) { Start-Process $Url }
exit 0
