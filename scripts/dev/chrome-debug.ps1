# SÓ DESENVOLVIMENTO (regras em README.md, nesta pasta): abre o Chrome do Zap com a porta de depuração, para as sondas do cdp.mjs.
# Com ela aberta, qualquer programa deste computador controla o WhatsApp do Chrome do Zap: feche-o ao terminar. O caminho normal
# (open_whatsapp, pnpm chrome, o atalho) nunca passa por aqui. Do WSL: pnpm dev:chrome (com -DryRun, só mostra o comando).
param(
  [ValidateRange(1024, 65535)][int]$Port = 9333,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$launcher = Join-Path $PSScriptRoot '..\zap-chrome.ps1'

# O mesmo comando do caminho normal (perfil, opções, endereço), mais a porta. O Chrome só escuta nela em 127.0.0.1.
$line = [string](& $launcher -DryRun)
$cut = $line.IndexOf('.exe --')
if ($cut -lt 0) { throw 'O zap-chrome.ps1 -DryRun respondeu fora do esperado.' }
$chrome = $line.Substring(0, $cut + 4)
$argList = "--remote-debugging-port=$Port --remote-debugging-address=127.0.0.1 " + $line.Substring($cut + 5)
if ($DryRun) { Write-Output "$chrome $argList"; exit 0 }

# As opções só valem quando o Chrome desse perfil sobe: com ele aberto (ou sem dar para saber), não abre nada.
$state = @(& $launcher -Running)[-1]
if ($state -ne 'not-running') {
  Write-Output "O Chrome do Zap precisa estar fechado para abrir com a porta de depuração (agora: $state). Nada foi aberto."
  exit 1
}
Start-Process -FilePath $chrome -ArgumentList $argList
Write-Output "Chrome do Zap aberto COM a porta de depuração $Port (só neste computador). Feche-o ao terminar; o pnpm chrome o abre sem a porta."
