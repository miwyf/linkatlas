param([string]$Server,[string]$Address,[string]$Pin,[string]$Ticket,[switch]$Run)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'LinkAtlas\WindowsAgent'
$configFile = Join-Path $dir 'device.json'
$agentFile = Join-Path $dir 'agent.ps1'
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'LinkAtlas Agent.lnk'
function Send-AtlasRequest($url,$headers,$data){
    $options = @($headers | ForEach-Object { 'header = "' + $_ + '"' })
    if ($data) { $options += 'data = "' + $data.Replace('\','\\').Replace('"','\"') + '"' }
    $response = $options | & "$env:SystemRoot\System32\curl.exe" -q --noproxy '*' --interface $Address --pinnedpubkey "sha256//$Pin" -kfsS --max-time 16 -X POST --config - "https://$Server/$url"
    if ($LASTEXITCODE -ne 0) { throw 'LinkAtlas request failed. Check address, code and connectivity.' }
    return ($response | ConvertFrom-Json)
}
function Get-AtlasMetrics {
    $os = Get-CimInstance Win32_OperatingSystem
    $cpu = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
    if ($null -eq $cpu.PercentProcessorTime) { throw 'CPU counter unavailable' }
    $net = [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.NetworkInterfaceType -ne 'Loopback' } | ForEach-Object { $_.GetIPStatistics() }
    $drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.Size -gt 0 } | ForEach-Object { @{name=$_.DeviceID;total=$_.Size;used=($_.Size-$_.FreeSpace)} })
    return @{model='Windows';version=$os.Version;uptime=[int]((Get-Date)-$os.LastBootUpTime).TotalSeconds;cpu=[double]$cpu.PercentProcessorTime;memory=(100*(1-$os.FreePhysicalMemory/$os.TotalVisibleMemorySize));drives=$drives;in=($net|Measure-Object BytesReceived -Sum).Sum;out=($net|Measure-Object BytesSent -Sum).Sum} | ConvertTo-Json -Depth 5 -Compress
}
function Submit-AtlasSample($device,$secret){
    $ok=Send-AtlasRequest 'report' @('X-Atlas: 1', "X-Atlas-Device: $device", "Authorization: Bearer $secret", 'Content-Type: application/json') (Get-AtlasMetrics)
    if ($ok -ne $true) {throw 'LinkAtlas did not accept sample'}
}
if ($Run) {
    $guard=[Threading.Mutex]::new($false,'Local\LinkAtlasWindowsAgent')
    if (!$guard.WaitOne(0)) {exit}
    while ($true) {
        try {
            $cfg=Get-Content -Raw -LiteralPath $configFile|ConvertFrom-Json
            $Server=$cfg.server; $Pin=$cfg.pin; $Address=$cfg.ip
            $secret=[Net.NetworkCredential]::new('',(ConvertTo-SecureString $cfg.protected)).Password
            Submit-AtlasSample $cfg.id $secret
            $status='OK'
        } catch { $status='Upload failed' }
        Set-Content -LiteralPath (Join-Path $dir 'status.txt') -Value "$(Get-Date -Format o) $status"
        Start-Sleep -Seconds 30
    }
}
if (!$Ticket -and $Pin -and $Address -and $Server) {
    $Ticket=[Net.NetworkCredential]::new('',(Read-Host 'LinkAtlas installation code' -AsSecureString)).Password.Trim()
}
if (!$Ticket -or !$Pin -or !$Address -or !$Server) {throw 'Generate a command from LinkAtlas'}
if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$link=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ((Test-Path $shortcut) -and !$link.Arguments.Contains($agentFile)) {throw 'Startup shortcut already exists'}
$cfg=Send-AtlasRequest 'install/claim' @("X-LinkAtlas-Ticket: $Ticket",'X-LinkAtlas-Platform: windows') $null
if ($cfg.ip -ne $Address -or $cfg.server -ne $Server -or $cfg.token -notmatch '^[A-Za-z0-9_-]{43}$') {throw 'Invalid configuration'}
if (Test-Path $configFile) {
    $old=Get-Content -Raw $configFile|ConvertFrom-Json
    if ($old.id -ne $cfg.id -or $old.server -ne $Server) {throw 'A different device is installed'}
}
$protected=ConvertFrom-SecureString (ConvertTo-SecureString $cfg.token -AsPlainText -Force)
@{ip=$Address;server=$Server;id=$cfg.id;pin=$Pin;protected=$protected} | ConvertTo-Json | Set-Content -Encoding ASCII -LiteralPath "$configFile.new"
Copy-Item -LiteralPath $PSCommandPath -Destination "$agentFile.new" -Force
Submit-AtlasSample $cfg.id $cfg.token
Move-Item -LiteralPath "$configFile.new" -Destination $configFile -Force
Move-Item -LiteralPath "$agentFile.new" -Destination $agentFile -Force
$link.TargetPath=$ps
$link.Arguments='-NoProfile -NonInteractive -File "'+$agentFile+'" -Run'
$link.WorkingDirectory=$dir
$link.WindowStyle=7
$link.Save()
Start-Process -FilePath $ps -ArgumentList $link.Arguments -WindowStyle Hidden
Write-Output "LinkAtlas: first sample accepted. Automatic startup at sign-in. $dir"
