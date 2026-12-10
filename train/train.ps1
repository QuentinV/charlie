# One command (PowerShell): regenerate the router corpus, then train it in Docker.
#
#   .\train\train.ps1                      # the LoRA run (needs a GPU)
#   .\train\train.ps1 --check              # validate the prompt, no GPU needed
#   .\train\train.ps1 --epochs 4 --batch 4 # anything after is passed to the script
#
# The twin of `train.sh` for a Windows host whose bash is only the WSL stub. The
# corpus is generated on the host (that is where the Node toolchain and the schema
# live); the container only ever reads the JSONL it is given, mounted read-only.

$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$root = Split-Path -Parent $here
$composeFile = Join-Path $here 'docker-compose.yml'

# `--check` is the GPU-free smoke test: its own service, so a machine without an
# NVIDIA runtime can still validate the corpus and the rendered prompt.
$service = 'train'
$rest = @($args)
if ($rest.Count -gt 0 -and $rest[0] -eq '--check') {
    $service = 'check'
    $rest = if ($rest.Count -gt 1) { $rest[1..($rest.Count - 1)] } else { @() }
}

Write-Host "[train] regenerating the corpus (deterministic, from intents.yml + schema.ts)"
Push-Location (Join-Path $root 'nodejs-apis')
try {
    if (Get-Command yarn -ErrorAction SilentlyContinue) {
        yarn router-dataset
    }
    else {
        npx tsx src/ai/router/export.ts
    }
    if ($LASTEXITCODE -ne 0) { throw 'corpus generation failed' }
}
finally {
    Pop-Location
}

New-Item -ItemType Directory -Force -Path (Join-Path $here 'out') | Out-Null

Write-Host "[train] running the '$service' service"
# --build: a cached rebuild takes seconds, and it guarantees the image matches
# this Dockerfile (a stale image is how the torch/transformers pin mismatch went
# unnoticed the first time).
docker compose -f $composeFile run --rm --build $service @rest
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }