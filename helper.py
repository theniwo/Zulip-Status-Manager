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
            "No zuliprc found "
            "(checked $ZULIPRC, ~/zuliprc and ~/.zuliprc)."
        )

    parser = configparser.ConfigParser()

    with path.open(
        "r",
        encoding="utf-8",
    ) as handle:
        parser.read_file(handle)

    if "api" not in parser:
        raise RuntimeError(
            f"{path} has no [api] section."
        )

    section = parser["api"]

    site = (
        section
        .get("site", "")
        .strip()
        .strip('"\'')
        .rstrip("/")
    )

    email = (
        section
        .get("email", "")
        .strip()
        .strip('"\'')
    )

    key = (
        section
        .get("key", "")
        .strip()
        .strip('"\'')
    )

    if not site or not email or not key:
        raise RuntimeError(
            f"{path} must contain site, email and key in [api]."
        )

    return {
        "path": str(path),
        "site": site,
        "email": email,
        "key": key,
    }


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
        encoded = {}

        for key, value in parameters.items():
            if isinstance(
                value,
                (dict, list),
            ):
                encoded[key] = json.dumps(
                    value
                )

            elif isinstance(
                value,
                bool,
            ):
                encoded[key] = bool_string(
                    value
                )

            else:
                encoded[key] = str(
                    value
                )

        data = urllib.parse.urlencode(
            encoded
        ).encode(
            "utf-8"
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
                "Zulip-Status-Manager-Helper/3.13.0",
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
            exc.read()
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
            f"Zulip API connection failed: {exc.reason}"
        ) from exc

    try:
        result = json.loads(
            body
        )

    except json.JSONDecodeError as exc:
        raise RuntimeError(
            "Zulip API returned invalid JSON."
        ) from exc

    if (
        result.get(
            "result"
        ) == "error"
    ):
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
                    queue_id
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
                "user_settings"
            ],

            "fetch_event_types": [
                "user_settings"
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
                "Zulip /register response did not contain user_settings."
            )

        missing = [
            key
            for key in ZULIP_SOUND_SETTINGS
            if key not in settings
        ]

        if missing:
            raise RuntimeError(
                "Zulip did not return these settings: "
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
    request = {
        key:
            bool(
                settings[key]
            )
        for key in ZULIP_SOUND_SETTINGS
        if key in settings
    }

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

    relevant = [
        key
        for key in ignored
        if key in ZULIP_SOUND_SETTINGS
    ]

    if relevant:
        raise RuntimeError(
            "Zulip server does not support: "
            + ", ".join(
                relevant
            )
        )


def enable_dnd():
    with state_lock:
        saved = (
            load_persistent_state()
        )

        if saved.get(
            "dnd_active"
        ):
            return {
                "changed":
                    False,

                "already_active":
                    True,
            }

        gnome_show_banners = (
            get_gnome_show_banners()
        )

        zulip_settings = (
            get_zulip_sound_settings()
        )

        backup = {
            "dnd_active":
                False,

            "gnome": {
                "show_banners":
                    gnome_show_banners,
            },

            "zulip": {
                "sound_settings":
                    zulip_settings,
            },
        }

        save_persistent_state(
            backup
        )

        try:
            set_zulip_sound_settings(
                {
                    key:
                        False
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
                "DND enabled: GNOME banners off, Zulip sounds off."
            )

            return {
                "changed":
                    True,

                "already_active":
                    False,
            }

        except Exception:
            log_error(
                "DND activation failed; attempting rollback."
            )

            try:
                set_zulip_sound_settings(
                    zulip_settings
                )

            except Exception as exc:
                log_error(
                    f"Zulip rollback failed: {exc}"
                )

            try:
                set_gnome_show_banners(
                    gnome_show_banners
                )

            except Exception as exc:
                log_error(
                    f"GNOME rollback failed: {exc}"
                )

            clear_persistent_state()

            raise


def disable_dnd():
    with state_lock:
        saved = (
            load_persistent_state()
        )

        if not saved:
            return {
                "changed":
                    False,

                "backup_found":
                    False,
            }

        errors = []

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
                    f"Zulip restore failed: {exc}"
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
                    f"GNOME restore failed: {exc}"
                )

        if errors:
            raise RuntimeError(
                "; ".join(
                    errors
                )
            )

        clear_persistent_state()

        log(
            "DND disabled: original GNOME and Zulip settings restored."
        )

        return {
            "changed":
                True,

            "backup_found":
                True,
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

        result["gnome"] = {
            "available":
                True,

            "show_banners":
                show_banners,

            "dnd":
                not show_banners,
        }

    except Exception as exc:
        result["gnome"] = {
            "available":
                False,

            "show_banners":
                None,

            "dnd":
                None,

            "error":
                str(exc),
        }

    return result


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

        if (
            previous ==
                new_state
        ):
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
        f"Phone state: {previous} -> {new_state}"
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

    event = str(
        body.get(
            "event",
            "",
        )
    ).strip().lower()

    is_cancel = parse_bool(
        body.get(
            "isCancel",
            False,
        )
    )

    if (
        event ==
            "ringing"
    ):
        set_phone_state(
            "idle"
            if is_cancel
            else
            "ringing"
        )

    elif (
        event ==
            "talking"
    ):
        set_phone_state(
            "idle"
            if is_cancel
            else
            "talking"
        )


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
        assert (
            process.stdout
            is not None
        )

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

                if (
                    json_start <
                        0
                ):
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
                text = "\n".join(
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
                        text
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


def get_health():
    with state_lock:
        phone = dict(
            phone_state
        )

    zuliprc = (
        find_zuliprc()
    )

    idle = {
        "available":
            True
    }

    try:
        idle[
            "idle_ms"
        ] = get_idle_ms()

    except Exception as exc:
        idle = {
            "available":
                False,

            "error":
                str(exc),
        }

    return {
        "ok":
            True,

        "service":
            "zulip-status-manager-helper",

        "version":
            "3.13.0",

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


class Handler(
    BaseHTTPRequestHandler
):
    server_version = (
        "ZulipStatusManagerHelper/3.13.0"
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
            if (
                self.path ==
                    "/health"
            ):
                self.send_json(
                    200,
                    get_health(),
                )

                return

            if (
                self.path ==
                    "/dnd/status"
            ):
                self.send_json(
                    200,
                    {
                        "ok":
                            True,

                        **get_dnd_status(),
                    },
                )

                return

            if (
                self.path ==
                    "/phone/status"
            ):
                with state_lock:
                    current = dict(
                        phone_state
                    )

                self.send_json(
                    200,
                    {
                        "ok":
                            True,

                        **current,
                    },
                )

                return

            if (
                self.path ==
                    "/idle/status"
            ):
                self.send_json(
                    200,
                    {
                        "ok":
                            True,

                        "idle_ms":
                            get_idle_ms(),
                    },
                )

                return

            self.send_json(
                404,
                {
                    "ok":
                        False,

                    "error":
                        "Not found",
                },
            )

        except Exception as exc:
            self.send_json(
                500,
                {
                    "ok":
                        False,

                    "error":
                        str(exc),
                },
            )

    def do_POST(self):
        try:
            if (
                self.path ==
                    "/dnd/on"
            ):
                self.send_json(
                    200,
                    {
                        "ok":
                            True,

                        **enable_dnd(),

                        **get_dnd_status(),
                    },
                )

                return

            if (
                self.path ==
                    "/dnd/off"
            ):
                self.send_json(
                    200,
                    {
                        "ok":
                            True,

                        **disable_dnd(),

                        **get_dnd_status(),
                    },
                )

                return

            self.send_json(
                404,
                {
                    "ok":
                        False,

                    "error":
                        "Not found",
                },
            )

        except Exception as exc:
            log_error(
                f"{self.path} failed: {exc}"
            )

            self.send_json(
                500,
                {
                    "ok":
                        False,

                    "error":
                        str(exc),
                },
            )

    def log_message(
        self,
        fmt,
        *args,
    ):
        if (
            self.path in {
                "/phone/status",
                "/idle/status",
            }
            and
            args
            and
            str(
                args[1]
            ) == "200"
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


def main():
    threading.Thread(
        target=
            gsconnect_monitor,

        name=
            "gsconnect-monitor",

        daemon=
            True,
    ).start()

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
