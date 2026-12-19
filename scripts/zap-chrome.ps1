# Abre o Chrome do Zap: um perfil próprio (--user-data-dir), separado do Chrome normal do usuário, só com o WhatsApp Web.
# Com --disable-backgrounding-occluded-windows, uma janela coberta por outras continua contando como visível, e o
# WhatsApp Web segue redesenhando a lista (o Zap não para em "stop: hidden"). Minimizada ainda conta como escondida.
# Uso (no Windows, ou do WSL por "pnpm chrome", que antes confere se o WhatsApp já responde à bridge):
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1                 # WhatsApp Web numa janela nova
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1 -Extensions     # chrome://extensions desse perfil
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1 -Shortcut       # cria o atalho "Zap (WhatsApp)" na área de trabalho
#   ... -DryRun mostra o comando sem abrir nada.
param(
  [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA 'Zap\Chrome'),
  [string]$ChromePath = '',
  [switch]$Extensions,
  [switch]$Shortcut,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

function Find-Chrome {
  $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue
  $candidates = @()
  if ($reg) { $candidates += $reg.'(default)' }
  $candidates += @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  throw 'Não achei o chrome.exe; passe -ChromePath.'
}

if (-not $ChromePath) { $ChromePath = Find-Chrome }
if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null }

# As opções só valem quando o Chrome desse perfil sobe; se ele já estiver aberto, o pedido vai para ele (janela nova).
$flags = @(
  "--user-data-dir=`"$ProfileDir`"",
  '--disable-backgrounding-occluded-windows',
  '--no-first-run',
  '--no-default-browser-check'
)
$url = if ($Extensions) { 'chrome://extensions' } else { 'https://web.whatsapp.com' }
$argList = ($flags + @('--new-window', $url)) -join ' '

if ($Shortcut) {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $lnkPath = Join-Path $desktop 'Zap (WhatsApp).lnk'
  if ($DryRun) { Write-Output "atalho: $lnkPath -> $ChromePath $(($flags + @('--new-window', 'https://web.whatsapp.com')) -join ' ')"; exit 0 }
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut($lnkPath)
  $lnk.TargetPath = $ChromePath
  $lnk.Arguments = ($flags + @('--new-window', 'https://web.whatsapp.com')) -join ' '
  $lnk.WorkingDirectory = Split-Path -Parent $ChromePath
  $lnk.IconLocation = "$ChromePath,0"
  $lnk.Description = 'WhatsApp Web no Chrome do Zap (perfil próprio)'
  $lnk.Save()
  Write-Output 'Atalho "Zap (WhatsApp)" criado na área de trabalho.'
  exit 0
}

if ($DryRun) { Write-Output "$ChromePath $argList"; exit 0 }
Start-Process -FilePath $ChromePath -ArgumentList $argList
Write-Output ('Chrome do Zap aberto em ' + $url + '.')
