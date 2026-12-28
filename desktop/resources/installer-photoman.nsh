; Lets guests' phones and the tablet bridge on the booth Wi-Fi / offline router / USB tether
; open photos & the guest screen from this laptop (ports 47777-47797). Windows classifies
; offline routers, the laptop's own hotspot (192.168.137.x), and USB tethering as Public
; networks, so we allow RFC1918 local-network addresses to reach ports 47777-47797 on every profile.
!macro customInstall
  ; Clear any Windows auto-created Inbound Block rules for photobooth4u.exe (Block always overrides Allow on Public/Hotspot profiles).
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "try { Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $$_.Program -like '*photobooth4u*.exe' } | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $$_.Direction -eq 'Inbound' -and $$_.Action -eq 'Block' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue } catch {}"`
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman guest photos"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="photobooth4u Photoman guest photos" dir=in action=allow program="$INSTDIR\photobooth4u-photoman.exe" enable=yes profile=private,domain'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman hotspot guests"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="photobooth4u Photoman hotspot guests" dir=in action=allow program="$INSTDIR\photobooth4u-photoman.exe" enable=yes profile=any remoteip=192.168.137.0/24'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman local booth"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="photobooth4u Photoman local booth" dir=in action=allow program="$INSTDIR\photobooth4u-photoman.exe" protocol=TCP localport=47777-47797 enable=yes profile=any remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman local booth port"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="photobooth4u Photoman local booth port" dir=in action=allow protocol=TCP localport=47777-47797 enable=yes profile=any remoteip=192.168.137.0/24,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12'
  ; A GoPro's live picture (UDP video from the camera). Over USB the camera makes its own network (172.2X.1YZ.x); in Wi-Fi mode it is 10.5.5.x.
  ; Windows calls both networks public, so the rule covers every profile but only those addresses.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman GoPro"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="photobooth4u Photoman GoPro" dir=in action=allow program="$INSTDIR\photobooth4u-photoman.exe" enable=yes profile=any remoteip=172.20.0.0-172.29.255.255,10.5.5.0/24'
  ; Windows lets only 8 phones join a laptop's own Wi-Fi. Up to 20 from now on, so 15 guests fit next to the owner's phone and a booth tablet
  ; (never lowered; the app's own fallback for this is askForMorePhones in lib/hotspot.mjs). Windows reads it when its hotspot service starts,
  ; so that is restarted once, but not while a hotspot is on the air: some Wi-Fi drivers do not take that well.
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "try { $$k='HKLM:\SYSTEM\CurrentControlSet\Services\icssvc\Settings'; if (-not (Test-Path $$k)) { New-Item -Path $$k -Force | Out-Null }; $$n=[int](Get-ItemProperty -Path $$k -Name WifiMaxPeers -ErrorAction SilentlyContinue).WifiMaxPeers; if ($$n -lt 20) { Set-ItemProperty -Path $$k -Name WifiMaxPeers -Value 20 -Type DWord; Set-ItemProperty -Path $$k -Name PeerlessTimeoutEnabled -Value 0 -Type DWord; if ((Get-Service icssvc).Status -eq 'Running' -and -not (Get-NetIPAddress -IPAddress 192.168.137.1 -ErrorAction SilentlyContinue)) { Restart-Service icssvc } } } catch {}"`
!macroend
!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman guest photos"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman hotspot guests"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman local booth"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman local booth port"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="photobooth4u Photoman GoPro"'
!macroend
