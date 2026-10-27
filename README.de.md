# Zulip Status Manager

[English](README.md)

Zulip Status Manager ist ein Tampermonkey-Userscript zur automatischen und manuellen Verwaltung des Zulip-Status.

Es kann auf verschiedene Zustände reagieren:

- WebRTC-Audio-Meetings
- Telefonate über GSConnect / KDE Connect
- vordefinierte eigene Status
- GNOME „Nicht stören“
- hörbare Zulip-Benachrichtigungen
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

Das Projekt besteht im Wesentlichen aus zwei Komponenten:

```text
Zulip Status Manager.user.js
helper.py
```

Das Userscript verwaltet den Zulip-Status und erkennt WebRTC-Meetings im Browser.

Der optionale lokale Helper stellt Desktop-Integrationen wie GNOME-DND, die Steuerung der Zulip-Benachrichtigungstöne und die Telefonerkennung über GSConnect bereit.

## Funktionen

### Automatischer Meeting-Status

Das Userscript erkennt tatsächlichen WebRTC-Audioverkehr und prüft nicht nur, ob eine Meeting-Seite geöffnet ist.

Dadurch wird der Meeting-Status nicht bereits gesetzt, wenn beispielsweise:

- nur die Meeting-Seite geöffnet ist
- man sich noch im Warteraum befindet
- ein Gerätecheck läuft
- zwar eine Verbindung besteht, aber kein aktiver Audioverkehr stattfindet

Der Standardstatus lautet:

```text
📅 In einem Meeting
```

Text und Emoji können konfiguriert werden.

### Telefonerkennung

Telefonate können über GSConnect / KDE Connect erkannt werden.

Unterstützte Zustandswechsel sind beispielsweise:

```text
idle → ringing → talking → idle
```

Erst ein aktives Gespräch (`talking`) verändert den Zulip-Status.

Der Standardstatus lautet:

```text
📞 Telefon
```

Nach dem Auflegen wird der vorherige Status automatisch wiederhergestellt.

### Eigene Status

Standardmäßig stehen folgende Status zur Verfügung:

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

Die Status können direkt über das Tampermonkey-Menü gesetzt werden.

### Verschachtelte Status-Wiederherstellung

Der Status Manager merkt sich vorherige Zustände, sodass temporäre Status sauber verschachtelt werden können.

Beispiel:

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

Oder:

```text
Homeoffice
    ↓
In einem Meeting
    ↓
Mittagspause
    ↓
Meeting endet
    ↓
Mittagspause
    ↓
Restore
    ↓
Homeoffice
```

## Voraussetzungen

### Userscript

- Firefox, Chromium, Vivaldi oder ein anderer von Tampermonkey unterstützter Browser
- Tampermonkey
- ein Zulip-Konto
- ein persönlicher Zulip-API-Key

### Lokaler Helper

Für die lokalen Integrationen:

- Python 3
- systemd User Services
- GNOME für systemweites „Nicht stören“
- eine `zuliprc` mit Zulip-URL, E-Mail-Adresse und API-Key
- GSConnect / KDE Connect für die Telefonerkennung

GSConnect / KDE Connect ist optional.

Die WebRTC-Meeting-Erkennung und die normale Verwaltung des Zulip-Status funktionieren unabhängig davon.

## Installation des Userscripts

Tampermonkey installieren und anschließend folgende Datei importieren:

```text
Zulip Status Manager.user.js
```

Im Tampermonkey-Menü stehen anschließend unter anderem folgende Funktionen zur Verfügung:

```text
⚙ Zulip konfigurieren
🌐 Meeting-Domains konfigurieren
📝 Meeting-Status konfigurieren
🔕 DND mit Status koppeln
🧪 Helper testen
```

### Zulip konfigurieren

Das Userscript benötigt:

```text
Zulip-URL
E-Mail-Adresse
persönlichen API-Key
```

Beispiel:

```text
https://zulip.example.org
```

Diese Zugangsdaten werden lokal im Tampermonkey-Speicher abgelegt und für die Statusänderungen über die Zulip-API verwendet.

Der lokale Helper verwendet für seine Zulip-API-Zugriffe separat eine vorhandene `zuliprc`.

## Lokaler Helper

Empfohlener Installationspfad:

```text
~/.local/lib/zulip-status-manager/helper.py
```

Ausführbar machen:

```bash
chmod +x ~/.local/lib/zulip-status-manager/helper.py
```

Der Helper lauscht ausschließlich auf:

```text
127.0.0.1:8765
```

Verfügbare Endpunkte:

```text
GET  /health
GET  /dnd/status
POST /dnd/on
POST /dnd/off
GET  /phone/status
```

### Helper testen

```bash
curl -s http://127.0.0.1:8765/health | jq
```

Beispiel:

```json
{
  "ok": true,
  "service": "zulip-status-manager-helper",
  "version": "3.11.0"
}
```

## systemd User Service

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

Logs verfolgen:

```bash
journalctl --user -u zulip-status-manager-helper.service -f
```

## `zuliprc`

Der Helper liest seine Zulip-Zugangsdaten aus einer vorhandenen `zuliprc`.

Gesucht wird in dieser Reihenfolge:

```text
$ZULIPRC
~/zuliprc
~/.zuliprc
```

Beispiel:

```ini
[api]
email=user@example.org
key=API_KEY
site=https://zulip.example.org
```

Über die Umgebungsvariable `ZULIPRC` kann ein abweichender Pfad angegeben werden.

Der API-Key wird nicht in die Statusdatei des Helpers kopiert.

## „Nicht stören“

Bestimmte eigene Status können mit dem „Nicht stören“-Modus gekoppelt werden.

Konfiguration im Tampermonkey-Menü:

```text
🔕 DND mit Status koppeln
```

Wird ein entsprechend verknüpfter Status aktiv, steuert der Helper zwei Ebenen gleichzeitig.

### GNOME-Benachrichtigungen

Die GNOME-Benachrichtigungsbanner werden über folgende Einstellung deaktiviert:

```text
org.gnome.desktop.notifications show-banners
```

### Zulip-Benachrichtigungstöne

Zusätzlich deaktiviert der Helper über die Zulip-API folgende Account-Einstellungen:

```text
enable_sounds
enable_stream_audible_notifications
enable_followed_topic_audible_notifications
```

Dadurch erzeugt Zulip die entsprechenden Benachrichtigungstöne gar nicht erst.

Das ist zuverlässiger als zu versuchen, bereits abgespielte Zulip-Sounds anschließend über GNOME oder PipeWire zu unterdrücken.

Bevor etwas verändert wird, sichert der Helper die aktuellen GNOME- und Zulip-Einstellungen.

Beim Deaktivieren von DND werden exakt diese vorherigen Werte wiederhergestellt.

### Persistentes DND-Backup

Das Backup befindet sich unter:

```text
~/.local/state/zulip-status-manager/helper-state.json
```

Dadurch kann der ursprüngliche Zustand auch dann wiederhergestellt werden, wenn der Helper während eines aktiven DND-Zustands neu gestartet wurde.

Der Zulip-API-Key wird nicht in dieser Datei gespeichert.

### DND manuell testen

Aktivieren:

```bash
curl -s -X POST http://127.0.0.1:8765/dnd/on | jq
```

Status prüfen:

```bash
curl -s http://127.0.0.1:8765/dnd/status | jq
```

Wiederherstellen:

```bash
curl -s -X POST http://127.0.0.1:8765/dnd/off | jq
```

Die verwendeten Zulip-Sound-Einstellungen sind Account-Einstellungen.

Während DND aktiv ist, gelten sie deshalb auch für andere gleichzeitig angemeldete Zulip-Sitzungen desselben Accounts.

Beim Ausschalten von DND werden die vorherigen Werte wiederhergestellt.

## Telefonintegration über GSConnect / KDE Connect

Der Helper überwacht Telephony-Ereignisse von GSConnect.

Typische Ereignisse sind:

```text
ringing
talking
talking + isCancel=true
```

Die aktuelle Implementierung liest diese Ereignisse aus dem systemd-User-Journal.

Dafür muss das Debug-Logging von GSConnect aktiviert sein.

Bei einer GNOME-Installation mit der GSConnect-Extension:

```bash
GSETTINGS_SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/gsconnect@andyholmes.github.io/schemas" \
gsettings set org.gnome.Shell.Extensions.GSConnect debug true
```

### GSConnect-Gerät ermitteln

Die verbundenen Geräte können über D-Bus angezeigt werden:

```bash
gdbus call \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect \
  --method org.freedesktop.DBus.ObjectManager.GetManagedObjects
```

Eine kompaktere Übersicht liefert:

```bash
busctl --user tree org.gnome.Shell.Extensions.GSConnect
```

Ein einzelnes Gerät lässt sich genauer untersuchen mit:

```bash
gdbus introspect \
  --session \
  --dest org.gnome.Shell.Extensions.GSConnect \
  --object-path /org/gnome/Shell/Extensions/GSConnect/Device/<DEVICE_ID>
```

Der im Helper konfigurierte Gerätename muss dem Gerätenamen in GSConnect entsprechen.

## Meeting-Erkennung

Das Userscript überwacht auf den konfigurierten Meeting-Domains:

```text
RTCPeerConnection
```

und wertet insbesondere Audio-RTP-Statistiken aus:

```text
inbound-rtp
outbound-rtp
```

Nur tatsächlicher Audioverkehr zählt als Meeting-Aktivität.

Ein Meeting wird erst nach mehreren positiven Prüfungen als aktiv erkannt.

Wird für mehrere Sekunden kein Audio-RTP-Verkehr mehr festgestellt, gilt das Meeting als beendet und der vorherige Status wird wiederhergestellt.

## Datenschutz und Sicherheit

Das Userscript übermittelt keine:

- Meeting-URLs
- Teilnehmerinformationen
- Audioinhalte
- Videoinhalte
- WebRTC-Statistiken

an Zulip.

Es werden ausschließlich statusbezogene Zulip-API-Aufrufe durchgeführt.

Das Userscript speichert seine Zulip-Zugangsdaten im lokalen Tampermonkey-Speicher.

Der Helper liest seine Zugangsdaten aus der `zuliprc`.

Beide Speicherorte enthalten einen API-Key und sollten daher wie ein Passwort behandelt werden.

Der HTTP-Server des Helpers bindet ausschließlich an:

```text
127.0.0.1
```

und ist damit standardmäßig nicht aus dem Netzwerk erreichbar.

## Kompatibilität

Primäre Entwicklungsumgebung:

```text
Fedora Silverblue
GNOME
Firefox + Tampermonkey
GSConnect
Zulip Desktop
```

Das Userscript sollte grundsätzlich auch mit Chromium-basierten Browsern und Tampermonkey funktionieren.

Die lokalen Helper-Funktionen hängen von der jeweiligen Desktop-Umgebung und den verfügbaren Integrationen ab.

## 🤖 Vibe-Coding-Disclaimer

Dieses Projekt wurde mit erheblicher Unterstützung durch KI entwickelt – oder, weniger vornehm ausgedrückt: **Es wurde stellenweise ziemlich hart gevibecoded.**

Der Code wurde getestet, verstanden und absichtlich eingesetzt. Trotzdem gilt:

- Benutze ihn auf eigene Gefahr.
- Lies den Code, bevor du ihm Zugang zu deinem Zulip-Account, API-Keys oder Desktop gewährst.
- Halte Backups bereit.
- Wenn etwas explodiert, deine Benachrichtigungen für immer verstummen oder dein Status plötzlich behauptet, du würdest gerade durchdrehen: Du wurdest gewarnt.

KI kann überzeugend aussehenden Unsinn produzieren. Dieses Repository erhebt daher keinen Anspruch darauf, frei von kreativen Halluzinationen, unnötig komplizierten Lösungen oder gelegentlichem digitalen Voodoo zu sein.

**Keine Garantie. Keine Haftung. Nur Vibes.**

## ⚠️  Hinweis

Dieses Projekt ist unabhängig und steht in keiner Verbindung zu Zulip, Tampermonkey, GNOME, KDE oder GSConnect.
