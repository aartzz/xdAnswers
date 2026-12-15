// src/providers/wordwall/main.ts
// Wordwall provider entry: receives the activity content model captured by the
// page-world hook (or fetches it from the CDN as fallback) and renders the
// complete answer sheet with images in the floating helper.
import type { WordwallDomApi, WordwallPageInfo } from './dom';
import type { WordwallContentApi, WordwallContent } from './content';

(function() {
    'use strict';
    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);
    const I = window.xdAnswers._internal;
    I.providerModules = I.providerModules || {};
    const ns = (I.providerModules.wordwall = I.providerModules.wordwall || {});

    const RAW_STORAGE_KEY = '__xd_wordwall_raw__';
    let lastRenderKey = '';
    let currentContent: WordwallContent | null = null;
    let currentRawSignature = '';
    let pendingHookRaw: unknown = null;
    let fetchError: string | null = null;
    let playedSinceLoad = false;
    let lastActivityGuid: string | null = null;
    let initialized = false;

    const waitForUtils = setInterval(async () => {
        if (window.xdAnswers && window.xdAnswers.loadSettings) {
            clearInterval(waitForUtils);
            await window.xdAnswers.loadSettings();
            initWordwall();
        }
    }, 50);

    function domApi(): WordwallDomApi {
        return (I.providerModules as Record<string, any>).wordwall.dom as WordwallDomApi;
    }

    function contentApi(): WordwallContentApi {
        return (I.providerModules as Record<string, any>).wordwall.content as WordwallContentApi;
    }

    function contentUrl(info: WordwallPageInfo): string | null {
        if (!info.authorUserId || !info.activityGuid) return null;
        // userCdn may start with //: normalize in case the page is served over https
        let cdn = info.userCdn || 'https://user.cdn.wordwall.net';
        if (cdn.startsWith('//')) cdn = 'https:' + cdn;
        return cdn + '/content-models/' + info.authorUserId + '/' + info.activityGuid + '.json';
    }

    function buildParsed(content: WordwallContent): XdParsedResponse {
        if (!content.lines || !content.lines.length) {
            return {
                answer: '',
                explanation: 'Не вдалося витягти дані з контенту Wordwall для цієї гри (можливо, тип гри ще не підтримується).',
                _wordwall: true,
                _wordwallHtml: content.html
            };
        }
        const explanation = content.instruction ? 'Інструкція: ' + content.instruction : '';
        return {
            answer: content.lines.join('\n'),
            explanation,
            _wordwall: true,
            _wordwallShort: content.short || (content.lines || []).join('; '),
            _wordwallHtml: content.html,
            isStructured: true
        };
    }

    function contentGuidValid(content: WordwallContent | null, info: WordwallPageInfo | null): boolean {
        if (!content) return false;
        if (content.guid && info?.activityGuid && content.guid.toLowerCase() !== info.activityGuid.toLowerCase()) {
            return false;
        }
        return true;
    }

    function applyRawModel(raw: unknown, source: string): WordwallContent | null {
        const api = contentApi();
        if (!api || !raw) return null;
        const info = domApi().readPageInfo();
        let signature = '';
        try { signature = JSON.stringify(raw); } catch { signature = String(Date.now()); }
        if (signature && signature === currentRawSignature && currentContent) return currentContent;
        const parsed = api.parseContent(raw, {
            userCdn: info?.userCdn || undefined,
            guid: info?.activityGuid || null
        });
        if (!parsed || !contentGuidValid(parsed, info)) return null;
        currentRawSignature = signature;
        fetchError = null;
        lastRenderKey = '';
        currentContent = parsed;
        if (initialized && parsed.kind !== 'unknown' && gameActive()) {
            renderHelper(buildParsed(parsed), true);
        }
        return parsed;
    }

    function ingestRawFromPage(raw: unknown, source: string): void {
        if (!raw) return;
        pendingHookRaw = raw;
        if (!initialized || !domApi() || !contentApi()) return;
        const parsed = applyRawModel(raw, source);
        if (parsed && parsed.kind !== 'unknown' && gameActive()) ensureHelperMounted();
    }

    function messageListener(event: MessageEvent): void {
        if (event.source !== window) return;
        const data = event.data as { type?: string; payload?: unknown } | null;
        if (!data) return;
        if (data.type === 'XD_WORDWALL_DATA' && data.payload) {
            ingestRawFromPage(data.payload, 'network');
        }
    }
    window.addEventListener('message', messageListener);

    function loadStoredRaw(info: WordwallPageInfo | null): void {
        if (currentContent || !contentApi()) return;
        try {
            const raw = window.sessionStorage.getItem(RAW_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const content = contentApi().parseContent(parsed, {
                userCdn: info?.userCdn || undefined,
                guid: info?.activityGuid || null
            });
            if (!content || !contentGuidValid(content, info)) return;
            currentContent = content;
            currentRawSignature = raw;
            lastRenderKey = '';
            if (content.kind !== 'unknown' && gameActive()) {
                renderHelper(buildParsed(content), true);
                ensureHelperMounted();
            }
        } catch { /* session storage unavailable or malformed */ }
    }

    /** Game start often mounts a full-screen overlay; keep the helper pinned above it. */
    /** Wordwall start screen: helper stays hidden until the engine reports an actual play.
     * Signal: resourceajax/trackplay fires exactly when «Гра» launched; template gating via
     * the start-screen markup is unreliable since the engine renders/detaches it. */
    function gameActive(): boolean {
        if (playedSinceLoad) return true;
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        if (entries.some(e => e.name.includes('/resourceajax/trackplay'))) { playedSinceLoad = true; return true; }
        return false;
    }

    function ensureHelperMounted(): void {
        const c = window.xdAnswers.helperContainer as HTMLElement | null;
        if (!c || !document.body.contains(c) || !window.xdAnswers.answerContentDiv
            || !document.body.contains(window.xdAnswers.answerContentDiv)) {
            window.xdAnswers.createUI();
            window.xdAnswers.attachAndPositionHelper();
            if (currentContent) renderHelper(buildParsed(currentContent), true);
            return;
        }
        c.style.setProperty('z-index', '2147483646', 'important');
        c.style.setProperty('visibility', 'visible', 'important');
    }

    function renderHelper(parsed: XdParsedResponse, force: boolean): void {
        const key = (parsed.answer || '') + '|' + (parsed.explanation || '')
            + '|' + ((parsed._wordwallHtml || '').length);
        if (!force && key === lastRenderKey
            && window.xdAnswers.helperContainer
            && document.body.contains(window.xdAnswers.helperContainer)) {
            return;
        }
        lastRenderKey = key;

        if (!window.xdAnswers.helperContainer) window.xdAnswers.createUI();
        if (!document.body.contains(window.xdAnswers.helperContainer)) {
            window.xdAnswers.attachAndPositionHelper();
        }

        const div = window.xdAnswers.answerContentDiv;
        if (!div) return;
        if (parsed._wordwallHtml) {
            div.innerHTML = parsed._wordwallHtml;
            try { contentApi().bindImageFallbacks(div); } catch { /* ignore */ }
        } else {
            const html = I.renderParsedResponse(parsed);
            div.innerHTML = html || '<div class="xd-answer">Готово.</div>';
        }
    }

    function renderError(message: string): void {
        const parsed: XdParsedResponse = {
            answer: '',
            explanation: message,
            _wordwall: true
        };
        window.xdAnswers.lastParsedResponse = parsed;
        renderHelper(parsed, true);
    }

    /** Best-effort: outline DOM tiles whose text matches a pair side. Works when the
     * engine renders real DOM elements; no-op on canvas-only screens. */
    function markTiles(): void {
        if (!currentContent || currentContent.kind !== 'pairs') return;
        document.querySelectorAll<HTMLElement>('[class*="tile" i], .word-label, [class*="word" i]').forEach(el => {
            if (el.closest('[class*="xd-"]')) return;
            const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (!text) return;
            const match = currentContent!.items.some(i => i.primary === text || i.secondary === text);
            if (!match) {
                el.style.removeProperty('outline');
                return;
            }
            el.style.setProperty('outline', '2px solid #22c55e', 'important');
            el.style.setProperty('outline-offset', '1px', 'important');
        });
    }

    function contentPathInfo(): string | null {
        const info = domApi().readPageInfo();
        if (!info) return null;
        const url = contentUrl(info);
        return url;
    }

    function initWordwall(): void {
        if (!domApi() || !contentApi()) {
            console.warn('[xdAnswers] wordwall: modules missing');
            return;
        }

        window.xdAnswers.onRefresh = () => { lastRenderKey = ''; run(true); };

        // Only the top frame drives rendering; resource pages embed iframes of the
        // same tooling and each extra frame would refetch and duplicate the helper.
        try {
            if (window.self !== window.top && window.top!.location.hostname.endsWith('wordwall.net')) return;
        } catch { /* cross-origin top: keep running (external embeds) */ }

        // Ask the page-world hook for any model it has already captured.
        try { window.postMessage({ type: 'XD_WORDWALL_GET_DATA' }, '*'); } catch { /* ignore */ }

        initialized = true;
        const initialInfo = domApi().readPageInfo();
        lastActivityGuid = initialInfo?.activityGuid || null;
        if (pendingHookRaw) applyRawModel(pendingHookRaw, 'network');
        loadStoredRaw(initialInfo);

        function syncHelperState(): void {
            if (!currentContent) return;
            if (currentContent.kind === 'unknown') return;
            if (!gameActive()) {
                // Hide while still on the resource/start screen
                const c = window.xdAnswers.helperContainer as HTMLElement | null;
                if (c && document.body.contains(c)) c.style.setProperty('display', 'none', 'important');
                return;
            }
            if (!window.xdAnswers.helperContainer || !document.body.contains(window.xdAnswers.helperContainer)) {
                ensureHelperMounted();
            } else {
                const c = window.xdAnswers.helperContainer as HTMLElement;
                c.style.setProperty('display', 'flex', 'important');
                c.style.setProperty('z-index', '2147483646', 'important');
                c.style.setProperty('visibility', 'visible', 'important');
            }
            if (currentContent) renderHelper(buildParsed(currentContent), false);
        }

        // Pages are mostly static once loaded; light polling covers late content fetches
        // and keeps the helper only while the game is actually running.
        run(false);
        setInterval(() => {
            run(false);
            syncHelperState();
            markTiles();
        }, 1000);
        new MutationObserver(() => { syncHelperState(); markTiles(); }).observe(document.documentElement, { childList: true, subtree: true });

        async function run(force: boolean): Promise<void> {
            const info = domApi().readPageInfo();
            if (!info || !info.activityGuid) {
                // The activity metadata can be scraped late; still try to consume
                // a hook payload for the current page when it arrives.
                if (!currentContent && pendingHookRaw) applyRawModel(pendingHookRaw, 'network');
                return;
            }
            if (lastActivityGuid !== info.activityGuid) {
                lastActivityGuid = info.activityGuid;
                currentContent = null;
                currentRawSignature = '';
                lastRenderKey = '';
                fetchError = null;
                playedSinceLoad = false;
            }

            if (pendingHookRaw && !currentContent) {
                const parsed = applyRawModel(pendingHookRaw, 'network');
                if (parsed && parsed.kind !== 'unknown') {
                    if (gameActive()) renderHelper(buildParsed(parsed), true);
                    return;
                }
            }
            if (!currentContent) {
                loadStoredRaw(info);
            }

            if (!currentContent) {
                const url = contentUrl(info);
                if (!url) { console.warn('[xdAnswers] wordwall: no content url', info); return; }
                const content = await contentApi().fetchContent(url);
                if (!content) {
                    if (force || !fetchError) {
                        fetchError = 'Не вдалося завантажити контент Wordwall: помилка мережі або ресурс приватний.';
                        renderError(fetchError);
                    }
                    return;
                }
                if (!contentGuidValid(content, info)) return;
                currentContent = content;
                lastRenderKey = '';
                if (content.kind === 'unknown') {
                    handleUnknownContent(content, info, 'fetch');
                }
            }

            if (currentContent.kind !== 'unknown') {
                if (gameActive()) {
                    ensureHelperMounted();
                    renderHelper(buildParsed(currentContent), force);
                }
                return;
            }

            if (!fetchError || force) {
                handleUnknownContent(currentContent, info, 'unknown');
            }
        }
    }

    function handleUnknownContent(content: WordwallContent, info: WordwallPageInfo | null, source: string): void {
        // Unknown shape: let the standard AI pipeline help with whatever is on screen
        const strings = collectStrings(content.raw, 60);
        if (!fetchError) {
            fetchError = 'Тип гри ще не підтримується локально. Натисніть гарячих клавіш (Ctrl+Shift+X) — відповість ШІ.';
            renderError(fetchError);
        }
        const settings = window.xdAnswers.settings || ({} as XdSettings);
        if (settings.silentMode !== 'oneclick' && !window.xdAnswers.isProcessingAI) {
            window.xdAnswers.processQuestion({
                text: (info?.activityTitle || domApi().title()) + (strings.length ? '\n' + strings.join('\n') : ''),
                optionsText: strings.join('\n'),
                questionType: 'choice',
                topic: info?.activityTitle || domApi().title() || undefined
            });
        }
    }

    function collectStrings(node: unknown, depth: number, out: string[] = []): string[] {
        if (depth < 0 || out.length > 80) return out;
        if (typeof node === 'string') {
            const s = node.replace(/<[^>]*>/g, '').trim();
            if (s) out.push(s);
        } else if (Array.isArray(node)) {
            node.forEach(n => collectStrings(n, depth - 1, out));
        } else if (node && typeof node === 'object') {
            Object.values(node).forEach(n => collectStrings(n, depth - 1, out));
        }
        return out;
    }

})();
