# Zulip Status Manager

[Deutsch](README.de.md)

Zulip Status Manager is a Tampermonkey userscript for automatically and manually managing your Zulip status.

It can react to:

- WebRTC audio meetings
- phone calls detected through GSConnect / KDE Connect
- predefined custom status presets
- GNOME Do Not Disturb
- Zulip audible notification settings
- nested status changes with automatic restoration

Example:

```text
Homeoffice
    ↓
In a meeting
    ↓
Phone
    ↓
In a meeting
    ↓
Homeoffice
```

The project consists of two main components:

```text
Zulip Status Manager.user.js
helper.py
```

The userscript manages Zulip statuses and detects browser-based WebRTC meetings.

The optional local helper provides desktop integrations such as GNOME Do Not Disturb, Zulip sound control and GSConnect phone-call detection.

## Features

### Automatic meeting status

The userscript detects active WebRTC audio traffic instead of simply checking whether a meeting page is open.

This avoids setting the meeting status when you are only:

- opening a meeting page
- waiting in a lobby
- performing a device check
- connected without active audio

The default meeting status is:

```text
📅 In einem Meeting
```

The status text and emoji can be configured.

### Phone-call detection

Phone calls can be detected through GSConnect / KDE Connect.

The following state transitions are supported:

```text
idle → ringing → talking → idle
```

Only an active call (`talking`) changes the Zulip status.

The default phone status is:

```text
📞 Telefon
```

After the call ends, the previous status is restored automatically.

### Custom status presets

The default presets are:

```text
🫏 Ich drehe gerade durch
📵 DND
🧠 Fokussiert
📞 Telefon
🚶 AFK
🍽️ Mittagspause
🌴 4TW-Frei
🚫 Feierabend
```

Custom statuses can be selected directly from the Tampermonkey menu.

### Nested status restoration

The Status Manager keeps track of previous states so that temporary statuses can be layered.

For example:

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

Another example:

```text
Homeoffice
    ↓
In einem Meeting
    ↓
Mittagspause
    ↓
Meeting ends
    ↓
Mittagspause
    ↓
Restore
    ↓
Homeoffice
```

## Requirements

### Userscript

- Firefox, Chromium, Vivaldi or another browser supported by Tampermonkey
- Tampermonkey
- a Zulip account
- a personal Zulip API key

### Local helper

For local integrations:

- Python 3
- systemd user services
- GNOME for system-wide Do Not Disturb
- a `zuliprc` containing the Zulip URL, email address and API key
- GSConnect / KDE Connect for phone-call detection

GSConnect / KDE Connect is optional.

WebRTC meeting detection and normal Zulip status management do not depend on it.

## Userscript installation

Install Tampermonkey and import:

```text
Zulip Status Manager.user.js
```

The Tampermonkey menu contains the configuration options.

Typical entries include:

```text
⚙ Zulip konfigurieren
🌐 Meeting-Domains konfigurieren
📝 Meeting-Status konfigurieren
🔕 DND mit Status koppeln
🧪 Helper testen
```

### Zulip configuration

The userscript requires:

```text
Zulip URL
email address
personal API key
```

Example:

```text
https://zulip.example.org
```

These credentials are stored locally in Tampermonkey storage and are used by the userscript for Zulip status updates.

The local helper uses a separate `zuliprc` file for its Zulip API access.

## Local helper

Recommended installation path:

```text
~/.local/lib/zulip-status-manager/helper.py
```

Make it executable:

```bash
chmod +x ~/.local/lib/zulip-status-manager/helper.py
```

The helper listens only on:

```text
127.0.0.1:8765
```

Available endpoints:

```text
GET  /health
GET  /dnd/status
POST /dnd/on
POST /dnd/off
GET  /phone/status
```

### Test the helper

```bash
curl -s http://127.0.0.1:8765/health | jq
```

Example:

```json
{
  "ok": true,
  "service": "zulip-status-manager-helper",
  "version": "3.11.0"
}
```

## systemd user service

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

Follow the logs:

```bash
journalctl --user -u zulip-status-manager-helper.service -f
```

## `zuliprc`

The helper reads its Zulip API credentials from an existing `zuliprc`.

It searches:

```text
$ZULIPRC
~/zuliprc
~/.zuliprc
```

Example:

```ini
[api]
email=user@example.org
key=API_KEY
site=https://zulip.example.org
```

A custom path can be supplied through the `ZULIPRC` environment variable.

The API key is not copied into the helper's state file.

## Do Not Disturb

Selected custom statuses can be linked to Do Not Disturb mode.

Configure this from the Tampermonkey menu:

```text
🔕 DND mit Status koppeln
```

When a linked status becomes active, the helper controls two layers.

### GNOME notifications

GNOME notification banners are disabled through:

```text
org.gnome.desktop.notifications show-banners
```

### Zulip notification sounds

The helper also disables the following Zulip account settings through the Zulip API:

```text
enable_sounds
enable_stream_audible_notifications
enable_followed_topic_audible_notifications
```

This prevents Zulip from producing notification sounds instead of relying on GNOME to suppress audio after it has already been generated.

Before making any changes, the helper stores the current GNOME and Zulip settings.

When DND is disabled, the exact previous values are restored.

### Persistent DND backup

The backup is stored in:

```text
~/.local/state/zulip-status-manager/helper-state.json
```

This allows the original settings to be restored even if the helper is restarted while DND is active.

The file does not contain the Zulip API key.

### Manual DND test

Enable:

```bash
curl -s -X POST http://127.0.0.1:8765/dnd/on | jq
```

Check:

```bash
curl -s http://127.0.0.1:8765/dnd/status | jq
```

Restore:

```bash
curl -s -X POST http://127.0.0.1:8765/dnd/off | jq
```

Note that the Zulip sound settings are account settings.

While DND is active, the affected audible notification settings therefore also apply to other active Zulip sessions using the same account.

The previous values are restored when DND is disabled.

## GSConnect / KDE Connect phone integration

The helper monitors GSConnect telephony events.

Typical events are:

```text
ringing
talking
talking + isCancel=true
```

The current implementation reads these events from the user's systemd journal.

GSConnect debug logging therefore needs to be enabled.

On GNOME installations using the GSConnect extension:

```bash
GSETTINGS_SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/gsconnect@andyholmes.github.io/schemas" \
gsettings set org.gnome.Shell.Extensions.GSConnect debug true
```

### Find the GSConnect device

Connected devices can be inspected with:

```bash
gdbus call \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect \
  --method org.freedesktop.DBus.ObjectManager.GetManagedObjects
```

A shorter overview is available through:

```bash
busctl --user tree org.gnome.Shell.Extensions.GSConnect
```

To inspect one device:

```bash
gdbus introspect \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect/Device/<DEVICE_ID>
```

The helper's configured device name must match the GSConnect device name.

## Meeting detection

The userscript intercepts:

```text
RTCPeerConnection
```

on configured meeting hosts.

It monitors audio RTP statistics from:

```text
inbound-rtp
outbound-rtp
```

Only actual audio traffic counts as meeting activity.

A meeting becomes active after repeated positive audio polls.

If no audio RTP activity is detected for several seconds, the meeting is considered finished and the previous status is restored.

## Privacy and security

The userscript does not send:

- meeting URLs
- participant information
- audio data
- video data
- WebRTC statistics

to Zulip.

Only status-related Zulip API requests are performed.

The userscript stores its Zulip credentials in Tampermonkey storage.

The helper reads its credentials from `zuliprc`.

Treat both API-key locations like passwords.

The helper HTTP server binds only to:

```text
127.0.0.1
```

and is therefore not exposed to the network by default.

## Compatibility

Primary development environment:

```text
Fedora Silverblue
GNOME
Firefox + Tampermonkey
GSConnect
Zulip Desktop
```

The userscript should also work with Chromium-based browsers supported by Tampermonkey.

Desktop integrations depend on the local environment.

## 🤖 Vibe Coding Disclaimer

This project was developed with substantial AI assistance – or, less politely: **parts of it were vibe coded pretty hard.**

The code has been tested, understood and intentionally deployed. Still:

- Use it at your own risk.
- Read the code before giving it access to your Zulip account, API keys or desktop environment.
- Keep backups.
- If something explodes, your notifications go silent forever, or your status suddenly claims that you're losing your mind: you were warned.

AI can produce extremely convincing nonsense. This repository therefore makes no claim to be free of creative hallucinations, unnecessarily complicated solutions or the occasional bit of digital voodoo.

**No warranty. No liability. Just vibes.**

## ⚠️  Disclaimer

This is an independent project and is not affiliated with Zulip, Tampermonkey, GNOME, KDE or GSConnect.
