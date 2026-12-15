$ativos = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*worker-alertas.js*' }).Count
$logGuarda = Join-Path $PSScriptRoot 'logs\guarda.log'
if ($ativos -gt 0) {
  try { Add-Content -Path $logGuarda -Value ("==== guarda: " + $ativos + " instancia(s) ativa(s), abortando " + (Get-Date -Format 'dd/MM/yyyy HH:mm:ss')) } catch {}
  exit 1
}
exit 0
