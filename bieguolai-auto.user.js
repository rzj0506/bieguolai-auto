// ==UserScript==
// @name         別過來！小怪獸們 转生练级助手
// @namespace    https://github.com/rzj0506/bieguolai-auto
// @version      0.1.0
// @description  每五级换图、满级回城转生，并维持游戏自带的自动战斗。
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
    const saved = loadSettings();
    const settings = { leveling: saved.leveling !== false, auto: saved.auto !== false };
    let enabled = false;
    let characterSlot = null;
    let travel = null;
    let rebirthWalk = null;
    let nextRebirthAction = 0;
    let nextAutoAction = 0;
    let rebirthConfirmation = null;
    const panel = mountPanel();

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
            ':host{position:fixed;left:12px;top:34%;z-index:2147483647;color:#edf4fa;font:13px/1.4 system-ui,sans-serif}',
            'section{width:210px;max-width:calc(100vw - 24px);border:1px solid #486079;border-radius:10px;background:#182534;box-shadow:0 4px 18px #0006}',
            'header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px}',
            'main{border-top:1px solid #334759;display:grid;padding:8px 10px;gap:6px}',
            'button{padding:3px 10px;border:1px solid #9dd7d2;border-radius:5px;background:#9dd7d2;color:#122b32;font:inherit;cursor:pointer}',
            'button[aria-pressed=true]{background:#263e4a;color:#c7fef3}',
            'label{display:flex;align-items:center;gap:5px;cursor:pointer}',
            'input{margin:0;accent-color:#9dd7d2}',
            'output{color:#c5d3e2;overflow-wrap:anywhere}',
            '</style>',
            '<section aria-label="转生练级助手"><header><strong>转生练级助手</strong>',
            '<button type="button" aria-pressed="false">启动</button></header>',
            '<main><label><input type="checkbox" data-setting="leveling">每 5 级换图、满级转生</label>',
            '<label><input type="checkbox" data-setting="auto">维持自动战斗</label>',
            '<output aria-live="polite">已停止</output></main></section>',
        ].join('');
        const toggle = root.querySelector('button');
        const status = root.querySelector('output');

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
        for (const event of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup']) {
            root.addEventListener(event, e => e.stopPropagation());
        }
        document.body.append(host);
        return { toggle, status };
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

    function destinationForLevel(level) {
        let destination = null;
        for (const [key, map] of Object.entries(FLD)) {
            if (!WN[key] || !Number.isInteger(map.req) || map.req < 0 || map.req > level) continue;
            if (!destination || map.req > destination.min) {
                destination = { key, name: map.n, min: map.req };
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
        if (!settings.leveling && !settings.auto) return report('请选择要启用的功能');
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
            const destination = destinationForLevel(character.lv);
            if (!destination) return report(prefix + '等待对应等级地图');
            if (inTown || G.field !== destination.key) return report(prefix + travelTo(destination, now));
        }

        if (travel) cancelNavigation();
        if (inTown) return report(prefix + (atCap && full ? '已达转生上限' : '等待进入野外'));
        if (paused || element('#win.on') || element('#world.on')) return report(prefix + '等待游戏窗口关闭');
        const action = keepAuto(now);
        report(prefix + (atCap && full && settings.leveling ? '已达转生上限 · ' : '') + action);
    }

    function safelyTick() {
        try {
            tick();
        } catch (error) {
            setEnabled(false, '游戏界面读取异常，已停止');
            console.warn('[別過來！小怪獸們 转生练级助手]', error);
        }
    }

    window.setInterval(safelyTick, 650);
})();
