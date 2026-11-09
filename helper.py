#!/usr/bin/env python3

import base64
import configparser
import json
import os
import re
import subprocess
import threading
import urllib.error
import urllib.parse
import urllib.request

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


# ============================================================
# CONFIGURATION
# ============================================================

VERSION = "3.13.1"

HOST = "127.0.0.1"
PORT = 8765

PHONE_DEVICE_NAME = os.environ.get(
    "ZSM_PHONE_DEVICE",
    "Galaxy S25 Work",
)

LOG_PREFIX = "[Zulip Status Manager Helper]"

STATE_DIR = (
    Path(
        os.environ.get(
            "XDG_STATE_HOME",
            str(Path.home() / ".local/state"),
        )
    )
    / "zulip-status-manager"
)

STATE_FILE = STATE_DIR / "helper-state.json"


# ============================================================
# GNOME / MUTTER IDLE MONITOR
# ============================================================

MUTTER_IDLE_DEST = "org.gnome.Mutter.IdleMonitor"

MUTTER_IDLE_PATH = (
    "/org/gnome/Mutter/IdleMonitor/Core"
)

MUTTER_IDLE_METHOD = (
    "org.gnome.Mutter.IdleMonitor.GetIdletime"
)


# ============================================================
# ZULIP
# ============================================================

ZULIP_SOUND_SETTINGS = (
    "enable_sounds",
    "enable_stream_audible_notifications",
    "enable_followed_topic_audible_notifications",
)


# ============================================================
# GLOBAL STATE
# ============================================================

state_lock = threading.RLock()

phone_state = {
    "state": "idle",
    "active": False,
    "ringing": False,
}

gsconnect_available = False
gsconnect_error = None


# ============================================================
# LOGGING
# ============================================================

def log(message):
    print(
        f"{LOG_PREFIX} {message}",
        flush=True,
    )


def log_error(message):
    print(
        f"{LOG_PREFIX} ERROR: {message}",
        flush=True,
    )


# ============================================================
# GENERIC HELPERS
# ============================================================

def parse_bool(value):
    if isinstance(value, bool):
        return value

    if isinstance(value, int):
        return value != 0

    if isinstance(value, str):
        return value.strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }

    return False


def bool_string(value):
    return "true" if value else "false"


def run_command(command):
    result = subprocess.run(
        command,
        check=False,
        capture_output=True,
        text=True,
    )

    if result.returncode != 0:
        detail = (
            result.stderr.strip()
            or result.stdout.strip()
            or f"exit code {result.returncode}"
        )

        raise RuntimeError(
            f"{' '.join(command)}: {detail}"
        )

    return result.stdout.strip()


# ============================================================
# PERSISTENT STATE
# ============================================================

def load_persistent_state():
    if not STATE_FILE.exists():
        return {}

    try:
        with STATE_FILE.open(
            "r",
            encoding="utf-8",
        ) as handle:
            data = json.load(handle)

        if isinstance(data, dict):
            return data

    except Exception as exc:
        log_error(
            f"Could not read state file: {exc}"
        )

    return {}


def save_persistent_state(data):
    STATE_DIR.mkdir(
        parents=True,
        exist_ok=True,
    )

    temporary = STATE_FILE.with_suffix(
        ".tmp"
    )

    with temporary.open(
        "w",
        encoding="utf-8",
    ) as handle:
        json.dump(
            data,
            handle,
            indent=2,
            sort_keys=True,
        )

        handle.write("\n")

    os.chmod(
        temporary,
        0o600,
    )

    temporary.replace(
        STATE_FILE
    )


def clear_persistent_state():
    try:
        STATE_FILE.unlink()

    except FileNotFoundError:
        pass


# ============================================================
# GNOME DND
# ============================================================

def get_gnome_show_banners():
    output = run_command(
        [
            "gsettings",
            "get",
            "org.gnome.desktop.notifications",
            "show-banners",
        ]
    )

    normalized = output.lower()

    if normalized == "true":
        return True

    if normalized == "false":
        return False

    raise RuntimeError(
        f"Unexpected gsettings value: {output}"
    )


def set_gnome_show_banners(enabled):
    run_command(
        [
            "gsettings",
            "set",
            "org.gnome.desktop.notifications",
            "show-banners",
            bool_string(enabled),
        ]
    )


# ============================================================
# IDLE MONITOR
# ============================================================

def get_idle_ms():
    """
    Return GNOME/Mutter's current user idle time
    in milliseconds.
    """

    output = run_command(
        [
            "gdbus",
            "call",
            "--session",
            "--dest",
            MUTTER_IDLE_DEST,
            "--object-path",
            MUTTER_IDLE_PATH,
            "--method",
            MUTTER_IDLE_METHOD,
        ]
    )

    # Typical output:
    #
    # (uint64 12345,)
    #
    # Keep this tolerant in case gdbus changes formatting.
    match = re.search(
        r"(?:uint64\s+)?(\d+)",
        output,
    )

    if not match:
        raise RuntimeError(
            "Unexpected Mutter IdleMonitor response: "
            + output
        )

    return int(
        match.group(1)
    )


# ============================================================
# ZULIPRC
# ============================================================

def find_zuliprc():
    configured = os.environ.get(
        "ZULIPRC",
        "",
    ).strip()

    candidates = []

    if configured:
        candidates.append(
            Path(configured).expanduser()
        )

    candidates.extend(
        [
            Path.home() / "zuliprc",
            Path.home() / ".zuliprc",
        ]
    )

    for path in candidates:
        if path.is_file():
            return path

    return None


def load_zulip_config():
    path = find_zuliprc()

    if path is None:
        raise RuntimeError(
            "No zuliprc found. "
            "Checked $ZULIPRC, ~/zuliprc and ~/.zuliprc."
        )

    parser = configparser.ConfigParser()

    try:
        with path.open(
            "r",
            encoding="utf-8",
        ) as handle:
            parser.read_file(
                handle
            )

    except Exception as exc:
        raise RuntimeError(
            f"Could not read {path}: {exc}"
        ) from exc

    if "api" not in parser:
        raise RuntimeError(
            f"{path} has no [api] section."
        )

    section = parser["api"]

    site = (
        section
        .get(
            "site",
            "",
        )
        .strip()
        .strip("\"'")
        .rstrip("/")
    )

    email = (
        section
        .get(
            "email",
            "",
        )
        .strip()
        .strip("\"'")
    )

    key = (
        section
        .get(
            "key",
            "",
        )
        .strip()
        .strip("\"'")
    )

    if not site:
        raise RuntimeError(
            f"No site configured in {path}."
        )

    if not email:
        raise RuntimeError(
            f"No email configured in {path}."
        )

    if not key:
        raise RuntimeError(
            f"No key configured in {path}."
        )

    return {
        "path": str(path),
        "site": site,
        "email": email,
        "key": key,
    }


# ============================================================
# ZULIP API
# ============================================================

def zulip_api_request(
    method,
    endpoint,
    parameters=None,
):
    config = load_zulip_config()

    url = (
        config["site"]
        + "/api/v1"
        + endpoint
    )

    data = None

    if parameters is not None:
        encoded_parameters = {}

        for key, value in parameters.items():
            if isinstance(
                value,
                (dict, list),
            ):
                encoded_parameters[key] = (
                    json.dumps(value)
                )

            elif isinstance(
                value,
                bool,
            ):
                encoded_parameters[key] = (
                    bool_string(value)
                )

            else:
                encoded_parameters[key] = (
                    str(value)
                )

        data = (
            urllib.parse.urlencode(
                encoded_parameters
            )
            .encode(
                "utf-8"
            )
        )

    credentials = (
        f"{config['email']}:{config['key']}"
    ).encode(
        "utf-8"
    )

    authorization = (
        "Basic "
        + base64.b64encode(
            credentials
        ).decode(
            "ascii"
        )
    )

    request = urllib.request.Request(
        url=url,
        data=data,
        method=method,
        headers={
            "Authorization":
                authorization,

            "Content-Type":
                "application/x-www-form-urlencoded",

            "User-Agent":
                f"Zulip-Status-Manager-Helper/{VERSION}",
        },
    )

    try:
        with urllib.request.urlopen(
            request,
            timeout=10,
        ) as response:
            body = (
                response
                .read()
                .decode(
                    "utf-8"
                )
            )

    except urllib.error.HTTPError as exc:
        body = (
            exc
            .read()
            .decode(
                "utf-8",
                errors="replace",
            )
        )

        raise RuntimeError(
            f"Zulip API HTTP {exc.code}: {body}"
        ) from exc

    except urllib.error.URLError as exc:
        raise RuntimeError(
            "Zulip API connection failed: "
            f"{exc.reason}"
        ) from exc

    try:
        result = json.loads(
            body
        )

    except json.JSONDecodeError as exc:
        raise RuntimeError(
            "Zulip API returned invalid JSON."
        ) from exc

    if result.get(
        "result"
    ) == "error":
        raise RuntimeError(
            result.get(
                "msg",
                "Unknown Zulip API error.",
            )
        )

    return result


def delete_zulip_queue(
    queue_id
):
    if not queue_id:
        return

    try:
        zulip_api_request(
            "DELETE",
            "/events",
            {
                "queue_id":
                    queue_id,
            },
        )

    except Exception as exc:
        log_error(
            "Could not delete temporary "
            f"Zulip event queue: {exc}"
        )


def get_zulip_sound_settings():
    result = zulip_api_request(
        "POST",
        "/register",
        {
            "event_types": [
                "user_settings",
            ],

            "fetch_event_types": [
                "user_settings",
            ],

            "client_capabilities": {
                "notification_settings_null":
                    True,

                "user_settings_object":
                    True,
            },
        },
    )

    queue_id = result.get(
        "queue_id"
    )

    try:
        settings = result.get(
            "user_settings"
        )

        if not isinstance(
            settings,
            dict,
        ):
            raise RuntimeError(
                "Zulip /register response did not "
                "contain user_settings."
            )

        missing = [
            key
            for key in ZULIP_SOUND_SETTINGS
            if key not in settings
        ]

        if missing:
            raise RuntimeError(
                "Zulip did not return these "
                "notification settings: "
                + ", ".join(
                    missing
                )
            )

        return {
            key:
                bool(
                    settings[key]
                )
            for key in ZULIP_SOUND_SETTINGS
        }

    finally:
        delete_zulip_queue(
            queue_id
        )


def set_zulip_sound_settings(
    settings
):
    request = {}

    for key in ZULIP_SOUND_SETTINGS:
        if key in settings:
            request[key] = bool(
                settings[key]
            )

    if not request:
        return

    result = zulip_api_request(
        "PATCH",
        "/settings",
        request,
    )

    ignored = result.get(
        "ignored_parameters_unsupported",
        [],
    )

    relevant_ignored = [
        key
        for key in ignored
        if key in ZULIP_SOUND_SETTINGS
    ]

    if relevant_ignored:
        raise RuntimeError(
            "Zulip server does not support: "
            + ", ".join(
                relevant_ignored
            )
        )


# ============================================================
# DND TRANSACTION
# ============================================================

def enable_dnd():
    with state_lock:
        existing = (
            load_persistent_state()
        )

        if existing.get(
            "dnd_active"
        ):
            log(
                "DND already active."
            )

            return {
                "changed": False,
                "already_active": True,
            }

        gnome_show_banners = (
            get_gnome_show_banners()
        )

        zulip_settings = (
            get_zulip_sound_settings()
        )

        backup = {
            "dnd_active": False,

            "gnome": {
                "show_banners":
                    gnome_show_banners,
            },

            "zulip": {
                "sound_settings":
                    zulip_settings,
            },
        }

        #
        # Save first, modify second.
        #
        # This means a helper crash cannot destroy
        # our original settings.
        #
        save_persistent_state(
            backup
        )

        try:
            set_zulip_sound_settings(
                {
                    key: False
                    for key in ZULIP_SOUND_SETTINGS
                }
            )

            set_gnome_show_banners(
                False
            )

            backup[
                "dnd_active"
            ] = True

            save_persistent_state(
                backup
            )

            log(
                "DND enabled: GNOME banners off, "
                "Zulip sounds off."
            )

            return {
                "changed": True,
                "already_active": False,
            }

        except Exception as original_exc:
            log_error(
                "DND activation failed; "
                "attempting rollback."
            )

            rollback_errors = []

            try:
                set_zulip_sound_settings(
                    zulip_settings
                )

            except Exception as exc:
                rollback_errors.append(
                    f"Zulip rollback failed: {exc}"
                )

            try:
                set_gnome_show_banners(
                    gnome_show_banners
                )

            except Exception as exc:
                rollback_errors.append(
                    f"GNOME rollback failed: {exc}"
                )

            if rollback_errors:
                #
                # Keep the state file if rollback was
                # incomplete so /dnd/off can retry.
                #
                log_error(
                    "; ".join(
                        rollback_errors
                    )
                )

            else:
                clear_persistent_state()

            raise original_exc


def disable_dnd():
    with state_lock:
        saved = (
            load_persistent_state()
        )

        if not saved:
            log(
                "No DND backup exists; "
                "nothing to restore."
            )

            return {
                "changed": False,
                "backup_found": False,
            }

        gnome_backup = (
            saved
            .get(
                "gnome",
                {},
            )
            .get(
                "show_banners"
            )
        )

        zulip_backup = (
            saved
            .get(
                "zulip",
                {},
            )
            .get(
                "sound_settings"
            )
        )

        errors = []

        if isinstance(
            zulip_backup,
            dict,
        ):
            try:
                set_zulip_sound_settings(
                    zulip_backup
                )

            except Exception as exc:
                errors.append(
                    "Zulip restore failed: "
                    f"{exc}"
                )

        if isinstance(
            gnome_backup,
            bool,
        ):
            try:
                set_gnome_show_banners(
                    gnome_backup
                )

            except Exception as exc:
                errors.append(
                    "GNOME restore failed: "
                    f"{exc}"
                )

        if errors:
            #
            # Keep backup for later retry.
            #
            raise RuntimeError(
                "; ".join(
                    errors
                )
            )

        clear_persistent_state()

        log(
            "DND disabled: original GNOME and "
            "Zulip settings restored."
        )

        return {
            "changed": True,
            "backup_found": True,
        }


def get_dnd_status():
    saved = (
        load_persistent_state()
    )

    result = {
        "active":
            bool(
                saved.get(
                    "dnd_active",
                    False,
                )
            ),

        "backup_present":
            bool(saved),
    }

    try:
        show_banners = (
            get_gnome_show_banners()
        )

        result[
            "gnome"
        ] = {
            "available": True,
            "show_banners":
                show_banners,

            "dnd":
                not show_banners,
        }

    except Exception as exc:
        result[
            "gnome"
        ] = {
            "available": False,
            "show_banners": None,
            "dnd": None,
            "error": str(exc),
        }

    return result


# ============================================================
# PHONE STATE
# ============================================================

def set_phone_state(
    new_state
):
    global phone_state

    if new_state not in {
        "idle",
        "ringing",
        "talking",
    }:
        return

    with state_lock:
        previous = (
            phone_state["state"]
        )

        if previous == new_state:
            return

        phone_state = {
            "state":
                new_state,

            "active":
                new_state ==
                "talking",

            "ringing":
                new_state ==
                "ringing",
        }

    log(
        "Phone state: "
        f"{previous} -> {new_state}"
    )


def handle_telephony_packet(
    packet
):
    if (
        packet.get(
            "type"
        )
        !=
        "kdeconnect.telephony"
    ):
        return

    body = packet.get(
        "body",
        {},
    )

    if not isinstance(
        body,
        dict,
    ):
        return

    event = (
        str(
            body.get(
                "event",
                "",
            )
        )
        .strip()
        .lower()
    )

    is_cancel = parse_bool(
        body.get(
            "isCancel",
            False,
        )
    )

    if event == "ringing":
        if is_cancel:
            set_phone_state(
                "idle"
            )
        else:
            set_phone_state(
                "ringing"
            )

        return

    if event == "talking":
        if is_cancel:
            set_phone_state(
                "idle"
            )
        else:
            set_phone_state(
                "talking"
            )


# ============================================================
# GSCONNECT MONITOR
# ============================================================

DEVICE_HEADER_RE = re.compile(
    r"\]:\s*(?P<device>.+?):\s*\{\s*$"
)


def gsconnect_monitor():
    global gsconnect_available
    global gsconnect_error

    command = [
        "journalctl",
        "--user",
        "-f",
        "-n",
        "0",
        "-o",
        "cat",
    ]

    try:
        process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )

    except Exception as exc:
        gsconnect_available = False
        gsconnect_error = str(exc)

        log_error(
            "GSConnect journal monitor "
            f"could not start: {exc}"
        )

        return

    gsconnect_available = True
    gsconnect_error = None

    log(
        "GSConnect journal monitor started."
    )

    collecting = False
    current_device = None
    buffer = []
    brace_depth = 0

    try:
        assert process.stdout is not None

        for raw_line in process.stdout:
            line = raw_line.rstrip(
                "\n"
            )

            if not collecting:
                match = (
                    DEVICE_HEADER_RE.search(
                        line
                    )
                )

                if not match:
                    continue

                current_device = (
                    match
                    .group(
                        "device"
                    )
                    .strip()
                )

                json_start = line.find(
                    "{"
                )

                if json_start < 0:
                    continue

                fragment = line[
                    json_start:
                ]

                buffer = [
                    fragment
                ]

                brace_depth = (
                    fragment.count(
                        "{"
                    )
                    -
                    fragment.count(
                        "}"
                    )
                )

                collecting = True

            else:
                buffer.append(
                    line
                )

                brace_depth += (
                    line.count(
                        "{"
                    )
                    -
                    line.count(
                        "}"
                    )
                )

            if (
                collecting
                and
                brace_depth <= 0
            ):
                payload = "\n".join(
                    buffer
                )

                collecting = False
                buffer = []
                brace_depth = 0

                if (
                    current_device
                    !=
                    PHONE_DEVICE_NAME
                ):
                    current_device = None
                    continue

                try:
                    packet = json.loads(
                        payload
                    )

                except json.JSONDecodeError:
                    current_device = None
                    continue

                current_device = None

                if isinstance(
                    packet,
                    dict,
                ):
                    handle_telephony_packet(
                        packet
                    )

    except Exception as exc:
        gsconnect_available = False
        gsconnect_error = str(exc)

        log_error(
            "GSConnect journal monitor "
            f"failed: {exc}"
        )

    finally:
        try:
            process.terminate()

        except Exception:
            pass


# ============================================================
# HEALTH
# ============================================================

def get_health():
    with state_lock:
        phone = dict(
            phone_state
        )

    zuliprc = (
        find_zuliprc()
    )

    try:
        idle = {
            "available": True,
            "idle_ms":
                get_idle_ms(),
        }

    except Exception as exc:
        idle = {
            "available": False,
            "error": str(exc),
        }

    return {
        "ok": True,

        "service":
            "zulip-status-manager-helper",

        "version":
            VERSION,

        "phone":
            phone,

        "idle":
            idle,

        "integrations": {
            "gsconnect": {
                "available":
                    gsconnect_available,

                "error":
                    gsconnect_error,
            },

            "zulip": {
                "zuliprc_found":
                    zuliprc is not None,

                "zuliprc_path":
                    (
                        str(zuliprc)
                        if zuliprc
                        else None
                    ),
            },
        },

        "dnd":
            get_dnd_status(),
    }


# ============================================================
# HTTP SERVER
# ============================================================

class Handler(
    BaseHTTPRequestHandler
):
    server_version = (
        f"ZulipStatusManagerHelper/{VERSION}"
    )

    def send_json(
        self,
        status,
        payload,
    ):
        data = json.dumps(
            payload
        ).encode(
            "utf-8"
        )

        self.send_response(
            status
        )

        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8",
        )

        self.send_header(
            "Content-Length",
            str(
                len(data)
            ),
        )

        self.send_header(
            "Cache-Control",
            "no-store",
        )

        self.end_headers()

        self.wfile.write(
            data
        )

    def do_GET(self):
        try:
            if self.path == "/health":
                self.send_json(
                    200,
                    get_health(),
                )

                return

            if self.path == "/dnd/status":
                self.send_json(
                    200,
                    {
                        "ok": True,
                        **get_dnd_status(),
                    },
                )

                return

            if self.path == "/phone/status":
                with state_lock:
                    current = dict(
                        phone_state
                    )

                self.send_json(
                    200,
                    {
                        "ok": True,
                        **current,
                    },
                )

                return

            if self.path == "/idle/status":
                self.send_json(
                    200,
                    {
                        "ok": True,
                        "idle_ms":
                            get_idle_ms(),
                    },
                )

                return

            self.send_json(
                404,
                {
                    "ok": False,
                    "error": "Not found",
                },
            )

        except Exception as exc:
            log_error(
                f"{self.path} failed: {exc}"
            )

            self.send_json(
                500,
                {
                    "ok": False,
                    "error": str(exc),
                },
            )

    def do_POST(self):
        try:
            if self.path == "/dnd/on":
                result = (
                    enable_dnd()
                )

                self.send_json(
                    200,
                    {
                        "ok": True,
                        **result,
                        **get_dnd_status(),
                    },
                )

                return

            if self.path == "/dnd/off":
                result = (
                    disable_dnd()
                )

                self.send_json(
                    200,
                    {
                        "ok": True,
                        **result,
                        **get_dnd_status(),
                    },
                )

                return

            self.send_json(
                404,
                {
                    "ok": False,
                    "error": "Not found",
                },
            )

        except Exception as exc:
            log_error(
                f"{self.path} failed: {exc}"
            )

            self.send_json(
                500,
                {
                    "ok": False,
                    "error": str(exc),
                },
            )

    def log_message(
        self,
        fmt,
        *args,
    ):
        #
        # These endpoints are polled frequently.
        # Suppress successful requests in the journal.
        #
        if (
            self.path in {
                "/phone/status",
                "/idle/status",
            }
            and
            len(args) >= 2
            and
            str(args[1]) == "200"
        ):
            return

        log(
            "%s - %s"
            %
            (
                self.address_string(),
                fmt % args,
            )
        )


# ============================================================
# MAIN
# ============================================================

def main():
    monitor = threading.Thread(
        target=
            gsconnect_monitor,

        name=
            "gsconnect-monitor",

        daemon=
            True,
    )

    monitor.start()

    server = ThreadingHTTPServer(
        (
            HOST,
            PORT,
        ),
        Handler,
    )

    log(
        f"Listening on http://{HOST}:{PORT}"
    )

    zuliprc = (
        find_zuliprc()
    )

    if zuliprc:
        log(
            f"Using zuliprc: {zuliprc}"
        )

    else:
        log_error(
            "No zuliprc found. "
            "DND cannot control Zulip sounds."
        )

    try:
        server.serve_forever()

    except KeyboardInterrupt:
        pass

    finally:
        server.server_close()


if __name__ == "__main__":
    main()
