#requires -Version 5.1
<#
.SYNOPSIS
    Report memory for tenggat.exe and its descendants, in MiB.
.EXAMPLE
    .\scripts\measure-memory.ps1 -Samples 5 -IntervalSeconds 2
#>
[CmdletBinding()]
param(
    [ValidateRange(1, 2147483647)]
    [int]$Samples = 1,
    [ValidateRange(1, 86400)]
    [int]$IntervalSeconds = 2
)

function Get-TenggatProcessTree {
    $properties = 'ProcessId', 'ParentProcessId', 'CreationDate', 'Name', 'ExecutablePath',
                  'WorkingSetSize', 'PrivatePageCount'
    $processes = Get-CimInstance -ClassName Win32_Process -Property $properties -ErrorAction Stop
    $tree = @{}
    foreach ($process in $processes) {
        if ($process.Name -eq 'tenggat.exe') {
            $tree[$process.ProcessId] = $process
        }
    }
    if (!$tree.Count) { return }

    # Follow parent links only. An older process cannot be a child of a reused PID.
    do {
        $count = $tree.Count
        foreach ($process in $processes) {
            $parent = $tree[$process.ParentProcessId]
            if ($parent -and $process.CreationDate -ge $parent.CreationDate) {
                $tree[$process.ProcessId] = $process
            }
        }
    } while ($tree.Count -gt $count)
    $tree.Values | Sort-Object CreationDate, ProcessId
}

function Format-MemoryMiB($Bytes) {
    if ($null -eq $Bytes) { return 'n/a' }
    return '{0:N2}' -f ($Bytes / 1MB)
}

function Show-TenggatMemory {
    $tree = @(Get-TenggatProcessTree)
    if (!$tree.Count) {
        Write-Output 'tenggat.exe is not running.'
        return
    }

    $privateSets = @{}
    try {
        $filter = ($tree | ForEach-Object { "IDProcess = $($_.ProcessId)" }) -join ' OR '
        $counters = Get-CimInstance -ClassName Win32_PerfRawData_PerfProc_Process -Filter $filter `
            -Property IDProcess, WorkingSetPrivate -ErrorAction Stop
        foreach ($counter in $counters) {
            $privateSets[$counter.IDProcess] = $counter.WorkingSetPrivate
        }
    } catch {
        Write-Warning "Private working set unavailable: $($_.Exception.Message)"
    }

    $working = $private = $committed = 0
    $complete = $true
    $rows = foreach ($process in $tree) {
        $privateSet = $privateSets[$process.ProcessId]
        if ($null -eq $privateSet) { $complete = $false }
        $working += $process.WorkingSetSize
        $private += $privateSet
        $committed += $process.PrivatePageCount
        [pscustomobject]@{
            PID = $process.ProcessId
            Parent = $process.ParentProcessId
            Process = $process.Name
            'Working set' = Format-MemoryMiB $process.WorkingSetSize
            'Private working set' = Format-MemoryMiB $privateSet
            'Private committed' = Format-MemoryMiB $process.PrivatePageCount
        }
    }
    if (!$complete) { $private = $null }
    $rows = @($rows) + [pscustomobject]@{
        PID = ''
        Parent = ''
        Process = 'Total (MiB)'
        'Working set' = Format-MemoryMiB $working
        'Private working set' = Format-MemoryMiB $private
        'Private committed' = Format-MemoryMiB $committed
    }
    $rows | Format-Table -AutoSize -Wrap
    foreach ($process in $tree) {
        $path = if ($process.ExecutablePath) { $process.ExecutablePath } else { 'n/a' }
        Write-Output "PID $($process.ProcessId) - $path"
    }
}

for ($sample = 1; $sample -le $Samples; $sample++) {
    Write-Output "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Sample $sample/$Samples (MiB)"
    try {
        Show-TenggatMemory
    } catch {
        Write-Warning "Cannot read process information: $($_.Exception.Message)"
    }
    if ($sample -lt $Samples) { Start-Sleep -Seconds $IntervalSeconds }
}
