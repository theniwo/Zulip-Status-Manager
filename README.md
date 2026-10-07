# Zulip Status Manager

Manage Zulip statuses automatically based on meetings, phone calls, custom presets, and local desktop state.

The script runs as a Tampermonkey userscript in Firefox and detects real WebRTC media traffic instead of merely checking whether a meeting page is open.

When an active meeting is detected, it sets a configurable Zulip status such as:

`📅 In einem Meeting`

When the meeting ends, the script restores the Zulip status that was active before the meeting started.

## Features

* Detects active WebRTC meetings using `RTCPeerConnection`
* Checks actual RTP media traffic
* Does not trigger just because a meeting website is open
* Supports multiple meeting platforms and domains
* Automatically sets a Zulip status
* Saves the previous Zulip status before changing it
* Restores the previous status when the meeting ends
* Does not overwrite a status you manually changed during the meeting
* Configurable status text and emoji
* Configuration through the Tampermonkey menu
* No personal or company-specific data stored in the userscript
* Zulip API key is stored locally in Tampermonkey storage
* Supports self-hosted Zulip instances
* Includes debug logging and manual recovery

## Requirements

* Firefox
* Tampermonkey
* A Zulip account with a personal API key
* A WebRTC-based meeting platform

The script should also work with other browsers supported by Tampermonkey, but it is primarily developed and tested with Firefox.

## Installation

1. Install Tampermonkey for Firefox.
2. Create a new userscript.
3. Replace the generated content with the script from this repository.
4. Save the userscript.
5. Open the Tampermonkey menu and configure the script.

The userscript runs on HTTPS pages but immediately exits unless the current domain matches one of the configured meeting hosts.

## Configuration

All configuration is stored locally using Tampermonkey's `GM_setValue` storage.

You do not need to edit the source code after installation.

Open the Tampermonkey menu to access the available commands.

### Zulip configuration

Select:

`⚙ Zulip konfigurieren`

Enter:

* Zulip URL
* Zulip account email address
* Personal Zulip API key

Example Zulip URL:

```text
https://chat.example.org
```

If you enter only:

```text
chat.example.org
```

the script automatically adds `https://`.

### Meeting domains

Select:

`🌐 Meeting-Domains konfigurieren`

Enter one hostname per line:

```text
meet.example.org
pexip.example.org
video.customer.example
```

Comma-separated entries are also supported:

```text
meet.example.org, pexip.example.org
```

Full URLs may also be pasted. They are automatically reduced to their hostname.

Example:

```text
https://meet.example.org/webapp/conference/123
```

is stored as:

```text
meet.example.org
```

Subdomains of a configured host are also accepted.

For example, configuring:

```text
example.org
```

also matches:

```text
meet.example.org
video.example.org
```

Use this carefully if the parent domain hosts unrelated websites.

### Meeting status

Select:

`📝 Meeting-Status konfigurieren`

Default values are:

```text
Status: In einem Meeting
Emoji: calendar
```

The emoji value is the Zulip emoji name, not the Unicode character.

Examples:

```text
calendar
movie_camera
phone
```

## Zulip API key

Use your personal Zulip API key.

In Zulip, open your account settings and locate the API key section.

Treat the API key like a password.

The key is not embedded in the userscript and is not printed in debug output.

It is stored locally in Tampermonkey storage.

## How meeting detection works

The script does not consider an open meeting website sufficient evidence that you are in a meeting.

Instead, it intercepts creation of:

```javascript
RTCPeerConnection
```

and periodically calls:

```javascript
RTCPeerConnection.getStats()
```

The script checks WebRTC statistics for:

```text
inbound-rtp
outbound-rtp
```

and watches whether the transmitted or received byte counters increase.

A meeting is therefore detected roughly as:

```text
configured meeting domain
        +
RTCPeerConnection
        +
connected WebRTC connection
        +
active RTP traffic
        =
meeting active
```

This avoids most false positives caused by:

* meeting landing pages
* waiting rooms
* device setup pages
* an unused meeting tab left open

## Meeting start

By default, WebRTC statistics are checked every two seconds.

The script requires two positive RTP checks before declaring a meeting active.

This normally results in the meeting status being set a few seconds after the media connection becomes active.

## Meeting end

Some meeting applications do not close their `RTCPeerConnection` when the user leaves a meeting.

The connection may remain in the `connected` state even after leaving the conference.

For this reason, the script also has a global RTP inactivity watchdog.

The default behavior is:

```text
No RTP traffic for 8 seconds
        ↓
Meeting considered ended
        ↓
Previous Zulip status restored
```

This makes meeting-end detection independent of WebRTC connection-state events.

## Status restoration

Before setting the meeting status, the script reads the current Zulip status and stores it locally.

Example:

```text
Before meeting:
🏠 Homeoffice

During meeting:
📅 In einem Meeting

After meeting:
🏠 Homeoffice
```

If no status was set before the meeting:

```text
Before meeting:
No status

During meeting:
📅 In einem Meeting

After meeting:
No status
```

### Manual status changes

If you manually change your Zulip status while the meeting is active, the script will not overwrite that new status when the meeting ends.

Example:

```text
Meeting starts:
📅 In einem Meeting

You manually change it to:
🍴 Mittagspause

Meeting ends:
🍴 Mittagspause
```

The script checks whether the current Zulip status still matches the status it originally set before restoring the previous value.

## Recovery

The previous Zulip status is stored persistently in Tampermonkey.

A menu command is available:

`↩ Vorherigen Status wiederherstellen`

This can be used if the browser or meeting page was terminated in a way that prevented the automatic restore from running.

## Other menu commands

### Show configuration

`🔎 Konfiguration anzeigen`

Displays:

* Zulip URL
* account email
* whether an API key exists
* configured meeting hosts
* meeting status
* meeting emoji
* whether a previous-status backup exists

The API key itself is not displayed.

### Test Zulip connection

`🧪 Zulip-Verbindung testen`

Sets the configured meeting status manually.

Use this to verify:

* Zulip URL
* API key
* authentication
* API permissions
* status text
* emoji

### Delete configuration

`🗑 Konfiguration löschen`

Deletes all locally stored script settings.

## Debugging

Open Firefox Developer Tools with:

```text
F12
```

Open the console and filter for:

```text
WebRTC -> Zulip
```

Typical output during a working meeting may look like:

```text
[WebRTC -> Zulip] Meeting-Host erkannt: meet.example.org
[WebRTC -> Zulip] WebRTC-Überwachung aktiviert.
[WebRTC -> Zulip] PeerConnection #1 erstellt
[WebRTC -> Zulip] Peer #1: connected
[WebRTC -> Zulip] Peer #1: MEDIA AKTIV
[WebRTC -> Zulip] MEETING ERKANNT
[WebRTC -> Zulip] Meeting-Status gesetzt.
```

When leaving a meeting where the WebRTC connection remains open:

```text
[WebRTC -> Zulip] Peer #1: kein neuer RTP-Traffic
[WebRTC -> Zulip] RTP inaktiv seit: 2s
[WebRTC -> Zulip] RTP inaktiv seit: 4s
[WebRTC -> Zulip] RTP inaktiv seit: 6s
[WebRTC -> Zulip] RTP inaktiv seit: 8s
[WebRTC -> Zulip] MEETING BEENDET
[WebRTC -> Zulip] Vorheriger Zulip-Status wiederhergestellt.
```

Firefox also provides:

```text
about:webrtc
```

which is useful for inspecting active WebRTC peer connections and RTP statistics.

## Privacy and security

The script does not send meeting URLs, meeting names, participants, audio, video, or WebRTC statistics to Zulip.

Only status-related Zulip API requests are made.

Locally stored values include:

* Zulip URL
* Zulip email address
* Zulip API key
* configured meeting hosts
* configured status text
* configured emoji
* temporary previous-status data

The API key is stored in Tampermonkey's local userscript storage.

This should not be considered equivalent to a dedicated operating-system secret vault. Anyone with sufficient access to your browser profile may potentially access stored userscript data.

## Permissions

The userscript uses:

```text
@match   https://*/*
@connect *
```

`@match https://*/*` is necessary because meeting hosts are configured dynamically and therefore cannot be hardcoded into the userscript metadata.

The script exits immediately on domains that are not configured as meeting hosts.

`@connect *` allows users to connect to arbitrary self-hosted Zulip instances.

If you only use one known Zulip instance, you may restrict this manually, for example:

```javascript
// @connect chat.example.org
```

instead of:

```javascript
// @connect *
```

## Limitations

Meeting detection depends on observable WebRTC RTP traffic.

Some platforms may:

* use unusual WebRTC architectures
* keep media streams alive after leaving a room
* use multiple peer connections
* send background media traffic
* use a non-WebRTC transport

Such platforms may require platform-specific detection logic.

A hard browser crash or system shutdown cannot execute immediate cleanup logic. The persistent status backup and manual restore command exist for this reason.

## Compatibility

Primary target:

```text
Firefox + Tampermonkey
```

Likely compatible with:

```text
Chrome / Chromium + Tampermonkey
```

but those combinations may behave differently and should be tested separately.

## License

Choose a license appropriate for your intended use.

For a small reusable userscript, MIT is a simple option.

Example:

```text
MIT License
```

## Disclaimer

This project is an independent userscript and is not affiliated with or endorsed by Zulip, Mozilla, Firefox, or Tampermonkey.

