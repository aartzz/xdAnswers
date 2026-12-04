// src/providers/vseosvita/disabler.ts
// Page-world patches for vseosvita. This file is bundled into the injected
// page disabler (see scripts/build.js) and gated on location.hostname.
//
// Four concerns live here:
//   1. vseosvita ships the test title and description inside JSON responses of
//      its own POST endpoints (/ext/test-designer/testing-pupil/active-screen-data
//      and /start-execution). window.fetch and XMLHttpRequest are patched to
//      sniff those payloads and forward the parsed values to the content script
//      through a postMessage bridge (source: 'xd-disabler', provider: 'vseosvita').
//   2. vseosvita reports tab/focus/fullscreen/print losses to
//      /ext/test-designer/testing-pupil/focus-event. Those posts are dropped
//      when the network or focus disabler option is on.
//   3. The image-puzzle answer has no text. A postMessage bridge asks this
//      page-world module to merge the jigsaw pieces through the Vue instance.
//   4. vseosvita uses Vue with fullscreen computed properties; those instances
//      are patched here (plus a small layout fix for the fixed header).
import { getDisablerOptions } from '../../core/disabler/options';

(function () {
    'use strict';

    if (location.hostname.indexOf('vseosvita.ua') === -1) return;

    const disablerOptions = getDisablerOptions();
    const FOCUS_EVENT_RE = /\/ext\/test-designer\/testing-pupil\/focus-event(?:[?#]|$)/;
    const blockFocusTelemetry = disablerOptions.network || disablerOptions.focus;

    // ── Topic sniffing ────────────────────────────────────────────────
    let _vseosvitaTopic: string | null = null;
    let _vseosvitaDescription: string | null = null;

    function stripHtml(html: unknown): string {
        try {
            if (!html || typeof html !== 'string') return '';
            const tmp = document.createElement('div');
            tmp.innerHTML = html;
            return (tmp.textContent || (tmp as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim();
        } catch (e) { return ''; }
    }

    function postTopic(): void {
        if (!_vseosvitaTopic && !_vseosvitaDescription) return;
        try {
            window.postMessage({
                source: 'xd-disabler',
                provider: 'vseosvita',
                type: 'topic',
                topic: _vseosvitaTopic,
                description: _vseosvitaDescription
            }, '*');
        } catch (e) { /* ignore */ }
    }

    function extractTopicFromVseosvitaPayload(payload: unknown): void {
        try {
            if (!payload || typeof payload !== 'object') return;
            const data = (payload as { data?: unknown }).data;
            if (!data || typeof data !== 'object') return;
            const d = data as Record<string, unknown>;
            if (typeof d.testing_title === 'string' && d.testing_title.trim()) {
                _vseosvitaTopic = d.testing_title.trim();
                console.log('[xdAnswers/vseosvita] Topic extracted:', _vseosvitaTopic);
            }
            if (typeof d.description_start === 'string' && d.description_start.trim()) {
                const plain = stripHtml(d.description_start);
                if (plain) {
                    _vseosvitaDescription = plain;
                    console.log('[xdAnswers/vseosvita] Description:', plain.slice(0, 80) + (plain.length > 80 ? '...' : ''));
                }
            }
            postTopic();
        } catch (e) { console.warn('[xdAnswers/vseosvita] extractTopicFromVseosvitaPayload error:', e); }
    }

    const w = window as any;

    try {
        const origFetch = window.fetch;
        if (origFetch && !w.__xdAnswersVseosvitaFetchHooked) {
            w.__xdAnswersVseosvitaFetchHooked = true;
            window.fetch = function (this: Window, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
                const url = (typeof input === 'string')
                    ? input
                    : (input instanceof URL ? input.href : (input && (input as Request).url) || '');
                if (url && blockFocusTelemetry && FOCUS_EVENT_RE.test(url)) {
                    console.log('[xdAnswers/vseosvita] Blocked focus telemetry:', url);
                    return Promise.resolve(new Response('{}', {
                        status: 200,
                        headers: { 'Content-Type': 'application/json' }
                    }));
                }
                const promise = origFetch.apply(this, arguments as any) as Promise<Response>;
                if (url && /\/ext\/test-designer\/testing-pupil\/(active-screen-data|start-execution)/.test(url)) {
                    console.log('[xdAnswers/vseosvita] Fetch intercepted:', url);
                    promise.then(resp => {
                        try {
                            resp.clone().json().then(json => {
                                extractTopicFromVseosvitaPayload(json);
                            }).catch(() => {});
                        } catch (e) {}
                    }).catch(() => {});
                }
                return promise;
            } as typeof window.fetch;
        }
    } catch (e) { /* fetch patch failed — topic will simply be missing */ }

    // ── Intercept XMLHttpRequest (some frameworks use XHR instead of fetch) ──
    type XhrWithUrl = XMLHttpRequest & { __xdUrl?: string | URL };

    try {
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        if (!w.__xdAnswersVseosvitaXHRHooked) {
            w.__xdAnswersVseosvitaXHRHooked = true;
            XMLHttpRequest.prototype.open = function (this: XhrWithUrl, method: string, url: string | URL) {
                this.__xdUrl = url;
                return origOpen.apply(this, arguments as any);
            } as typeof XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.send = function (this: XhrWithUrl) {
                if (blockFocusTelemetry && this.__xdUrl && FOCUS_EVENT_RE.test(String(this.__xdUrl))) {
                    console.log('[xdAnswers/vseosvita] Blocked focus telemetry XHR:', this.__xdUrl);
                    try {
                        Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
                        Object.defineProperty(this, 'status', { value: 200, configurable: true });
                        Object.defineProperty(this, 'responseText', { value: '{}', configurable: true });
                        this.dispatchEvent(new Event('readystatechange'));
                        this.dispatchEvent(new Event('load'));
                        this.dispatchEvent(new Event('loadend'));
                    } catch (e) { /* fake response failed */ }
                    return;
                }
                if (this.__xdUrl && /\/ext\/test-designer\/testing-pupil\/(active-screen-data|start-execution)/.test(String(this.__xdUrl))) {
                    console.log('[xdAnswers/vseosvita] XHR intercepted:', this.__xdUrl);
                    this.addEventListener('load', function (this: XMLHttpRequest) {
                        try {
                            const json = JSON.parse(this.responseText);
                            extractTopicFromVseosvitaPayload(json);
                        } catch (e) {}
                    });
                }
                return origSend.apply(this, arguments as any);
            } as typeof XMLHttpRequest.prototype.send;
        }
    } catch (e) { /* XHR patch failed */ }

    // ── Beacon fallback: focus telemetry must not leave the page ──────
    try {
        const origBeacon = navigator.sendBeacon.bind(navigator);
        if (!w.__xdAnswersVseosvitaBeaconHooked) {
            w.__xdAnswersVseosvitaBeaconHooked = true;
            navigator.sendBeacon = function (url: string | URL, data?: BodyInit | null): boolean {
                if (blockFocusTelemetry && FOCUS_EVENT_RE.test(String(url))) {
                    console.log('[xdAnswers/vseosvita] Blocked focus telemetry beacon:', String(url));
                    return true;
                }
                return origBeacon(url, data);
            };
        }
    } catch (e) { /* beacon patch failed */ }

    // ── Image puzzle: merge all pieces through the page-side jigsaw ────
    // The puzzle has no textual answer, so the content script asks the page
    // world to finish it. The jigsaw engine exposes merge() for the drag
    // interaction and recalculates pieceJoin before notifying Vue.
    function solveImagePuzzle(): void {
        const roots = Array.from(document.querySelectorAll('.imagePuzzle_test'));
        for (const root of roots) {
            const vm = (root as any).__vue__
                || Array.from(root.querySelectorAll('*'))
                    .map(el => (el as any).__vue__)
                    .find(candidate => candidate && candidate.puzzle);
            const puzzle = vm && vm.puzzle;
            if (!puzzle || !Array.isArray(puzzle.polyPieces) || puzzle.polyPieces.length < 2) continue;
            try {
                let guard = 0;
                while (puzzle.polyPieces.length > 1 && guard++ < 500) {
                    const nextIndex = puzzle.merge(0, 1);
                    if (typeof nextIndex !== 'number') break;
                }
                if (puzzle.polyPieces.length === 1) {
                    puzzle.evaluateZIndex?.();
                    puzzle.pieceJoinHandlerEvent?.();
                    puzzle.endGame?.();
                    console.log('[xdAnswers/vseosvita] Image puzzle assembled');
                }
            } catch (e) {
                console.warn('[xdAnswers/vseosvita] Image puzzle solve failed:', e);
            }
        }
    }

    window.addEventListener('message', function (event) {
        if (event.source !== window) return;
        const data = event.data as { source?: string; provider?: string; type?: string } | null;
        if (!data || data.source !== 'xd-answers' || data.provider !== 'vseosvita' || data.type !== 'solve-image-puzzle') return;
        solveImagePuzzle();
    });

    // ── Vue instance patches (vseosvita uses Vue with fullscreen computed properties) ──
    function patchVueInstance(): void {
        const vueEls = document.querySelectorAll('*');
        for (const el of vueEls) {
            const vm = (el as any).__vue__;
            if (vm) {
                if (typeof vm.is_full_screen_required !== 'undefined') {
                    vm.is_full_screen_required = false;
                }
                if (typeof vm.is_full_screen_mode !== 'undefined') {
                    vm.is_full_screen_mode = true;
                }
                if (typeof vm.is_full_screen_listeners !== 'undefined') {
                    vm.is_full_screen_listeners = true;
                }
                if (typeof vm.is_own_fullscreen !== 'undefined') {
                    vm.is_own_fullscreen = false;
                }
                if (typeof vm.is_full_screen_show_exit_dlg !== 'undefined') {
                    vm.is_full_screen_show_exit_dlg = false;
                }
                if (typeof vm.isFullscreenRequired !== 'undefined') {
                    vm.isFullscreenRequired = false;
                }
                try {
                    if (vm.$options && vm.$options.computed && vm.$options.computed.isFullscreenSupported) {
                        vm.$options.computed.isFullscreenSupported = function() { return false; };
                    }
                    if (vm._computedWatchers && vm._computedWatchers.isFullscreenSupported) {
                        vm._computedWatchers.isFullscreenSupported.value = false;
                        vm._computedWatchers.isFullscreenSupported.dirty = false;
                    }
                } catch (e) { /* ignore */ }
            }
        }
    }

    if (disablerOptions.fullscreen) {
        patchVueInstance();
        setTimeout(patchVueInstance, 500);
        setTimeout(patchVueInstance, 1500);
        setTimeout(patchVueInstance, 3000);

        const hammerInterval = setInterval(function() {
            if (!location.hostname.includes('vseosvita.ua')) {
                clearInterval(hammerInterval);
                return;
            }
            patchVueInstance();
        }, 100);
    }

    // Add top padding to the test container so the fixed header doesn't cover timer/questions
    function addTopPadding(): void {
        const style = document.createElement('style');
        style.textContent = `
            .v-test-go { padding-top: 60px !important; }
            .v-test-go-bg { margin-top: 10px !important; }
        `;
        (document.head || document.documentElement).appendChild(style);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', addTopPadding);
    } else {
        addTopPadding();
    }

    console.log('[xdAnswers Disabler] Fullscreen + Vue patches neutralized on vseosvita.ua (page world)');
})();
