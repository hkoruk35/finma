# Optimized Task Scheduler Setup for BOGA AI (Weekdays, NY Time)
# Single Source of Truth: All daily bots are managed via run_all_bots.py

$VENV_PY = "C:\Users\afksm\finma\venv313\Scripts\python.exe"
$FINMA_DIR = "C:\Users\afksm\finma"

# Get current user for task registration
$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
Write-Host "INFO: Tasks will be registered for user: $CurrentUser"

# Ensure git recognizes this directory as safe for the current user
git config --global --add safe.directory $FINMA_DIR

function Set-BogaTask {
    param($Name, $Script, $Args, $StartTime, $RepetitionInterval = $null, $RepetitionDuration = $null, $DaysOfWeek = @("Monday","Tuesday","Wednesday","Thursday","Friday"))

    $Action = New-ScheduledTaskAction -Execute $VENV_PY -Argument "$Script $Args" -WorkingDirectory $FINMA_DIR

    $Trigger = New-ScheduledTaskTrigger -Weekly -At $StartTime -DaysOfWeek $DaysOfWeek

    if ($RepetitionInterval) {
        $RepetitionTrigger = New-ScheduledTaskTrigger -Once -At $StartTime -RepetitionInterval $RepetitionInterval -RepetitionDuration $RepetitionDuration
        $Trigger.Repetition = $RepetitionTrigger.Repetition
    }

    # S4U: kullanıcı oturumu açık olmasa da çalışır, şifre gerektirmez
    $Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType S4U -RunLevel Highest

    $Settings = New-ScheduledTaskSettingsSet `
        -MultipleInstances IgnoreNew `
        -ExecutionTimeLimit (New-TimeSpan -Hours 72) `
        -WakeToRun:$false `
        -StartWhenAvailable
    # Pil kısıtlamalarını kapat (dizüstü bilgisayar desteği için kritik)
    $Settings.DisallowStartIfOnBatteries = $false
    $Settings.StopIfGoingOnBatteries = $false

    $Task = New-ScheduledTask -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings

    try { Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue } catch {}
    Register-ScheduledTask -TaskName $Name -InputObject $Task -Force
    Enable-ScheduledTask -TaskName $Name
    Write-Host "OK: $Name gorev olusturuldu (S4U, batarya kisitlamasi yok, StartWhenAvailable aktif)"
}

# 1. BOGA AI MORNING CYCLE (run_morning_cycle.py) - 09:15 NY
Set-BogaTask -Name "BOGA_AI_Morning_Cycle" -Script "run_morning_cycle.py" -Args "" -StartTime "09:15:00"

# 2. BOGA AI AFTERNOON CYCLE (run_afternoon_cycle.py) - 13:00 NY
# 2026-11-06: gorev su an Disabled; betik yeniden kaydedip acmasin diye atlandi -> Set-BogaTask -Name "BOGA_AI_Afternoon_Cycle" -Script "run_afternoon_cycle.py" -Args "" -StartTime "13:00:00"

# 3. BOGA AI TERMINAL PULSE (Hourly Data) - 09:00 NY (Every 1 hour)
Set-BogaTask -Name "BOGA_AI_Terminal_Pulse" -Script "run_terminal_pulse.py" -Args "" -StartTime "09:00:00" -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 8)

# 4. BOGA AI OPTIONS SCANNER - 11:00 NY
Set-BogaTask -Name "BOGA_AI_Options_Scanner" -Script "run_options_scanner.py" -Args "" -StartTime "11:00:00"

# 4b. BOGA AI SPY 0DTE OPTIONS (spy_0dte_options_sync.py, bkz. tasks/active/013
#     Faz 2) - 09:45 NY, ardindan saat basi 15:45 NY'ye kadar (7 calisma/gun).
#     BOGA_AI_Options_Scanner'dan (11:00 & 15:30, gunde 2 kez) BAGIMSIZ ve
#     daha sik -- 0DTE Greeks gun icinde hizla degistigi icin.
Set-BogaTask -Name "BOGA_AI_SPY_0DTE_Options" -Script "run_spy_0dte_options_sync.py" -Args "" -StartTime "09:45:00" -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 6)

# 5. BOGA AI HEALTH CHECK - Every 4 hours (7/24)
Set-BogaTask -Name "BOGA_AI_Health_Check" -Script "site_health_checker.py" -Args "--daily" -StartTime "00:00:00" -RepetitionInterval (New-TimeSpan -Hours 4) -RepetitionDuration (New-TimeSpan -Days 3650)

# 6. BOGA AI SWING HOURLY SCAN (run_swing_hourly.py) - 2026-11-30 (kullanici talebi): Hetzner sunucusuna tasindi
#    (root crontab: 0 * * * * run_swing_hourly.py, ayni betik/ayni saatler). Yerel gorev devre disi; tekrar acmayin,
#    iki makine ayni dosyalara yazar. -> Set-BogaTask -Name "BOGA_AI_Swing_Hourly" -Script "run_swing_hourly.py" -Args "" -StartTime "09:00:00" -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 8)

# 7. BOGA AI INDEX ANALYSIS — Endeks SEO analiz botu (bkz. index_daily_analyzer.py)
# Sistem saati Eastern (ET). Avrupa tetik saatleri (Berlin/Paris/Madrid/Amsterdam
# 08:30/13:00/17:45 CET, London 07:30/12:00/16:45 GMT) yaklasik -6h/-5h ile ET'ye
# cevrilmistir (DST donemlerinde birkac haftalik kucuk sapma kabul edilebilir, v1).
# Her tetik SADECE ilgili bolgenin sembollerini calistirir (auto-infer session,
# --session zorlanmaz) — boylece yanlis bolgenin session'i erken/gec tetiklenmez.
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_EU_PreMarket" -Script "index_daily_analyzer.py" -Args "--symbols=DAX,FTSE100,CAC40,IBEX35,STOXX600" -StartTime "02:30:00"
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_EU_Midday"    -Script "index_daily_analyzer.py" -Args "--symbols=DAX,FTSE100,CAC40,IBEX35,STOXX600" -StartTime "07:00:00"
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_US_PreMarket" -Script "index_daily_analyzer.py" -Args "--symbols=SPX,NDX,DJI,RUT" -StartTime "09:00:00"
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_EU_Closing"   -Script "index_daily_analyzer.py" -Args "--symbols=DAX,FTSE100,CAC40,IBEX35,STOXX600" -StartTime "11:45:00"
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_US_Midday"    -Script "index_daily_analyzer.py" -Args "--symbols=SPX,NDX,DJI,RUT" -StartTime "13:00:00"
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_US_Closing"   -Script "index_daily_analyzer.py" -Args "--symbols=SPX,NDX,DJI,RUT" -StartTime "16:30:00"

# 8. BOGA AI INDEX WEEKLY — haftalik outlook (SADECE Cuma, US kapanisindan sonra, tum 9 endeks)
# 2026-11-06 (kullanici talebi): gunluk/saatlik analiz kapatildi -> Set-BogaTask -Name "BOGA_AI_Index_Weekly" -Script "index_weekly_analyzer.py" -Args "" -StartTime "17:00:00" -DaysOfWeek @("Friday")

# ESKİ GÖREVLERİ TEMİZLE (Tamamen silmek için)
$OldTasks = @(
    "BOGA_AI_Swing_Scanner",
    "BOGA_AI_Options_PNL",
    "BOGA_AI_DailyBot",
    "BOGA_AI_DayTradeBot",
    "BOGA_AI_Hourly_Scanner",
    "BOGA_AI_v6.1_SWING",
    "BOGA_AI_v8.0_SWING",
    "BOGA_AI_Daily_Master",
    "BOGA_AI_Inday_Scanner",
    "BOGA_AI_Closing_Cycle",
    "BOGA_AI_Swing_Loop"
)

foreach ($Task in $OldTasks) {
    try { 
        Unregister-ScheduledTask -TaskName $Task -Confirm:$false -ErrorAction SilentlyContinue 
        Write-Host "DELETED: Old task removed: $Task"
    } catch {}
}

Write-Host "DONE: BOGA AI bot pipeline reconfigured successfully. Use SISTEMI_GUNCELLE.bat as Administrator to apply."
Read-Host "Press Enter to exit..."
