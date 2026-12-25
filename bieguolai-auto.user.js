// ==UserScript==
// @name         別過來！小怪獸們 转生练级助手
// @namespace    https://github.com/rzj0506/bieguolai-auto
// @version      0.2.0
// @description  越级练级、满级回城转生、维持自动战斗和续喝特殊药水。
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
    if (document.getElementById(panelId)) return;

    const element = selector => document.querySelector(selector);
    const shown = node => Boolean(node && !node.hidden && node.getClientRects().length);
    const capital = { key: 'town', name: '普隆王都' };
    const portalRange = 30;
    const monsterLevelLead = 10;
    const maxPotionMinutes = 120;
    const saved = loadSettings();
    const savedPosition = saved.position;
    const settings = {
        leveling: saved.leveling !== false,
        auto: saved.auto !== false,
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
    let enabled = false;
    let characterSlot = null;
    let travel = null;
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
            '.potion{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:4px}',
            'select,input[type=number]{box-sizing:border-box;min-width:0;border:1px solid #486079;border-radius:4px;background:#223448;color:inherit;font:inherit;padding:2px 3px}',
            'input[type=number]{width:4em}',
            'small{color:#c5d3e2;font-size:11px}',
            'output{color:#c5d3e2;overflow-wrap:anywhere}',
            '</style>',
            '<section aria-label="转生练级助手"><header title="拖动移动悬浮框"><strong>转生练级助手</strong>',
            '<button id="fold" type="button" aria-controls="controls"></button>',
            '<button id="toggle" type="button" aria-pressed="false">启动</button></header>',
            '<main id="controls"><label><input type="checkbox" data-setting="leveling">自动选图、满级转生</label>',
            '<label><input type="checkbox" data-setting="auto">维持自动战斗</label>',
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
                if (!settings.leveling) cancelNavigation();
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
        return { toggle, status, syncPotionOptions };
    }

    function report(message) {
        if (panel.status.textContent !== message) panel.status.textContent = message;
    }

    function setEnabled(value, message = '已停止') {
        enabled = value;
        characterSlot = null;
        panel.toggle.setAttribute('aria-pressed', String(value));
        panel.toggle.textContent = value ? '停止' : '启动';
        if (value) safelyTick();
        else {
            cancelNavigation();
            report(message);
        }
    }

    function cancelNavigation() {
        const stopped = travel;
        travel = null;
        if (typeof G !== 'undefined' && G && stopped?.actor === G) {
            if (G.dest === stopped.route) G.dest = null;
            if (stopped.pausedAuto && settings.auto && !G.dead && !G.auto && !paused) {
                clickAuto(false);
            }
        }
        if (rebirthWalk && typeof state !== 'undefined' && state === 'town' && Tn.to === rebirthWalk) {
            Tn.to = null;
            Tn.path = [];
        }
        rebirthWalk = null;
    }

    function clickAuto(expected) {
        const button = element('#fauto');
        if (!shown(button) || button.disabled || button.getAttribute('aria-pressed') !== String(expected)) return false;
        button.click();
        return true;
    }

    function keepAuto(now) {
        if (!settings.auto) return '可开始练级';
        if (G.auto) return '自动战斗中';
        if (now >= nextAutoAction) {
            nextAutoAction = now + 1600;
            clickAuto(false);
        }
        return G.auto ? '自动战斗中' : '等待自动战斗按钮';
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

    function destinationForLevel(character) {
        const targetLevel = character.lv + monsterLevelLead;
        let destination = null;
        for (const [key, map] of Object.entries(FLD)) {
            if (!WN[key] || !map.mon?.length || !Number.isInteger(map.req) || map.req < 0) continue;
            const open = typeof fOpen === 'function' ? fOpen(map, character) : character.rb > 0 || character.lv >= map.req;
            if (!open) continue;
            const highest = Math.max(...map.mon.map(monster => monster[1]));
            if (!Number.isInteger(highest) || highest > targetLevel) continue;
            if (!destination || highest > destination.highest) {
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
        const button = element('#wgo');
        if (!shown(button) || button.disabled) return '等待前往按钮 · ' + goal.name;
        if (now >= travel.nextAction) {
            travel.nextAction = now + 6000;
            button.click();
        }
        return '正在前往' + goal.name;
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

        const gameTime = Number.isFinite(actor.t) ? actor.t : now / 1000;
        const position = travel.position;
        if (!position || Math.hypot(actor.x - position.x, actor.y - position.y) >= 20) {
            travel.position = { x: actor.x, y: actor.y, time: gameTime };
        }
        if (travel.route && travel.route === actor.dest && gameTime - travel.position.time < 4) {
            return '正在走向传送点 · ' + goal.name;
        }
        if (now < travel.nextAction) return '正在寻找传送路线 · ' + goal.name;

        // Native auto combat can replace the walking destination while fighting a boss.
        if (travel.route && ++travel.interruptions >= 2 && actor.auto && clickAuto(true)) {
            travel.pausedAuto = true;
        }

        if (actor.dest === travel.route) actor.dest = null;
        if (actor.fm && typeof fzOpen === 'function' && typeof fzGo === 'function' && typeof fzClose === 'function') {
            fzOpen();
            if (shown(element('#fmw'))) {
                try {
                    fzGo(portal.x, portal.y);
                } finally {
                    fzClose();
                }
            }
        }

        // This is also the game's own destination format for walking back to a portal.
        if (!actor.dest?.u || Math.hypot(actor.dest.x - portal.x, actor.dest.y - portal.y) > portalRange) {
            actor.tgt = null;
            actor.go = 0;
            actor.qs = null;
            actor.wfT = null;
            actor.anc = null;
            actor.dest = { x: portal.x, y: portal.y, u: 1 };
        }

        travel.route = actor.dest;
        travel.position = { x: actor.x, y: actor.y, time: gameTime };
        travel.nextAction = now + 1500;
        return '正在走向传送点 · ' + goal.name;
    }

    function travelTo(goal, now) {
        const actor = state === 'play' ? G : null;
        if (!travel || travel.actor !== actor) {
            travel = { actor, goal: goal.key, route: null, nextAction: 0, interruptions: 0, pausedAuto: false };
        } else if (travel.goal !== goal.key) {
            travel.goal = goal.key;
            travel.nextAction = 0;
        }

        if (element('#world.on')) return selectWorldDestination(goal, now);
        if (paused || element('#win.on') || otherDialog()) return '等待游戏窗口关闭';
        if (actor) return portalWalk(goal, now);
        if (!townReady()) return '等待主城加载';
        if (Tn.rbT > 0) return '转生完成，等待出发';
        if (now >= travel.nextAction) {
            openWorld(goal.key);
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
        const autoPotions = settings.potions.some(slot => slot.kind);
        if (!settings.leveling && !settings.auto && !autoPotions) return report('请选择要启用的功能');
        if (typeof state !== 'string' || typeof rp !== 'function' || typeof FLD !== 'object'
            || typeof WN !== 'object' || typeof LVMAX !== 'number' || typeof RBMAX !== 'number'
            || typeof store !== 'object' || typeof Tn !== 'object' || typeof openWorld !== 'function') {
            return report('等待游戏加载');
        }
        if (state === 'load' || state === 'wait') return report('正在加载地图');
        if (characterSlot !== null && (state === 'chars' || state === 'create')) {
            return setEnabled(false, '已返回选角，脚本已停止');
        }
        if (state !== 'play' && state !== 'town') return report('等待进入角色');

        const character = rp();
        if (!Number.isInteger(character?.lv) || !Number.isInteger(character?.rb)) return report('等待角色等级');
        if (characterSlot !== null && characterSlot !== store.cur) {
            return setEnabled(false, '角色已切换，脚本已停止');
        }
        characterSlot = store.cur;

        const inField = state === 'play' && G && FLD[G.field] && !G.dg && !G.tw;
        if (state === 'play' && !inField) return report('等待进入普通野外地图');
        if (inField && G.dead) return report('角色已倒下，等待回城');
        if (otherDialog()) return report('等待游戏窗口关闭');

        const now = performance.now();
        const prefix = 'Lv ' + character.lv + ' · ' + character.rb + ' 转 · ';
        const inTown = state === 'town';
        const atCap = character.rb >= RBMAX;
        const full = character.lv >= LVMAX;

        if (settings.leveling && full && !atCap) {
            if (inTown) travel = null;
            return report(prefix + (inTown ? rebirthInTown(character, now) : travelTo(capital, now)));
        }

        if (settings.leveling && !full) {
            const destination = destinationForLevel(character);
            if (!destination) return report(prefix + '等待对应等级地图');
            if (inTown || G.field !== destination.key) return report(prefix + travelTo(destination, now));
        }

        if (travel) cancelNavigation();
        if (inTown) return report(prefix + (atCap && full ? '已达转生上限' : '等待进入野外'));
        if (paused || element('#win.on') || element('#world.on')) return report(prefix + '等待游戏窗口关闭');
        let action = keepAuto(now);
        if (autoPotions) {
            const potionStatus = keepPotions(character, now) ? '自动喝药中' : '等待特殊药水数据';
            action = settings.auto ? action + ' · ' + potionStatus : potionStatus;
        }
        report(prefix + (atCap && full && settings.leveling ? '已达转生上限 · ' : '') + action);
    }

    function safelyTick() {
        try {
            panel.syncPotionOptions();
            tick();
        } catch (error) {
            setEnabled(false, '游戏界面读取异常，已停止');
            console.warn('[別過來！小怪獸們 转生练级助手]', error);
        }
    }

    safelyTick();
    window.setInterval(safelyTick, 650);
})();
