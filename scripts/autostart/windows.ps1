$ErrorActionPreference = 'Stop'
$request = $env:AGENT_GATEWAY_TASK | ConvertFrom-Json
$user = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = 'AgentGateway-' + $user.User.Value
# A missing gateway task is normal. Enumerating first keeps scheduler errors visible.
$task = Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\' -and $_.TaskName -eq $name } | Select-Object -First 1
if ($task -and $task.Description -notmatch '^Agent Gateway \(port (\d+)\)$') {
    throw "Task name already in use: $name"
}
if ($task) {
    $port = [int]$Matches[1]
    $active = $task.State -eq 'Running'
    $enabled = $task.State -ne 'Disabled'
}

switch ($request.action) {
    'status' {
        if ($task) { @{ enabled = $enabled; active = $active; port = $port } | ConvertTo-Json -Compress }
    }
    'start' {
        if ($enabled -and $port -eq $request.port) {
            Start-ScheduledTask -InputObject $task
            'true'
        }
    }
    'uninstall' {
        if ($task) {
            if ($active) { Stop-ScheduledTask -InputObject $task }
            Unregister-ScheduledTask -InputObject $task -Confirm:$false
        }
    }
    'install' {
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
        $principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
        $action = New-ScheduledTaskAction -Execute $request.node -Argument $request.args
        $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
            -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
        $description = "Agent Gateway (port $($request.port))"
        $registered = Register-ScheduledTask -TaskName $name -TaskPath '\' -Trigger $trigger -Principal $principal `
            -Action $action -Settings $settings -Description $description -Force
        $changed = $active -and ($task.Actions[0].Arguments -cne $request.args -or $task.Actions[0].Execute -cne $request.node)
        if ($changed) { Stop-ScheduledTask -InputObject $registered }
        if ($changed -or !$request.running) { Start-ScheduledTask -InputObject $registered }
    }
    default { throw 'Unknown autostart operation' }
}
