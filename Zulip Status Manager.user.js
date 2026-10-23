// ==UserScript==
// @name         Zulip Status Manager
// @namespace    zulip-status-manager
// @version      3.10.1
// @description  Automatically manages Zulip status based on WebRTC audio meetings, phone calls and custom status presets, with optional DND coupling.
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

    const SCRIPT_PREFIX =
        '[Zulip Status Manager]';

    const DEFAULT_MEETING_STATUS_TEXT =
        'In einem Meeting';

    const DEFAULT_MEETING_STATUS_EMOJI =
        'calendar';

    const DND_HELPER_URL =
        'http://127.0.0.1:8765';

    const POLL_INTERVAL_MS =
        2000;

    const REQUIRED_ACTIVE_POLLS =
        2;

    const MEETING_END_GRACE_MS =
        8000;

    const WATCHDOG_INTERVAL_MS =
        2000;

    const PHONE_POLL_INTERVAL_MS =
        1000;

    const PHONE_LEADER_LEASE_MS =
        5000;


    // ============================================================
    // CUSTOM STATUSES
    // ============================================================

    const CUSTOM_STATUSES = [
        {
            id: 'incident',
            text: 'Ich drehe gerade durch',
            emojiName: 'donkey',
            label: '🫏 Ich drehe gerade durch'
        },
        {
            id: 'dnd',
            text: 'DND',
            emojiName: 'no_phones',
            label: '📵 DND'
        },
        {
            // Old ID retained for compatibility.
            id: 'hyperfocus',
            text: 'Fokussiert',
            emojiName: 'brain',
            label: '🧠 Fokussiert'
        },
        {
            id: 'phone',
            text: 'Telefon',
            emojiName: 'home_phone',
            label: '📞 Telefon'
        },
        {
            id: 'afk',
            text: 'AFK',
            emojiName: 'walking',
            label: '🚶 AFK'
        },
        {
            id: 'lunch',
            text: 'Mittagspause',
            emojiName: 'fork_and_knife_with_plate',
            label: '🍽️ Mittagspause'
        },
        {
            id: '4tw_free',
            text: '4TW-Frei',
            emojiName: 'palm_tree',
            label: '🌴 4TW-Frei'
        },
        {
            id: 'offwork',
            text: 'Feierabend',
            emojiName: 'no_entry',
            label: '🚫 Feierabend'
        }
    ];


    // ============================================================
    // STORAGE KEYS
    // ============================================================

    const STORAGE = {
        ZULIP_URL:
            'zulip_url',

        ZULIP_EMAIL:
            'zulip_email',

        ZULIP_API_KEY:
            'zulip_api_key',

        MEETING_HOSTS:
            'meeting_hosts',

        MEETING_STATUS_TEXT:
            'meeting_status_text',

        MEETING_STATUS_EMOJI:
            'meeting_status_emoji',

        PREVIOUS_STATUS:
            'previous_zulip_status',

        MEETING_STATUS_ACTIVE:
            'meeting_status_active',

        CUSTOM_PREVIOUS_STATUS:
            'custom_previous_zulip_status',

        CUSTOM_STATUS_ACTIVE:
            'custom_status_active',

        CUSTOM_STATUS_ID:
            'custom_status_id',

        PHONE_PREVIOUS_STATUS:
            'phone_previous_zulip_status',

        PHONE_STATUS_ACTIVE:
            'phone_status_active',

        PHONE_POLL_LEADER:
            'phone_poll_leader',

        DND_LINKED_STATUSES:
            'dnd_linked_statuses',

        DND_ENABLED_BY_SCRIPT:
            'dnd_enabled_by_script'
    };


    // ============================================================
    // LOGGING
    // ============================================================

    function log(...args) {
        console.log(
            SCRIPT_PREFIX,
            ...args
        );
    }


    function warn(...args) {
        console.warn(
            SCRIPT_PREFIX,
            ...args
        );
    }


    function error(...args) {
        console.error(
            SCRIPT_PREFIX,
            ...args
        );
    }


    // ============================================================
    // STATUS HELPERS
    // ============================================================

    function emptyStatus() {
        return {
            status_text: '',
            emoji_name: '',
            emoji_code: '',
            reaction_type: ''
        };
    }


    function statusFromPreset(status) {
        return {
            status_text:
                status.text,

            emoji_name:
                status.emojiName,

            emoji_code:
                '',

            reaction_type:
                ''
        };
    }


    function getCustomStatusById(id) {
        return (
            CUSTOM_STATUSES.find(
                status =>
                    status.id === id
            ) || null
        );
    }


    function getPhonePreset() {
        return getCustomStatusById(
            'phone'
        );
    }


    // ============================================================
    // NORMALIZATION
    // ============================================================

    function normalizeZulipUrl(input) {
        let value =
            String(input || '').trim();

        if (!value) {
            return '';
        }

        if (!/^https?:\/\//i.test(value)) {
            value =
                'https://' + value;
        }

        return value.replace(
            /\/+$/,
            ''
        );
    }


    function normalizeHost(input) {
        let value =
            String(input || '').trim();

        if (!value) {
            return '';
        }

        try {
            if (/^https?:\/\//i.test(value)) {
                value =
                    new URL(value).hostname;
            }
        } catch (e) {
            // fallback
        }

        return value
            .replace(
                /^https?:\/\//i,
                ''
            )
            .split('/')[0]
            .split(':')[0]
            .trim()
            .toLowerCase();
    }


    function parseMeetingHosts(input) {
        return [
            ...new Set(
                String(input || '')
                    .split(/[\n,;]+/)
                    .map(normalizeHost)
                    .filter(Boolean)
            )
        ];
    }


    // ============================================================
    // CONFIG
    // ============================================================

    function getZulipConfig() {
        return {
            url:
                normalizeZulipUrl(
                    GM_getValue(
                        STORAGE.ZULIP_URL,
                        ''
                    )
                ),

            email:
                String(
                    GM_getValue(
                        STORAGE.ZULIP_EMAIL,
                        ''
                    )
                ).trim(),

            apiKey:
                String(
                    GM_getValue(
                        STORAGE.ZULIP_API_KEY,
                        ''
                    )
                ).trim()
        };
    }


    function getMeetingHosts() {
        const stored =
            GM_getValue(
                STORAGE.MEETING_HOSTS,
                []
            );

        if (Array.isArray(stored)) {
            return [
                ...new Set(
                    stored
                        .map(normalizeHost)
                        .filter(Boolean)
                )
            ];
        }

        if (typeof stored === 'string') {
            const migrated =
                parseMeetingHosts(stored);

            GM_setValue(
                STORAGE.MEETING_HOSTS,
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


    function getMeetingStatusObject() {
        return {
            status_text:
                getMeetingStatusText(),

            emoji_name:
                getMeetingStatusEmoji(),

            emoji_code:
                '',

            reaction_type:
                ''
        };
    }


    // ============================================================
    // DND CONFIGURATION
    // ============================================================

    function getDndLinkedStatuses() {
        const stored =
            GM_getValue(
                STORAGE.DND_LINKED_STATUSES,
                []
            );

        if (!Array.isArray(stored)) {
            return [];
        }

        return stored.filter(
            id =>
                CUSTOM_STATUSES.some(
                    status =>
                        status.id === id
                )
        );
    }


    function isStatusLinkedToDnd(status) {
        if (!status) {
            return false;
        }

        return getDndLinkedStatuses()
            .includes(status.id);
    }


    // ============================================================
    // LOCAL HELPER
    // ============================================================

    function helperRequest(
        method,
        path
    ) {
        return new Promise(
            (resolve, reject) => {

                GM_xmlhttpRequest({
                    method,

                    url:
                        DND_HELPER_URL +
                        path,

                    timeout:
                        3000,

                    onload(response) {
                        if (
                            response.status >= 200 &&
                            response.status < 300
                        ) {
                            try {
                                resolve(
                                    JSON.parse(
                                        response.responseText
                                    )
                                );

                            } catch (e) {
                                resolve(null);
                            }

                            return;
                        }

                        reject(
                            new Error(
                                `Helper HTTP ${response.status}`
                            )
                        );
                    },

                    onerror() {
                        reject(
                            new Error(
                                'Lokaler Helper nicht erreichbar.'
                            )
                        );
                    },

                    ontimeout() {
                        reject(
                            new Error(
                                'Lokaler Helper Timeout.'
                            )
                        );
                    }
                });
            }
        );
    }


    // ============================================================
    // DND
    // ============================================================

    async function enableDnd() {
        await helperRequest(
            'POST',
            '/dnd/on'
        );

        GM_setValue(
            STORAGE.DND_ENABLED_BY_SCRIPT,
            true
        );

        log(
            'DND aktiviert.'
        );
    }


    async function disableDnd() {
        const enabled =
            GM_getValue(
                STORAGE.DND_ENABLED_BY_SCRIPT,
                false
            );

        if (!enabled) {
            return;
        }

        await helperRequest(
            'POST',
            '/dnd/off'
        );

        GM_deleteValue(
            STORAGE.DND_ENABLED_BY_SCRIPT
        );

        log(
            'DND deaktiviert.'
        );
    }


    async function applyDndForStatus(status) {
        if (
            status &&
            isStatusLinkedToDnd(status)
        ) {
            await enableDnd();

            return;
        }

        await disableDnd();
    }


    async function restoreUnderlyingDnd() {
        const customActive =
            GM_getValue(
                STORAGE.CUSTOM_STATUS_ACTIVE,
                false
            );

        if (customActive) {
            const id =
                GM_getValue(
                    STORAGE.CUSTOM_STATUS_ID,
                    ''
                );

            const status =
                getCustomStatusById(id);

            await applyDndForStatus(
                status
            );

            return;
        }

        await disableDnd();
    }


    // ============================================================
    // ZULIP API
    // ============================================================

    function zulipRequest({
        method,
        path,
        data = null
    }) {
        return new Promise(
            (resolve, reject) => {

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

                    timeout:
                        10000,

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
                                // no JSON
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
            }
        );
    }


    let cachedOwnUserId =
        null;


    async function getOwnUserId() {
        if (
            cachedOwnUserId !== null
        ) {
            return cachedOwnUserId;
        }

        const result =
            await zulipRequest({
                method: 'GET',
                path: '/api/v1/users/me'
            });

        if (
            !result.json ||
            typeof result.json.user_id !==
                'number'
        ) {
            throw new Error(
                'Zulip user_id konnte nicht ermittelt werden.'
            );
        }

        cachedOwnUserId =
            result.json.user_id;

        return cachedOwnUserId;
    }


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

        await zulipRequest({
            method: 'POST',

            path:
                '/api/v1/users/me/status',

            data:
                parameters.toString()
        });
    }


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

        await zulipRequest({
            method: 'POST',

            path:
                '/api/v1/users/me/status',

            data:
                parameters.toString()
        });
    }


    async function restoreStatusObject(status) {
        status =
            status || emptyStatus();

        if (
            !status.status_text &&
            !status.emoji_name &&
            !status.emoji_code &&
            !status.reaction_type
        ) {
            await clearZulipStatus();

            return;
        }

        await updateZulipStatus(
            status.status_text || '',
            status.emoji_name || '',
            status.emoji_code || '',
            status.reaction_type || ''
        );
    }


    // ============================================================
    // PHONE CALL LAYER
    // ============================================================

    async function phoneCallStarted() {
        if (
            GM_getValue(
                STORAGE.PHONE_STATUS_ACTIVE,
                false
            )
        ) {
            return;
        }

        const phoneStatus =
            getPhonePreset();

        if (!phoneStatus) {
            throw new Error(
                'Telefon-Status wurde nicht gefunden.'
            );
        }

        const current =
            await getCurrentZulipStatus();

        GM_setValue(
            STORAGE.PHONE_PREVIOUS_STATUS,
            current
        );

        await updateZulipStatus(
            phoneStatus.text,
            phoneStatus.emojiName
        );

        await applyDndForStatus(
            phoneStatus
        );

        GM_setValue(
            STORAGE.PHONE_STATUS_ACTIVE,
            true
        );

        log(
            'Telefonat erkannt -> Telefon-Status gesetzt.'
        );
    }


    async function phoneCallEnded() {
        if (
            !GM_getValue(
                STORAGE.PHONE_STATUS_ACTIVE,
                false
            )
        ) {
            return;
        }

        const previous =
            GM_getValue(
                STORAGE.PHONE_PREVIOUS_STATUS,
                null
            );

        if (previous !== null) {
            await restoreStatusObject(
                previous
            );
        }

        GM_deleteValue(
            STORAGE.PHONE_PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.PHONE_STATUS_ACTIVE
        );

        await restoreUnderlyingDnd();

        log(
            'Telefonat beendet -> vorheriger Status wiederhergestellt.'
        );
    }


    let phoneHelperErrorShown =
        false;

    const PHONE_TAB_ID =
        (
            globalThis.crypto &&
            typeof globalThis.crypto.randomUUID === 'function'
        )
            ? globalThis.crypto.randomUUID()
            : `${Date.now()}-${Math.random()}`;


    function claimPhonePollLeadership() {
        const now =
            Date.now();

        const currentLeader =
            GM_getValue(
                STORAGE.PHONE_POLL_LEADER,
                null
            );

        if (
            currentLeader &&
            currentLeader.id !== PHONE_TAB_ID &&
            Number(currentLeader.expiresAt || 0) > now
        ) {
            return false;
        }

        GM_setValue(
            STORAGE.PHONE_POLL_LEADER,
            {
                id:
                    PHONE_TAB_ID,

                expiresAt:
                    now + PHONE_LEADER_LEASE_MS
            }
        );

        /*
         * Re-read after writing. If multiple tabs try to become
         * leader at the same time, only the tab whose value
         * remains in shared Tampermonkey storage may continue.
         */
        const verifiedLeader =
            GM_getValue(
                STORAGE.PHONE_POLL_LEADER,
                null
            );

        return (
            verifiedLeader &&
            verifiedLeader.id === PHONE_TAB_ID
        );
    }


    function releasePhonePollLeadership() {
        const currentLeader =
            GM_getValue(
                STORAGE.PHONE_POLL_LEADER,
                null
            );

        if (
            currentLeader &&
            currentLeader.id === PHONE_TAB_ID
        ) {
            GM_deleteValue(
                STORAGE.PHONE_POLL_LEADER
            );
        }
    }


    async function pollPhoneState() {
        /*
         * The userscript runs on every normal browser tab.
         * Only one tab is allowed to poll the helper and mutate
         * the shared phone status backup at a time.
         */
        if (!claimPhonePollLeadership()) {
            return;
        }

        try {
            const result =
                await helperRequest(
                    'GET',
                    '/phone/status'
                );

            phoneHelperErrorShown =
                false;

            if (!result) {
                return;
            }

            const talking =
                result.state ===
                    'talking';

            const phoneActive =
                GM_getValue(
                    STORAGE.PHONE_STATUS_ACTIVE,
                    false
                );

            if (
                talking &&
                !phoneActive
            ) {
                await phoneCallStarted();

                return;
            }

            if (
                !talking &&
                phoneActive
            ) {
                await phoneCallEnded();
            }

        } catch (err) {
            warn(
                'Telefonstatus konnte nicht abgefragt werden:',
                err
            );

            if (!phoneHelperErrorShown) {
                phoneHelperErrorShown =
                    true;

                alert(
                    'Telefonstatus konnte nicht abgefragt werden:\n\n' +
                    err.message
                );
            }
        }
    }


    addEventListener(
        'pagehide',
        releasePhonePollLeadership
    );


    setInterval(
        pollPhoneState,
        PHONE_POLL_INTERVAL_MS
    );

    /*
     * Do not wait for the first interval tick after script startup.
     */
    pollPhoneState();


    // ============================================================
    // CUSTOM STATUS BACKUP
    // ============================================================

    async function backupCurrentCustomStatus() {
        const meetingActive =
            GM_getValue(
                STORAGE.MEETING_STATUS_ACTIVE,
                false
            );

        if (meetingActive) {
            GM_setValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                getMeetingStatusObject()
            );

            return;
        }

        const existing =
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            );

        if (existing !== null) {
            return;
        }

        const current =
            await getCurrentZulipStatus();

        GM_setValue(
            STORAGE.CUSTOM_PREVIOUS_STATUS,
            current
        );
    }


    // ============================================================
    // CUSTOM STATUS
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

            GM_setValue(
                STORAGE.CUSTOM_STATUS_ID,
                status.id
            );

            await applyDndForStatus(
                status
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


    async function clearCustomStatus() {
        try {
            await clearZulipStatus();

            await disableDnd();

            GM_deleteValue(
                STORAGE.CUSTOM_STATUS_ACTIVE
            );

            GM_deleteValue(
                STORAGE.CUSTOM_STATUS_ID
            );

            GM_deleteValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS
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


    async function restorePreviousCustomStatus() {
        const previous =
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            );

        if (previous === null) {
            return false;
        }

        await restoreStatusObject(
            previous
        );

        GM_deleteValue(
            STORAGE.CUSTOM_PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.CUSTOM_STATUS_ACTIVE
        );

        GM_deleteValue(
            STORAGE.CUSTOM_STATUS_ID
        );

        await disableDnd();

        return true;
    }


    // ============================================================
    // MEETING BACKUP
    // ============================================================

    async function backupCurrentStatus() {
        const stored =
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            );

        if (stored !== null) {
            return;
        }

        const current =
            await getCurrentZulipStatus();

        GM_setValue(
            STORAGE.PREVIOUS_STATUS,
            current
        );
    }


    function isOurMeetingStatus(status) {
        return (
            status &&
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


    async function restorePreviousStatus({
        force = false
    } = {}) {
        const previous =
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            );

        if (previous === null) {
            GM_deleteValue(
                STORAGE.MEETING_STATUS_ACTIVE
            );

            return false;
        }

        if (!force) {
            const current =
                await getCurrentZulipStatus();

            if (
                !isOurMeetingStatus(
                    current
                )
            ) {
                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );

                return false;
            }
        }

        await restoreStatusObject(
            previous
        );

        GM_deleteValue(
            STORAGE.PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.MEETING_STATUS_ACTIVE
        );

        return true;
    }


    // ============================================================
    // DND LINK CONFIG
    // ============================================================

    function configureDndStatusLinks() {
        const currentlyLinked =
            getDndLinkedStatuses();

        const lines =
            CUSTOM_STATUSES.map(
                (status, index) => {

                    const enabled =
                        currentlyLinked.includes(
                            status.id
                        );

                    return (
                        `${index + 1}. ` +
                        `${enabled ? '[X]' : '[ ]'} ` +
                        status.label
                    );
                }
            );

        const currentLabels =
            CUSTOM_STATUSES
                .filter(
                    status =>
                        currentlyLinked.includes(
                            status.id
                        )
                )
                .map(
                    status =>
                        status.label
                );

        const input =
            prompt(
                'DND-Modus mit Status koppeln\n\n' +

                lines.join('\n') +

                '\n\n' +

                'Mehrere Nummern sind möglich, z.B.:\n' +
                '1,3,5\n\n' +

                'Bereits aktive Einträge werden deaktiviert,\n' +
                'inaktive Einträge werden aktiviert.\n\n' +

                '0 = alle Kopplungen entfernen\n\n' +

                'Aktuell gekoppelt:\n' +
                (
                    currentLabels.length
                        ? currentLabels.join('\n')
                        : '(keine)'
                ),

                ''
            );

        if (input === null) {
            return;
        }

        const normalizedInput =
            String(input).trim();

        if (normalizedInput === '0') {
            const removed =
                CUSTOM_STATUSES.filter(
                    status =>
                        currentlyLinked.includes(
                            status.id
                        )
                );

            GM_setValue(
                STORAGE.DND_LINKED_STATUSES,
                []
            );

            alert(
                'Alle DND-Kopplungen wurden entfernt.\n\n' +

                'Entfernt:\n' +
                (
                    removed.length
                        ? removed
                            .map(
                                status =>
                                    status.label
                            )
                            .join('\n')
                        : '(keine)'
                ) +

                '\n\nAktuell gekoppelt:\n' +
                '(keine)'
            );

            return;
        }

        const numbers =
            [
                ...new Set(
                    normalizedInput
                        .split(/[\s,;]+/)
                        .map(
                            value =>
                                Number.parseInt(
                                    value,
                                    10
                                )
                        )
                        .filter(
                            Number.isInteger
                        )
                )
            ];

        if (numbers.length === 0) {
            alert(
                'Keine gültige Auswahl eingegeben.'
            );

            return;
        }

        const invalid =
            numbers.filter(
                value =>
                    value < 1 ||
                    value >
                        CUSTOM_STATUSES.length
            );

        if (invalid.length) {
            alert(
                'Ungültige Nummer(n): ' +
                invalid.join(', ')
            );

            return;
        }

        const linked =
            new Set(
                currentlyLinked
            );

        const added = [];
        const removed = [];

        for (const number of numbers) {
            const status =
                CUSTOM_STATUSES[
                    number - 1
                ];

            if (
                linked.has(
                    status.id
                )
            ) {
                linked.delete(
                    status.id
                );

                removed.push(
                    status
                );

            } else {
                linked.add(
                    status.id
                );

                added.push(
                    status
                );
            }
        }

        GM_setValue(
            STORAGE.DND_LINKED_STATUSES,
            [...linked]
        );

        const active =
            CUSTOM_STATUSES.filter(
                status =>
                    linked.has(
                        status.id
                    )
            );

        alert(
            'DND-Kopplung geändert.\n\n' +

            'Hinzugefügt:\n' +
            (
                added.length
                    ? added.map(
                        status =>
                            status.label
                    ).join('\n')
                    : '(keine)'
            ) +

            '\n\nEntfernt:\n' +
            (
                removed.length
                    ? removed.map(
                        status =>
                            status.label
                    ).join('\n')
                    : '(keine)'
            ) +

            '\n\nAktuell gekoppelt:\n' +
            (
                active.length
                    ? active.map(
                        status =>
                            status.label
                    ).join('\n')
                    : '(keine)'
            )
        );
    }


    // ============================================================
    // CONFIGURATION
    // ============================================================

    function configureZulip() {
        const current =
            getZulipConfig();

        const url =
            prompt(
                'Zulip URL',
                current.url
            );

        if (url === null) {
            return;
        }

        const email =
            prompt(
                'Zulip E-Mail-Adresse',
                current.email
            );

        if (email === null) {
            return;
        }

        const apiKey =
            prompt(
                'Zulip API-Key',
                ''
            );

        if (apiKey === null) {
            return;
        }

        const normalizedUrl =
            normalizeZulipUrl(url);

        if (
            !normalizedUrl ||
            !String(email).trim() ||
            !String(apiKey).trim()
        ) {
            alert(
                'URL, E-Mail-Adresse und API-Key müssen ausgefüllt sein.'
            );

            return;
        }

        GM_setValue(
            STORAGE.ZULIP_URL,
            normalizedUrl
        );

        GM_setValue(
            STORAGE.ZULIP_EMAIL,
            String(email).trim()
        );

        GM_setValue(
            STORAGE.ZULIP_API_KEY,
            String(apiKey).trim()
        );

        cachedOwnUserId = null;
    }


    function configureMeetingHosts() {
        const input =
            prompt(
                'Meeting-Domains / Hosts',
                getMeetingHosts()
                    .join('\n')
            );

        if (input === null) {
            return;
        }

        const hosts =
            parseMeetingHosts(input);

        if (!hosts.length) {
            alert(
                'Keine gültige Meeting-Domain angegeben.'
            );

            return;
        }

        GM_setValue(
            STORAGE.MEETING_HOSTS,
            hosts
        );
    }


    function configureMeetingStatus() {
        const text =
            prompt(
                'Meeting-Status',
                getMeetingStatusText()
            );

        if (text === null) {
            return;
        }

        const emoji =
            prompt(
                'Meeting-Emoji',
                getMeetingStatusEmoji()
            );

        if (emoji === null) {
            return;
        }

        if (!String(text).trim()) {
            alert(
                'Der Meeting-Status darf nicht leer sein.'
            );

            return;
        }

        GM_setValue(
            STORAGE.MEETING_STATUS_TEXT,
            String(text).trim()
        );

        GM_setValue(
            STORAGE.MEETING_STATUS_EMOJI,
            String(emoji).trim()
        );
    }


    async function testHelper() {
        try {
            const result =
                await helperRequest(
                    'GET',
                    '/health'
                );

            alert(
                'Helper erreichbar.\n\n' +
                JSON.stringify(
                    result,
                    null,
                    2
                )
            );

        } catch (err) {
            alert(
                'Helper nicht erreichbar:\n\n' +
                err.message
            );
        }
    }


    async function testZulipStatus() {
        try {
            await updateZulipStatus(
                getMeetingStatusText(),
                getMeetingStatusEmoji()
            );

        } catch (err) {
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

            if (
                GM_getValue(
                    STORAGE.PHONE_STATUS_ACTIVE,
                    false
                )
            ) {
                const phone =
                    getPhonePreset();

                await updateZulipStatus(
                    phone.text,
                    phone.emojiName
                );

                await applyDndForStatus(
                    phone
                );

                return;
            }


            if (
                GM_getValue(
                    STORAGE.MEETING_STATUS_ACTIVE,
                    false
                )
            ) {
                await updateZulipStatus(
                    getMeetingStatusText(),
                    getMeetingStatusEmoji()
                );

                await disableDnd();

                GM_deleteValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_STATUS_ACTIVE
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_STATUS_ID
                );

                return;
            }


            if (
                GM_getValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS,
                    null
                ) !== null
            ) {
                await restorePreviousCustomStatus();

                return;
            }


            if (
                GM_getValue(
                    STORAGE.PREVIOUS_STATUS,
                    null
                ) !== null
            ) {
                await restorePreviousStatus({
                    force: true
                });
            }

        } catch (err) {
            alert(
                'Restore fehlgeschlagen:\n\n' +
                err.message
            );
        }
    }


    function resetConfiguration() {
        if (
            !confirm(
                'Gesamte lokale Konfiguration löschen?'
            )
        ) {
            return;
        }

        Object.values(
            STORAGE
        ).forEach(
            key =>
                GM_deleteValue(key)
        );

        cachedOwnUserId =
            null;
    }


    // ============================================================
    // MENU
    // ============================================================

    for (
        const status of
        CUSTOM_STATUSES
    ) {
        GM_registerMenuCommand(
            status.label,

            () =>
                setCustomStatus(
                    status
                )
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
        '🔕 DND mit Status koppeln',
        configureDndStatusLinks
    );


    GM_registerMenuCommand(
        '🧪 Helper testen',
        testHelper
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
        '🧪 Zulip-Verbindung testen',
        testZulipStatus
    );


    GM_registerMenuCommand(
        '🗑 Konfiguration löschen',
        resetConfiguration
    );


    // ============================================================
    // MEETING HOST
    // ============================================================

    function hostMatches(
        currentHost,
        configuredHost
    ) {
        return (
            currentHost ===
                configuredHost
            ||
            currentHost.endsWith(
                '.' +
                configuredHost
            )
        );
    }


    function currentPageIsMeetingHost() {
        return getMeetingHosts()
            .some(
                host =>
                    hostMatches(
                        location.hostname
                            .toLowerCase(),

                        host.toLowerCase()
                    )
            );
    }


    /*
     * Phone polling and menus remain active everywhere.
     *
     * Only WebRTC interception is limited to meeting hosts.
     */
    if (!currentPageIsMeetingHost()) {
        return;
    }


    // ============================================================
    // WEBRTC
    // ============================================================

    const win =
        unsafeWindow;


    const OriginalRTCPeerConnection =
        win.RTCPeerConnection ||
        win.webkitRTCPeerConnection;


    if (!OriginalRTCPeerConnection) {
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


    let lastAudioActivityAt =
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

        try {

            const phoneActive =
                GM_getValue(
                    STORAGE.PHONE_STATUS_ACTIVE,
                    false
                );


            /*
             * Phone call is the top-most layer.
             *
             * If a meeting starts during a call, keep Telefon
             * visible and make Meeting the new restore target.
             */
            if (phoneActive) {
                const underlying =
                    GM_getValue(
                        STORAGE.PHONE_PREVIOUS_STATUS,
                        emptyStatus()
                    );

                if (
                    GM_getValue(
                        STORAGE.PREVIOUS_STATUS,
                        null
                    ) === null
                ) {
                    GM_setValue(
                        STORAGE.PREVIOUS_STATUS,
                        underlying
                    );
                }

                GM_setValue(
                    STORAGE.PHONE_PREVIOUS_STATUS,
                    getMeetingStatusObject()
                );

                meetingActive =
                    true;

                GM_setValue(
                    STORAGE.MEETING_STATUS_ACTIVE,
                    true
                );

                log(
                    'Meeting während Telefonat erkannt.'
                );

                return;
            }


            await backupCurrentStatus();


            await updateZulipStatus(
                getMeetingStatusText(),
                getMeetingStatusEmoji()
            );


            await disableDnd();


            meetingActive =
                true;


            GM_setValue(
                STORAGE.MEETING_STATUS_ACTIVE,
                true
            );


        } catch (err) {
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

        try {
            const phoneActive =
                GM_getValue(
                    STORAGE.PHONE_STATUS_ACTIVE,
                    false
                );

            const customActive =
                GM_getValue(
                    STORAGE.CUSTOM_STATUS_ACTIVE,
                    false
                );

            const preMeeting =
                GM_getValue(
                    STORAGE.PREVIOUS_STATUS,
                    null
                );


            /*
             * Phone is the top-most layer.
             *
             * If a meeting ends while a call is still active,
             * keep Telefon visible. Only change the status that
             * should become visible when the phone call ends.
             *
             * If a custom status exists below the phone layer,
             * that custom status wins over the now-ended meeting.
             */
            if (phoneActive) {
                if (customActive) {
                    const customId =
                        GM_getValue(
                            STORAGE.CUSTOM_STATUS_ID,
                            ''
                        );

                    const customStatus =
                        getCustomStatusById(
                            customId
                        );

                    if (customStatus) {
                        GM_setValue(
                            STORAGE.PHONE_PREVIOUS_STATUS,
                            statusFromPreset(
                                customStatus
                            )
                        );

                        /*
                         * A custom status selected during the
                         * meeting originally restores to Meeting.
                         * Rebase that restore target to the status
                         * from before the meeting.
                         */
                        const customPrevious =
                            GM_getValue(
                                STORAGE.CUSTOM_PREVIOUS_STATUS,
                                null
                            );

                        if (
                            customPrevious &&
                            isOurMeetingStatus(
                                customPrevious
                            ) &&
                            preMeeting !== null
                        ) {
                            GM_setValue(
                                STORAGE.CUSTOM_PREVIOUS_STATUS,
                                preMeeting
                            );
                        }

                    } else if (preMeeting !== null) {
                        GM_setValue(
                            STORAGE.PHONE_PREVIOUS_STATUS,
                            preMeeting
                        );
                    }

                } else if (preMeeting !== null) {
                    GM_setValue(
                        STORAGE.PHONE_PREVIOUS_STATUS,
                        preMeeting
                    );
                }

                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );

                log(
                    'Meeting während Telefonat beendet:',
                    reason
                );

                return;
            }


            /*
             * A custom status can exist in two different ways:
             *
             * 1. It was already active before the meeting.
             *    In that case Meeting is still visible now and
             *    the custom status must actually be restored.
             *
             * 2. It was selected while the meeting was running.
             *    Then the custom status is already visible and
             *    only its restore target must be rebased from
             *    Meeting to the pre-meeting status.
             */
            if (customActive) {
                const current =
                    await getCurrentZulipStatus();

                const customId =
                    GM_getValue(
                        STORAGE.CUSTOM_STATUS_ID,
                        ''
                    );

                const customStatus =
                    getCustomStatusById(
                        customId
                    );

                const currentIsCustom =
                    Boolean(
                        customStatus &&
                        current.status_text ===
                            customStatus.text &&
                        current.emoji_name ===
                            customStatus.emojiName
                    );


                /*
                 * Custom status was active before the meeting.
                 * Meeting is still visible -> restore pre-meeting
                 * status, which is the custom status.
                 */
                if (isOurMeetingStatus(current)) {
                    if (preMeeting !== null) {
                        await restoreStatusObject(
                            preMeeting
                        );
                    }

                    GM_deleteValue(
                        STORAGE.PREVIOUS_STATUS
                    );

                    GM_deleteValue(
                        STORAGE.MEETING_STATUS_ACTIVE
                    );

                    await restoreUnderlyingDnd();

                    log(
                        'Meeting beendet -> vorheriger Custom-Status wiederhergestellt.'
                    );

                    return;
                }


                /*
                 * Custom status was selected during the meeting.
                 * Keep it visible and only make its later restore
                 * return to the status from before the meeting.
                 */
                if (currentIsCustom) {
                    if (preMeeting !== null) {
                        GM_setValue(
                            STORAGE.CUSTOM_PREVIOUS_STATUS,
                            preMeeting
                        );
                    }

                    GM_deleteValue(
                        STORAGE.PREVIOUS_STATUS
                    );

                    GM_deleteValue(
                        STORAGE.MEETING_STATUS_ACTIVE
                    );

                    await restoreUnderlyingDnd();

                    log(
                        'Meeting beendet -> aktiver Custom-Status bleibt bestehen.'
                    );

                    return;
                }


                /*
                 * Zulip was changed externally while internal
                 * custom-state metadata was still present.
                 * Respect that external/manual status.
                 */
                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_STATUS_ACTIVE
                );

                GM_deleteValue(
                    STORAGE.CUSTOM_STATUS_ID
                );

                await disableDnd();

                log(
                    'Meeting beendet -> extern geänderter Status bleibt bestehen.'
                );

                return;
            }


            await restorePreviousStatus();


        } catch (err) {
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
    // WEBRTC AUDIO DETECTION
    // ============================================================

    async function inspectStats(info) {
        const pc =
            info.pc;

        if (
            pc.connectionState ===
                'closed'
            ||
            pc.signalingState ===
                'closed'
        ) {
            return;
        }

        let stats;

        try {
            stats =
                await pc.getStats();

        } catch (err) {
            return;
        }

        let audioTrafficDetected =
            false;

        const currentStats =
            new Map();


        stats.forEach(
            report => {

                if (
                    report.type !==
                        'inbound-rtp'
                    &&
                    report.type !==
                        'outbound-rtp'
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

                if (kind !== 'audio') {
                    return;
                }

                const key =
                    `${report.type}:${kind}:${report.ssrc || report.id}`;

                const currentBytes =
                    report.type ===
                        'inbound-rtp'
                        ?
                        report.bytesReceived
                        :
                        report.bytesSent;

                if (
                    typeof currentBytes !==
                        'number'
                ) {
                    return;
                }

                currentStats.set(
                    key,
                    currentBytes
                );

                const previousBytes =
                    info.lastStats.get(
                        key
                    );

                if (
                    typeof previousBytes ===
                        'number'
                    &&
                    currentBytes >
                        previousBytes
                ) {
                    audioTrafficDetected =
                        true;

                    lastAudioActivityAt =
                        Date.now();
                }
            }
        );


        info.lastStats =
            currentStats;


        if (audioTrafficDetected) {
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


    setInterval(
        () => {

            if (
                !meetingActive ||
                !lastAudioActivityAt
            ) {
                return;
            }

            const inactiveFor =
                Date.now() -
                lastAudioActivityAt;

            if (
                inactiveFor >=
                MEETING_END_GRACE_MS
            ) {
                meetingEnded(
                    `seit ${Math.round(
                        inactiveFor / 1000
                    )} Sekunden kein Audio-RTP`
                );
            }
        },

        WATCHDOG_INTERVAL_MS
    );


    // ============================================================
    // PEER CONNECTION
    // ============================================================

    function startStatsPolling(info) {
        if (info.interval) {
            return;
        }

        inspectStats(info);

        info.interval =
            setInterval(
                () =>
                    inspectStats(info),

                POLL_INTERVAL_MS
            );
    }


    function stopStatsPolling(info) {
        if (info.interval) {
            clearInterval(
                info.interval
            );

            info.interval = null;
        }
    }


    function createPeerInfo(pc) {
        const info = {
            id:
                nextPeerId++,

            pc,

            lastStats:
                new Map(),

            interval:
                null
        };

        peerConnections.set(
            pc,
            info
        );

        return info;
    }


    function attachPeerListeners(info) {
        const pc =
            info.pc;

        pc.addEventListener(
            'connectionstatechange',

            () => {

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
                        'disconnected'
                    ||
                    pc.connectionState ===
                        'failed'
                    ||
                    pc.connectionState ===
                        'closed'
                ) {
                    stopStatsPolling(
                        info
                    );
                }
            }
        );
    }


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
            'WebRTC-Audio-Überwachung aktiviert.'
        );

    } catch (err) {
        alert(
            'WebRTC-Überwachung konnte nicht aktiviert werden:\n\n' +
            err.message
        );
    }

})();