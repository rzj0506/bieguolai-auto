// ==UserScript==
// @name         別過來！小怪獸們 转生练级助手
// @namespace    https://github.com/rzj0506/bieguolai-auto
// @version      0.9.2
// @description  越级练级、满级转生、野外楼层狩猎、每日副本、竞技场、世界王和断线重进。
// @match        https://bieguolai.com/*
// @match        https://www.bieguolai.com/*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @inject-into  page
// @noframes
// @updateURL    https://raw.githubusercontent.com/rzj0506/bieguolai-auto/main/bieguolai-auto.user.js
// @downloadURL  https://raw.githubusercontent.com/rzj0506/bieguolai-auto/main/bieguolai-auto.user.js
// ==/UserScript==

(() => {
    'use strict';

    const panelId = 'bieguolai-leveling-assistant';
    const settingsKey = panelId + ':settings';
    const reconnectKey = panelId + ':reconnect';
    const reconnectInterval = 5 * 60 * 1000;
    if (document.getElementById(panelId)) return;

    const element = selector => document.querySelector(selector);
    const shown = node => Boolean(node && !node.hidden && node.getClientRects().length);
    const capital = { key: 'town', name: '普隆王都' };
    const portalRange = 30;
    const monsterLevelLead = 10;
    const maxPotionMinutes = 120;
    const bossApproachRange = 420;
    const bossPursuitRange = 660;
    const bossSafeRange = 760;
    const dodgeMargin = 22;
    const saved = loadSettings();
    const savedPosition = saved.position;
    const settings = {
        leveling: saved.leveling !== false,
        includeBasements: saved.includeBasements === true,
        auto: saved.auto !== false,
        reconnect: saved.reconnect !== false,
        returnOnDeath: saved.returnOnDeath !== false,
        avoidBoss: saved.avoidBoss === true,
        avoidAreaDamage: saved.avoidAreaDamage !== false,
        kiteBoss: saved.kiteBoss !== false,
        dailyDungeon: saved.dailyDungeon === true,
        arena: saved.arena === true,
        worldBoss: saved.worldBoss === true,
        dungeonMap: typeof saved.dungeonMap === 'string' ? saved.dungeonMap : 'dv',
        dungeonDifficulty: Number.isInteger(saved.dungeonDifficulty) ? saved.dungeonDifficulty : 0,
        huntMap: typeof saved.huntMap === 'string' ? saved.huntMap : '',
        huntTargets: Object.assign(Object.create(null), saved.huntTargets),
        collapsed: saved.collapsed === true,
        position: Number.isFinite(savedPosition?.x) && Number.isFinite(savedPosition?.y) ? savedPosition : null,
        potions: [0, 1].map(index => {
            const slot = saved.potions?.[index];
            return {
                kind: typeof slot?.kind === 'string' ? slot.kind : '',
                minutes: potionMinutes(slot?.minutes),
            };
        }),
    };
    if (settings.potions[0].kind === settings.potions[1].kind) settings.potions[1].kind = '';
    let reconnect = settings.reconnect ? loadReconnect() : null;
    let enabled = reconnect !== null;
    let characterSlot = reconnect?.target?.slot ?? null;
    let enteredCharacter = false;
    let travel = null;
    let deathReturn = null;
    let dungeonEntry = null;
    let dailyRun = null;
    let nextDungeonAction = 0;
    let nextQuotaRequest = 0;
    let dungeonQuotaDay = '';
    let dungeonQuotaCap = 3;
    let dungeonPickerOwned = false;
    const dungeonPickerSelector = '#win.on[data-w="dgn"]';
    const dungeonDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' });
    let activityPanel = '';
    let nextActivityAction = 0;
    let nextWorldBossAction = 0;
    const activityStatus = {
        arena: { day: '', pending: null, nextRequest: 0 },
        wb: { day: '', pending: null, nextRequest: 0 },
    };
    let bossEscape = null;
    let damageDodge = null;
    let bossKite = null;
    let fieldMovementHookInstalled = false;
    let hunt = null;
    let combatHooksInstalled = false;
    const landingRadii = new WeakMap();
    let rebirthWalk = null;
    let nextRebirthAction = 0;
    let nextAutoAction = 0;
    const nextPotionAttempt = new Map();
    let rebirthConfirmation = null;
    const panel = mountPanel();

    function potionMinutes(value) {
        return Number.isFinite(value) ? Math.max(0, Math.min(maxPotionMinutes, Math.floor(value))) : 1;
    }

    function loadSettings() {
        try {
            return JSON.parse(localStorage.getItem(settingsKey)) ?? {};
        } catch {
            return {};
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(settingsKey, JSON.stringify(settings));
        } catch {
            // The current settings can still be used if local storage is blocked.
        }
    }

    function loadReconnect() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(reconnectKey));
            if (!saved || !Number.isFinite(saved.retryAt) || saved.retryAt < 0) return null;
            const target = saved.target;
            const validTarget = Number.isInteger(target?.slot) && target.slot >= 0
                && typeof target.name === 'string' && target.name.length > 0
                && typeof target.account === 'string' && target.account.length > 0;
            return {
                target: validTarget ? target : null,
                retryAt: saved.retryAt,
                stage: ['account', 'character'].includes(saved.stage) ? saved.stage : '',
            };
        } catch {
            return null;
        }
    }

    function saveReconnect() {
        try {
            if (reconnect) sessionStorage.setItem(reconnectKey, JSON.stringify(reconnect));
            else sessionStorage.removeItem(reconnectKey);
        } catch {
            // Retrying still works until the tab is reloaded.
        }
    }

    function syncReconnect() {
        if (enabled && settings.reconnect) reconnect ??= { target: null, retryAt: 0, stage: '' };
        else reconnect = null;
        saveReconnect();
    }

    function mountPanel() {
        const host = document.createElement('div');
        host.id = panelId;
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = [
            '<style>',
            ':host{position:fixed;z-index:2147483647;color:#edf4fa;font:13px/1.4 system-ui,sans-serif;color-scheme:dark}',
            'section{box-sizing:border-box;width:268px;max-width:100vw;border:1px solid #486079;border-radius:10px;background:#182534;box-shadow:0 4px 18px #0006}',
            'section:has(main[hidden]){width:max-content}',
            'header{display:flex;align-items:center;gap:6px;padding:8px 10px;cursor:grab;touch-action:none;user-select:none}',
            'header[data-dragging]{cursor:grabbing}',
            'header strong{flex:1}',
            'main{box-sizing:border-box;max-height:calc(100dvh - 48px);overflow:auto;overscroll-behavior:contain;border-top:1px solid #334759;display:grid;padding:8px 10px;gap:6px}',
            'main[hidden]{display:none}',
            'button{padding:3px 10px;border:1px solid #9dd7d2;border-radius:5px;background:#9dd7d2;color:#122b32;font:inherit;cursor:pointer}',
            'button[aria-pressed=true]{background:#263e4a;color:#c7fef3}',
            '#fold{padding-inline:6px;border-color:#486079;background:#263e4a;color:#edf4fa}',
            'label{display:flex;align-items:center;gap:5px;cursor:pointer}',
            'input{margin:0;accent-color:#9dd7d2}',
            'fieldset{min-width:0;margin:3px 0 0;padding:6px;border:1px solid #486079;border-radius:6px;display:grid;gap:5px}',
            'legend{padding:0 4px}',
            '.hunt-select{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px}',
            '#hunt-targets{display:grid;gap:5px}',
            '#hunt-targets[hidden]{display:none}',
            '.potion{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:4px}',
            'select,input[type=number]{box-sizing:border-box;min-width:0;border:1px solid #486079;border-radius:4px;background:#223448;color:inherit;font:inherit;padding:2px 3px}',
            'input[type=number]{width:4em}',
            'small{color:#c5d3e2;font-size:11px}',
            'output{color:#c5d3e2;overflow-wrap:anywhere}',
            '</style>',
            '<section aria-label="转生练级助手"><header title="拖动移动悬浮框"><strong>转生练级助手</strong>',
            '<button id="fold" type="button" aria-controls="controls"></button>',
            `<button id="toggle" type="button" aria-pressed="${enabled}">${enabled ? '停止' : '启动'}</button></header>`,
            '<main id="controls"><label><input type="checkbox" data-setting="leveling">自动选图、满级转生</label>',
            '<label><input type="checkbox" data-setting="includeBasements">自动选图含地下二层</label>',
            '<label><input type="checkbox" data-setting="auto">维持自动战斗</label>',
            '<label><input type="checkbox" data-setting="reconnect">掉线后每 5 分钟尝试重进</label>',
            '<label><input type="checkbox" data-setting="returnOnDeath">野外倒下自动回城</label>',
            '<label><input type="checkbox" data-setting="avoidBoss">避开首领和小首领</label>',
            '<label><input type="checkbox" data-setting="avoidAreaDamage">自动躲避范围伤害</label>',
            '<label><input type="checkbox" data-setting="kiteBoss">自动风筝首领和小首领</label>',
            '<fieldset><legend>每日副本</legend>',
            '<label><input type="checkbox" data-setting="dailyDungeon">自动打完每日奖励场次</label>',
            '<label class="hunt-select">副本<select id="daily-dungeon-map" disabled></select></label>',
            '<label class="hunt-select">难度<select id="daily-dungeon-difficulty" disabled></select></label>',
            '<small id="daily-dungeon-status" hidden></small>',
            '</fieldset>',
            '<fieldset><legend>竞技场与世界王</legend>',
            '<label><input type="checkbox" data-setting="arena">自动竞技场，免费用完后买次数</label>',
            '<label><input type="checkbox" data-setting="worldBoss">自动完成每日世界王</label>',
            '</fieldset>',
            '<fieldset><legend>指定狩猎</legend>',
            '<label class="hunt-select">野外地图<select id="hunt-map"><option value="">按等级自动选图</option></select></label>',
            '<div id="hunt-targets" hidden>',
            '<label class="hunt-select">普通怪<select id="hunt-mob"></select></label>',
            '<label><input type="checkbox" id="hunt-mini"><span id="hunt-mini-name"></span></label>',
            '<label><input type="checkbox" id="hunt-boss"><span id="hunt-boss-name"></span></label>',
            '</div></fieldset>',
            '<fieldset><legend>自动喝特殊药水</legend>',
            ...settings.potions.map((slot, index) => {
                const number = index + 1;
                return `<div class="potion"><label for="potion-${number}">栏位 ${number}</label>`
                    + `<select id="potion-${number}"><option value="">关闭</option></select>`
                    + `<label><input type="number" aria-label="栏位 ${number} 的续喝分钟数" min="0" max="${maxPotionMinutes}" step="1" value="${slot.minutes}">分</label></div>`;
            }),
            '<small>剩余时间不超过设定值时续喝，0 表示到期后喝。</small></fieldset>',
            '<output aria-live="polite">已停止</output></main></section>',
        ].join('');
        const header = root.querySelector('header');
        const fold = root.querySelector('#fold');
        const main = root.querySelector('#controls');
        const toggle = root.querySelector('#toggle');
        const status = root.querySelector('output');
        const potionRows = [...root.querySelectorAll('.potion')];
        const potionSelects = potionRows.map(row => row.querySelector('select'));
        const mapSelect = root.querySelector('#hunt-map');
        const dungeonMap = root.querySelector('#daily-dungeon-map');
        const dungeonDifficulty = root.querySelector('#daily-dungeon-difficulty');
        const dungeonStatus = root.querySelector('#daily-dungeon-status');
        const targetsPanel = root.querySelector('#hunt-targets');
        const mobSelect = root.querySelector('#hunt-mob');
        const bossControls = ['mini', 'boss'].map(kind => ({
            kind,
            checkbox: root.querySelector(`#hunt-${kind}`),
            name: root.querySelector(`#hunt-${kind}-name`),
        }));
        let fieldOptions = null;
        let dungeonOptions = null;
        let potionOptions = null;
        let drag = null;

        function placePanel(x, y) {
            const xLimit = Math.max(0, window.innerWidth - host.offsetWidth);
            const yLimit = Math.max(0, window.innerHeight - host.offsetHeight);
            const position = {
                x: Math.min(Math.max(0, Math.round(x)), xLimit),
                y: Math.min(Math.max(0, Math.round(y)), yLimit),
            };
            host.style.left = `${position.x}px`;
            host.style.top = `${position.y}px`;
            return position;
        }

        function restorePosition() {
            const position = settings.position ?? { x: 12, y: window.innerHeight * 0.34 };
            placePanel(position.x, position.y);
        }

        function renderFold() {
            main.hidden = settings.collapsed;
            fold.setAttribute('aria-expanded', String(!settings.collapsed));
            fold.textContent = settings.collapsed ? '展开' : '折叠';
            restorePosition();
        }

        function syncPotionOptions() {
            if (typeof SPOT !== 'object' || !SPOT || potionOptions === SPOT) return;
            potionOptions = SPOT;
            potionSelects.forEach((select, index) => {
                select.replaceChildren(new Option('关闭', ''));
                for (const [kind, potion] of Object.entries(SPOT)) {
                    select.add(new Option(potion.n, kind));
                }
                const kind = settings.potions[index].kind;
                select.value = Object.hasOwn(SPOT, kind) ? kind : '';
            });
            updatePotionControls();
        }

        function updatePotionControls() {
            potionSelects.forEach((select, index) => {
                const otherKind = settings.potions[1 - index].kind;
                for (const option of select.options) {
                    option.disabled = Boolean(option.value) && option.value === otherKind;
                }
                potionRows[index].querySelector('input').disabled = !select.value;
            });
        }

        function syncDungeonOptions() {
            if (typeof DGN !== 'object' || !DGN || typeof DGD === 'undefined' || !Array.isArray(DGD) || dungeonOptions === DGN) return;
            dungeonOptions = DGN;
            dungeonMap.replaceChildren(...Object.entries(DGN).map(([key, map]) => new Option(map.n, key)));
            dungeonDifficulty.replaceChildren(...DGD.map((difficulty, index) => new Option(difficulty.n, String(index))));
            if (!Object.hasOwn(DGN, settings.dungeonMap)) settings.dungeonMap = Object.keys(DGN)[0];
            if (!DGD[settings.dungeonDifficulty]) settings.dungeonDifficulty = 0;
            dungeonMap.value = settings.dungeonMap;
            dungeonDifficulty.value = String(settings.dungeonDifficulty);
            dungeonMap.disabled = false;
            dungeonDifficulty.disabled = false;
        }

        dungeonMap.addEventListener('change', () => {
            settings.dungeonMap = dungeonMap.value;
            saveSettings();
            safelyTick();
        });
        dungeonDifficulty.addEventListener('change', () => {
            settings.dungeonDifficulty = Number(dungeonDifficulty.value);
            saveSettings();
            safelyTick();
        });

        function renderHuntTargets() {
            const map = FLD[mapSelect.value];
            targetsPanel.hidden = !map;
            if (!map) return;
            const savedTargets = settings.huntTargets[mapSelect.value];
            const nameWithLevel = ([id, level]) => `${MON[id]?.n ?? '怪物 ' + id} · ${level} 级`;
            mobSelect.replaceChildren(new Option('关闭', ''));
            for (const monster of map.mon) mobSelect.add(new Option(nameWithLevel(monster), String(monster[0])));
            mobSelect.value = String(configuredTargets(mapSelect.value).mob ?? '');
            for (const { kind, checkbox, name } of bossControls) {
                const title = kind === 'mini' ? '小首领' : '首领';
                name.textContent = map[kind] ? `${title} · ${nameWithLevel(map[kind])}` : `${title} · 无`;
                checkbox.disabled = !map[kind];
                checkbox.checked = Boolean(map[kind] && savedTargets?.[kind] === true);
            }
        }

        function syncHuntOptions() {
            if (typeof FLD !== 'object' || !FLD || typeof WN !== 'object' || !WN
                || typeof MON !== 'object' || !MON || fieldOptions === FLD) return;
            fieldOptions = FLD;
            mapSelect.replaceChildren(new Option('按等级自动选图', ''));
            for (const key of Object.getOwnPropertyNames(FLD)) {
                const map = FLD[key];
                if (worldField(key)) mapSelect.add(new Option(`${map.n} · ${map.lv} 级`, key));
            }
            mapSelect.value = worldField(settings.huntMap) ? settings.huntMap : '';
            renderHuntTargets();
        }

        function saveHuntTargets() {
            if (!mapSelect.value) return;
            const targets = { mob: mobSelect.value ? Number(mobSelect.value) : null };
            for (const { kind, checkbox } of bossControls) targets[kind] = checkbox.checked;
            settings.huntTargets[mapSelect.value] = targets;
            stopHunting();
            stopBossKite();
            saveSettings();
            safelyTick();
        }

        mapSelect.addEventListener('change', () => {
            settings.huntMap = mapSelect.value;
            stopHunting();
            stopBossKite();
            if (!deathReturn) cancelNavigation();
            renderHuntTargets();
            restorePosition();
            saveSettings();
            safelyTick();
        });
        mobSelect.addEventListener('change', saveHuntTargets);
        for (const { checkbox } of bossControls) checkbox.addEventListener('change', saveHuntTargets);

        fold.addEventListener('click', () => {
            settings.collapsed = !settings.collapsed;
            renderFold();
            saveSettings();
        });
        header.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0 || drag || event.target.closest('button')) return;
            const { left, top } = host.getBoundingClientRect();
            drag = { id: event.pointerId, xOffset: event.clientX - left, yOffset: event.clientY - top };
            header.setPointerCapture(drag.id);
            header.dataset.dragging = '';
        });
        header.addEventListener('pointermove', event => {
            if (!drag || event.pointerId !== drag.id) return;
            settings.position = placePanel(event.clientX - drag.xOffset, event.clientY - drag.yOffset);
        });
        function finishDrag(event) {
            if (!drag || event.pointerId !== drag.id) return;
            drag = null;
            delete header.dataset.dragging;
            saveSettings();
        }
        header.addEventListener('pointerup', finishDrag);
        header.addEventListener('pointercancel', finishDrag);
        header.addEventListener('lostpointercapture', finishDrag);
        window.addEventListener('resize', restorePosition);

        toggle.addEventListener('click', () => setEnabled(!enabled));
        for (const box of root.querySelectorAll('[data-setting]')) {
            const name = box.dataset.setting;
            box.checked = settings[name];
            box.addEventListener('change', () => {
                settings[name] = box.checked;
                saveSettings();
                if (name === 'reconnect') syncReconnect();
                if (!deathReturn && ((name === 'leveling' && !box.checked) || name === 'includeBasements')) cancelNavigation();
                if (name === 'returnOnDeath' && !box.checked && deathReturn) {
                    cancelNavigation();
                    deathReturn = null;
                }
                if (name === 'avoidBoss' && !box.checked) stopBossEscape();
                if (name === 'avoidAreaDamage' && !box.checked) stopDamageDodge();
                if (name === 'kiteBoss' && !box.checked) stopBossKite();
                if (name === 'dailyDungeon' && !box.checked) clearDailyDungeon();
                if (name === 'arena' && !box.checked) closeActivityPanel('arena');
                if (name === 'worldBoss' && !box.checked) closeActivityPanel('wb');
                safelyTick();
            });
        }
        potionRows.forEach((row, index) => {
            const slot = settings.potions[index];
            const select = potionSelects[index];
            const minutes = row.querySelector('input');
            select.addEventListener('change', () => {
                slot.kind = select.value;
                updatePotionControls();
                saveSettings();
                safelyTick();
            });
            minutes.addEventListener('change', () => {
                slot.minutes = potionMinutes(minutes.valueAsNumber);
                minutes.value = slot.minutes;
                saveSettings();
                safelyTick();
            });
        });
        for (const event of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'wheel', 'keydown', 'keyup']) {
            root.addEventListener(event, e => e.stopPropagation());
        }
        document.body.append(host);
        renderFold();
        updatePotionControls();
        return { toggle, status, dungeonStatus, syncPotionOptions, syncHuntOptions, syncDungeonOptions };
    }

    function report(message) {
        if (panel.status.textContent !== message) panel.status.textContent = message;
    }

    function setEnabled(value, message = '已停止') {
        enabled = value;
        characterSlot = null;
        enteredCharacter = false;
        syncReconnect();
        panel.toggle.setAttribute('aria-pressed', String(value));
        panel.toggle.textContent = value ? '停止' : '启动';
        if (value) safelyTick();
        else {
            clearRun();
            report(message);
        }
    }

    function clearRun() {
        cancelNavigation();
        deathReturn = null;
        stopBossEscape();
        stopDamageDodge();
        stopHunting();
        stopBossKite();
        clearDailyDungeon();
        closeActivityPanel();
        for (const status of Object.values(activityStatus)) status.day = '';
        nextActivityAction = 0;
        nextWorldBossAction = 0;
    }

    function rememberCharacter() {
        if (!reconnect || typeof ACC === 'undefined' || !ACC.name) return;
        const name = store.list[store.cur]?.name;
        if (!name) return;
        const target = reconnect.target;
        if (target?.account === ACC.name && target.slot === store.cur && target.name === name && !reconnect.retryAt) return;
        reconnect.target = { account: ACC.name, slot: store.cur, name };
        reconnect.retryAt = 0;
        reconnect.stage = '';
        saveReconnect();
    }

    function reportReconnectWait(now, action) {
        const seconds = Math.ceil((reconnect.retryAt - now) / 1000);
        report(`${action} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
    }

    function clickToReconnect(button, now, stage, message) {
        reconnect.stage = stage;
        reconnect.retryAt = now + reconnectInterval;
        saveReconnect();
        report(message);
        button.click();
    }

    function retryLogin(now) {
        const form = element('#lgn');
        const error = element('#lgn #le')?.textContent ?? '';
        if (/別的地方登入|被管理員請出|被管理員停權|同一個網路最多只能/.test(error)) {
            return setEnabled(false, '游戏要求手动处理登录，脚本已停止');
        }
        if (form?.dataset.v !== 'me') return report('等待手动登录或返回欢迎页');
        const account = element('#lgn .who')?.textContent.trim();
        if (!account) return report('等待欢迎页加载');
        if (reconnect.target && reconnect.target.account !== account) {
            return setEnabled(false, '账号已切换，脚本已停止');
        }
        if (!reconnect.retryAt) {
            clearRun();
            reconnect.retryAt = now + reconnectInterval;
            saveReconnect();
        }
        if (now < reconnect.retryAt) return reportReconnectWait(now, '下次尝试进入游戏');
        const button = element('#lgn #enter');
        if (!shown(button) || button.disabled || button.getAttribute('aria-disabled') === 'true'
            || button.textContent.replace(/\s+/g, '') !== '進入遊戲') {
            return report('等待「進入遊戲」按钮可用');
        }
        clickToReconnect(button, now, 'account', '正在尝试进入游戏');
    }

    function retryCharacter(now) {
        const { target, stage } = reconnect;
        if (typeof ACC === 'undefined' || !ACC.name || typeof store === 'undefined' || !Array.isArray(store?.list)) {
            return report('等待角色列表加载');
        }
        const account = ACC.name;
        if (target && target.account !== account) return setEnabled(false, '账号已切换，脚本已停止');

        const characters = store.list.flatMap((character, slot) => character?.name ? [{ name: character.name, slot }] : []);
        const selected = target
            ? characters.find(character => character.name === target.name)
            : characters.length === 1 ? characters[0] : null;
        if (!selected) {
            if (target) return setEnabled(false, '原角色无法确认，请手动选择后重新启动助手');
            return report(characters.length ? '有多个角色，请先手动进入要记住的角色' : '等待可进入的角色');
        }

        if (stage === 'character' && now < reconnect.retryAt) return reportReconnectWait(now, '下次尝试进入原角色');
        const button = element(`#slots button[data-g="${selected.slot}"]`);
        if (!shown(button) || button.disabled) return report('等待「進入主城」按钮可用');
        reconnect.target = { account, name: selected.name, slot: selected.slot };
        characterSlot = selected.slot;
        clickToReconnect(button, now, 'character', '正在进入原角色');
    }

    function cancelNavigation() {
        const stopped = travel;
        travel = null;
        if (typeof G !== 'undefined' && G && stopped?.actor === G) {
            if (G.dest === stopped.route) G.dest = null;
            if (stopped.pausedAuto && ordinaryField(G) && !deathReturn && settings.auto && !G.dead && !G.auto && !paused) {
                setCombatAuto(true);
            }
        }
        if (rebirthWalk && typeof state !== 'undefined' && state === 'town' && Tn.to === rebirthWalk) {
            Tn.to = null;
            Tn.path = [];
        }
        rebirthWalk = null;
    }

    function setCombatAuto(active) {
        if (state !== 'play' || !G?.field || G.dead || Boolean(G.auto) === active) return false;
        if (typeof setAuto === 'function') {
            setAuto(active ? 1 : 0);
        } else {
            const button = activityButton('#fauto');
            if (!button || button.getAttribute('aria-pressed') !== String(!active)) return false;
            button.click();
        }
        return Boolean(G?.auto) === active;
    }

    function keepAuto(now, hunting = false) {
        if (!settings.auto && !hunting) return '可开始练级';
        if (G.auto) return '自动战斗中';
        if (now >= nextAutoAction) {
            nextAutoAction = now + 1600;
            setCombatAuto(true);
        }
        return G.auto ? '自动战斗中' : '等待游戏自动战斗就绪';
    }

    function ordinaryField(actor) {
        return Boolean(actor && !actor.dg && !actor.tw && !actor.pv && worldField(actor.field));
    }

    function dungeonField(actor) {
        return Boolean(actor?.dg && !actor.dg.wb && !actor.dg.zt && !actor.pv);
    }

    function activeCombatField(actor) {
        return ordinaryField(actor) || (dungeonField(actor) && actor.dg.st === 1) || activityFight(actor);
    }

    function activityFight(actor) {
        if (settings.arena && actor?.pv?.st === 'fight') return true;
        return Boolean(settings.worldBoss && actor?.dg?.wb && typeof WB === 'object' && WB?.st === 2);
    }

    function activityButton(selector) {
        const button = element(selector);
        return shown(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' ? button : null;
    }

    function closeActivityPanel(name = activityPanel) {
        if (!name || activityPanel !== name) return;
        if (element(`#win.on[data-w="${name}"]`) && typeof closeWin === 'function') closeWin();
        activityPanel = '';
    }

    function activityDataReady(name, snapshot, operation, now) {
        const today = dungeonDate.format(typeof svNow === 'function' ? svNow() : Date.now());
        const status = activityStatus[name];
        const day = ACC.name + ':' + today;
        if (status.day !== day) {
            status.day = day;
            status.pending = snapshot;
            status.nextRequest = 0;
        }
        if (snapshot && snapshot !== status.pending) return true;
        if (now >= status.nextRequest && typeof ntS === 'function') {
            status.nextRequest = now + 15000;
            ntS([name === 'arena' ? 'pv' : 'wb', operation]);
        }
        return false;
    }

    function nextArenaOpponent() {
        const list = Array.isArray(PV.L) ? PV.L.filter(opponent => Number.isSafeInteger(Number(opponent?.i))) : [];
        const rank = PV.st.rk;
        const canAdvance = list.filter(opponent => rank > 0 && opponent.rk < rank);
        return (canAdvance.length ? canAdvance : list)
            .sort((a, b) => (a.cp ?? Infinity) - (b.cp ?? Infinity) || a.rk - b.rk)[0];
    }

    function activityEntryStep(character, now, inTown, inField) {
        if ((!settings.arena && !settings.worldBoss) || (!inTown && !inField)
            || typeof ACC !== 'object' || ACC?.mode !== 'net' || typeof NET !== 'object' || !NET?.ok) return '';
        if (activityPanel === 'arena' && settings.arena && typeof PV === 'object' && PV?.busy) {
            if (now >= nextActivityAction + 12000 && typeof ntS === 'function') {
                nextActivityAction = now + 1200;
                ntS(['pv', 'st']);
            }
            return '等待竞技场响应';
        }
        const arena = settings.arena && !ACC.gs && typeof PV === 'object' && PV
            && activityDataReady('arena', PV.st, 'st', now) ? PV.st : null;
        const worldBoss = settings.worldBoss && typeof WB === 'object' && WB
            && typeof wbDyOn === 'function' && typeof wbOkLv === 'function' && wbOkLv(character.lv, character.rb)
            && activityDataReady('wb', WB.top, 'top', now) && !wbDyOn() && typeof wbO === 'function' && wbO()
            && (typeof wbLeft !== 'function' || wbLeft() > 185);
        const canBuy = arena?.bl > 0 && Number.isFinite(arena.cost) && arena.cost > 0 && store.bank.c >= arena.cost;
        const name = worldBoss ? 'wb' : arena && (arena.fl + arena.bu > 0 || canBuy) ? 'arena' : '';
        if (activityPanel && activityPanel !== name) closeActivityPanel();
        if (!name) return '';
        const label = name === 'wb' ? '世界王' : '竞技场';
        if (!inTown) return label + ' · ' + travelTo(capital, now);
        if (!townReady()) return '等待主城加载';
        if (now < nextActivityAction) return '等待进入' + label;

        const picker = element(`#win.on[data-w="${name}"]`);
        if (paused || otherDialog() || element('#world.on') || (!picker && element('#win.on'))) return '等待游戏窗口关闭';
        if (!picker) {
            nextActivityAction = now + 1200;
            openWin(name);
            activityPanel = name;
            return '正在打开' + label;
        }

        if (name === 'wb') {
            const enter = activityButton('#win.on[data-w="wb"] #wbin');
            if (!enter) return '等待世界王入口';
            nextActivityAction = now + 6000;
            activityPanel = '';
            enter.click();
            return '正在进入世界王';
        }

        if (arena.fl === 0 && arena.bu === 0 && canBuy) {
            const buy = activityButton('#win.on[data-w="arena"] #pvbuy');
            if (buy) {
                nextActivityAction = now + 1300;
                activityPanel = 'arena';
                buy.click();
                return `购买 1 次竞技场挑战 · ${arena.cost.toLocaleString()} 金币`;
            }
        }
        const opponent = nextArenaOpponent();
        const challenge = opponent && activityButton(`#win.on[data-w="arena"] button[data-pvgo="${Number(opponent.i)}"]`);
        if (challenge && arena.fl + arena.bu > 0) {
            nextActivityAction = now + 2000;
            activityPanel = 'arena';
            challenge.click();
            return '正在进入竞技场';
        }
        const challengeTab = activityButton('#win.on[data-w="arena"] [data-pvt="c"][aria-selected="false"]');
        if (challengeTab) {
            nextActivityAction = now + 700;
            challengeTab.click();
        }
        return '等待竞技场挑战按钮';
    }

    function activityCombatStep(character, now, autoPotions) {
        const arena = G?.pv;
        if (arena) {
            if (!settings.arena) return '竞技场中';
            activityPanel = '';
            if (arena.st === 'end') {
                activityButton('#modal.on .pvres #pvb1')?.click();
                return '竞技场结算，返回主城';
            }
            if (arena.st !== 'fight') return '等待竞技场开始';
        } else {
            if (!G?.dg?.wb) return '';
            if (!settings.worldBoss || typeof WB !== 'object' || !WB) return '世界王场地';
            activityPanel = '';
            if (WB.st === 0) {
                let claimed = typeof wbDyOn === 'function' && wbDyOn();
                const result = activityButton('#modal.on .wbres #wbx');
                if (result) {
                    if (!claimed) {
                        claimed = shown(element('#modal.on .wbres .wbdy'));
                        activityStatus.wb.pending = WB.top;
                        activityStatus.wb.nextRequest = 0;
                        activityDataReady('wb', WB.top, 'top', now);
                    }
                    result.click();
                    nextWorldBossAction = now + 20000;
                }
                if (paused || otherDialog() || element('#win.on') || element('#world.on')) return '等待世界王窗口关闭';
                if (claimed && typeof goTown === 'function') {
                    goTown();
                    return '世界王日奖已领，返回主城';
                }
                if (now >= nextWorldBossAction && typeof NET === 'object' && NET?.ok) {
                    const start = activityButton('#wbgo');
                    if (start) {
                        nextWorldBossAction = now + 8000;
                        start.click();
                    }
                }
                return '准备开始世界王挑战';
            }
            nextWorldBossAction = now + 3500;
            if (WB.st !== 2) return '等待世界王开打';
        }

        const label = arena ? '竞技场' : '世界王';
        if (G.dead) return label + (arena ? ' · 等待结算' : ' · 等待原地复活');
        if (paused || otherDialog() || element('#win.on') || element('#world.on')) return label + ' · 等待游戏窗口关闭';
        installCombatHooks();
        if (settings.avoidAreaDamage) {
            installFieldMovementHook();
            if (dodgeAreaDamage(G, now)) return label + ' · 正在躲避范围伤害';
        }
        if (!arena && autoPotions) keepPotions(character, now);
        return label + ' · ' + keepAuto(now, true);
    }

    function reportDungeon(message) {
        panel.dungeonStatus.hidden = !message;
        if (panel.dungeonStatus.textContent !== message) panel.dungeonStatus.textContent = message;
    }

    function clearDailyDungeon() {
        if (dungeonEntry || dungeonPickerOwned) nextDungeonAction = performance.now() + 12000;
        dungeonEntry = null;
        dailyRun = null;
        dungeonPickerOwned = false;
        reportDungeon('');
    }

    function remainingDailyDungeons(now) {
        const today = dungeonDate.format(typeof svNow === 'function' ? svNow() : Date.now());
        if (dungeonQuotaDay !== today) {
            dungeonQuotaDay = today;
            dungeonQuotaCap = 3;
            nextQuotaRequest = 0;
        }
        if (typeof NET !== 'object' || !NET?.ok || typeof GA !== 'object' || !GA) return null;
        if (now >= nextQuotaRequest && typeof ntS === 'function') {
            nextQuotaRequest = now + 30000;
            ntS(['ga', 'bal']);
        }
        return GA.ld && Number.isInteger(GA.dl) && GA.dl >= 0 && GA.dl <= 3 ? Math.min(GA.dl, dungeonQuotaCap) : null;
    }

    function runningDailyDungeon(actor) {
        return settings.dailyDungeon && dailyRun?.actor === actor;
    }

    function avoidsBosses(actor) {
        return settings.avoidBoss && ordinaryField(actor);
    }

    function registerDungeonRun(actor) {
        if (!settings.dailyDungeon || actor.dg.n !== 1 || dailyRun?.actor === actor) return;
        const { k, d, nr } = actor.dg;
        const entered = dungeonEntry?.map === k && dungeonEntry.difficulty === d;
        if (entered) {
            dungeonQuotaCap = Math.min(dungeonQuotaCap, nr ? 0 : dungeonEntry.remaining - 1);
            dungeonEntry = null;
            dungeonPickerOwned = false;
            nextQuotaRequest = 0;
        }
        if (entered || (!nr && k === settings.dungeonMap && d === settings.dungeonDifficulty)) dailyRun = { actor, exit: null };
    }

    function finishDailyDungeon(actor, now) {
        if (!runningDailyDungeon(actor)) return;
        const button = element('#modal.on.rm .box:has(.twr) #rv');
        if (!shown(button) || button.disabled || dailyRun.exit === button) return;
        dailyRun.exit = button;
        nextDungeonAction = now + 1200;
        nextQuotaRequest = 0;
        button.click();
    }

    function dailyDungeonStep(character, now, inTown, inField) {
        if (!settings.dailyDungeon || (!inTown && !inField)) return '';
        if (dailyRun) dailyRun = null;
        const remaining = remainingDailyDungeons(now);
        if (remaining === null) {
            reportDungeon('等待读取今日奖励次数');
            return '';
        }
        reportDungeon(`今日奖励场次剩余 ${remaining}／3`);
        const picker = element(dungeonPickerSelector);
        if (!picker) dungeonPickerOwned = false;
        if (dungeonEntry) {
            if (now < dungeonEntry.expires) return '等待进入每日副本';
            dungeonEntry = null;
            nextDungeonAction = now + 5000;
            nextQuotaRequest = 0;
            return '等待副本入口响应';
        }
        if (remaining === 0) {
            if (picker && dungeonPickerOwned && typeof closeWin === 'function') closeWin();
            dungeonPickerOwned = false;
            return '';
        }

        const map = settings.dungeonMap;
        const difficulty = settings.dungeonDifficulty;
        if (typeof DGN !== 'object' || !DGN?.[map] || typeof dgOk !== 'function' || typeof openWin !== 'function') return '';
        if (!dgOk(difficulty, character.lv, character.rb)) {
            reportDungeon('角色尚未达到所选副本难度的进入条件');
            return '';
        }
        if (!inTown) return travelTo(capital, now);
        if (!townReady()) return '等待主城加载';
        if (now < nextDungeonAction) return '等待进入每日副本';
        if (paused || element('#world.on') || (!picker && element('#win.on'))) return '等待游戏窗口关闭';
        if (!picker) {
            nextDungeonAction = now + 1000;
            openWin('dgn');
            dungeonPickerOwned = Boolean(element(dungeonPickerSelector));
            return '正在打开副本界面';
        }

        const mapButton = [...picker.querySelectorAll('.dgm [data-k]')].find(button => button.dataset.k === map);
        const difficultyButton = [...picker.querySelectorAll('.dgd [data-d]')].find(button => Number(button.dataset.d) === difficulty);
        if (!shown(mapButton) || !shown(difficultyButton)) return '等待副本地图和难度';
        const choice = [mapButton, difficultyButton].find(button => button.getAttribute('aria-pressed') !== 'true');
        if (choice) {
            nextDungeonAction = now + 300;
            choice.click();
            return '正在选择每日副本';
        }
        const enter = picker.querySelector('#dgs');
        if (!shown(enter) || enter.disabled) return '等待单人进入按钮';
        dungeonEntry = { map, difficulty, remaining, expires: now + 16000 };
        enter.click();
        return '正在单人进入每日副本';
    }

    function handleFieldDeath(character) {
        stopHunting();
        stopDamageDodge();
        stopBossKite();
        if (!settings.returnOnDeath) return report('角色已倒下，等待手动回城');
        cancelNavigation();
        stopBossEscape();
        const wing = element('#modal.on .rsd #rv');
        if (!shown(wing)) return report('角色已倒下，等待回城选项');

        const useWing = !wing.disabled && character.pot?.wing > 0;
        const button = useWing ? wing : element('#modal.on .rsd #ag');
        if (!shown(button) || button.disabled) return report('角色已倒下，等待复活选项');
        if (deathReturn?.button === button) return;

        deathReturn = { button };
        report(useWing ? '正在使用蝴蝶翅膀回城' : '正在免费复活，随后前往回城传送点');
        button.click();
    }

    function isMiniBoss(monster) {
        return Boolean(monster?.mini || monster?.kind === 5);
    }

    function isBoss(monster) {
        return Boolean(monster?.d?.boss || monster?.kind === 1 || isMiniBoss(monster));
    }

    function configuredTargets(key) {
        const map = FLD[key];
        const targets = settings.huntTargets[key];
        return {
            mob: map?.mon?.some(monster => monster[0] === targets?.mob) ? targets.mob : null,
            mini: targets?.mini === true ? map?.mini?.[0] ?? null : null,
            boss: targets?.boss === true ? map?.boss?.[0] ?? null : null,
        };
    }

    function huntPriority(targets, monster) {
        if (!targets || !monster || monster.tmp) return 0;
        if (isMiniBoss(monster)) return monster.id === targets.mini ? 2 : 0;
        if (isBoss(monster)) return monster.id === targets.boss ? 3 : 0;
        return monster.id === targets.mob ? 1 : 0;
    }

    function availableTarget(monster) {
        return Boolean(monster && !monster.dead && !monster.ret && !(monster.hp <= 0)
            && Number.isFinite(monster.x) && Number.isFinite(monster.y));
    }

    function stopHunting() {
        if (!hunt) return;
        const { actor, target, route } = hunt;
        if (route && actor.dest === route) actor.dest = null;
        if (target && actor.tgt === target) clearCombat(actor);
        if (target && actor.bossPick === target) actor.bossPick = null;
        hunt = null;
    }

    function issueHuntOrder(actor) {
        const target = availableTarget(hunt.target) ? hunt.target : null;
        actor.bossPick = isBoss(target) ? target : null;
        if (target && Math.hypot(actor.x - target.x, actor.y - target.y) < 760) {
            if (actor.dest === hunt.route || isBoss(target)) actor.dest = null;
            if (actor.dest) return;
            if (actor.tgt !== target) actor.qs = null;
            actor.tgt = target;
            actor.go = 1;
            return;
        }

        clearCombat(actor);
        const point = target ?? actor;
        if (!hunt.route || Math.hypot(point.x - hunt.route.x, point.y - hunt.route.y) > 40) {
            hunt.route = { x: point.x, y: point.y, s: !target };
        }
        actor.dest = hunt.route;
    }

    function huntInField(actor, targets, now) {
        if (hunt?.actor !== actor) {
            stopHunting();
            hunt = { actor, target: null, route: null };
            actor.dest = null;
        }
        let target = availableTarget(hunt.target) ? hunt.target : null;
        let priority = huntPriority(targets, target);
        let distance = priority ? -1 : Infinity;
        for (const monster of actor.mobs ?? []) {
            const rank = huntPriority(targets, monster);
            if (!rank || rank < priority || !availableTarget(monster)) continue;
            const gap = Math.hypot(actor.x - monster.x, actor.y - monster.y);
            if (rank === priority && gap >= distance) continue;
            target = monster;
            priority = rank;
            distance = gap;
        }
        if (!priority) target = null;
        if (hunt.target !== target) {
            stopBossKite();
            hunt.target = target;
            hunt.route = null;
            actor.dest = null;
        }
        installCombatHooks();
        if (!bossKite?.route || bossKite.actor !== actor) issueHuntOrder(actor);
        keepAuto(now, true);
        return target ? '正在狩猎 · ' + (target.d?.n || MON[target.id]?.n || '目标怪物') : '等待狩猎目标刷新';
    }

    function clearCombat(actor) {
        actor.tgt = null;
        actor.go = 0;
        actor.qs = null;
        actor.wfT = null;
        actor.anc = null;
    }

    function installCombatHooks() {
        if (combatHooksInstalled || typeof autoUp !== 'function' || typeof wfUp !== 'function') return;

        function withTargetRules(updateCombat, walking) {
            return function (...args) {
                if (damageDodge && damageDodge.actor === G) return;
                if (bossKite?.route && bossKite.actor === G) return;
                if (travel?.stairs && travel.actor === G && travel.route === G.dest) return;
                const actor = G;
                if (!enabled || state !== 'play' || !activeCombatField(actor) || actor.dead) {
                    return updateCombat.apply(this, args);
                }
                if (bossEscape?.actor === actor) return;

                if (activityFight(actor)) {
                    const target = actor.mobs?.find(monster => (actor.pv ? monster.pv : isBoss(monster)) && availableTarget(monster));
                    if (target) {
                        actor.bossPick = target;
                        if (!walking && actor.tgt !== target) {
                            clearCombat(actor);
                            actor.tgt = target;
                            actor.go = 1;
                        }
                    }
                    const options = actor.pv && !walking ? rp().au : null;
                    if (!options || (!options.sf && !options.hx)) return updateCombat.apply(this, args);
                    // These native field settings can end an arena match before settlement.
                    const safety = options.sf;
                    const fatigue = options.hx;
                    options.sf = 0;
                    options.hx = 0;
                    try {
                        return updateCombat.apply(this, args);
                    } finally {
                        options.sf = safety;
                        options.hx = fatigue;
                    }
                }

                const boss = actor.auto && dungeonField(actor) && actor.mobs?.find(monster =>
                    monster.kind === 1 && availableTarget(monster));
                if (boss) {
                    const locked = actor.bp;
                    const target = locked?.kind === 1 && availableTarget(locked) && actor.mobs.includes(locked) ? locked : boss;
                    actor.bp = target;
                    if (actor.wfT !== target) actor.wfT = null;
                    if (!walking && actor.tgt !== target) {
                        clearCombat(actor);
                        if (Math.hypot(actor.x - target.x, actor.y - target.y) <= 780) {
                            actor.tgt = target;
                            actor.go = 1;
                        }
                    }
                    // Let native auto combat follow the boss and defer loot pickup during the update.
                    try {
                        return updateCombat.apply(this, args);
                    } finally {
                        if (actor.bp === target) actor.bp = locked;
                    }
                }

                const hunting = hunt?.actor === actor;
                const avoiding = avoidsBosses(actor);
                if (!avoiding && !hunting) return updateCombat.apply(this, args);
                if (hunting) {
                    if (walking) {
                        G.wfT = null;
                        return;
                    }
                    issueHuntOrder(G);
                } else {
                    if (isBoss(G.bossPick)) G.bossPick = null;
                    if (isBoss(G.tgt)) clearCombat(G);
                    if (isBoss(G.wfT)) G.wfT = null;
                }
                if (!avoiding) return updateCombat.apply(this, args);
                const options = rp().au;
                if (!options) return updateCombat.apply(this, args);

                // Use the game's boss-avoidance rules only during the combat update.
                const previousMode = options.bs;
                options.bs = 0;
                try {
                    return updateCombat.apply(this, args);
                } finally {
                    options.bs = previousMode;
                }
            };
        }

        autoUp = withTargetRules(autoUp, false);
        wfUp = withTargetRules(wfUp, true);
        combatHooksInstalled = true;
    }

    function stopBossEscape() {
        if (!bossEscape) return;
        const { actor, route } = bossEscape;
        if (actor.dest === route) actor.dest = null;
        bossEscape = null;
    }

    function bossEscapeRoute(actor, threat, bosses) {
        const clearance = (x, y) => Math.min(...bosses.map(boss => Math.hypot(x - boss.x, y - boss.y)));
        const angle = Math.atan2(actor.y - threat.y, actor.x - threat.x);
        const width = typeof FX === 'number' ? FX - 24 : Infinity;
        const height = typeof FY === 'number' ? FY - 24 : Infinity;
        let bestDistance = clearance(actor.x, actor.y) + 20;
        let route = null;
        for (const distance of [360, 180]) {
            for (const offset of [0, 1, -1, 2, -2, 3, -3, 4]) {
                const direction = angle + offset * Math.PI / 4;
                const x = Math.max(-width, Math.min(width, actor.x + Math.cos(direction) * distance));
                const y = Math.max(-height, Math.min(height, actor.y + Math.sin(direction) * distance));
                const safeDistance = clearance(x, y);
                if (safeDistance <= bestDistance) continue;
                if (actor.fm && typeof fmSee === 'function' && !fmSee(actor.fm, actor.x, actor.y, x, y, 18)) continue;
                route = { x, y, u: 1, s: 1 };
                bestDistance = safeDistance;
            }
        }
        if (route || !actor.fm?.ent || typeof fmWay !== 'function') return route;
        const entryRoute = fmWay(actor.fm, actor.fm.ent, actor.x, actor.y);
        return entryRoute ? { x: entryRoute[0], y: entryRoute[1], u: 1, s: 1 } : null;
    }

    function retreatFromBoss(actor, now, targets) {
        installCombatHooks();
        const bosses = (actor.mobs ?? []).filter(monster => isBoss(monster) && !monster.dead && !huntPriority(targets, monster));
        let threat = null;
        let distance = Infinity;
        for (const boss of bosses) {
            const gap = Math.hypot(actor.x - boss.x, actor.y - boss.y);
            const pursuing = boss.ag > 0 || actor.boss === boss;
            const range = bossEscape?.boss === boss ? bossSafeRange : pursuing ? bossPursuitRange : bossApproachRange;
            if (gap < range && gap < distance) {
                threat = boss;
                distance = gap;
            }
        }
        if (!threat) {
            stopBossEscape();
            return '';
        }

        if (bossEscape?.boss !== threat || bossEscape.actor !== actor) {
            stopBossEscape();
            bossEscape = { actor, boss: threat, route: null, nextRoute: 0 };
        }
        clearCombat(actor);
        actor.bossPick = null;
        if (now >= bossEscape.nextRoute || actor.dest !== bossEscape.route) {
            bossEscape.route = bossEscapeRoute(actor, threat, bosses);
            actor.dest = bossEscape.route;
            bossEscape.nextRoute = now + 1200;
        }
        return (bossEscape.route ? '正在撤离 · ' : '正在寻找避战路线 · ') + (threat.d?.n || '首领');
    }

    function fieldDamageAreas(actor) {
        const areas = [];
        function add(source, shape, x, y, radius, inner = 0, angle = 0, width = 0) {
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius <= 0) return;
            areas.push({ source, shape, x, y, radius, inner, angle, width });
        }
        function addWall(source, x, y, angle, length, width, gap, gapWidth, start = 0) {
            if (![x, y, angle, length, width, gap, gapWidth, start].every(Number.isFinite) || length <= start) return;
            areas.push({ source, shape: 'w', x, y, angle, radius: length, width, gap, gapWidth, start });
        }

        for (const warning of actor.tele ?? []) {
            if (!warning || warning.t >= warning.life) continue;
            const { k, x, y, r, r0, a, w, len } = warning;
            if (k === 'c' || k === 'd') add(warning, k, x, y, r, r0);
            if (k === 'f' && Number.isFinite(a) && w > 0) add(warning, k, x, y, r, 0, a, w);
            if (k === 'l' && Number.isFinite(a) && w > 0) add(warning, k, x, y, len, 0, a, w + 10);
            if (k === 'w') addWall(warning, x, y, a, len, w, warning.gp, warning.gh);
            if (k === 's' && Array.isArray(warning.L)) {
                const circles = warning.L.filter(circle => Array.isArray(circle) && circle.slice(0, 3).every(Number.isFinite) && circle[2] > 0);
                if (circles.length) areas.push({ source: warning, shape: 's', x, y, circles });
            }
        }
        for (const zone of actor.zones ?? []) {
            if (!zone?.foe || zone.t >= zone.life) continue;
            if (zone.k === 'lwall') {
                if (!zone.hit) addWall(zone, zone.px, zone.py, zone.a, Math.min(zone.len, zone.u + zone.sp * .35 + 10),
                    zone.w, zone.gp, zone.gh, Math.max(0, zone.u - 14));
            } else {
                add(zone, 'c', zone.x, zone.y, zone.r);
            }
        }
        for (const boss of actor.mobs ?? []) {
            if (!isBoss(boss) || boss.dead) continue;
            // A landing can still hit after the warning circle has expired.
            if (boss.st === 'leap' && !boss.dash) add(boss, 'c', boss.tx, boss.ty, boss.lr);
            if (typeof boss.nl?.f === 'function') {
                const leap = boss.nl;
                let radius = landingRadii.get(leap);
                if (!radius) {
                    const warnings = damageDodge?.actor === actor ? damageDodge.sources : [];
                    const warning = [...warnings].find(source => source.k === 'c' && source.x === leap.x && source.y === leap.y);
                    radius = warning?.r ?? 125;
                    landingRadii.set(leap, radius);
                }
                add(leap, 'c', leap.x, leap.y, radius);
            }
        }
        return areas;
    }

    function areaClearance(area, x, y) {
        if (area.shape === 's') {
            return Math.max(...area.circles.map(([cx, cy, radius]) => radius - Math.hypot(x - cx, y - cy)));
        }
        const dx = x - area.x;
        const dy = y - area.y;
        const distance = Math.hypot(dx, dy);
        if (area.shape === 'd') return Math.max(area.inner - distance, distance - area.radius);
        if (area.shape === 'f') {
            const delta = Math.atan2(dy, dx) - area.angle;
            const turn = Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
            return Math.max(distance - area.radius, distance * Math.sin(Math.min(Math.PI / 2, turn - area.width)));
        }
        if (area.shape === 'l' || area.shape === 'w') {
            const forward = dx * Math.cos(area.angle) + dy * Math.sin(area.angle);
            const sideways = -dx * Math.sin(area.angle) + dy * Math.cos(area.angle);
            if (area.shape === 'w') {
                return Math.max(area.start - forward, forward - area.radius, Math.abs(sideways) - area.width,
                    area.gapWidth - Math.abs(sideways - area.gap));
            }
            return Math.max(-forward - 30, forward - area.radius, Math.abs(sideways) - area.width);
        }
        return distance - area.radius;
    }

    function nearestDodgePoint(actor, areas, firstThreat, distances = [40, 70, 105, 145, 200, 275, 375, 500, 660], maxRange = Infinity) {
        const xLimit = typeof FX === 'number' ? FX - 20 : Infinity;
        const yLimit = typeof FY === 'number' ? FY - 20 : Infinity;
        let heading = Math.atan2(actor.y - firstThreat.y, actor.x - firstThreat.x);
        if (firstThreat.shape === 's') {
            let closest = Infinity;
            for (const [x, y, radius] of firstThreat.circles) {
                const gap = Math.hypot(x - actor.x, y - actor.y) - radius;
                if (gap >= closest) continue;
                closest = gap;
                heading = Math.atan2(y - actor.y, x - actor.x);
            }
        }
        const starts = areas.map(area => areaClearance(area, actor.x, actor.y));
        let bestClearance = Math.min(...starts);
        let best = null;
        for (const distance of distances) {
            for (let i = 0; i < 16; i++) {
                const angle = heading + i * Math.PI / 8;
                const x = Math.max(-xLimit, Math.min(xLimit, actor.x + Math.cos(angle) * distance));
                const y = Math.max(-yLimit, Math.min(yLimit, actor.y + Math.sin(angle) * distance));
                if (maxRange !== Infinity) {
                    const toward = (x - actor.x) * (firstThreat.x - actor.x) + (y - actor.y) * (firstThreat.y - actor.y);
                    if (toward > 0 || Math.hypot(x - firstThreat.x, y - firstThreat.y) > maxRange) continue;
                }
                const clearance = Math.min(...areas.map(area => areaClearance(area, x, y)));
                if (clearance <= bestClearance) continue;
                if (actor.fm && typeof fmSee === 'function' && !fmSee(actor.fm, actor.x, actor.y, x, y, 14)) continue;
                const crossesHazard = areas.some((area, index) => starts[index] >= 0 && [0.25, 0.5, 0.75].some(fraction => (
                    areaClearance(area, actor.x + (x - actor.x) * fraction, actor.y + (y - actor.y) * fraction) < 0
                )));
                if (crossesHazard) continue;
                bestClearance = clearance;
                best = { x, y, s: true };
            }
            if (bestClearance >= dodgeMargin) break;
        }
        return best;
    }

    function stopDamageDodge() {
        if (!damageDodge) return;
        const { actor, route } = damageDodge;
        if (actor.dest === route) actor.dest = null;
        damageDodge = null;
    }

    function dodgeAreaDamage(actor, now) {
        if (damageDodge?.actor !== actor) stopDamageDodge();
        const areas = fieldDamageAreas(actor);
        const destination = damageDodge ? null : actor.dest ?? (actor.mv > .05 && actor.go ? actor.tgt : null);
        const step = destination ? Math.min(1, 50 / Math.hypot(destination.x - actor.x, destination.y - actor.y)) : 0;
        const aheadX = step ? actor.x + (destination.x - actor.x) * step : actor.x;
        const aheadY = step ? actor.y + (destination.y - actor.y) * step : actor.y;
        const danger = areas.filter(area => areaClearance(area, actor.x, actor.y) < dodgeMargin);
        const tracked = areas.filter(area => areaClearance(area, aheadX, aheadY) < dodgeMargin || damageDodge?.sources.has(area.source));
        if (!danger.length && !tracked.length) {
            stopDamageDodge();
            return false;
        }

        damageDodge ??= { actor, route: null, sources: new Set(), nextPlan: 0, moving: false };
        damageDodge.sources = new Set([...danger, ...tracked].map(area => area.source));
        if (danger.length && now >= damageDodge.nextPlan) {
            damageDodge.route = nearestDodgePoint(actor, areas, danger[0]);
            damageDodge.moving = Boolean(damageDodge.route);
            damageDodge.nextPlan = now + 110;
        }
        if (!damageDodge.route || (!danger.length && damageDodge.moving)) {
            damageDodge.route = { x: actor.x, y: actor.y, s: true };
            damageDodge.moving = false;
        }
        clearCombat(actor);
        actor.dest = damageDodge.route;
        return true;
    }

    function stopBossKite() {
        if (!bossKite) return;
        const { actor, boss, route } = bossKite;
        if (actor.dest === route) actor.dest = null;
        if (actor.wfT === boss) actor.wfT = null;
        bossKite = null;
    }

    function kiteCurrentBoss(actor, now) {
        const hunting = hunt?.actor === actor;
        const previous = bossKite?.actor === actor ? bossKite.boss : actor.tgt;
        const boss = hunting ? hunt.target : previous;
        if (!settings.kiteBoss || !actor.auto || travel || deathReturn || bossEscape
            || (avoidsBosses(actor) && !hunting) || !isBoss(boss) || !availableTarget(boss)
            || typeof atkRange !== 'function') {
            stopBossKite();
            return false;
        }
        if (bossKite?.actor !== actor || bossKite.boss !== boss) stopBossKite();

        const reach = atkRange();
        const radius = Number.isFinite(boss.r) && boss.r > 0 ? boss.r : 46;
        const contact = radius + 17;
        const maxRange = reach + radius * .5 - 12;
        const desired = Math.min(maxRange, contact + (reach >= 240 ? 135 : 58));
        const trigger = Math.min(contact + 45, desired - 26);
        const distance = Math.hypot(actor.x - boss.x, actor.y - boss.y);
        const moving = Boolean(bossKite?.route);
        const reachedWaypoint = moving && distance >= trigger + 8
            && Math.hypot(actor.x - bossKite.route.x, actor.y - bossKite.route.y) <= 15;
        if (!Number.isFinite(reach) || trigger <= contact || reachedWaypoint || distance >= (moving ? desired - 12 : trigger)) {
            stopBossKite();
            if (moving) {
                actor.tgt = boss;
                actor.go = 1;
            }
            return false;
        }

        bossKite ??= { actor, boss, route: null, nextPlan: 0 };
        if (now >= bossKite.nextPlan) {
            const previousRoute = bossKite.route;
            const space = { shape: 'c', x: boss.x, y: boss.y, radius: desired - dodgeMargin };
            const dangers = settings.avoidAreaDamage ? fieldDamageAreas(actor) : [];
            bossKite.route = nearestDodgePoint(actor, [space, ...dangers], space, [24, 40, 64, 90, 125, 170, 225], maxRange);
            bossKite.nextPlan = now + 140;
            if (!bossKite.route && previousRoute) {
                if (actor.dest === previousRoute) actor.dest = null;
                actor.tgt = boss;
                actor.go = 1;
                actor.wfT = null;
            }
        }
        if (!bossKite.route) return false;
        clearCombat(actor);
        actor.wfT = boss;
        actor.dest = bossKite.route;
        return true;
    }

    function installFieldMovementHook() {
        if (fieldMovementHookInstalled || typeof fieldUp !== 'function') return;
        const updateField = fieldUp;
        fieldUp = function (...args) {
            if (enabled && state === 'play' && !paused && activeCombatField(G) && !G.dead) {
                const now = performance.now();
                if (!settings.avoidAreaDamage) stopDamageDodge();
                if ((!settings.avoidAreaDamage || !dodgeAreaDamage(G, now)) && !activityFight(G)) kiteCurrentBoss(G, now);
            } else {
                stopDamageDodge();
                stopBossKite();
            }
            return updateField.apply(this, args);
        };
        fieldMovementHookInstalled = true;
    }

    function keepPotions(character, now) {
        if (typeof useSp !== 'function' || typeof SPOT !== 'object' || !SPOT
            || typeof SPMAX !== 'number' || typeof SPCAP !== 'number'
            || !character.sp || !Array.isArray(character.bf)) return false;

        const durationBonus = typeof colV === 'function' ? colV('spt') : 0;
        for (const { kind, minutes } of settings.potions) {
            if (!Object.hasOwn(SPOT, kind) || !(character.sp[kind] > 0) || now < (nextPotionAttempt.get(kind) ?? 0)) continue;
            const active = character.bf.find(buff => buff.k === kind);
            if (active) {
                const secondsPerBottle = Math.round(SPOT[kind].m * 60 * (1 + durationBonus));
                const renewAt = Math.min(minutes * 60, SPCAP - secondsPerBottle);
                if (!Number.isFinite(active.t) || !Number.isFinite(renewAt) || active.t > renewAt) continue;
            } else if (character.bf.length >= SPMAX) {
                continue;
            }
            nextPotionAttempt.set(kind, now + 5000);
            if (useSp(kind)) break;
        }
        return true;
    }

    function fieldIsOpen(map, character) {
        return typeof fOpen === 'function' ? fOpen(map, character) : character.rb > 0 || (!map.b2 && character.lv >= map.req);
    }

    function baseFieldKey(key) {
        const map = Object.hasOwn(FLD, key) ? FLD[key] : null;
        return map?.b2 && typeof map.up === 'string' ? map.up : key;
    }

    function worldField(key) {
        const map = Object.hasOwn(FLD, key) ? FLD[key] : null;
        return Array.isArray(map?.mon) && Object.hasOwn(WN, baseFieldKey(key)) ? map : null;
    }

    function stairDestination(from, to) {
        if (!from || !to || from === to) return null;
        const floorAbove = baseFieldKey(from);
        if (floorAbove !== from) return floorAbove;
        return from === baseFieldKey(to) ? to : null;
    }

    function destinationForLevel(character, currentField) {
        const targetLevel = character.lv + monsterLevelLead;
        let destination = null;
        for (const key of Object.getOwnPropertyNames(FLD)) {
            const map = worldField(key);
            if (!map?.mon.length || (map.b2 && !settings.includeBasements) || !Number.isInteger(map.req) || map.req < 0) continue;
            if (!fieldIsOpen(map, character)) continue;
            const highest = Math.max(...map.mon.map(monster => monster[1]));
            if (!Number.isInteger(highest) || highest > targetLevel) continue;
            const preferFloor = destination && destination.key !== currentField && (key === currentField || (map.b2 && !FLD[destination.key].b2));
            if (!destination || highest > destination.highest || (highest === destination.highest && preferFloor)) {
                destination = { key, name: map.n, highest };
            }
        }
        return destination;
    }

    function otherDialog() {
        return Boolean(element('#modal.on') || shown(element('#insw')) || shown(element('#tpw')) || shown(element('#fmw'))
            || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'));
    }

    function selectWorldDestination(goal, now) {
        const world = element('#world.on');
        if (world.classList.contains('vw')) return '请关闭需要翅膀的世界地图';
        if (typeof wGo !== 'undefined' && wGo) return '正在前往' + goal.name;
        const marker = [...document.querySelectorAll('#wn button[data-k]')].find(node => node.dataset.k === goal.key);
        if (!shown(marker) || marker.classList.contains('lk')) return '等待地图开放 · ' + goal.name;
        if (!marker.classList.contains('on')) {
            marker.click();
            return '正在选择' + goal.name;
        }
        const firstFloor = element('#wp button[data-fl="0"]');
        if (shown(firstFloor) && firstFloor.getAttribute('aria-selected') === 'false') {
            firstFloor.click();
            return '正在选择' + goal.name + '一层';
        }
        const button = element('#wgo');
        if (!shown(button) || button.disabled) return '等待前往按钮 · ' + goal.name;
        if (now >= travel.nextAction) {
            travel.nextAction = now + 6000;
            button.click();
        }
        return '正在前往' + goal.name;
    }

    function walkToTravelPoint(actor, point, now, message) {
        const gameTime = Number.isFinite(actor.t) ? actor.t : now / 1000;
        const position = travel.position;
        if (!position || Math.hypot(actor.x - position.x, actor.y - position.y) >= 20) {
            travel.position = { x: actor.x, y: actor.y, time: gameTime };
        }
        if (travel.route && travel.route === actor.dest && gameTime - travel.position.time < 4) {
            return message;
        }
        if (now < travel.nextAction) return message;

        // Native auto combat can replace the walking destination while fighting a boss.
        if (travel.route && ++travel.interruptions >= 2 && actor.auto && setCombatAuto(false)) {
            travel.pausedAuto = true;
        }

        if (actor.dest === travel.route) actor.dest = null;
        if (actor.fm && typeof fzOpen === 'function' && typeof fzGo === 'function' && typeof fzClose === 'function') {
            fzOpen();
            if (shown(element('#fmw'))) {
                try {
                    fzGo(point.x, point.y);
                } finally {
                    fzClose();
                }
            }
        }

        if (!actor.dest?.u || Math.hypot(actor.dest.x - point.x, actor.dest.y - point.y) > portalRange) {
            clearCombat(actor);
            actor.dest = { x: point.x, y: point.y, u: 1 };
        }

        travel.route = actor.dest;
        travel.position = { x: actor.x, y: actor.y, time: gameTime };
        travel.nextAction = now + 1500;
        return message;
    }

    function portalWalk(goal, now) {
        const actor = G;
        const portal = actor.portal;
        if (!Number.isFinite(portal?.x) || !Number.isFinite(portal?.y)) return '等待传送点';
        if (Math.hypot(actor.x - portal.x, actor.y - portal.y) < portalRange) {
            openWorld(goal.key);
            if (element('#world.on')) travel.nextAction = 0;
            return '已到达传送点';
        }
        return walkToTravelPoint(actor, portal, now, '正在走向传送点 · ' + goal.name);
    }

    function stairWalk(goal, now) {
        installCombatHooks();
        const stairs = typeof f2Here === 'function' ? f2Here() : null;
        if (!stairs || stairs[2] !== goal.key) return '等待楼梯加载 · ' + goal.name;
        if (typeof f2Lk === 'function' && f2Lk(stairs)) return goal.name + '未开放';
        const [x, y, , down] = stairs;
        if (typeof f2Nr !== 'function' || !f2Nr(stairs)) {
            return walkToTravelPoint(G, { x, y: y + 70 }, now, '正在走向楼梯 · ' + goal.name);
        }

        const button = element('#f2b');
        if (!shown(button) || button.disabled || button.classList.contains('lk')) return '等待楼梯按钮 · ' + goal.name;
        if (now >= (travel.nextStairAction ?? 0)) {
            travel.nextStairAction = now + 6000;
            button.click();
        }
        return (down ? '正在下楼 · ' : '正在上楼 · ') + goal.name;
    }

    function travelTo(goal, now) {
        const actor = state === 'play' ? G : null;
        const stairKey = stairDestination(actor?.field, goal.key);
        const stepKey = stairKey || baseFieldKey(goal.key);
        const step = { key: stepKey, name: FLD[stepKey]?.n ?? goal.name };
        if (!travel || travel.actor !== actor) {
            travel = { actor, goal: goal.key, route: null, nextAction: 0, interruptions: 0, pausedAuto: false };
        } else if (travel.goal !== goal.key || travel.step !== stepKey || travel.stairs !== Boolean(stairKey)) {
            if (actor && actor.dest === travel.route) actor.dest = null;
            Object.assign(travel, { goal: goal.key, route: null, position: null, nextAction: 0, nextStairAction: 0, interruptions: 0 });
        }
        travel.step = stepKey;
        travel.stairs = Boolean(stairKey);

        if (element('#world.on')) {
            if (!stairKey) return selectWorldDestination(step, now);
            if (typeof wGo !== 'undefined' && wGo) return '正在地图间移动';
            if (typeof closeWorld !== 'function') return '等待世界地图关闭';
            closeWorld();
        }
        if (paused || element('#win.on') || otherDialog()) return '等待游戏窗口关闭';
        if (actor) return stairKey ? stairWalk(step, now) : portalWalk(step, now);
        if (!townReady()) return '等待主城加载';
        if (Tn.rbT > 0) return '转生完成，等待出发';
        if (now >= travel.nextAction) {
            openWorld(step.key);
            travel.nextAction = element('#world.on') ? 0 : now + 1500;
        }
        return '正在打开世界地图';
    }

    function rebirthInTown(character, now) {
        if (!townReady()) return '等待主城加载';
        if (otherDialog() || element('#world.on')) return '等待游戏窗口关闭';
        const windowOpen = element('#win.on');
        const confirming = element('#win.on[data-w="reb"] #rbgo');

        if (confirming) {
            if (!shown(confirming) || confirming.disabled) return '等待转生条件满足';
            if (now < nextRebirthAction) return '等待转生确认';
            if (confirming.dataset.ok && rebirthConfirmation?.count === character.rb
                && now < rebirthConfirmation.retryAt) return '等待转生结果';

            const finalClick = Boolean(confirming.dataset.ok);
            if (finalClick) rebirthConfirmation = { count: character.rb, retryAt: now + 12000 };
            nextRebirthAction = now + 700;
            confirming.click();
            return finalClick ? '等待转生结果' : '正在确认转生';
        }

        if (windowOpen) return '等待游戏窗口关闭';
        if (Tn.to?.id === 'reb') return '正在走向轉生女神';
        if (now >= nextRebirthAction) {
            nextRebirthAction = now + 1600;
            mmGo('reb');
            rebirthWalk = Tn.to?.id === 'reb' ? Tn.to : null;
        }
        return '正在寻找轉生女神';
    }

    function tick() {
        if (!enabled) return;
        if (typeof state !== 'string') return report('等待游戏加载');
        if (state === 'title' && reconnect) return retryLogin(Date.now());
        if (state === 'chars' && reconnect && (!enteredCharacter || reconnect.retryAt)) return retryCharacter(Date.now());
        if (characterSlot !== null && (state === 'chars' || state === 'create')) {
            return setEnabled(false, '已返回选角，脚本已停止');
        }
        const autoPotions = settings.potions.some(slot => slot.kind);
        if (!settings.leveling && !settings.auto && !autoPotions && !settings.returnOnDeath
            && !settings.avoidBoss && !settings.avoidAreaDamage && !settings.kiteBoss && !settings.huntMap
            && !settings.dailyDungeon && !settings.arena && !settings.worldBoss && !reconnect) {
            return report('请选择要启用的功能');
        }
        if (typeof rp !== 'function' || typeof FLD !== 'object'
            || typeof WN !== 'object' || typeof LVMAX !== 'number' || typeof RBMAX !== 'number'
            || typeof store !== 'object' || typeof Tn !== 'object' || typeof openWorld !== 'function') {
            return report('等待游戏加载');
        }
        if (state === 'load' || state === 'wait') return report('正在加载地图');
        if (state !== 'play' && state !== 'town' && state !== 'over') return report('等待进入角色');

        const character = rp();
        if (!Number.isInteger(character?.lv) || !Number.isInteger(character?.rb)) return report('等待角色等级');
        if (characterSlot !== null && characterSlot !== store.cur) {
            return setEnabled(false, '角色已切换，脚本已停止');
        }
        characterSlot = store.cur;
        enteredCharacter = true;
        rememberCharacter();

        const inTown = state === 'town';
        const inField = !inTown && ordinaryField(G);
        const inDungeon = !inTown && dungeonField(G);
        const now = performance.now();
        if (!inTown && (G?.pv || G?.dg?.wb)) {
            stopHunting();
            stopBossEscape();
            stopBossKite();
            return report(activityCombatStep(character, now, autoPotions));
        }
        if (inDungeon && settings.dailyDungeon) {
            registerDungeonRun(G);
            if (runningDailyDungeon(G)) {
                const remaining = remainingDailyDungeons(now);
                if (remaining !== null) reportDungeon(`今日奖励场次剩余 ${remaining}／3`);
            }
        }
        if (inField && (state === 'over' || G.dead)) return handleFieldDeath(character);
        if (!inTown && !inField && !inDungeon) {
            stopHunting();
            stopBossEscape();
            stopDamageDodge();
            stopBossKite();
            return report('等待进入野外或普通副本');
        }
        if ((inTown && deathReturn) || (inDungeon && (travel || deathReturn))) {
            cancelNavigation();
            deathReturn = null;
        }
        if (inDungeon && (G.dg.st !== 1 || G.dead || state === 'over')) {
            stopHunting();
            stopBossEscape();
            stopDamageDodge();
            stopBossKite();
            if (G.dg.st > 1) {
                finishDailyDungeon(G, now);
                return report('副本已结束');
            }
            if (G.dead || state === 'over') return report(G.dg.up < 0 ? '副本复活次数已用完' : '副本中倒下，等待复活');
            return report('等待副本开始');
        }
        if (otherDialog()) {
            stopHunting();
            stopDamageDodge();
            stopBossKite();
            return report('等待游戏窗口关闭');
        }

        const atCap = character.rb >= RBMAX;
        const full = character.lv >= LVMAX;
        const rebirthDue = !inDungeon && settings.leveling && full && !atCap;
        const mapKey = settings.huntMap;
        const selectedMap = inDungeon ? null : worldField(mapKey);
        const fixedMap = selectedMap && fieldIsOpen(selectedMap, character)
            ? { key: mapKey, name: selectedMap.n } : null;
        const shouldChooseMap = !inDungeon && (fixedMap || (settings.leveling && !full));
        const destination = shouldChooseMap ? fixedMap ?? destinationForLevel(character, inField ? G.field : null) : null;
        const prefix = (inDungeon ? '副本 · ' : '') + 'Lv ' + character.lv + ' · ' + character.rb + ' 转 · '
            + (selectedMap && !fixedMap ? selectedMap.n + '未开放 · ' : '');
        const fieldVisible = (inField || inDungeon) && !paused && !element('#win.on') && !element('#world.on');
        if (fieldVisible && (inDungeon || settings.avoidAreaDamage || settings.kiteBoss)) installCombatHooks();
        if (fieldVisible && (settings.avoidAreaDamage || settings.kiteBoss)) {
            installFieldMovementHook();
            if (settings.avoidAreaDamage && dodgeAreaDamage(G, now)) return report(prefix + '正在躲避范围伤害');
        } else {
            stopDamageDodge();
            stopBossKite();
        }
        const targets = inField && fieldVisible && !deathReturn && !rebirthDue && fixedMap?.key === G.field
            ? configuredTargets(mapKey) : null;
        const hunting = Boolean(targets?.mob != null || targets?.mini != null || targets?.boss != null);
        if (!hunting) stopHunting();
        const travelGoal = deathReturn || rebirthDue ? capital.key : destination?.key;
        const crossingFloor = inField && Boolean(stairDestination(G.field, travelGoal) || (travel?.actor === G && travel.stairs));
        if (crossingFloor || !inField || bossEscape?.actor !== G) stopBossEscape();
        if (!crossingFloor && fieldVisible && avoidsBosses(G)) {
            const escape = retreatFromBoss(G, now, targets);
            if (escape) {
                stopHunting();
                stopBossKite();
                return report(prefix + escape);
            }
        }

        if (deathReturn) {
            if (fieldVisible) {
                if (G.auto) setCombatAuto(false);
                if (!FLD[G.field]?.b2 && !deathReturn.usedCrystal && typeof bgNear === 'function' && typeof bgGo === 'function' && bgNear() >= 0) {
                    deathReturn.usedCrystal = true;
                    bgGo(-1);
                }
            }
            return report(prefix + travelTo(capital, now));
        }

        const dungeonInProgress = inTown && settings.dailyDungeon && (dungeonEntry || element(dungeonPickerSelector));
        let dailyAction = dungeonInProgress ? dailyDungeonStep(character, now, inTown, inField) : '';
        dailyAction ||= activityEntryStep(character, now, inTown, inField);
        if (!dungeonInProgress) dailyAction ||= dailyDungeonStep(character, now, inTown, inField);
        if (dailyAction) {
            stopHunting();
            stopBossKite();
            return report(prefix + dailyAction);
        }

        if (rebirthDue) {
            stopBossKite();
            if (inTown) travel = null;
            return report(prefix + (inTown ? rebirthInTown(character, now) : travelTo(capital, now)));
        }

        if (shouldChooseMap) {
            if (!destination) return report(prefix + '等待对应等级地图');
            if (inTown || G.field !== destination.key) {
                stopBossKite();
                return report(prefix + travelTo(destination, now));
            }
        }

        if (travel) cancelNavigation();
        if (inTown) return report(prefix + (atCap && full ? '已达转生上限' : '等待进入野外'));
        if (paused || element('#win.on') || element('#world.on')) return report(prefix + '等待游戏窗口关闭');
        const dailyCombat = inDungeon && runningDailyDungeon(G);
        let action = hunting ? huntInField(G, targets, now) : keepAuto(now, dailyCombat);
        if (settings.kiteBoss && kiteCurrentBoss(G, now)) action = '正在风筝 · ' + (bossKite.boss.d?.n || '首领');
        if (autoPotions) {
            const potionStatus = keepPotions(character, now) ? '自动喝药中' : '等待特殊药水数据';
            action = settings.auto || hunting || dailyCombat ? action + ' · ' + potionStatus : potionStatus;
        }
        report(prefix + (!inDungeon && atCap && full && settings.leveling ? '已达转生上限 · ' : '') + action);
    }

    function safelyTick() {
        try {
            panel.syncPotionOptions();
            panel.syncHuntOptions();
            panel.syncDungeonOptions();
            tick();
        } catch (error) {
            setEnabled(false, '游戏界面读取异常，已停止');
            console.warn('[別過來！小怪獸們 转生练级助手]', error);
        }
    }

    document.addEventListener('click', event => {
        if (reconnect && event.target.closest?.('#cb, #lgo, #lgn button[data-v]')) {
            setEnabled(false, '手动返回选角、退出或切换账号，脚本已停止');
        }
    }, true);
    safelyTick();
    window.setInterval(safelyTick, 300);
})();
