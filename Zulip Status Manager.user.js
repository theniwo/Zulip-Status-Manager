// ==UserScript==
// @name         Zulip Status Manager
// @namespace    zulip-status-manager
// @version      3.13.5
// @description  Automatically manages Zulip status based on meetings, phone calls, AFK activity and custom presets, with optional DND coupling.
// @updateURL    https://raw.githubusercontent.com/theniwo/Zulip-Status-Manager/main/Zulip%20Status%20Manager.user.js
// @downloadURL  https://raw.githubusercontent.com/theniwo/Zulip-Status-Manager/main/Zulip%20Status%20Manager.user.js
// @match        *://*/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      *

// ==/UserScript==

(function () {
    'use strict';

    // ============================================================
    // GENERAL SETTINGS
    // ============================================================

    const SCRIPT_PREFIX = '[Zulip Status Manager]';

    const DEFAULT_MEETING_STATUS_TEXT = 'In einem Meeting';
    const DEFAULT_MEETING_STATUS_EMOJI = 'calendar';

    const DND_HELPER_URL = 'http://127.0.0.1:8765';

    const POLL_INTERVAL_MS = 2000;
    const REQUIRED_ACTIVE_POLLS = 2;
    const MEETING_END_GRACE_MS = 8000;
    const WATCHDOG_INTERVAL_MS = 2000;

    const PHONE_POLL_INTERVAL_MS = 1000;
    const PHONE_LEADER_LEASE_MS = 5000;

    const STATUS_SYNC_INTERVAL_MS = 5000;
    const STATUS_SYNC_LEADER_LEASE_MS = 10000;

    const AFK_AUTO_ENABLED = true;
    const AFK_IDLE_MINUTES = 5;
    const AFK_RETURN_GRACE_SECONDS = 10;
    const AFK_POLL_INTERVAL_MS = 1000;
    const AFK_LEADER_LEASE_MS = 5000;

    const AFK_IDLE_THRESHOLD_MS =
        AFK_IDLE_MINUTES * 60 * 1000;

    const AFK_RETURN_GRACE_MS =
        AFK_RETURN_GRACE_SECONDS * 1000;


    // ============================================================
    // STATUSES
    // ============================================================

    const CUSTOM_STATUSES = [
        {
            id: 'incident',
            text: 'Ich drehe gerade durch',
            emojiName: 'donkey',
            emojiCode: '1facf',
            reactionType: 'unicode_emoji',
            label: '🫏 Ich drehe gerade durch'
        },
        {
            id: 'dnd',
            text: 'DND',
            emojiName: 'no_phones',
            emojiCode: '1f4f5',
            reactionType: 'unicode_emoji',
            label: '📵 DND'
        },
        {
            id: 'hyperfocus',
            text: 'Fokussiert',
            emojiName: 'brain',
            emojiCode: '1f9e0',
            reactionType: 'unicode_emoji',
            label: '🧠 Fokussiert'
        },
        {
            id: 'phone',
            text: 'Telefon',
            emojiName: 'home_phone',
            emojiCode: '1f4de',
            reactionType: 'unicode_emoji',
            label: '📞 Telefon'
        },
        {
            id: 'afk',
            text: 'AFK',
            emojiName: 'walking',
            emojiCode: '1f6b6',
            reactionType: 'unicode_emoji',
            label: '🚶 AFK'
        },
        {
            id: 'lunch',
            text: 'Mittagspause',
            emojiName: 'fork_and_knife_with_plate',
            emojiCode: '1f37d',
            reactionType: 'unicode_emoji',
            label: '🍽️ Mittagspause'
        },
        {
            id: '4tw_free',
            text: '4TW-Frei',
            emojiName: 'palm_tree',
            emojiCode: '1f334',
            reactionType: 'unicode_emoji',
            label: '🌴 4TW-Frei'
        },
        {
            id: 'offwork',
            text: 'Feierabend',
            emojiName: 'no_entry',
            emojiCode: '26d4',
            reactionType: 'unicode_emoji',
            label: '🚫 Feierabend'
        }
    ];

    const DEFAULT_ZULIP_STATUSES = [
        {
            id: 'zulip_busy',
            texts: ['Busy', 'Beschäftigt'],
            emojiName: 'working_on_it',
            label: '🛠️ Beschäftigt / Busy'
        },
        {
            id: 'zulip_meeting',
            texts: ['In a meeting', 'In einem Meeting'],
            emojiName: 'calendar',
            label: '📅 In einem Meeting'
        },
        {
            id: 'zulip_commuting',
            texts: ['Commuting', 'Unterwegs'],
            emojiName: 'bus',
            label: '🚌 Unterwegs / Commuting'
        },
        {
            id: 'zulip_out_sick',
            texts: ['Out sick', 'Krank'],
            emojiName: 'hurt',
            label: '🤕 Krank / Out sick'
        },
        {
            id: 'zulip_vacationing',
            texts: ['Vacationing', 'Im Urlaub'],
            emojiName: 'palm_tree',
            label: '🌴 Im Urlaub / Vacationing'
        },
        {
            id: 'zulip_working_remotely',
            texts: [
                'Working remotely',
                'Arbeitet von zu Hause'
            ],
            emojiName: 'house',
            label: '🏠 Arbeitet von zu Hause / Working remotely'
        },
        {
            id: 'zulip_at_office',
            texts: ['At the office', 'Im Büro'],
            emojiName: 'office',
            label: '🏢 Im Büro / At the office'
        }
    ];

    const DND_STATUS_TARGETS = [
        ...CUSTOM_STATUSES,
        ...DEFAULT_ZULIP_STATUSES
    ];


    // ============================================================
    // STORAGE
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

        STATUS_SYNC_LEADER:
            'status_sync_leader',

        DND_LINKED_STATUSES:
            'dnd_linked_statuses',

        DND_ENABLED_BY_SCRIPT:
            'dnd_enabled_by_script',

        AFK_PREVIOUS_STATUS:
            'afk_previous_zulip_status',

        AFK_STATUS_ACTIVE:
            'afk_status_active',

        AFK_AUTO_ACTIVE:
            'afk_auto_active',

        AFK_ARMED:
            'afk_armed',

        AFK_RETURN_STARTED_AT:
            'afk_return_started_at',

        AFK_POLL_LEADER:
            'afk_poll_leader'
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
    // BASIC STATUS HELPERS
    // ============================================================

    function emptyStatus() {
        return {
            status_text: '',
            emoji_name: '',
            emoji_code: '',
            reaction_type: ''
        };
    }

    function getCustomStatusById(id) {
        return (
            CUSTOM_STATUSES.find(
                status => status.id === id
            )
            || null
        );
    }

    function getPhonePreset() {
        return getCustomStatusById(
            'phone'
        );
    }

    function getAfkPreset() {
        return getCustomStatusById(
            'afk'
        );
    }

    function getStatusTexts(target) {
        if (
            Array.isArray(
                target.texts
            )
        ) {
            return target.texts;
        }

        if (
            typeof target.text ===
                'string'
        ) {
            return [
                target.text
            ];
        }

        return [];
    }

    function statusMatchesTarget(
        currentStatus,
        target
    ) {
        if (
            !currentStatus ||
            !target
        ) {
            return false;
        }

        return (
            getStatusTexts(
                target
            ).includes(
                String(
                    currentStatus.status_text
                    || ''
                ).trim()
            )
            &&
            String(
                currentStatus.emoji_name
                || ''
            ).trim()
            ===
            target.emojiName
        );
    }

    function findDndTargetForStatus(
        currentStatus
    ) {
        return (
            DND_STATUS_TARGETS.find(
                target =>
                    statusMatchesTarget(
                        currentStatus,
                        target
                    )
            )
            || null
        );
    }

    function presetToStatusObject(
        preset
    ) {
        return {
            status_text:
                preset.text || '',

            emoji_name:
                preset.emojiName || '',

            emoji_code:
                preset.emojiCode || '',

            reaction_type:
                preset.reactionType || ''
        };
    }


    // ============================================================
    // CONFIG
    // ============================================================

    function normalizeZulipUrl(input) {
        let value =
            String(
                input || ''
            ).trim();

        if (!value) {
            return '';
        }

        if (
            !/^https?:\/\//i.test(
                value
            )
        ) {
            value =
                'https://' +
                value;
        }

        return value.replace(
            /\/+$/,
            ''
        );
    }

    function normalizeHost(input) {
        let value =
            String(
                input || ''
            ).trim();

        if (!value) {
            return '';
        }

        try {
            if (
                /^https?:\/\//i.test(
                    value
                )
            ) {
                value =
                    new URL(
                        value
                    ).hostname;
            }
        } catch (_) {}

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
                String(
                    input || ''
                )
                    .split(
                        /[\n,;]+/
                    )
                    .map(
                        normalizeHost
                    )
                    .filter(
                        Boolean
                    )
            )
        ];
    }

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

    function hasZulipConfig() {
        const config =
            getZulipConfig();

        return Boolean(
            config.url &&
            config.email &&
            config.apiKey
        );
    }

    function getMeetingHosts() {
        const stored =
            GM_getValue(
                STORAGE.MEETING_HOSTS,
                []
            );

        if (
            Array.isArray(
                stored
            )
        ) {
            return [
                ...new Set(
                    stored
                        .map(
                            normalizeHost
                        )
                        .filter(
                            Boolean
                        )
                )
            ];
        }

        if (
            typeof stored ===
                'string'
        ) {
            const migrated =
                parseMeetingHosts(
                    stored
                );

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

            emoji_code: '',
            reaction_type: ''
        };
    }


    // ============================================================
    // HELPER
    // ============================================================

    function helperRequest(
        method,
        path
    ) {
        return new Promise(
            (
                resolve,
                reject
            ) => {
                GM_xmlhttpRequest({
                    method,

                    url:
                        DND_HELPER_URL +
                        path,

                    timeout:
                        10000,

                    onload(
                        response
                    ) {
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

                            } catch (_) {
                                resolve(
                                    null
                                );
                            }

                            return;
                        }

                        let message =
                            `Helper HTTP ${response.status}`;

                        try {
                            const payload =
                                JSON.parse(
                                    response.responseText
                                );

                            if (
                                payload?.error
                            ) {
                                message +=
                                    ': ' +
                                    payload.error;
                            }

                        } catch (_) {}

                        reject(
                            new Error(
                                message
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

    function getDndLinkedStatuses() {
        const stored =
            GM_getValue(
                STORAGE.DND_LINKED_STATUSES,
                []
            );

        if (
            !Array.isArray(
                stored
            )
        ) {
            return [];
        }

        return stored.filter(
            id =>
                DND_STATUS_TARGETS.some(
                    status =>
                        status.id === id
                )
        );
    }

    function isStatusLinkedToDnd(
        status
    ) {
        return Boolean(
            status &&
            getDndLinkedStatuses()
                .includes(
                    status.id
                )
        );
    }

    async function enableDnd() {
        if (
            GM_getValue(
                STORAGE.DND_ENABLED_BY_SCRIPT,
                false
            )
        ) {
            return;
        }

        GM_setValue(
            STORAGE.DND_ENABLED_BY_SCRIPT,
            true
        );

        try {
            await helperRequest(
                'POST',
                '/dnd/on'
            );

            log(
                'DND aktiviert.'
            );

        } catch (err) {
            GM_deleteValue(
                STORAGE.DND_ENABLED_BY_SCRIPT
            );

            throw err;
        }
    }

    async function disableDnd() {
        if (
            !GM_getValue(
                STORAGE.DND_ENABLED_BY_SCRIPT,
                false
            )
        ) {
            return;
        }

        GM_deleteValue(
            STORAGE.DND_ENABLED_BY_SCRIPT
        );

        try {
            await helperRequest(
                'POST',
                '/dnd/off'
            );

            log(
                'DND deaktiviert.'
            );

        } catch (err) {
            GM_setValue(
                STORAGE.DND_ENABLED_BY_SCRIPT,
                true
            );

            throw err;
        }
    }

    async function applyDndForStatus(
        status
    ) {
        if (
            status &&
            isStatusLinkedToDnd(
                status
            )
        ) {
            await enableDnd();

        } else {
            await disableDnd();
        }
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
            (
                resolve,
                reject
            ) => {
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

                GM_xmlhttpRequest({
                    method,

                    url:
                        `${config.url}${path}`,

                    headers: {
                        Authorization:
                            `Basic ${btoa(
                                `${config.email}:${config.apiKey}`
                            )}`,

                        'Content-Type':
                            'application/x-www-form-urlencoded'
                    },

                    data,

                    timeout:
                        10000,

                    onload(
                        response
                    ) {
                        if (
                            response.status >= 200 &&
                            response.status < 300
                        ) {
                            let json =
                                null;

                            try {
                                json =
                                    JSON.parse(
                                        response.responseText
                                    );

                            } catch (_) {}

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

                    onerror(
                        response
                    ) {
                        reject(
                            new Error(
                                'Zulip Request fehlgeschlagen: ' +
                                JSON.stringify(
                                    response
                                )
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
            cachedOwnUserId !==
                null
        ) {
            return cachedOwnUserId;
        }

        const result =
            await zulipRequest({
                method:
                    'GET',

                path:
                    '/api/v1/users/me'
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
                method:
                    'GET',

                path:
                    `/api/v1/users/${userId}/status`
            });

        const status =
            result.json?.status ||
            {};

        return {
            status_text:
                status.status_text ||
                '',

            emoji_name:
                status.emoji_name ||
                '',

            emoji_code:
                status.emoji_code ||
                '',

            reaction_type:
                status.reaction_type ||
                ''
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

        /*
         * When setting an emoji, send the complete emoji tuple.
         *
         * Sending only emoji_name can leave emoji_code and
         * reaction_type from the previous status unchanged,
         * producing an inconsistent combination.
         */
        if (emojiName) {
            parameters.set(
                'emoji_name',
                emojiName
            );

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
        }

        await zulipRequest({
            method:
                'POST',

            path:
                '/api/v1/users/me/status',

            data:
                parameters.toString()
        });
    }

    async function updateZulipStatusFromPreset(
        preset
    ) {
        await updateZulipStatus(
            preset.text || '',
            preset.emojiName || '',
            preset.emojiCode || '',
            preset.reactionType || ''
        );
    }

    async function clearZulipStatus() {
        await updateZulipStatus(
            ''
        );
    }

    async function restoreStatusObject(
        status
    ) {
        status =
            status ||
            emptyStatus();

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
            status.status_text ||
                '',

            status.emoji_name ||
                '',

            status.emoji_code ||
                '',

            status.reaction_type ||
                ''
        );
    }


    // ============================================================
    // LEADER LEASE
    // ============================================================

    const TAB_ID =
        globalThis.crypto
            ?.randomUUID?.()
        ||
        `${Date.now()}-${Math.random()}`;

    function claimLeader(
        storageKey,
        leaseMs
    ) {
        const now =
            Date.now();

        const current =
            GM_getValue(
                storageKey,
                null
            );

        if (
            current &&
            current.id !== TAB_ID &&
            Number(
                current.expiresAt ||
                0
            ) > now
        ) {
            return false;
        }

        GM_setValue(
            storageKey,
            {
                id:
                    TAB_ID,

                expiresAt:
                    now +
                    leaseMs
            }
        );

        const verified =
            GM_getValue(
                storageKey,
                null
            );

        return Boolean(
            verified &&
            verified.id ===
                TAB_ID
        );
    }

    function releaseLeader(
        storageKey
    ) {
        const current =
            GM_getValue(
                storageKey,
                null
            );

        if (
            current?.id ===
                TAB_ID
        ) {
            GM_deleteValue(
                storageKey
            );
        }
    }


    // ============================================================
    // LAYER STATE
    // ============================================================

    function isPhoneActive() {
        return GM_getValue(
            STORAGE.PHONE_STATUS_ACTIVE,
            false
        );
    }

    function isMeetingActive() {
        return GM_getValue(
            STORAGE.MEETING_STATUS_ACTIVE,
            false
        );
    }

    function isAfkActive() {
        return GM_getValue(
            STORAGE.AFK_STATUS_ACTIVE,
            false
        );
    }

    function isLunchActive() {
        return (
            GM_getValue(
                STORAGE.CUSTOM_STATUS_ACTIVE,
                false
            )
            &&
            GM_getValue(
                STORAGE.CUSTOM_STATUS_ID,
                ''
            ) ===
            'lunch'
        );
    }

    function isAfkSuppressed() {
        return (
            isPhoneActive()
            ||
            isMeetingActive()
            ||
            isLunchActive()
        );
    }


    // ============================================================
    // AFK LAYER
    // ============================================================

    let afkPollRunning =
        false;

    async function activateAfk({
        automatic
    }) {
        if (
            isAfkActive() ||
            isAfkSuppressed()
        ) {
            return;
        }

        const afk =
            getAfkPreset();

        if (!afk) {
            throw new Error(
                'AFK-Status wurde nicht gefunden.'
            );
        }

        const current =
            await getCurrentZulipStatus();

        const currentIsAfk =
            statusMatchesTarget(
                current,
                afk
            );

        if (!currentIsAfk) {
            GM_setValue(
                STORAGE.AFK_PREVIOUS_STATUS,
                current
            );

        } else if (
            GM_getValue(
                STORAGE.AFK_PREVIOUS_STATUS,
                null
            ) === null
        ) {
            GM_setValue(
                STORAGE.AFK_PREVIOUS_STATUS,
                emptyStatus()
            );
        }

        GM_setValue(
            STORAGE.AFK_STATUS_ACTIVE,
            true
        );

        GM_setValue(
            STORAGE.AFK_AUTO_ACTIVE,
            Boolean(
                automatic
            )
        );

        GM_setValue(
            STORAGE.AFK_ARMED,
            Boolean(
                automatic
            )
        );

        GM_deleteValue(
            STORAGE.AFK_RETURN_STARTED_AT
        );

        await updateZulipStatusFromPreset(
            afk
        );

        await applyDndForStatus(
            afk
        );

        log(
            `AFK aktiviert (${automatic ? 'automatisch' : 'manuell'}).`
        );
    }

    async function restoreFromAfk() {
        if (
            !isAfkActive()
        ) {
            return;
        }

        const previous =
            GM_getValue(
                STORAGE.AFK_PREVIOUS_STATUS,
                null
            );

        const afk =
            getAfkPreset();

        const current =
            await getCurrentZulipStatus();

        GM_deleteValue(
            STORAGE.AFK_STATUS_ACTIVE
        );

        GM_deleteValue(
            STORAGE.AFK_AUTO_ACTIVE
        );

        GM_deleteValue(
            STORAGE.AFK_ARMED
        );

        GM_deleteValue(
            STORAGE.AFK_RETURN_STARTED_AT
        );

        try {
            if (
                afk &&
                !statusMatchesTarget(
                    current,
                    afk
                )
            ) {
                log(
                    'AFK wurde extern ersetzt -> aktueller Zulip-Status bleibt bestehen.'
                );

                return;
            }

            if (
                previous !== null
            ) {
                await restoreStatusObject(
                    previous
                );
            }

            log(
                'AFK beendet -> vorheriger Zulip-Status wiederhergestellt.'
            );

        } finally {
            GM_deleteValue(
                STORAGE.AFK_PREVIOUS_STATUS
            );

            await syncDndWithCurrentZulipStatus();
        }
    }

    async function pollAfkState() {
        if (
            !AFK_AUTO_ENABLED ||
            afkPollRunning ||
            !hasZulipConfig()
        ) {
            return;
        }

        if (
            !claimLeader(
                STORAGE.AFK_POLL_LEADER,
                AFK_LEADER_LEASE_MS
            )
        ) {
            return;
        }

        afkPollRunning =
            true;

        try {
            const result =
                await helperRequest(
                    'GET',
                    '/idle/status'
                );

            const idleMs =
                Number(
                    result?.idle_ms
                );

            if (
                !Number.isFinite(
                    idleMs
                )
                ||
                idleMs < 0
            ) {
                return;
            }

            if (
                !isAfkActive()
            ) {
                GM_deleteValue(
                    STORAGE.AFK_RETURN_STARTED_AT
                );

                if (
                    !isAfkSuppressed()
                    &&
                    idleMs >=
                        AFK_IDLE_THRESHOLD_MS
                ) {
                    await activateAfk({
                        automatic:
                            true
                    });
                }

                return;
            }

            if (
                isAfkSuppressed()
            ) {
                GM_deleteValue(
                    STORAGE.AFK_RETURN_STARTED_AT
                );

                return;
            }

            const armed =
                GM_getValue(
                    STORAGE.AFK_ARMED,
                    false
                );

            if (
                idleMs >=
                    AFK_IDLE_THRESHOLD_MS
            ) {
                if (!armed) {
                    GM_setValue(
                        STORAGE.AFK_ARMED,
                        true
                    );

                    log(
                        'Manueller AFK-Status ist jetzt für Auto-Restore aktiviert.'
                    );
                }

                if (
                    GM_getValue(
                        STORAGE.AFK_RETURN_STARTED_AT,
                        null
                    ) !==
                    null
                ) {
                    log(
                        'AFK Return-Grace abgebrochen: Benutzer wieder idle.'
                    );
                }

                GM_deleteValue(
                    STORAGE.AFK_RETURN_STARTED_AT
                );

                return;
            }

            if (!armed) {
                return;
            }

            let returnStartedAt =
                GM_getValue(
                    STORAGE.AFK_RETURN_STARTED_AT,
                    null
                );

            if (
                returnStartedAt ===
                    null
            ) {
                returnStartedAt =
                    Date.now();

                GM_setValue(
                    STORAGE.AFK_RETURN_STARTED_AT,
                    returnStartedAt
                );

                log(
                    `Aktivität erkannt -> AFK Return-Grace (${AFK_RETURN_GRACE_SECONDS}s) gestartet.`
                );

                return;
            }

            if (
                Date.now() -
                Number(
                    returnStartedAt
                )
                >=
                AFK_RETURN_GRACE_MS
            ) {
                await restoreFromAfk();
            }

        } catch (err) {
            warn(
                'AFK-Idle-Status konnte nicht verarbeitet werden:',
                err
            );

        } finally {
            afkPollRunning =
                false;
        }
    }


    // ============================================================
    // PHONE LAYER
    // ============================================================

    async function phoneCallStarted() {
        if (
            isPhoneActive()
        ) {
            return;
        }

        const phone =
            getPhonePreset();

        if (!phone) {
            throw new Error(
                'Telefon-Status wurde nicht gefunden.'
            );
        }

        const current =
            await getCurrentZulipStatus();

        if (
            !statusMatchesTarget(
                current,
                phone
            )
        ) {
            GM_setValue(
                STORAGE.PHONE_PREVIOUS_STATUS,
                current
            );

        } else if (
            GM_getValue(
                STORAGE.PHONE_PREVIOUS_STATUS,
                null
            ) === null
        ) {
            GM_setValue(
                STORAGE.PHONE_PREVIOUS_STATUS,
                emptyStatus()
            );
        }

        GM_setValue(
            STORAGE.PHONE_STATUS_ACTIVE,
            true
        );

        try {
            await updateZulipStatusFromPreset(
                phone
            );

            await applyDndForStatus(
                phone
            );

            log(
                'Telefonat erkannt -> Telefon-Status gesetzt.'
            );

        } catch (err) {
            GM_deleteValue(
                STORAGE.PHONE_STATUS_ACTIVE
            );

            throw err;
        }
    }

    async function phoneCallEnded() {
        if (
            !isPhoneActive()
        ) {
            return;
        }

        const previous =
            GM_getValue(
                STORAGE.PHONE_PREVIOUS_STATUS,
                null
            );

        GM_deleteValue(
            STORAGE.PHONE_STATUS_ACTIVE
        );

        try {
            if (
                previous !== null
            ) {
                await restoreStatusObject(
                    previous
                );
            }

        } finally {
            GM_deleteValue(
                STORAGE.PHONE_PREVIOUS_STATUS
            );
        }

        await syncDndWithCurrentZulipStatus();

        log(
            'Telefonat beendet -> vorheriger Status wiederhergestellt.'
        );
    }

    let phoneHelperErrorShown =
        false;

    async function pollPhoneState() {
        if (
            !claimLeader(
                STORAGE.PHONE_POLL_LEADER,
                PHONE_LEADER_LEASE_MS
            )
        ) {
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

            const talking =
                result?.state ===
                    'talking';

            if (
                talking &&
                !isPhoneActive()
            ) {
                await phoneCallStarted();

            } else if (
                !talking &&
                isPhoneActive()
            ) {
                await phoneCallEnded();
            }

        } catch (err) {
            warn(
                'Telefonstatus konnte nicht abgefragt werden:',
                err
            );

            if (
                !phoneHelperErrorShown
            ) {
                phoneHelperErrorShown =
                    true;

                alert(
                    'Telefonstatus konnte nicht abgefragt werden:\n\n' +
                    err.message
                );
            }
        }
    }


    // ============================================================
    // STATUS -> DND SYNC
    // ============================================================

    let statusSyncRunning =
        false;

    let statusSyncErrorLogged =
        false;

    async function syncDndWithCurrentZulipStatus() {
        if (
            statusSyncRunning ||
            !hasZulipConfig()
        ) {
            return;
        }

        if (
            !claimLeader(
                STORAGE.STATUS_SYNC_LEADER,
                STATUS_SYNC_LEADER_LEASE_MS
            )
        ) {
            return;
        }

        statusSyncRunning =
            true;

        try {
            const current =
                await getCurrentZulipStatus();

            const target =
                findDndTargetForStatus(
                    current
                );

            const shouldEnable =
                Boolean(
                    target &&
                    getDndLinkedStatuses()
                        .includes(
                            target.id
                        )
                );

            const enabled =
                GM_getValue(
                    STORAGE.DND_ENABLED_BY_SCRIPT,
                    false
                );

            if (
                shouldEnable &&
                !enabled
            ) {
                await enableDnd();

            } else if (
                !shouldEnable &&
                enabled
            ) {
                await disableDnd();
            }

            statusSyncErrorLogged =
                false;

        } catch (err) {
            if (
                !statusSyncErrorLogged
            ) {
                warn(
                    'Zulip-Status konnte für DND-Synchronisation nicht geprüft werden:',
                    err
                );

                statusSyncErrorLogged =
                    true;
            }

        } finally {
            statusSyncRunning =
                false;
        }
    }


    // ============================================================
    // CUSTOM STATUS
    // ============================================================

    async function backupCurrentCustomStatus() {
        if (
            isMeetingActive()
        ) {
            GM_setValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                getMeetingStatusObject()
            );

            return;
        }

        if (
            GM_getValue(
                STORAGE.CUSTOM_PREVIOUS_STATUS,
                null
            ) !==
            null
        ) {
            return;
        }

        GM_setValue(
            STORAGE.CUSTOM_PREVIOUS_STATUS,
            await getCurrentZulipStatus()
        );
    }

    async function setCustomStatus(
        status
    ) {
        try {
            if (
                status.id ===
                    'afk'
            ) {
                await activateAfk({
                    automatic:
                        false
                });

                return;
            }

            await backupCurrentCustomStatus();

            await updateZulipStatusFromPreset(
                status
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

            GM_deleteValue(
                STORAGE.AFK_PREVIOUS_STATUS
            );

            GM_deleteValue(
                STORAGE.AFK_STATUS_ACTIVE
            );

            GM_deleteValue(
                STORAGE.AFK_AUTO_ACTIVE
            );

            GM_deleteValue(
                STORAGE.AFK_ARMED
            );

            GM_deleteValue(
                STORAGE.AFK_RETURN_STARTED_AT
            );

        } catch (err) {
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

        if (
            previous === null
        ) {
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

        await syncDndWithCurrentZulipStatus();

        return true;
    }


    // ============================================================
    // MEETING BACKUP / RESTORE
    // ============================================================

    async function backupCurrentStatus() {
        if (
            GM_getValue(
                STORAGE.PREVIOUS_STATUS,
                null
            ) !==
            null
        ) {
            return;
        }

        GM_setValue(
            STORAGE.PREVIOUS_STATUS,
            await getCurrentZulipStatus()
        );
    }

    function isOurMeetingStatus(
        status
    ) {
        return Boolean(
            status &&
            String(
                status.status_text ||
                ''
            )
            ===
            getMeetingStatusText()
            &&
            String(
                status.emoji_name ||
                ''
            )
            ===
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

        if (
            previous === null
        ) {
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
    // CONFIGURATION UI
    // ============================================================

    function configureDndStatusLinks() {
        const linked =
            getDndLinkedStatuses();

        const lines =
            DND_STATUS_TARGETS.map(
                (
                    status,
                    index
                ) =>
                    `${index + 1}. ${linked.includes(status.id) ? '[X]' : '[ ]'} ${status.label}`
            );

        const input =
            prompt(
                'DND-Modus mit Status koppeln\n\n' +
                lines.join('\n') +
                '\n\nMehrere Nummern möglich, z.B. 1,3,9\n0 = alle entfernen',
                ''
            );

        if (
            input === null
        ) {
            return;
        }

        if (
            String(
                input
            ).trim() ===
            '0'
        ) {
            GM_setValue(
                STORAGE.DND_LINKED_STATUSES,
                []
            );

            syncDndWithCurrentZulipStatus();

            return;
        }

        const numbers = [
            ...new Set(
                String(
                    input
                )
                    .split(
                        /[\s,;]+/
                    )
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

        if (
            !numbers.length ||
            numbers.some(
                value =>
                    value < 1 ||
                    value >
                        DND_STATUS_TARGETS.length
            )
        ) {
            alert(
                'Ungültige Auswahl.'
            );

            return;
        }

        const result =
            new Set(
                linked
            );

        for (
            const number of
            numbers
        ) {
            const id =
                DND_STATUS_TARGETS[
                    number - 1
                ].id;

            if (
                result.has(
                    id
                )
            ) {
                result.delete(
                    id
                );

            } else {
                result.add(
                    id
                );
            }
        }

        GM_setValue(
            STORAGE.DND_LINKED_STATUSES,
            [...result]
        );

        syncDndWithCurrentZulipStatus();
    }

    function configureZulip() {
        const current =
            getZulipConfig();

        const url =
            prompt(
                'Zulip URL',
                current.url
            );

        if (
            url === null
        ) {
            return;
        }

        const email =
            prompt(
                'Zulip E-Mail-Adresse',
                current.email
            );

        if (
            email === null
        ) {
            return;
        }

        const apiKey =
            prompt(
                'Zulip API-Key',
                ''
            );

        if (
            apiKey === null
        ) {
            return;
        }

        if (
            !normalizeZulipUrl(
                url
            )
            ||
            !String(
                email
            ).trim()
            ||
            !String(
                apiKey
            ).trim()
        ) {
            alert(
                'URL, E-Mail-Adresse und API-Key müssen ausgefüllt sein.'
            );

            return;
        }

        GM_setValue(
            STORAGE.ZULIP_URL,
            normalizeZulipUrl(
                url
            )
        );

        GM_setValue(
            STORAGE.ZULIP_EMAIL,
            String(
                email
            ).trim()
        );

        GM_setValue(
            STORAGE.ZULIP_API_KEY,
            String(
                apiKey
            ).trim()
        );

        cachedOwnUserId =
            null;
    }

    function configureMeetingHosts() {
        const input =
            prompt(
                'Meeting-Domains / Hosts',
                getMeetingHosts().join(
                    '\n'
                )
            );

        if (
            input === null
        ) {
            return;
        }

        const hosts =
            parseMeetingHosts(
                input
            );

        if (
            !hosts.length
        ) {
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

        if (
            text === null
        ) {
            return;
        }

        const emoji =
            prompt(
                'Meeting-Emoji',
                getMeetingStatusEmoji()
            );

        if (
            emoji === null
        ) {
            return;
        }

        if (
            !String(
                text
            ).trim()
        ) {
            alert(
                'Der Meeting-Status darf nicht leer sein.'
            );

            return;
        }

        GM_setValue(
            STORAGE.MEETING_STATUS_TEXT,
            String(
                text
            ).trim()
        );

        GM_setValue(
            STORAGE.MEETING_STATUS_EMOJI,
            String(
                emoji
            ).trim()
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

    function resetPhoneState() {
        GM_deleteValue(
            STORAGE.PHONE_PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.PHONE_STATUS_ACTIVE
        );

        GM_deleteValue(
            STORAGE.PHONE_POLL_LEADER
        );

        alert(
            'Telefon-State wurde zurückgesetzt.'
        );
    }

    function resetAfkState() {
        GM_deleteValue(
            STORAGE.AFK_PREVIOUS_STATUS
        );

        GM_deleteValue(
            STORAGE.AFK_STATUS_ACTIVE
        );

        GM_deleteValue(
            STORAGE.AFK_AUTO_ACTIVE
        );

        GM_deleteValue(
            STORAGE.AFK_ARMED
        );

        GM_deleteValue(
            STORAGE.AFK_RETURN_STARTED_AT
        );

        GM_deleteValue(
            STORAGE.AFK_POLL_LEADER
        );

        alert(
            'AFK-State wurde zurückgesetzt.'
        );
    }

    async function manualRestore() {
        try {
            if (
                isPhoneActive()
            ) {
                return;
            }

            if (
                isMeetingActive()
            ) {
                return;
            }

            if (
                isAfkActive()
            ) {
                await restoreFromAfk();

                return;
            }

            if (
                GM_getValue(
                    STORAGE.CUSTOM_PREVIOUS_STATUS,
                    null
                ) !==
                null
            ) {
                await restorePreviousCustomStatus();

                return;
            }

            if (
                GM_getValue(
                    STORAGE.PREVIOUS_STATUS,
                    null
                ) !==
                null
            ) {
                await restorePreviousStatus({
                    force:
                        true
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
                GM_deleteValue(
                    key
                )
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
        '🧹 Telefon-State zurücksetzen',
        resetPhoneState
    );

    GM_registerMenuCommand(
        '🧹 AFK-State zurücksetzen',
        resetAfkState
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
        '🗑 Konfiguration löschen',
        resetConfiguration
    );


    // ============================================================
    // GLOBAL POLLING
    // ============================================================

    addEventListener(
        'pagehide',

        () => {
            releaseLeader(
                STORAGE.PHONE_POLL_LEADER
            );

            releaseLeader(
                STORAGE.STATUS_SYNC_LEADER
            );

            releaseLeader(
                STORAGE.AFK_POLL_LEADER
            );
        }
    );

    setInterval(
        pollPhoneState,
        PHONE_POLL_INTERVAL_MS
    );

    setInterval(
        syncDndWithCurrentZulipStatus,
        STATUS_SYNC_INTERVAL_MS
    );

    setInterval(
        pollAfkState,
        AFK_POLL_INTERVAL_MS
    );

    pollPhoneState();
    syncDndWithCurrentZulipStatus();
    pollAfkState();


    // ============================================================
    // WEBRTC MEETING DETECTION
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

    if (
        !currentPageIsMeetingHost()
    ) {
        return;
    }

    const win =
        unsafeWindow;

    const OriginalRTCPeerConnection =
        win.RTCPeerConnection ||
        win.webkitRTCPeerConnection;

    if (
        !OriginalRTCPeerConnection
    ) {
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
            if (
                isPhoneActive()
            ) {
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

                return;
            }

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

            await syncDndWithCurrentZulipStatus();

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

    async function meetingEnded(
        reason
    ) {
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
                isPhoneActive();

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

            if (
                phoneActive
            ) {
                if (
                    preMeeting !==
                        null
                ) {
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

            if (
                isAfkActive()
            ) {
                const afk =
                    getAfkPreset();

                await updateZulipStatusFromPreset(
                    afk
                );

                GM_deleteValue(
                    STORAGE.PREVIOUS_STATUS
                );

                GM_deleteValue(
                    STORAGE.MEETING_STATUS_ACTIVE
                );

                await syncDndWithCurrentZulipStatus();

                return;
            }

            if (
                customActive
            ) {
                const current =
                    await getCurrentZulipStatus();

                const custom =
                    getCustomStatusById(
                        GM_getValue(
                            STORAGE.CUSTOM_STATUS_ID,
                            ''
                        )
                    );

                const currentIsCustom =
                    Boolean(
                        custom &&
                        statusMatchesTarget(
                            current,
                            custom
                        )
                    );

                if (
                    isOurMeetingStatus(
                        current
                    )
                    &&
                    preMeeting !==
                        null
                ) {
                    await restoreStatusObject(
                        preMeeting
                    );

                } else if (
                    currentIsCustom
                    &&
                    preMeeting !==
                        null
                ) {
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

                await syncDndWithCurrentZulipStatus();

                return;
            }

            await restorePreviousStatus();

            await syncDndWithCurrentZulipStatus();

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

    async function inspectStats(
        info
    ) {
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

        } catch (_) {
            return;
        }

        let audioTrafficDetected =
            false;

        const currentStats =
            new Map();

        stats.forEach(
            report => {
                if (
                    ![
                        'inbound-rtp',
                        'outbound-rtp'
                    ].includes(
                        report.type
                    )
                    ||
                    report.isRemote
                ) {
                    return;
                }

                const kind =
                    report.kind ||
                    report.mediaType ||
                    'unknown';

                if (
                    kind !==
                        'audio'
                ) {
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

        if (
            audioTrafficDetected
        ) {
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
                    `seit ${Math.round(inactiveFor / 1000)} Sekunden kein Audio-RTP`
                );
            }
        },

        WATCHDOG_INTERVAL_MS
    );

    function startStatsPolling(
        info
    ) {
        if (
            info.interval
        ) {
            return;
        }

        inspectStats(
            info
        );

        info.interval =
            setInterval(
                () =>
                    inspectStats(
                        info
                    ),

                POLL_INTERVAL_MS
            );
    }

    function stopStatsPolling(
        info
    ) {
        if (
            !info.interval
        ) {
            return;
        }

        clearInterval(
            info.interval
        );

        info.interval =
            null;
    }

    function createPeerInfo(
        pc
    ) {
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

    function attachPeerListeners(
        info
    ) {
        info.pc.addEventListener(
            'connectionstatechange',

            () => {
                if (
                    info.pc.connectionState ===
                        'connected'
                ) {
                    startStatsPolling(
                        info
                    );
                }

                if (
                    [
                        'disconnected',
                        'failed',
                        'closed'
                    ].includes(
                        info.pc.connectionState
                    )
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

        attachPeerListeners(
            createPeerInfo(
                pc
            )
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
