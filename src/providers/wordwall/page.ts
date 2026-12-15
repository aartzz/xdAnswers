// src/providers/wordwall/page.ts
// Page-world network hook for Wordwall (runs at document_start in MAIN world).
// Wordwall loads the activity content model over fetch/XHR and embeds it in
// inline scripts/globals. Capture it before the content script runs and forward
// it through postMessage + sessionStorage so images and all templates render
// without relying on a cross-origin CDN request.
(function () {
    'use strict';

    const w = window as any;
    if (w.__XD_WORDWALL_HOOKED__) return;
    w.__XD_WORDWALL_HOOKED__ = true;

    const STORAGE_KEY = '__xd_wordwall_raw__';
    const markers = [
        '"content"',
        '"templateId"',
        '"sentences"',
        '"questions"',
        '"groups"',
        '"answers"',
        '"markupText"',
        '"wrongWords"',
        '"pairs"',
        '"matching"',
        '"words"',
        '"activityData"'
    ];
    let cachedModel: any = null;

    function looksLikeModel(value: any): boolean {
        if (!value || typeof value !== 'object') return false;
        if (value.content && typeof value.content === 'object') {
            const content = value.content;
            const listKeys = [
                'questions', 'groups', 'sentences', 'items', 'pairs', 'words', 'cards',
                'matching', 'associations', 'targets', 'elements', 'clues', 'labels', 'pins'
            ];
            if (listKeys.some(key => Array.isArray(content[key]))) return true;
            if ((value.templateId !== undefined || value.version !== undefined || value.type !== undefined)
                && Object.keys(content).length > 0) return true;
            for (const key of Object.keys(content)) {
                if (Array.isArray(content[key]) && content[key].length > 0) return true;
            }
            return false;
        }
        return false;
    }

    function normalizeModel(value: any): any {
        if (!value || typeof value !== 'object') return null;
        if (value.content && typeof value.content === 'object') return value;
        const listKeys = [
            'questions', 'groups', 'sentences', 'items', 'pairs', 'words', 'cards',
            'matching', 'associations', 'targets', 'elements', 'clues'
        ];
        for (const key of listKeys) {
            if (Array.isArray(value[key])) {
                return {
                    content: { [key]: value[key] },
                    templateId: value.templateId || 0,
                    type: value.type,
                    instruction: value.instruction,
                    title: value.title
                };
            }
        }
        for (const key of ['activity', 'model', 'data', 'payload', 'activityData', 'result']) {
            if (value[key]) {
                const nested = normalizeModel(value[key]);
                if (nested) return nested;
            }
        }
        return null;
    }

    function extractBalancedObject(text: string, startAt: number): string | null {
        let depth = 0;
        let quote = false;
        let escapeNext = false;
        let started = false;
        for (let i = startAt; i < text.length; i++) {
            const ch = text[i];
            if (escapeNext) {
                escapeNext = false;
                continue;
            }
            if (quote) {
                if (ch === '\\') escapeNext = true;
                else if (ch === '"') quote = false;
                continue;
            }
            if (ch === '"') {
                quote = true;
                continue;
            }
            if (ch === '{') {
                depth++;
                started = true;
            } else if (ch === '}') {
                depth--;
                if (started && depth === 0) return text.slice(startAt, i + 1);
            }
        }
        return null;
    }

    function publish(raw: any, source: string): void {
        const model = normalizeModel(raw);
        if (!model) return;
        cachedModel = model;
        try {
            w.__XD_WORDWALL_DATA__ = model;
            w.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(model));
        } catch (e) { /* storage unavailable */ }
        try {
            w.postMessage({ type: 'XD_WORDWALL_DATA', payload: model, source: source || 'network' }, '*');
        } catch (e) { /* ignore */ }
        try {
            document.dispatchEvent(new CustomEvent('xd_wordwall_data', { detail: model }));
        } catch (e) { /* ignore */ }
    }

    function inspectText(text: string, source: string): void {
        if (!text || typeof text !== 'string' || !markers.some(marker => text.includes(marker))) return;
        try {
            const parsed = JSON.parse(text);
            if (looksLikeModel(parsed)) {
                publish(parsed, source);
                return;
            }
            const nested = normalizeModel(parsed);
            if (nested) {
                publish(nested, source);
                return;
            }
        } catch (e) { /* not pure JSON; search embedded objects below */ }

        const scanMarkers = ['"templateId"', '"sentences"', '"questions"', '"groups"', '"markupText"', '"content"'];
        for (const marker of scanMarkers) {
            let from = 0;
            while (true) {
                const pos = text.indexOf(marker, from);
                if (pos < 0) break;
                from = pos + marker.length;
                let depth = 0;
                for (let i = pos; i >= 0 && depth < 12; i--) {
                    if (text[i] !== '{') continue;
                    depth++;
                    const block = extractBalancedObject(text, i);
                    if (!block) continue;
                    try {
                        const parsed = JSON.parse(block);
                        if (looksLikeModel(parsed)) {
                            publish(parsed, source + ':embedded');
                            return;
                        }
                    } catch (e) { /* keep scanning */ }
                }
            }
        }
    }

    function scanWindowGlobals(): void {
        const candidates = [
            w.activityData,
            w.g_activityData,
            w.model,
            w.initData,
            w.__activity,
            w.config,
            w.activity,
            w.templateData,
            w.App && w.App.activity,
            w.App && w.App.model,
            w.App && w.App.data,
            w.Wordwall && w.Wordwall.activityData
        ];
        for (const candidate of candidates) {
            if (looksLikeModel(candidate)) {
                publish(candidate, 'window-global');
                return;
            }
            const nested = normalizeModel(candidate);
            if (nested) {
                publish(nested, 'window-global');
                return;
            }
        }
    }

    function scanInlineScripts(): void {
        let scripts: NodeListOf<HTMLScriptElement>;
        try {
            scripts = document.querySelectorAll('script');
        } catch (e) {
            return;
        }
        scripts.forEach(script => {
            const text = script.textContent || '';
            if (!markers.some(marker => text.includes(marker))) return;
            inspectText(text, 'inline-script');
        });
    }

    function scanAll(): void {
        if (cachedModel) publish(cachedModel, 'cached');
        scanWindowGlobals();
        scanInlineScripts();
    }

    // ── fetch hook ───────────────────────────────────────────────────
    try {
        const origFetch = w.fetch;
        if (typeof origFetch === 'function') {
            w.fetch = function (this: any, ...args: any[]) {
                const promise = origFetch.apply(this, args) as Promise<Response>;
                try {
                    promise.then((response: Response) => {
                        try {
                            const contentType = response.headers.get('content-type') || '';
                            if (contentType.includes('json') || contentType.includes('text')) {
                                response.clone().text().then(text => inspectText(text, 'fetch')).catch(() => {});
                            }
                        } catch (e) { /* ignore */ }
                    }).catch(() => {});
                } catch (e) { /* ignore */ }
                return promise;
            };
        }
    } catch (e) { /* fetch patch failed */ }

    // ── XMLHttpRequest hook ─────────────────────────────────────────
    try {
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (this: any, ...args: any[]) {
            try { this.__xdUrl = args[1]; } catch (e) { /* ignore */ }
            return origOpen.apply(this, args as any);
        } as typeof XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.send = function (this: any, ...args: any[]) {
            this.addEventListener('readystatechange', function (this: XMLHttpRequest) {
                if (this.readyState !== 4) return;
                try {
                    if (this.responseType === 'json' && this.response) {
                        if (looksLikeModel(this.response)) publish(this.response, 'xhr:json');
                        else {
                            const nested = normalizeModel(this.response);
                            if (nested) publish(nested, 'xhr:json');
                        }
                    } else if (this.responseType === '' || this.responseType === 'text') {
                        inspectText(this.responseText, 'xhr');
                    }
                } catch (e) { /* ignore */ }
            });
            return origSend.apply(this, args as any);
        } as typeof XMLHttpRequest.prototype.send;
    } catch (e) { /* xhr patch failed */ }

    // ── content script data requests ────────────────────────────────
    try {
        w.addEventListener('message', (event: MessageEvent) => {
            if (event.source !== w) return;
            const data = event.data;
            if (!data || data.type !== 'XD_WORDWALL_GET_DATA') return;
            if (cachedModel) publish(cachedModel, 'query');
            else scanAll();
        });
    } catch (e) { /* ignore */ }

    // ── initial/embedded scan ───────────────────────────────────────
    // A new page load starts a fresh activity; never reuse a model from a
    // previous activity left in sessionStorage.
    try { w.sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }

    scanAll();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scanAll);
    }
    w.addEventListener('load', scanAll);
})();
