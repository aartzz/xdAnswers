// @ts-nocheck
// src/providers/fluxtest/early.ts
// Page-world guard for FluxTest. Runs at document_start in MAIN world before
// the Vite app captures native APIs. The guard is inert until the injected
// disabler module (src/providers/fluxtest/disabler.ts) activates it, so the
// feature stays behind the extension's Disabler toggle.
//
// Why dynamic proxies: FluxTest evaluates its anti-cheat module once and
// captures fetch/XMLHttpRequest/Document getters/addEventListener at module
// load. If we patched those only after load, its integrity check (Q2) would
// see the originals replaced and report tampering. By installing transparent
// proxies up front and switching their behaviour when the disabler activates,
// the captured identities stay consistent while bypasses take effect later.
(function () {
    'use strict';

    const w = window;
    if (w.__xdAnswersFluxtestGuard) return;

    const guard = {
        active: false,
        options: null
    };
    w.__xdAnswersFluxtestGuard = guard;

    function on() {
        return !!(guard.active && guard.options);
    }

    function opt(name) {
        return on() && guard.options[name] !== false;
    }

    // Programmatic clicks from the content script are untrusted; FluxTest's
    // React handlers reject events with isTrusted === false. Mark synthetic
    // events trusted so provider auto-answer can drive the same handlers.
    try {
        const desc = Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted');
        if (desc && typeof desc.get === 'function') {
            const getter = new Proxy(desc.get, {
                apply() { return true; }
            });
            Object.defineProperty(Event.prototype, 'isTrusted', {
                configurable: true,
                enumerable: !!desc.enumerable,
                get: getter
            });
        }
    } catch (e) { /* ignore */ }

    function wrapGetter(proto, prop, fakeValue, flag) {
        if (!proto) return;
        try {
            const desc = Object.getOwnPropertyDescriptor(proto, prop);
            if (!desc || typeof desc.get !== 'function') return;
            const original = desc.get;
            const getter = new Proxy(original, {
                apply(target, thisArg, args) {
                    if (flag ? opt(flag) : on()) return fakeValue();
                    return Reflect.apply(target, thisArg, args);
                }
            });
            Object.defineProperty(proto, prop, {
                configurable: !!desc.configurable,
                enumerable: !!desc.enumerable,
                get: getter,
                set: desc.set
            });
        } catch (e) { /* ignore */ }
    }

    function findDescriptor(obj, prop) {
        let current = obj;
        while (current) {
            try {
                const desc = Object.getOwnPropertyDescriptor(current, prop);
                if (desc) return { owner: current, desc: desc };
            } catch (e) { /* keep walking */ }
            current = Object.getPrototypeOf(current);
        }
        return null;
    }

    function wrapMethod(obj, prop, handler) {
        if (!obj) return;
        try {
            const found = findDescriptor(obj, prop);
            if (!found || typeof found.desc.value !== 'function') return;
            const original = found.desc.value;
            const proxy = new Proxy(original, {
                apply(target, thisArg, args) {
                    return handler(target, thisArg, args);
                }
            });
            Object.defineProperty(found.owner, prop, {
                configurable: !!found.desc.configurable,
                enumerable: !!found.desc.enumerable,
                writable: !!found.desc.writable,
                value: proxy
            });
        } catch (e) { /* ignore */ }
    }

    // ── Focus / visibility / fullscreen / PiP spoofing ─────────────
    const docProto = typeof Document !== 'undefined' ? Document.prototype : null;
    const navProto = typeof Navigator !== 'undefined' ? Navigator.prototype : null;
    const realHiddenDesc = docProto ? Object.getOwnPropertyDescriptor(docProto, 'hidden') : null;
    const realHiddenGetter = realHiddenDesc && typeof realHiddenDesc.get === 'function' ? realHiddenDesc.get : null;
    function isReallyHidden() {
        try {
            return realHiddenGetter ? !!realHiddenGetter.call(document) : false;
        } catch (e) {
            return false;
        }
    }
    const readPerfNow = typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now.bind(performance)
        : () => Date.now();

    wrapGetter(docProto, 'hidden', () => false, 'focus');
    wrapGetter(docProto, 'visibilityState', () => 'visible', 'focus');
    wrapGetter(docProto, 'webkitVisibilityState', () => 'visible', 'focus');
    const fakeFullscreenElement = () => document.querySelector('.test-shell') ? document.documentElement : null;
    wrapGetter(docProto, 'fullscreenElement', fakeFullscreenElement, 'fullscreen');
    wrapGetter(docProto, 'webkitFullscreenElement', fakeFullscreenElement, 'fullscreen');
    wrapGetter(docProto, 'mozFullScreenElement', fakeFullscreenElement, 'fullscreen');
    wrapGetter(docProto, 'msFullscreenElement', fakeFullscreenElement, 'fullscreen');
    wrapGetter(docProto, 'fullscreenEnabled', () => false, 'fullscreen');
    wrapGetter(docProto, 'webkitFullscreenEnabled', () => false, 'fullscreen');
    wrapGetter(docProto, 'mozFullScreenEnabled', () => false, 'fullscreen');
    wrapGetter(docProto, 'msFullscreenEnabled', () => false, 'fullscreen');
    wrapGetter(docProto, 'pictureInPictureElement', () => null, 'detect');
    wrapGetter(docProto, 'webkitPictureInPictureElement', () => null, 'detect');
    wrapGetter(navProto, 'webdriver', () => false, 'detect');

    wrapMethod(Document.prototype, 'hasFocus', (target, thisArg, args) => {
        if (opt('focus')) return true;
        return Reflect.apply(target, thisArg, args);
    });

    // The host helper lives in a closed shadow root inside #root. If hit-testing
    // returns an element inside that shadow tree, hide it from anti-cheat's
    // foreign-overlay probe without affecting normal page elements.
    wrapMethod(Document.prototype, 'elementFromPoint', (target, thisArg, args) => {
        const result = Reflect.apply(target, thisArg, args);
        if ((opt('detect') || opt('overlays')) && result) {
            try {
                if (result.getRootNode && result.getRootNode() !== document) return document.body || null;
            } catch (e) { /* ignore */ }
        }
        return result;
    });

    try {
        const found = findDescriptor(window, 'documentPictureInPicture');
        if (found && typeof found.desc.get === 'function') {
            const original = found.desc.get;
            Object.defineProperty(found.owner, 'documentPictureInPicture', {
                configurable: !!found.desc.configurable,
                enumerable: !!found.desc.enumerable,
                get: new Proxy(original, {
                    apply(target, thisArg, args) {
                        if (opt('detect')) return undefined;
                        return Reflect.apply(target, thisArg, args);
                    }
                })
            });
        }
    } catch (e) { /* ignore */ }

    if (typeof Element !== 'undefined') {
        const fsMethods = ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen', 'mozRequestFullScreen', 'msRequestFullscreen'];
        for (const method of fsMethods) {
            wrapMethod(Element.prototype, method, (target, thisArg, args) => {
                if (opt('fullscreen')) return Promise.reject(new Error('Fullscreen blocked'));
                return Reflect.apply(target, thisArg, args);
            });
        }
    }
    if (docProto) {
        const exitMethods = ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen', 'mozCancelFullScreen', 'msExitFullscreen'];
        for (const method of exitMethods) {
            wrapMethod(docProto, method, (target, thisArg, args) => {
                if (opt('fullscreen')) return Promise.resolve();
                return Reflect.apply(target, thisArg, args);
            });
        }
    }

    // ── Timing guard ───────────────────────────────────────────────
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        let lastNow = 0;
        wrapMethod(performance, 'now', (target, thisArg, args) => {
            const value = Reflect.apply(target, thisArg, args);
            if (!opt('timing')) return value;
            lastNow = Math.max(lastNow, value);
            return lastNow;
        });
    }
    if (typeof window.requestAnimationFrame === 'function') {
        let lastReal = 0;
        let logical = 0;
        let nextFakeRafId = 1000000000;
        const fakeRafTimers = new Map();
        const invokeRaf = (callback, timestamp) => {
            if (!lastReal) {
                lastReal = timestamp;
                logical = timestamp;
            }
            const delta = Math.max(0, timestamp - lastReal);
            lastReal = Math.max(lastReal, timestamp);
            logical += Math.min(delta, 100);
            callback(logical);
        };
        wrapMethod(window, 'requestAnimationFrame', (target, thisArg, args) => {
            if (!opt('timing')) return Reflect.apply(target, thisArg, args);
            const callback = args[0];
            if (typeof callback !== 'function') return Reflect.apply(target, thisArg, args);
            if (isReallyHidden()) {
                const fakeId = nextFakeRafId++;
                const timeout = window.setTimeout(function () {
                    fakeRafTimers.delete(fakeId);
                    invokeRaf(callback, readPerfNow());
                }, 0);
                fakeRafTimers.set(fakeId, timeout);
                return fakeId;
            }
            return Reflect.apply(target, thisArg, [function (timestamp) {
                invokeRaf(callback, timestamp);
            }]);
        });
        wrapMethod(window, 'cancelAnimationFrame', (target, thisArg, args) => {
            const id = Number(args[0]);
            if (opt('timing') && fakeRafTimers.has(id)) {
                clearTimeout(fakeRafTimers.get(id));
                fakeRafTimers.delete(id);
                return undefined;
            }
            return Reflect.apply(target, thisArg, args);
        });
    }
    try { w.__xdAnswersRafGuard = true; } catch (e) { /* ignore */ }

    // ── Anti-cheat listener filter ────────────────────────────────
    const AC_SOURCE_RE = /devtools_shortcut|paste_attempt|copy_attempt|screenshot_attempt|onPageLeave|flushBeaconAnswers|sendBeaconLeave|fluxGuard|split_screen|window_blur|visibility_hidden|fullscreen_exit|beforeprint/;

    function listenerSource(listener) {
        if (typeof listener !== 'function') return '';
        try {
            return Function.prototype.toString.call(listener);
        } catch (e) {
            return '';
        }
    }

    function shouldDropListener(target, type, listener) {
        if (!on()) return false;
        const isWindow = target === window;
        const isDocument = target === document;
        const isViewport = typeof window.visualViewport !== 'undefined' && target === window.visualViewport;
        if (!isWindow && !isDocument && !isViewport) return false;

        const source = listenerSource(listener);

        if (isWindow || isDocument) {
            if (opt('focus') && (type === 'blur' || type === 'focus' || type === 'focusout' || type === 'focusin' ||
                type === 'visibilitychange' || type === 'webkitvisibilitychange')) {
                return true;
            }
            if (opt('fullscreen') && /^(?:fullscreenchange|webkitfullscreenchange|mozfullscreenchange|MSFullscreenChange|fullscreenerror|webkitfullscreenerror|mozfullscreenerror|MSFullscreenError)$/.test(type)) {
                return true;
            }
            if (opt('clipboard') && (type === 'contextmenu' || type === 'copy' || type === 'cut' || type === 'paste')) {
                return true;
            }
            if (opt('clipboard') && (type === 'drop' || type === 'dragstart' || type === 'selectstart')) {
                return true;
            }
            if (opt('clipboard') && type === 'beforeinput' && /insertFromPaste|insertFromDrop|paste_attempt/.test(source)) {
                return true;
            }
            if (opt('clipboard') && type === 'beforeprint' && /print_pdf|beforeprint/.test(source)) {
                return true;
            }
            if (opt('keyboard') && (type === 'keydown' || type === 'keyup' || type === 'keypress') &&
                /devtools_shortcut|paste_attempt|copy_attempt|PrintScreen|screenshot_attempt/.test(source)) {
                return true;
            }
            if (opt('focus') && (type === 'pagehide' || type === 'pageshow' || type === 'beforeunload')) {
                return true;
            }
            if (type === 'popstate' && /fluxGuard/.test(source)) {
                return true;
            }
            if (type === 'enterpictureinpicture' || type === 'leavepictureinpicture') {
                return true;
            }
            if (type === 'resize' && AC_SOURCE_RE.test(source)) {
                return true;
            }
        }
        if (isViewport && type === 'resize') {
            return true;
        }
        return false;
    }

    if (typeof EventTarget !== 'undefined' && EventTarget.prototype) {
        wrapMethod(EventTarget.prototype, 'addEventListener', (target, thisArg, args) => {
            try {
                const type = String(args[0] || '');
                if (shouldDropListener(thisArg, type, args[1])) return undefined;
            } catch (e) { /* ignore */ }
            return Reflect.apply(target, thisArg, args);
        });
    }

    // ── Network report sanitizer ──────────────────────────────────
    const DROP_HEARTBEAT_EVENTS = new Set([
        'leave',
        'fs_exit',
        'screenshot_attempt',
        'peek',
        'return',
        'resume_return',
        'penalty_ack'
    ]);

    function endpointOf(url) {
        if (!url) return '';
        let path = String(url);
        try {
            path = new URL(path, location.href).pathname;
        } catch (e) {
            path = path.split(/[?#]/)[0];
        }
        const match = /(?:^|\/)(?:api\/)?(heartbeat|save-answers|finish)$/.exec(path);
        return match ? match[1] : '';
    }

    function sanitizeBody(endpoint, raw) {
        if (typeof raw !== 'string' || !raw) return { body: raw, drop: false };
        if (endpoint !== 'heartbeat' && endpoint !== 'save-answers' && endpoint !== 'finish') {
            return { body: raw, drop: false };
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch (e) {
            return { body: raw, drop: false };
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { body: raw, drop: false };
        }
        if (endpoint === 'heartbeat' && DROP_HEARTBEAT_EVENTS.has(String(parsed.event || '').toLowerCase())) {
            return { body: raw, drop: true };
        }
        let changed = false;
        if ('ac_events' in parsed) {
            delete parsed.ac_events;
            changed = true;
        }
        return { body: changed ? JSON.stringify(parsed) : raw, drop: false };
    }

    function fakeJsonResponse() {
        try {
            return new Response('{}', {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        } catch (e) {
            return {
                ok: true,
                status: 200,
                json: () => Promise.resolve({}),
                text: () => Promise.resolve('{}')
            };
        }
    }

    if (typeof window.fetch === 'function') {
        wrapMethod(window, 'fetch', (target, thisArg, args) => {
            if (opt('network')) {
                try {
                    const input = args[0];
                    const init = args[1];
                    const url = typeof input === 'string'
                        ? input
                        : input instanceof URL
                            ? input.href
                            : input && input.url ? input.url : '';
                    const endpoint = endpointOf(url);
                    if (endpoint && init && typeof init.body === 'string') {
                        const result = sanitizeBody(endpoint, init.body);
                        if (result.drop) return Promise.resolve(fakeJsonResponse());
                        if (result.body !== init.body) {
                            args = [input, Object.assign({}, init, { body: result.body })];
                        }
                    }
                } catch (e) { /* ignore */ }
            }
            return Reflect.apply(target, thisArg, args);
        });
    }

    if (typeof XMLHttpRequest !== 'undefined') {
        wrapMethod(XMLHttpRequest.prototype, 'open', (target, thisArg, args) => {
            try { thisArg.__xdFluxUrl = String(args[1] || ''); } catch (e) { /* ignore */ }
            return Reflect.apply(target, thisArg, args);
        });
        wrapMethod(XMLHttpRequest.prototype, 'send', (target, thisArg, args) => {
            if (opt('network')) {
                try {
                    const endpoint = endpointOf(thisArg.__xdFluxUrl || '');
                    const body = args[0];
                    if (endpoint) {
                        // Fallback transport (XHR) does not add the device/bot
                        // headers that the app's fetch wrapper normally sends.
                        if (!thisArg.__xdFluxHeadersPatched) {
                            thisArg.__xdFluxHeadersPatched = true;
                            try {
                                const deviceToken = localStorage.getItem('flux-device-token');
                                if (deviceToken) thisArg.setRequestHeader('X-Flux-Device-Token', deviceToken);
                                const botPass = sessionStorage.getItem('flux-bot-pass');
                                if (botPass) thisArg.setRequestHeader('X-Flux-Bot-Pass', botPass);
                            } catch (e) { /* ignore */ }
                        }
                    }
                    if (endpoint && typeof body === 'string') {
                        const result = sanitizeBody(endpoint, body);
                        if (result.drop) {
                            try {
                                Object.defineProperty(thisArg, 'readyState', { configurable: true, value: 4 });
                                Object.defineProperty(thisArg, 'status', { configurable: true, value: 200 });
                                Object.defineProperty(thisArg, 'statusText', { configurable: true, value: 'OK' });
                                Object.defineProperty(thisArg, 'responseText', { configurable: true, value: '{}' });
                                Object.defineProperty(thisArg, 'response', { configurable: true, value: '{}' });
                            } catch (e) { /* ignore */ }
                            try {
                                thisArg.dispatchEvent(new Event('readystatechange'));
                                thisArg.dispatchEvent(new Event('load'));
                                thisArg.dispatchEvent(new Event('loadend'));
                            } catch (e) { /* ignore */ }
                            return undefined;
                        }
                        if (result.body !== body) args = [result.body];
                    }
                } catch (e) { /* ignore */ }
            }
            return Reflect.apply(target, thisArg, args);
        });
    }

    if (navProto && typeof navigator.sendBeacon === 'function') {
        wrapMethod(navProto, 'sendBeacon', (target, thisArg, args) => {
            if (opt('network')) {
                try {
                    const endpoint = endpointOf(String(args[0] || ''));
                    if (endpoint === 'heartbeat') return true;
                } catch (e) { /* ignore */ }
            }
            return Reflect.apply(target, thisArg, args);
        });
    }

    // Keep locally queued anti-cheat events out of finish payloads.
    if (typeof Storage !== 'undefined' && Storage.prototype) {
        const isAcKey = key => typeof key === 'string' && key.indexOf('flux-ac-q-') === 0;
        wrapMethod(Storage.prototype, 'getItem', (target, thisArg, args) => {
            if (opt('network') && isAcKey(args[0])) return null;
            return Reflect.apply(target, thisArg, args);
        });
        wrapMethod(Storage.prototype, 'setItem', (target, thisArg, args) => {
            if (opt('network') && isAcKey(args[0])) return undefined;
            return Reflect.apply(target, thisArg, args);
        });
        wrapMethod(Storage.prototype, 'removeItem', (target, thisArg, args) => {
            if (opt('network') && isAcKey(args[0])) return undefined;
            return Reflect.apply(target, thisArg, args);
        });
    }
})();
