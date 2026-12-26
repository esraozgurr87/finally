# Stop and remove the FinAlly container (Windows). The data volume is kept.
$ErrorActionPreference = 'Continue'

function Fail([string]$Message) {
    [Console]::Error.WriteLine("Error: $Message")
    exit 1
}

$Container = if ($env:FINALLY_CONTAINER) { $env:FINALLY_CONTAINER } else { 'finally' }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail 'Docker is not installed.' }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail 'Docker is not running.' }

docker container inspect $Container *> $null
if ($LASTEXITCODE -eq 0) {
    docker stop $Container | Out-Null
    docker rm $Container | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "could not remove the '$Container' container." }
    Write-Host 'FinAlly stopped. Your data is kept in its Docker volume.'
} else {
    Write-Host 'FinAlly is not running.'
}
exit 0
