(function() {
    'use strict';

    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    function getActiveProvider(s: XdSettings): XdProviderConfig | null {
        if (!s.providers || !s.providers.length) return null;
        const active = s.providers.find(p => p.id === s.activeProviderId);
        if (active && active.kind !== 'search') return active;
        // Fallback: first non-search provider
        return s.providers.find(p => p.kind !== 'search') || null;
    }

    function getEffectiveSettings(s: XdSettings): XdEffectiveSettings {
        const I = window.xdAnswers._internal;
        const DEFAULT_BASE_URLS = I.DEFAULT_BASE_URLS;
        const API_FORMAT_MAP = I.API_FORMAT_MAP;
        const getActiveSearchProvider = I.getActiveSearchProvider;

        const active = getActiveProvider(s);
        if (!active) return { type: 'openai', apiFormat: 'openai', baseUrl: DEFAULT_BASE_URLS.openai, apiKey: '', model: s.model, promptPrefix: s.promptPrefix, webSearchEnabled: s.webSearchEnabled || false, calculatorEnabled: s.calculatorEnabled !== false, themeEngine: s.themeEngine || 'material3' };
        const apiFormat = API_FORMAT_MAP[active.type] || (active.type === 'other' ? 'openai' : active.type);
        const baseUrl = active.baseUrl || DEFAULT_BASE_URLS[active.type] || DEFAULT_BASE_URLS.openai;
        return {
            type: active.type,
            apiFormat: apiFormat,
            baseUrl: baseUrl,
            apiKey: active.apiKey,
            model: s.model,
            promptPrefix: s.promptPrefix,
            webSearchEnabled: (s.webSearchEnabled || false) && !!(getActiveSearchProvider && getActiveSearchProvider(s)),
            calculatorEnabled: s.calculatorEnabled !== false,
            themeEngine: s.themeEngine || 'material3'
        };
    }

    function getEffectiveSettingsForRun(s: XdSettings, run: XdConsensusRun): XdEffectiveSettings {
        const I = window.xdAnswers._internal;
        const DEFAULT_BASE_URLS = I.DEFAULT_BASE_URLS;
        const API_FORMAT_MAP = I.API_FORMAT_MAP;

        const provider = (s.providers || []).find(p => p.id === run.providerId);
        if (!provider) return getEffectiveSettings(s);

        const apiFormat = API_FORMAT_MAP[provider.type] || (provider.type === 'other' ? 'openai' : provider.type);
        const baseUrl = provider.baseUrl || DEFAULT_BASE_URLS[provider.type] || DEFAULT_BASE_URLS.openai;
        return {
            type: provider.type,
            apiFormat: apiFormat,
            baseUrl: baseUrl,
            apiKey: provider.apiKey,
            model: run.model || s.model,
            promptPrefix: s.promptPrefix,
            webSearchEnabled: false,
            calculatorEnabled: s.calculatorEnabled !== false,
            themeEngine: s.themeEngine || 'material3'
        };
    }

    window.xdAnswers.loadSettings = async function(): Promise<XdSettings> {
        const I = window.xdAnswers._internal;
        const DEFAULT_SETTINGS = I.DEFAULT_SETTINGS;
        const DEFAULT_BASE_URLS = I.DEFAULT_BASE_URLS;

        const data = await chrome.storage.local.get('xdAnswers_settings') as Record<string, unknown>;
        let s: XdSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
        if (data.xdAnswers_settings) {
            try {
                const p = JSON.parse(String(data.xdAnswers_settings));

                // Migration from old flat format
                if (p.apiFormat && !p.providers) {
                    const oldDefaults: Record<string, string> = { openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com', google: 'https://generativelanguage.googleapis.com' };
                    let baseUrl = p.baseUrl || DEFAULT_BASE_URLS[p.apiFormat] || '';
                    if (oldDefaults[p.apiFormat] === baseUrl) {
                        baseUrl = DEFAULT_BASE_URLS[p.apiFormat];
                    }
                    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
                    const providerNames: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google (Gemini)' };
                    p.providers = [{
                        id: id,
                        type: p.apiFormat,
                        name: providerNames[p.apiFormat] || p.apiFormat,
                        baseUrl: baseUrl,
                        apiKey: p.apiKey || ''
                    }];
                    p.activeProviderId = id;
                    delete p.apiFormat;
                    delete p.baseUrl;
                    delete p.apiKey;
                }

                s = { ...s, ...p, providers: p.providers || [], customization: { ...s.customization, ...(p.customization || {}) }, disablerOptions: { ...s.disablerOptions, ...(p.disablerOptions || {}) } };

                // Очистити закриті Unturf Qwen / Vision провайдери та старі
                // непрацюючі дефолтні web-search провайдери.
                if (Array.isArray(s.providers)) {
                    const legacySearchDefaults = ['exa-default', 'searxng-mdosch', 'searxng-perennial'];
                    s.providers = s.providers.filter(pr =>
                        pr.type !== 'unturf-qwen' && pr.type !== 'unturf-vl' && legacySearchDefaults.indexOf(pr.id) === -1
                    );
                    // Додати нові MCP web-search провайдери, якщо їх ще немає.
                    if (!s.providers.some(pr => pr.type === 'mcp')) {
                        DEFAULT_SETTINGS.providers.filter(pr => pr.type === 'mcp').forEach(pr => {
                            s.providers.push(JSON.parse(JSON.stringify(pr)));
                        });
                    }
                }

                // Міграція: додати дефолтні провайдери для юзерів з порожнім списком
                if (!s.providers || s.providers.length === 0) {
                    s.providers = JSON.parse(JSON.stringify(DEFAULT_SETTINGS.providers));
                    s.activeProviderId = DEFAULT_SETTINGS.activeProviderId;
                }
                if (I.applyProviderDefaultMigrations) {
                    s = I.applyProviderDefaultMigrations(s);
                }

                const activePr = s.providers.find(p => p.id === s.activeProviderId);
                if (!activePr || activePr.kind === 'search') {
                    const nonSearch = s.providers.filter(p => p.kind !== 'search');
                    s.activeProviderId = nonSearch[0]?.id || DEFAULT_SETTINGS.activeProviderId;
                }
                if (typeof s.promptPrefix !== 'string' || !s.promptPrefix.trim()) {
                    s.promptPrefix = DEFAULT_SETTINGS.promptPrefix;
                }
                // Migrate silentMode: true/false → string
                const legacySilentMode = (s as { silentMode?: unknown }).silentMode;
                if (typeof legacySilentMode === 'boolean') {
                    s.silentMode = legacySilentMode ? 'ghost' : '';
                }
                // Migrate: add consensus defaults if missing
                if (!s.consensus) {
                    s.consensus = { enabled: false, runs: [] };
                }
            } catch (e) {
                console.error('xdAnswers: Failed to parse settings.', e);
            }
        }
        window.xdAnswers.settings = s;
        // Update footer model name
        const footerModel = window.xdAnswers.helperContainer?.querySelector('#lbl-model, #xd-footer-model') || document.getElementById('xd-footer-model');
        if (footerModel) footerModel.textContent = s.model || 'select model ↗';
        return s;
    };

    window.xdAnswers._internal.getActiveProvider = getActiveProvider;
    window.xdAnswers._internal.getEffectiveSettings = getEffectiveSettings;
    window.xdAnswers._internal.getEffectiveSettingsForRun = getEffectiveSettingsForRun;
})();
