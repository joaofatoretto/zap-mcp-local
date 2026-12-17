# Testa, a partir do Windows, se a bridge (WSL) está alcançável em 127.0.0.1 e aceita auth.
# Uso (o token vem pelo stdin ou por prompt mascarado; nunca por argumento de linha de comando):
#   printf '%s' "$TOKEN" | powershell.exe -NoProfile -ExecutionPolicy Bypass -File win-check.ps1 [-Port 47821]
param(
    [int]$Port = 47821,
  [string]$ExtensionId = 'lheokepccjfkicjbfpmabfcmbnfmilid'
)

$ErrorActionPreference = 'Stop'

if ([Console]::IsInputRedirected) {
  $Token = ([Console]::In.ReadLine()).Trim()
} else {
  $secure = Read-Host -Prompt 'Token' -AsSecureString
  $Token = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
if (-not $Token) { Write-Output 'FALHA: token vazio'; exit 3 }
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.Options.SetRequestHeader('Origin', "chrome-extension://$ExtensionId")
$cts = New-Object System.Threading.CancellationTokenSource
$cts.CancelAfter(8000)

try {
  $uri = [Uri]"ws://127.0.0.1:$Port/ext"
  $null = $ws.ConnectAsync($uri, $cts.Token).GetAwaiter().GetResult()
  Write-Output "conectou em $uri"

  $json = '{"type":"auth","token":"' + $Token + '","version":"1"}'
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $null = $ws.SendAsync([ArraySegment[byte]]::new($bytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).GetAwaiter().GetResult()

  $buf = New-Object byte[] 4096
  $res = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), $cts.Token).GetAwaiter().GetResult()
  if ($res.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
    Write-Output "FALHA: bridge fechou a conexao (codigo $($ws.CloseStatus))"
    exit 2
  }
  $reply = [Text.Encoding]::UTF8.GetString($buf, 0, $res.Count)
  if ($reply -match '"auth_ok"') { Write-Output "OK: auth_ok recebido ($reply)"; exit 0 }
  Write-Output "FALHA: resposta inesperada: $reply"
  exit 2
} catch {
  Write-Output "FALHA: $($_.Exception.Message)"
  exit 1
} finally {
  $ws.Dispose()
}
