# Abre o Chrome do Zap: um perfil próprio (--user-data-dir), separado do Chrome normal do usuário, só com o WhatsApp Web.
# Com --disable-backgrounding-occluded-windows, uma janela coberta por outras continua contando como visível, e o
# WhatsApp Web segue redesenhando a lista (o Zap não para em "stop: hidden"). Minimizada ainda conta como escondida.
# O Claude abre o WhatsApp sozinho pela tool open_whatsapp do MCP (sessão 0.6), que roda este script sem argumentos (abrir) ou com
# -Running (conferir); "pnpm chrome" fica para abrir à mão.
# Uso (no Windows, ou do WSL por "pnpm chrome", que antes confere se o WhatsApp já responde à bridge):
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1                 # WhatsApp Web numa janela nova
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1 -Shortcut       # cria o atalho "Zap (WhatsApp)" na área de trabalho
#   powershell -NoProfile -ExecutionPolicy Bypass -File zap-chrome.ps1 -Running        # escreve running, not-running ou unknown: há um chrome.exe com o perfil do Zap? Não abre nada. Com a porta de depuração aberta nele, uma linha debug-port antes.
#   ... -DryRun mostra o comando sem abrir nada.
# Este script nunca abre o Chrome com a porta de depuração (sessão 0.7): isso é só do scripts/dev/chrome-debug.ps1 (pnpm dev:chrome).
param(
  [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA 'Zap\Chrome'),
  [string]$ChromePath = '',
  [switch]$Shortcut,
  [switch]$DryRun,
  [switch]$Running
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# -Running: só confere se algum chrome.exe usa o perfil do Zap (--user-data-dir com $ProfileDir na linha de comando) e sai, sem abrir
# nem criar nada. Escreve running, not-running ou unknown, sempre com código 0. Comparação sem diferenciar maiúsculas e sem curingas
# (IndexOf), para colchetes no caminho não quebrarem. Falha fechada: se algum chrome.exe da sessão do Windows atual não mostra a linha
# de comando (rodando como administrador, resposta parcial do WMI) e nenhum outro bateu, a resposta é unknown (quem chamou não abre);
# os de outras sessões do Windows não contam. Se a consulta falhar, o script termina com erro e quem chamou trata como "não deu para saber".
if ($Running) {
  $mySession = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
  $procs = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='chrome.exe'")
  $found = $false
  $debugPort = $false
  $unreadable = $false
  foreach ($p in $procs) {
    $cmd = [string]$p.CommandLine
    if ($cmd.Length -eq 0) {
      if ($p.SessionId -eq $mySession) { $unreadable = $true }
      continue
    }
    if ($cmd.IndexOf('--user-data-dir', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        $cmd.IndexOf($ProfileDir, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      $found = $true
      if ($cmd.IndexOf('--remote-debugging-', [StringComparison]::OrdinalIgnoreCase) -ge 0) { $debugPort = $true; break }
    }
  }
  if ($debugPort) { Write-Output 'debug-port' }
  if ($found) { Write-Output 'running' } elseif ($unreadable) { Write-Output 'unknown' } else { Write-Output 'not-running' }
  exit 0
}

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

if ($ProfileDir.Contains('"')) { throw 'ProfileDir não pode ter aspas.' }
if (-not $ChromePath) { $ChromePath = Find-Chrome }
if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null }

# As opções só valem quando o Chrome desse perfil sobe; se ele já estiver aberto, o pedido vai para ele (janela nova).
$flags = @(
  "--user-data-dir=`"$ProfileDir`"",
  '--disable-backgrounding-occluded-windows',
  '--no-first-run',
  '--no-default-browser-check'
)
# Endereços chrome:// não abrem pela linha de comando (o Chrome abre uma Nova guia): para instalar a extensão,
# digite chrome://extensions na barra de endereço da janela do Zap.
$url = 'https://web.whatsapp.com'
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
