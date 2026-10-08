# Zulip Status Manager

[Deutsch](README.de.md)

A Tampermonkey userscript for managing Zulip status automatically and manually.

It can react to:

- WebRTC meetings
- phone calls detected through GSConnect / KDE Connect
- custom status presets
- GNOME Do Not Disturb
- nested status changes with automatic restore

Example:

```text
Homeoffice
    ↓
In einem Meeting
    ↓
Telefon
    ↓
In einem Meeting
    ↓
Homeoffice
```

The project consists of:

```text
Zulip Status Manager.user.js
```

and an optional local helper:

```text
~/.local/lib/zulip-status-manager/helper.py
```

The helper provides local desktop integration such as GNOME DND and phone-call detection.

## Requirements

For the userscript:

- Firefox, Chrome or another Tampermonkey-compatible browser
- Tampermonkey
- Zulip account
- personal Zulip API key

For local integrations:

- Python 3
- systemd user services
- GNOME for system-wide DND integration
- GSConnect / KDE Connect for phone-call detection

GSConnect / KDE Connect is optional. It is only required for features that depend on smartphone events.

The userscript itself handles Zulip status management and WebRTC meeting detection.

## Installation

### Userscript

Install Tampermonkey and import:

```text
Zulip Status Manager.user.js
```

After installation, open the Tampermonkey menu and configure:

```text
⚙ Zulip konfigurieren
🌐 Meeting-Domains konfigurieren
📝 Meeting-Status konfigurieren
```

The Zulip configuration requires:

```text
Zulip URL
Email address
Personal API key
```

Example:

```text
https://chat.example.org
```

Configuration is stored locally in Tampermonkey storage.

## Local helper

The helper is required for:

- GNOME Do Not Disturb
- GSConnect / KDE Connect phone-call detection

Install it at:

```text
~/.local/lib/zulip-status-manager/helper.py
```

Make it executable:

```bash
chmod +x ~/.local/lib/zulip-status-manager/helper.py
```

Test it manually:

```bash
~/.local/lib/zulip-status-manager/helper.py
```

The helper listens only on:

```text
127.0.0.1:8765
```

Check it with:

```bash
curl -s http://127.0.0.1:8765/health | jq
```

Example response:

```json
{
  "ok": true,
  "service": "zulip-status-manager-helper",
  "phone": {
    "state": "idle",
    "active": false,
    "ringing": false
  }
}
```

## Run the helper with systemd

Create:

```text
~/.config/systemd/user/zulip-status-manager-helper.service
```

with:

```ini
[Unit]
Description=Zulip Status Manager Helper
After=graphical-session.target

[Service]
Type=simple
ExecStart=%h/.local/lib/zulip-status-manager/helper.py
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
```

Enable and start it:

```bash
systemctl --user daemon-reload
systemctl --user enable --now zulip-status-manager-helper.service
```

Check its status:

```bash
systemctl --user status zulip-status-manager-helper.service
```

Follow logs:

```bash
journalctl --user -u zulip-status-manager-helper.service -f
```

## Phone integration

Phone-call detection uses GSConnect / KDE Connect telephony events.

Typical events are:

```text
ringing
talking
talking + isCancel=true
```

The Status Manager changes to:

```text
📞 Telefon
```

when a call is active and restores the previous status after the call ends.

GSConnect must be connected to the phone for this feature.

### Finding the GSConnect device

Connected devices can be shown with:

```bash
gdbus call \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect \
  --method org.freedesktop.DBus.ObjectManager.GetManagedObjects
```

The output contains the device name and ID, for example:

```text
Name: Galaxy S25 Work
Id:   54bda2f31fff4efb9ee8ef478837f86a
```

A shorter overview is available with:

```bash
busctl --user tree org.gnome.Shell.Extensions.GSConnect
```

To inspect a specific device:

```bash
gdbus introspect \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect/Device/<DEVICE_ID>
```

This makes it quick to identify the correct device when configuring phone integration.

## GNOME Do Not Disturb

Selected Zulip statuses can be linked to GNOME's system-wide Do Not Disturb mode.

Configure this from the Tampermonkey menu:

```text
🔕 DND mit Status koppeln
```

The helper controls:

```text
org.gnome.desktop.notifications show-banners
```

This deliberately uses system-wide DND instead of a Zulip-specific notification mode.

## Meeting detection

Meeting detection uses actual WebRTC audio traffic.

The script monitors:

```text
RTCPeerConnection
```

and checks RTP statistics for:

```text
inbound-rtp
outbound-rtp
```

A meeting is only considered active when audio RTP traffic is actually flowing.

This avoids triggering merely because a meeting page, waiting room or setup page is open.

## Status restore

Before an automatic status change, the previous Zulip status is stored locally.

Status layers can therefore be restored correctly.

Example:

```text
Fokussiert
    ↓
In einem Meeting
    ↓
Telefon
    ↓
In einem Meeting
    ↓
Fokussiert
```

A manual recovery command is also available:

```text
↩ Vorherigen Status wiederherstellen
```

## Privacy

The userscript does not send meeting URLs, audio, video, participants or WebRTC statistics to Zulip.

Only status-related Zulip API requests are made.

Locally stored data includes:

- Zulip URL
- Zulip email address
- Zulip API key
- configured meeting hosts
- status configuration
- temporary restore state

The Zulip API key is stored in Tampermonkey storage and should be treated like a password.

## Compatibility

Primary development environment:

```text
Firefox + Tampermonkey
GNOME
GSConnect
```

The userscript should also work with Chromium-based browsers supported by Tampermonkey.

Local helper features depend on the desktop environment and available integrations.

## Disclaimer

This is an independent project and is not affiliated with or endorsed by Zulip, Tampermonkey, GNOME, KDE or GSConnect.
