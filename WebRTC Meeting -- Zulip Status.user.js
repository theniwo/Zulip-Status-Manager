// ==UserScript==
// @name         WebRTC Meeting -> Zulip Status
// @namespace    webrtc-zulip-status
// @version      3.7.1
// @description  Automatically manages Zulip status based on active WebRTC meetings and custom status presets.
//
// @match        *://*/*
// @run-at       document-start
// @noframes
//
// @grant        unsafeWindow
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
//
// @connect      *
// ==/UserScript==

(function () {
    'use strict';

    // ============================================================
    // GENERAL SETTINGS
    // ============================================================

    const SCRIPT_PREFIX = '[WebRTC -> Zulip]';

    const DEFAULT_MEETING_STATUS_TEXT = 'In einem Meeting';
    const DEFAULT_MEETING_STATUS_EMOJI = 'calendar';

    const POLL_INTERVAL_MS = 2000;
    const REQUIRED_ACTIVE_POLLS = 2;

    const MEETING_END_GRACE_MS = 8000;
    const WATCHDOG_INTERVAL_MS = 2000;


    // ============================================================
    // CUSTOM STATUSES
    // ============================================================

    const CUSTOM_STATUSES = [
        {
            text: 'Ich drehe gerade durch',
            emojiName: 'donkey',
            label: '🫏 Ich drehe gerade durch'
        },
        {
            text: 'DND',
            emojiName: 'no_phones',
            label: '📵 DND'
        },
        {
            text: 'Fokusiert',
            emojiName: 'brain',
            label: '🧠 Fokusiert'
        },
        {
            text: 'Telefon',
            emojiName: 'home_phone',
            label: '📞 Telefon'
        },
        {
            text: 'AFK',
            emojiName: 'walking',
            label: '🚶 AFK'
        },
        {
            text: 'Mittagspause',
            emojiName: 'fork_and_knife_with_plate',
            label: '🍽️ Mittagspause'
        },
        {
            text: 'Feierabend',
            emojiName: 'no_entry',
            label: '🚫 Feierabend'
        }
    ];


    // ============================================================
    // STORAGE KEYS
    // ============================================================

    const STORAGE = {
        ZULIP_URL: 'zulip_url',
        ZULIP_EMAIL: 'zulip_email',
        ZULIP_API_KEY: 'zulip_api_key',

        MEETING_HOSTS: 'meeting_hosts',
        MEETING_STATUS_TEXT: 'meeting_status_text',
        MEETING_STATUS_EMOJI: 'meeting_status_emoji',

        PREVIOUS_STATUS: 'previous_zulip_status',
        MEETING_STATUS_ACTIVE: 'meeting_status_active',

        CUSTOM_PREVIOUS_STATUS: 'custom_previous_zulip_status',
        CUSTOM_STATUS_ACTIVE: 'custom_status_active'
    };


    // ============================================================
    // LOGGING
    // ============================================================

    function log(...args) {
        console.log(SCRIPT_PREFIX, ...args);
    }

    function warn(...args) {
        console.warn(SCRIPT_PREFIX, ...args);
    }

    function error(...args) {
        console.error(SCRIPT_PREFIX, ...args);
    }


    // ============================================================
    // NORMALIZATION
    // ============================================================

    function normalizeZulipUrl(input) {
        let value = String(input || '').trim();

        if (!value) {
            return '';
        }

        if (!/^https?:\/\//i.test(value)) {
            value = 'https://' + value;
        }

        return value.replace(/\/+$/, '');
    }


    function normalizeHost(input) {
        let value = String(input || '').trim();

        if (!value) {
            return '';
        }

        try {
            if (/^https?:\/\//i.test(value)) {
                value = new URL(value).hostname;
            }
        } catch (e) {
            // fallback below
        }

        value = value
            .replace(/^https?:\/\//i, '')
            .split('/')[0]
            .split(':')[0]
            .trim()
            .toLowerCase();

        return value;
    }


    function parseMeetingHosts(input) {
        const hosts = String(input || '')
            .split(/[\n,;]+/)
            .map(normalizeHost)
            .filter(Boolean);

        return [...new Set(hosts)];
    }


    // ============================================================
    // CONFIG ACCESS
    // ============================================================

    function getZulipConfig() {
        return {
            url: normalizeZulipUrl(
                GM_getValue(STORAGE.ZULIP_URL, '')
            ),

            email: String(
                GM_getValue(STORAGE.ZULIP_EMAIL, '')
            ).trim(),

            apiKey: String(
                GM_getValue(STORAGE.ZULIP_API_KEY, '')
            ).trim()
        };
    }


    function getMeetingHosts() {
        const stored = GM_getValue(
            STORAGE.MEETING_HOSTS,
            []
        );

        if (Array.isArray(stored)) {
            return [...new Set(
                stored
                    .map(normalizeHost)
                    .filter(Boolean)
            )];
        }

        if (typeof stored === 'string') {
            const migrated =
                parseMeetingHosts(stored);

            GM_setValue(
                STORAGE.MEETING_HOSTS,
                migrated
            );

            log(
                'Meeting-Hosts von String zu Array migriert:',
                migrated
            );

            return migrated;
        }

        return [];
    }


    function getMeetingStatusText() {
        return String(
            GM_getValue(
                STORAGE.MEETING_STATUS_TEXT,
                DEFAULT_MEETING_STATUS_TEXT
            )
        ).trim();
    }


    function getMeetingStatusEmoji() {
        return String(
            GM_getValue(
                STORAGE.MEETING_STATUS_EMOJI,
                DEFAULT_MEETING_STATUS_EMOJI
            )
        ).trim();
    }


    // ============================================================
    // GENERIC ZULIP REQUEST
    // ============================================================

    function zulipRequest({
        method,
        path,
        data = null
    }) {
        return new Promise((resolve, reject) => {
            const config =
                getZulipConfig();

            if (
                !config.url ||
                !config.email ||
                !config.apiKey
            ) {
                reject(
                    new Error(
                        'Zulip-Konfiguration unvollständig.'
                    )
                );

                return;
            }

            const endpoint =
                `${config.url}${path}`;

            const auth =
                btoa(
                    `${config.email}:${config.apiKey}`
                );

            log(
                `${method} ${endpoint}`
            );

            GM_xmlhttpRequest({
                method,
                url: endpoint,

                headers: {
                    'Authorization':
                        `Basic ${auth}`,

                    'Content-Type':
                        'application/x-www-form-urlencoded'
                },

                data,

                timeout: 10000,

                onload(response) {
                    if (
                        response.status >= 200 &&
                        response.status < 300
                    ) {
                        let json = null;

                        try {
                            json =
                                JSON.parse(
                                    response.responseText
                                );
                        } catch (e) {
                            // response may not contain JSON
                        }

                        resolve({
                            status:
                                response.status,

                            json,

                            raw:
                                response.responseText
                        });

                        return;
                    }

                    reject(
                        new Error(
                            `HTTP ${response.status}: ${response.responseText}`
                        )
                    );
                },

                onerror(response) {
                    reject(
                        new Error(
                            'Zulip Request fehlgeschlagen: ' +
                            JSON.stringify(response)
                        )
                    );
                },

                ontimeout() {
                    reject(
                        new Error(
                            'Zulip Request Timeout'
                        )
                    );
                }
            });
        });
    }


    // ============================================================
    // OWN USER ID
    // ============================================================

    let cachedOwnUserId =
        null;


    async function getOwnUserId() {
        if (cachedOwnUserId !== null) {
            return cachedOwnUserId;
        }

        const result =
            await zulipRequest({
                method: 'GET',
                path: '/api/v1/users/me'
            });

        if (
            !result.json ||
            typeof result.json.user_id !== 'number'
        ) {
            throw new Error(
                'Zulip user_id konnte nicht ermittelt werden.'
            );
        }

        cachedOwnUserId =
            result.json.user_id;

        return cachedOwnUserId;
    }


    // ============================================================
    // CURRENT ZULIP STATUS
    // ============================================================

    async function getCurrentZulipStatus() {
        const userId =
            await getOwnUserId();

        const result =
            await zulipRequest({
                method: 'GET',

                path:
                    `/api/v1/users/${userId}/status`
            });

        const status =
            result.json?.status || {};

        return {
            status_text:
                status.status_text || '',

            emoji_name:
                status.emoji_name || '',

            emoji_code:
                status.emoji_code || '',

            reaction_type:
                status.reaction_type || ''
        };
    }


    // ============================================================
    // SET STATUS
    // ============================================================

    async function updateZulipStatus(
        statusText,
        emojiName = '',
        emojiCode = '',
        reactionType = ''
    ) {
        const parameters =
            new URLSearchParams();

        parameters.set(
            'status_text',
            statusText
        );

        if (emojiName) {
            parameters.set(
                'emoji_name',
                emojiName
            );
        }

        if (emojiCode) {
            parameters.set(
                'emoji_code',
                emojiCode
            );
        }

        if (reactionType) {
            parameters.set(
                'reaction_type',
                reactionType
            );
        }

        log(
            'Setze Zulip-Status:',
            statusText || '(leer)',
            emojiName || ''
        );

        await zulipRequest({
            method: 'POST',

            path:
                '/api/v1/users/me/status',

            data:
                parameters.toString()
        });

        log(
            'Zulip-Status erfolgreich aktualisiert.'
        );
    }


    // ============================================================
    // CLEAR STATUS COMPLETELY
    // ============================================================

    async function clearZulipStatus() {
        const parameters =
            new URLSearchParams();

        parameters.set(
            'status_text',
            ''
        );

        parameters.set(
            'emoji_name',
            ''
        );

        parameters.set(
            'emoji_code',
            ''
        );

        parameters.set(
            'reaction_type',
            ''
        );

        log(
            'Lösche Zulip-Status vollständig.'
        );

        await zulipRequest({
            method: 'POST',

            path:
                '/api/v1/users/me/status',

            data:
                parameters.toString()
        });

        log(
            'Zulip-Status vollständig gelöscht.'
        );
    }


    // ============================================================
    // CUSTOM STATUS BACKUP
    // ============================================================

    async function backupCurrentCustomStatus() {
        const meetingIsActive =
            GM_getValue(
                STORAGE.MEETING_STATUS_ACTIVE,
                false
            );

        /*
         * During an active meeting, a temporary custom status
         * always restores back to the meeting status.
         */
        if (meetingIsActive) {
            const meetingStatus = {
                status_text:
                    getMeetingStatusText(),

                emoji_name:
                    getMeetingStatusEmoji(),

                emoji_code:
                    '',

                reaction_type:
                    ''
            };

            GM_setValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                meetingStatus
            );

            log(
                'Meeting-Status als Restore-Ziel für Custom Status gespeichert.'
            );

            return;
        }


        const existing =
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            );


        /*
         * Outside a meeting, preserve the original status across
         * multiple custom status changes.
         */
        if (existing !== null) {
            return;
        }


        const current =
            await getCurrentZulipStatus();


        GM_setValue(
            STORAGE.CUSTOM_PREVIOUS_STATUS,
            current
        );


        log(
            'Status vor Custom Status gesichert:',
            current.status_text || '(leer)'
        );
    }


    // ============================================================
    // SET CUSTOM STATUS
    // ============================================================

    async function setCustomStatus(status) {
        try {
            await backupCurrentCustomStatus();


            await updateZulipStatus(
                status.text,
                status.emojiName
            );


            GM_setValue(
                STORAGE.CUSTOM_STATUS_ACTIVE,
                true
            );


            log(
                'Custom Status gesetzt:',
                status.label
            );

        } catch (err) {
            error(
                'Custom Status konnte nicht gesetzt werden:',
                err
            );

            alert(
                'Custom Status konnte nicht gesetzt werden:\n\n' +
                err.message
            );
        }
    }


    // ============================================================
    // CLEAR CUSTOM STATUS
    // ============================================================

    async function clearCustomStatus() {
        try {
            await clearZulipStatus();


            GM_deleteValue(
                STORAGE.CUSTOM_STATUS_ACTIVE
            );


            GM_deleteValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS
            );


            log(
                'Custom Status gelöscht.'
            );

        } catch (err) {
            error(
                'Status konnte nicht gelöscht werden:',
                err
            );

            alert(
                'Status konnte nicht gelöscht werden:\n\n' +
                err.message
            );
        }
    }


    // ============================================================
    // RESTORE CUSTOM STATUS
    // ============================================================

    async function restorePreviousCustomStatus() {
        const previous =
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            );

        if (previous === null) {
            log(
                'Kein vorheriger Custom-Status gespeichert.'
            );

            return false;
        }


        log(
            'Stelle Status vor Custom Status wieder her:',
            previous.status_text || '(leer)'
        );


        if (
            !previous.status_text &&
            !previous.emoji_name &&
            !previous.emoji_code &&
            !previous.reaction_type
        ) {
            await clearZulipStatus();

        } else {
            await updateZulipStatus(
                previous.status_text || '',
                previous.emoji_name || '',
                previous.emoji_code || '',
                previous.reaction_type || ''
            );
        }


        GM_deleteValue(
            STORAGE.CUSTOM_PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.CUSTOM_STATUS_ACTIVE
        );


        log(
            'Status vor Custom Status wiederhergestellt.'
        );

        return true;
    }


    // ============================================================
    // MEETING STATUS COMPARISON
    // ============================================================

    function isOurMeetingStatus(status) {
        if (!status) {
            return false;
        }

        return (
            String(
                status.status_text || ''
            ) ===
            getMeetingStatusText()
            &&
            String(
                status.emoji_name || ''
            ) ===
            getMeetingStatusEmoji()
        );
    }


    // ============================================================
    // MEETING BACKUP STATUS
    // ============================================================

    async function backupCurrentStatus() {
        const alreadyStored =
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            );

        if (alreadyStored !== null) {
            log(
                'Vorheriger Zulip-Status ist bereits gesichert.'
            );

            return;
        }

        const current =
            await getCurrentZulipStatus();

        GM_setValue(
            STORAGE.PREVIOUS_STATUS,
            current
        );

        log(
            'Vorherigen Meeting-Status gesichert:',
            current.status_text || '(leer)'
        );
    }


    // ============================================================
    // RESTORE MEETING STATUS
    // ============================================================

    async function restorePreviousStatus({
        force = false
    } = {}) {
        const previous =
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            );

        if (previous === null) {
            log(
                'Kein vorheriger Meeting-Status gespeichert.'
            );

            GM_deleteValue(
                STORAGE.MEETING_STATUS_ACTIVE
            );

            return false;
        }


        if (!force) {
            const current =
                await getCurrentZulipStatus();

            if (!isOurMeetingStatus(current)) {
                log(
                    'Status wurde während des Meetings manuell geändert.'
                );

                log(
                    'Vorheriger Meeting-Status wird nicht überschrieben.'
                );

                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );

                return false;
            }
        }


        log(
            'Stelle vorherigen Meeting-Status wieder her:',
            previous.status_text || '(leer)'
        );


        if (
            !previous.status_text &&
            !previous.emoji_name &&
            !previous.emoji_code &&
            !previous.reaction_type
        ) {
            await clearZulipStatus();

        } else {
            await updateZulipStatus(
                previous.status_text || '',
                previous.emoji_name || '',
                previous.emoji_code || '',
                previous.reaction_type || ''
            );
        }


        GM_deleteValue(
            STORAGE.PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.MEETING_STATUS_ACTIVE
        );


        log(
            'Vorheriger Meeting-Status wiederhergestellt.'
        );

        return true;
    }


    // ============================================================
    // CONFIGURE ZULIP
    // ============================================================

    function configureZulip() {
        const current =
            getZulipConfig();

        const urlInput =
            prompt(
                'Zulip URL\n\n' +
                'Beispiel:\n' +
                'https://chat.example.org\n\n' +
                'https:// wird automatisch ergänzt.',
                current.url
            );

        if (urlInput === null) {
            return;
        }


        const emailInput =
            prompt(
                'Zulip E-Mail-Adresse',
                current.email
            );

        if (emailInput === null) {
            return;
        }


        const apiKeyInput =
            prompt(
                'Zulip API-Key\n\n' +
                'Der Key wird lokal im Tampermonkey-Speicher gespeichert.',
                ''
            );

        if (apiKeyInput === null) {
            return;
        }


        const url =
            normalizeZulipUrl(urlInput);

        const email =
            String(emailInput).trim();

        const apiKey =
            String(apiKeyInput).trim();


        if (!url || !email || !apiKey) {
            alert(
                'URL, E-Mail-Adresse und API-Key müssen ausgefüllt sein.'
            );

            return;
        }


        GM_setValue(
            STORAGE.ZULIP_URL,
            url
        );

        GM_setValue(
            STORAGE.ZULIP_EMAIL,
            email
        );

        GM_setValue(
            STORAGE.ZULIP_API_KEY,
            apiKey
        );


        cachedOwnUserId =
            null;


        log(
            'Zulip-Konfiguration gespeichert.'
        );
    }


    // ============================================================
    // CONFIGURE HOSTS
    // ============================================================

    function configureMeetingHosts() {
        const currentHosts =
            getMeetingHosts();

        const input =
            prompt(
                'Meeting-Domains / Hosts\n\n' +
                'Eine Domain pro Zeile oder durch Komma getrennt.',
                currentHosts.join('\n')
            );

        if (input === null) {
            return;
        }


        const hosts =
            parseMeetingHosts(input);


        if (hosts.length === 0) {
            alert(
                'Keine gültige Meeting-Domain angegeben.'
            );

            return;
        }


        GM_setValue(
            STORAGE.MEETING_HOSTS,
            hosts
        );


        log(
            'Meeting-Hosts gespeichert:',
            hosts
        );
    }


    // ============================================================
    // CONFIGURE MEETING STATUS
    // ============================================================

    function configureMeetingStatus() {
        const textInput =
            prompt(
                'Zulip-Status während eines Meetings',
                getMeetingStatusText()
            );

        if (textInput === null) {
            return;
        }


        const emojiInput =
            prompt(
                'Zulip Emoji-Name\n\n' +
                'Beispiele:\n' +
                'calendar\n' +
                'movie_camera\n' +
                'phone',
                getMeetingStatusEmoji()
            );

        if (emojiInput === null) {
            return;
        }


        const text =
            String(textInput).trim();

        const emoji =
            String(emojiInput).trim();


        if (!text) {
            alert(
                'Der Meeting-Status darf nicht leer sein.'
            );

            return;
        }


        GM_setValue(
            STORAGE.MEETING_STATUS_TEXT,
            text
        );

        GM_setValue(
            STORAGE.MEETING_STATUS_EMOJI,
            emoji
        );


        log(
            'Meeting-Status gespeichert:',
            text,
            emoji
        );
    }


    // ============================================================
    // CONFIG DISPLAY
    // ============================================================

    function showConfiguration() {
        const config =
            getZulipConfig();

        const hosts =
            getMeetingHosts();

        const meetingPrevious =
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            );

        const customPrevious =
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            );

        const meetingIsActive =
            GM_getValue(
                STORAGE.MEETING_STATUS_ACTIVE,
                false
            );


        alert(
            'WebRTC -> Zulip Konfiguration\n\n' +

            'Zulip URL:\n' +
            (config.url || '(nicht gesetzt)') +

            '\n\nE-Mail:\n' +
            (config.email || '(nicht gesetzt)') +

            '\n\nAPI-Key:\n' +
            (
                config.apiKey
                    ? '******** [vorhanden]'
                    : '(nicht gesetzt)'
            ) +

            '\n\nMeeting-Hosts:\n' +
            (
                hosts.length
                    ? hosts.join('\n')
                    : '(keine)'
            ) +

            '\n\nMeeting-Status:\n' +
            getMeetingStatusText() +

            '\n\nMeeting-Emoji:\n' +
            getMeetingStatusEmoji() +

            '\n\nMeeting aktiv:\n' +
            (
                meetingIsActive
                    ? 'JA'
                    : 'NEIN'
            ) +

            '\n\nMeeting-Backup:\n' +
            (
                meetingPrevious !== null
                    ? 'vorhanden'
                    : 'keines'
            ) +

            '\n\nCustom-Status-Backup:\n' +
            (
                customPrevious !== null
                    ? 'vorhanden'
                    : 'keines'
            )
        );
    }


    // ============================================================
    // TEST
    // ============================================================

    async function testZulipStatus() {
        try {
            await updateZulipStatus(
                getMeetingStatusText(),
                getMeetingStatusEmoji()
            );

            log(
                'Zulip-Test erfolgreich.'
            );

        } catch (err) {
            error(
                'Zulip-Test fehlgeschlagen:',
                err
            );

            alert(
                'Zulip-Test fehlgeschlagen:\n\n' +
                err.message
            );
        }
    }


    // ============================================================
    // MANUAL RESTORE
    // ============================================================

    async function manualRestore() {
        try {
            const meetingIsActive =
                GM_getValue(
                    STORAGE.MEETING_STATUS_ACTIVE,
                    false
                );


            /*
             * Highest priority:
             * while the meeting is active, restore always means
             * return to the meeting status.
             */
            if (meetingIsActive) {
                await updateZulipStatus(
                    getMeetingStatusText(),
                    getMeetingStatusEmoji()
                );


                GM_deleteValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_STATUS_ACTIVE
                );


                log(
                    'Meeting ist weiterhin aktiv -> Meeting-Status wiederhergestellt.'
                );

                return;
            }


            /*
             * Outside a meeting, restore a temporary custom status
             * first.
             */
            const customBackup =
                GM_getValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS,
                    null
                );


            if (customBackup !== null) {
                await restorePreviousCustomStatus();

                return;
            }


            /*
             * Finally recover an orphaned meeting backup.
             */
            const meetingBackup =
                GM_getValue(
                    STORAGE.PREVIOUS_STATUS,
                    null
                );


            if (meetingBackup !== null) {
                await restorePreviousStatus({
                    force: true
                });

                return;
            }


            log(
                'Kein gespeicherter Status zum Wiederherstellen vorhanden.'
            );

        } catch (err) {
            error(
                'Restore fehlgeschlagen:',
                err
            );

            alert(
                'Restore fehlgeschlagen:\n\n' +
                err.message
            );
        }
    }


    // ============================================================
    // RESET
    // ============================================================

    function resetConfiguration() {
        if (
            !confirm(
                'Gesamte lokale Konfiguration löschen?'
            )
        ) {
            return;
        }


        Object.values(STORAGE)
            .forEach(key => {
                GM_deleteValue(key);
            });


        cachedOwnUserId =
            null;


        log(
            'Konfiguration gelöscht.'
        );
    }


    // ============================================================
    // MENU
    // ============================================================

    for (const status of CUSTOM_STATUSES) {
        GM_registerMenuCommand(
            status.label,
            () => setCustomStatus(status)
        );
    }


    GM_registerMenuCommand(
        '🧹 Status löschen',
        clearCustomStatus
    );


    GM_registerMenuCommand(
        '↩ Vorherigen Status wiederherstellen',
        manualRestore
    );


    GM_registerMenuCommand(
        '⚙ Zulip konfigurieren',
        configureZulip
    );


    GM_registerMenuCommand(
        '🌐 Meeting-Domains konfigurieren',
        configureMeetingHosts
    );


    GM_registerMenuCommand(
        '📝 Meeting-Status konfigurieren',
        configureMeetingStatus
    );


    GM_registerMenuCommand(
        '🔎 Konfiguration anzeigen',
        showConfiguration
    );


    GM_registerMenuCommand(
        '🧪 Zulip-Verbindung testen',
        testZulipStatus
    );


    GM_registerMenuCommand(
        '🗑 Konfiguration löschen',
        resetConfiguration
    );


    // ============================================================
    // PAGE MATCHING
    // ============================================================

    function hostMatches(
        currentHost,
        configuredHost
    ) {
        currentHost =
            currentHost.toLowerCase();

        configuredHost =
            configuredHost.toLowerCase();


        return (
            currentHost === configuredHost ||
            currentHost.endsWith(
                '.' + configuredHost
            )
        );
    }


    function currentPageIsMeetingHost() {
        return getMeetingHosts()
            .some(
                host =>
                    hostMatches(
                        location.hostname,
                        host
                    )
            );
    }


    // ============================================================
    // ONLY WEBRTC MONITORING STOPS HERE
    // MENU ABOVE REMAINS AVAILABLE EVERYWHERE
    // ============================================================

    if (!currentPageIsMeetingHost()) {
        log(
            'Kein Meeting-Host - WebRTC-Erkennung deaktiviert:',
            location.hostname
        );

        return;
    }


    log(
        'Meeting-Host erkannt:',
        location.hostname
    );


    // ============================================================
    // WEBRTC STATE
    // ============================================================

    const win =
        unsafeWindow;


    const OriginalRTCPeerConnection =
        win.RTCPeerConnection ||
        win.webkitRTCPeerConnection;


    if (!OriginalRTCPeerConnection) {
        warn(
            'RTCPeerConnection nicht verfügbar.'
        );

        return;
    }


    const peerConnections =
        new Map();


    let nextPeerId =
        1;


    let meetingActive =
        false;


    let meetingTransitionRunning =
        false;


    let activePollCounter =
        0;


    let lastMediaActivityAt =
        0;


    // ============================================================
    // MEETING START
    // ============================================================

    async function meetingStarted() {
        if (
            meetingActive ||
            meetingTransitionRunning
        ) {
            return;
        }


        meetingTransitionRunning =
            true;


        log(
            '=============================='
        );

        log(
            'MEETING ERKANNT'
        );

        log(
            '=============================='
        );


        try {
            await backupCurrentStatus();


            await updateZulipStatus(
                getMeetingStatusText(),
                getMeetingStatusEmoji()
            );


            meetingActive =
                true;


            GM_setValue(
                STORAGE.MEETING_STATUS_ACTIVE,
                true
            );


            log(
                'Meeting-Status gesetzt.'
            );

        } catch (err) {
            error(
                'Meeting-Status konnte nicht gesetzt werden:',
                err
            );

            alert(
                'Meeting-Status konnte nicht gesetzt werden:\n\n' +
                err.message
            );

        } finally {
            meetingTransitionRunning =
                false;
        }
    }


    // ============================================================
    // MEETING END
    // ============================================================

    async function meetingEnded(reason) {
        if (
            !meetingActive ||
            meetingTransitionRunning
        ) {
            return;
        }


        meetingTransitionRunning =
            true;


        meetingActive =
            false;


        activePollCounter =
            0;


        log(
            '=============================='
        );

        log(
            'MEETING BEENDET'
        );

        log(
            'Grund:',
            reason
        );

        log(
            '=============================='
        );


        try {
            const customIsActive =
                GM_getValue(
                    STORAGE.CUSTOM_STATUS_ACTIVE,
                    false
                );


            /*
             * Custom status currently sits on top of the meeting.
             *
             * Keep the custom status, but change its restore target
             * from Meeting -> pre-meeting status.
             */
            if (customIsActive) {
                const preMeetingStatus =
                    GM_getValue(
                        STORAGE.PREVIOUS_STATUS,
                        null
                    );


                if (preMeetingStatus !== null) {
                    GM_setValue(
                        STORAGE.CUSTOM_PREVIOUS_STATUS,
                        preMeetingStatus
                    );
                }


                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );


                log(
                    'Custom Status bleibt aktiv; Restore-Ziel auf Status vor Meeting umgestellt.'
                );

                return;
            }


            /*
             * Normal case:
             * no custom status on top -> restore pre-meeting status.
             */
            await restorePreviousStatus();


        } catch (err) {
            error(
                'Vorheriger Status konnte nicht wiederhergestellt werden:',
                err
            );

            alert(
                'Vorheriger Status konnte nicht wiederhergestellt werden:\n\n' +
                err.message
            );

        } finally {
            meetingTransitionRunning =
                false;
        }
    }


    // ============================================================
    // WEBRTC STATS
    // ============================================================

    async function inspectStats(info) {
        const pc =
            info.pc;


        if (
            pc.connectionState === 'closed' ||
            pc.signalingState === 'closed'
        ) {
            return;
        }


        let stats;


        try {
            stats =
                await pc.getStats();

        } catch (err) {
            warn(
                `Peer #${info.id}: getStats() fehlgeschlagen`,
                err
            );

            return;
        }


        let trafficDetected =
            false;


        const currentStats =
            new Map();


        stats.forEach(report => {
            if (
                report.type !== 'inbound-rtp' &&
                report.type !== 'outbound-rtp'
            ) {
                return;
            }


            if (report.isRemote) {
                return;
            }


            const kind =
                report.kind ||
                report.mediaType ||
                'unknown';


            const key =
                `${report.type}:${kind}:${report.ssrc || report.id}`;


            const currentBytes =
                report.type === 'inbound-rtp'
                    ? report.bytesReceived
                    : report.bytesSent;


            if (
                typeof currentBytes !== 'number'
            ) {
                return;
            }


            currentStats.set(
                key,
                currentBytes
            );


            const previousBytes =
                info.lastStats.get(key);


            if (
                typeof previousBytes === 'number' &&
                currentBytes > previousBytes
            ) {
                trafficDetected =
                    true;


                lastMediaActivityAt =
                    Date.now();
            }
        });


        info.lastStats =
            currentStats;


        if (
            trafficDetected !==
            info.mediaActive
        ) {
            info.mediaActive =
                trafficDetected;


            log(
                `Peer #${info.id}:`,
                trafficDetected
                    ? 'MEDIA AKTIV'
                    : 'kein neuer RTP-Traffic'
            );
        }


        if (trafficDetected) {
            activePollCounter++;


            if (
                activePollCounter >=
                REQUIRED_ACTIVE_POLLS
            ) {
                meetingStarted();
            }

        } else {
            activePollCounter =
                0;
        }
    }


    // ============================================================
    // GLOBAL RTP WATCHDOG
    // ============================================================

    setInterval(
        () => {
            if (!meetingActive) {
                return;
            }


            if (!lastMediaActivityAt) {
                return;
            }


            const inactiveFor =
                Date.now() -
                lastMediaActivityAt;


            if (
                inactiveFor >=
                POLL_INTERVAL_MS
            ) {
                log(
                    'RTP inaktiv seit:',
                    `${Math.round(inactiveFor / 1000)}s`
                );
            }


            if (
                inactiveFor >=
                MEETING_END_GRACE_MS
            ) {
                meetingEnded(
                    `seit ${Math.round(inactiveFor / 1000)} Sekunden kein RTP-Traffic`
                );
            }
        },

        WATCHDOG_INTERVAL_MS
    );


    // ============================================================
    // POLLING
    // ============================================================

    function startStatsPolling(info) {
        if (info.interval) {
            return;
        }


        inspectStats(info);


        info.interval =
            setInterval(
                () => inspectStats(info),
                POLL_INTERVAL_MS
            );
    }


    function stopStatsPolling(info) {
        if (info.interval) {
            clearInterval(
                info.interval
            );

            info.interval =
                null;
        }


        info.mediaActive =
            false;
    }


    // ============================================================
    // PEER REGISTRATION
    // ============================================================

    function createPeerInfo(pc) {
        const id =
            nextPeerId++;


        const info = {
            id,

            pc,

            lastStats:
                new Map(),

            mediaActive:
                false,

            interval:
                null
        };


        peerConnections.set(
            pc,
            info
        );


        log(
            `PeerConnection #${id} erstellt`
        );


        return info;
    }


    // ============================================================
    // PEER EVENTS
    // ============================================================

    function attachPeerListeners(info) {
        const pc =
            info.pc;


        pc.addEventListener(
            'connectionstatechange',
            () => {
                log(
                    `Peer #${info.id}: connectionState =`,
                    pc.connectionState
                );


                if (
                    pc.connectionState ===
                    'connected'
                ) {
                    startStatsPolling(
                        info
                    );
                }


                if (
                    pc.connectionState ===
                        'disconnected' ||

                    pc.connectionState ===
                        'failed' ||

                    pc.connectionState ===
                        'closed'
                ) {
                    stopStatsPolling(
                        info
                    );


                    log(
                        `Peer #${info.id} nicht mehr verbunden; Watchdog entscheidet über Meeting-Ende.`
                    );
                }
            }
        );


        pc.addEventListener(
            'iceconnectionstatechange',
            () => {
                log(
                    `Peer #${info.id}: ICE =`,
                    pc.iceConnectionState
                );
            }
        );


        pc.addEventListener(
            'signalingstatechange',
            () => {
                log(
                    `Peer #${info.id}: signaling =`,
                    pc.signalingState
                );
            }
        );
    }


    // ============================================================
    // RTCPeerConnection WRAPPER
    // ============================================================

    function WrappedRTCPeerConnection(
        ...args
    ) {
        const pc =
            new OriginalRTCPeerConnection(
                ...args
            );


        const info =
            createPeerInfo(pc);


        attachPeerListeners(
            info
        );


        return pc;
    }


    WrappedRTCPeerConnection.prototype =
        OriginalRTCPeerConnection.prototype;


    Object.setPrototypeOf(
        WrappedRTCPeerConnection,
        OriginalRTCPeerConnection
    );


    // ============================================================
    // ACTIVATE
    // ============================================================

    try {
        win.RTCPeerConnection =
            WrappedRTCPeerConnection;


        if (
            win.webkitRTCPeerConnection
        ) {
            win.webkitRTCPeerConnection =
                WrappedRTCPeerConnection;
        }


        log(
            'WebRTC-Überwachung aktiviert.'
        );

    } catch (err) {
        error(
            'RTCPeerConnection konnte nicht überschrieben werden:',
            err
        );

        alert(
            'WebRTC-Überwachung konnte nicht aktiviert werden:\n\n' +
            err.message
        );
    }

})();