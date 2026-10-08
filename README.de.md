# Zulip Status Manager

[English](README.md)

Ein Tampermonkey-Userscript zur automatischen und manuellen Verwaltung des Zulip-Status.

Der Status Manager kann auf verschiedene Zustände reagieren:

- WebRTC-Meetings
- Telefonate über GSConnect / KDE Connect
- frei definierte Status-Voreinstellungen
- GNOME „Nicht stören“
- verschachtelte Statuswechsel mit automatischer Wiederherstellung

Beispiel:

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

Das Projekt besteht aus:

```text
Zulip Status Manager.user.js
```

und einem optionalen lokalen Helper:

```text
~/.local/lib/zulip-status-manager/helper.py
```

Der Helper stellt lokale Desktop-Integrationen bereit, insbesondere GNOME-DND und die Erkennung von Telefonaten.

## Voraussetzungen

Für das Userscript:

- Firefox, Chrome oder ein anderer von Tampermonkey unterstützter Browser
- Tampermonkey
- Zulip-Konto
- persönlicher Zulip-API-Key

Für lokale Integrationen:

- Python 3
- systemd User Services
- GNOME für systemweites DND
- GSConnect / KDE Connect für Telefonerkennung

GSConnect / KDE Connect ist optional und wird nur für Funktionen benötigt, die Smartphone-Ereignisse auswerten.

Die WebRTC-Meeting-Erkennung und die normale Zulip-Statusverwaltung funktionieren unabhängig davon.

## Installation

### Userscript

Tampermonkey installieren und anschließend folgende Datei importieren:

```text
Zulip Status Manager.user.js
```

Danach im Tampermonkey-Menü die Konfiguration öffnen:

```text
⚙ Zulip konfigurieren
🌐 Meeting-Domains konfigurieren
📝 Meeting-Status konfigurieren
```

Für Zulip werden benötigt:

```text
Zulip-URL
E-Mail-Adresse
persönlicher API-Key
```

Beispiel:

```text
https://chat.example.org
```

Die Konfiguration wird lokal im Tampermonkey-Speicher abgelegt.

## Lokaler Helper

Der Helper wird für folgende Funktionen benötigt:

- GNOME „Nicht stören“
- Telefonerkennung über GSConnect / KDE Connect

Empfohlener Installationspfad:

```text
~/.local/lib/zulip-status-manager/helper.py
```

Ausführbar machen:

```bash
chmod +x ~/.local/lib/zulip-status-manager/helper.py
```

Zum Testen kann der Helper zunächst manuell gestartet werden:

```bash
~/.local/lib/zulip-status-manager/helper.py
```

Der HTTP-Dienst lauscht ausschließlich lokal auf:

```text
127.0.0.1:8765
```

Funktionstest:

```bash
curl -s http://127.0.0.1:8765/health | jq
```

Beispiel:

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

## Helper als systemd User Service

Datei anlegen:

```text
~/.config/systemd/user/zulip-status-manager-helper.service
```

Inhalt:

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

Danach systemd neu laden und den Service aktivieren:

```bash
systemctl --user daemon-reload
systemctl --user enable --now zulip-status-manager-helper.service
```

Status prüfen:

```bash
systemctl --user status zulip-status-manager-helper.service
```

Logs anzeigen:

```bash
journalctl --user -u zulip-status-manager-helper.service -f
```

## Telefonintegration

Die Telefonerkennung verwendet Telephony-Ereignisse von GSConnect / KDE Connect.

Typische Ereignisse sind:

```text
ringing
talking
talking + isCancel=true
```

Bei einem aktiven Gespräch setzt der Status Manager beispielsweise:

```text
📞 Telefon
```

Nach dem Auflegen wird der vorherige Status wiederhergestellt.

GSConnect muss dafür mit dem Smartphone verbunden sein.

### GSConnect-Gerät ermitteln

Die verbundenen Geräte lassen sich schnell über D-Bus anzeigen:

```bash
gdbus call \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect \
  --method org.freedesktop.DBus.ObjectManager.GetManagedObjects
```

In der Ausgabe finden sich Gerätename und Geräte-ID, beispielsweise:

```text
Name: Galaxy S25 Work
Id:   54b
