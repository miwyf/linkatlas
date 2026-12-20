param([string]$Device,[string]$Server,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$base=Join-Path $env:LOCALAPPDATA 'LinkAtlas'
function Assert-AtlasPath([string]$path){
    if ((Get-Item -Force -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $path" }
}
if (!(Test-Path -LiteralPath $base)) { Write-Output 'LinkAtlas agent not installed'; return }
Assert-AtlasPath $base
$found=0
foreach ($kind in 'WindowsAgent','Agent') {
    $dir=Join-Path $base $kind
    if (!(Test-Path -LiteralPath $dir)) {continue}
    Assert-AtlasPath $dir
    $modern=$kind -eq 'WindowsAgent'
    $files=if ($modern) { 'agent.ps1','device.json','status.txt','agent.ps1.new','device.json.new' } else { 'agent.py','linkatlas.json' }
    $scriptPath=Join-Path $dir $files[0]
    $config=Join-Path $dir $files[1]
    if (!(Test-Path -LiteralPath $config -PathType Leaf)) {continue}
    foreach ($file in $files) {
        $p=Join-Path $dir $file
        if (Test-Path -LiteralPath $p) {
            Assert-AtlasPath $p
            if (!(Test-Path -LiteralPath $p -PathType Leaf)) {throw "Unexpected directory: $p"}
        }
    }
    $cfg=Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
    if (!$cfg.id -or !$cfg.server -or !$cfg.ip -or !($cfg.protected -or $cfg.token)){throw 'Unrecognized configuration'}
    if (($Device -and $cfg.id -cne $Device) -or ($Server -and $cfg.server -ne $Server)) {continue}
    $found++
    Write-Output "LinkAtlas $kind : $($cfg.ip) -> $($cfg.server)"
    if ($modern) {
        $lnk=Join-Path ([Environment]::GetFolderPath('Startup')) 'LinkAtlas Agent.lnk'
        if (Test-Path -LiteralPath $lnk) {
            Assert-AtlasPath $lnk
            $argsLine=(New-Object -ComObject WScript.Shell).CreateShortcut($lnk).Arguments
            if (!$argsLine.Contains('"' + $scriptPath + '"')) { throw 'Unrelated startup shortcut' }
        }
        $pattern='(?i)\s-File\s+"'+[regex]::Escape($scriptPath)+'"\s+-Run\s*$'
        $targets=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" | Where-Object { $_.CommandLine -match $pattern })
        Write-Output "Matching Windows agents: $($targets.Count)"
        if (!$CheckOnly) {
            if (Test-Path -LiteralPath $lnk) {Remove-Item -LiteralPath $lnk}
            foreach($target in $targets) {
                $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($target.ProcessId)"
                if ($current -and $current.CreationDate -eq $target.CreationDate -and $current.CommandLine -match $pattern) {
                    Stop-Process -Id $target.ProcessId -ErrorAction Stop
                    if (Get-Process -Id $target.ProcessId -ErrorAction SilentlyContinue){ Wait-Process -Id $target.ProcessId -Timeout 10 }
                }
            }
        }
    } else {
        $python=Join-Path $HOME 'miniconda3\python.exe'
        if (!(Test-Path -LiteralPath $python)){ $python=(Get-Command python.exe -ErrorAction Stop).Source }
        $probe=@"
import os,sys,psutil
root=os.path.normcase(os.path.realpath(sys.argv[1]))
for proc in psutil.process_iter(['pid','name']):
    if (proc.info['name'] or '').lower() not in ('python.exe','pythonw.exe'): continue
    try:
        args=proc.cmdline()[1:]
        if args and args[0]=='-B': args=args[1:]
        if not args or os.path.basename(args[0]).lower()!='agent.py': continue
        script=os.path.normcase(os.path.realpath(os.path.join(proc.cwd(),args[0])))
        if script!=os.path.join(root,'agent.py'): continue
        print('Matching legacy agent:',proc.pid)
        if sys.argv[2]=='remove':
            proc.terminate()
            proc.wait(10)
    except psutil.NoSuchProcess: pass
"@
        $mode=if($CheckOnly){'check'}else{'remove'}
        $probe | & $python -I -B - $dir $mode
        if ($LASTEXITCODE -ne 0){throw 'Could not verify legacy agent. Files retained.'}
    }
    if ($CheckOnly){continue}
    foreach ($file in $files) {
        $p=Join-Path $dir $file
        if (Test-Path -LiteralPath $p -PathType Leaf) {Remove-Item -LiteralPath $p -Force}
    }
    if (!(Get-ChildItem -LiteralPath $dir -Force)){Remove-Item -LiteralPath $dir}
    Write-Output "Removed LinkAtlas $kind. Server history retained."
}
if (!$found){Write-Output 'No matching LinkAtlas installation found.'}
