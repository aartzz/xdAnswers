import { incrementStat } from '../stats';

(function() {
    'use strict';

    // This content script runs in the ISOLATED world.
    // We read settings here, then inject the actual disabler code
    // into the PAGE world via an inline <script> tag so it can
    // intercept addEventListener calls made by Vue and other
    // page scripts. The page script bundles the generic anti-detect
    // with every src/providers/<name>/disabler.ts module.
    //
    // Per-feature flags live in settings.disablerOptions. They are passed on the
    // injected script as data-xd-disabler and read by src/core/disabler/options.ts.

    const OPTION_KEYS = [
        'fullscreen',
        'focus',
        'clipboard',
        'keyboard',
        'network',
        'overlays',
        'timing',
        'detect',
        'stealth'
    ];

    function readDisablerOptions(parsed: Record<string, unknown>): Record<string, boolean> {
        const stored = parsed.disablerOptions;
        const options: Record<string, boolean> = {};
        for (const key of OPTION_KEYS) {
            // Unknown or missing flags stay on, preserving old behaviour.
            options[key] = !(stored && typeof stored === 'object' && (stored as Record<string, unknown>)[key] === false);
        }
        return options;
    }

    function readSettings(callback: (enabled: boolean, options: Record<string, boolean> | null) => void): void {
        try {
            chrome.storage.local.get('xdAnswers_settings', (data) => {
                let enabled = false;
                let options: Record<string, boolean> | null = null;
                if (data && data.xdAnswers_settings) {
                    try {
                        const parsed = JSON.parse(data.xdAnswers_settings as string);
                        if (typeof parsed.disablerEnabled === 'boolean') {
                            enabled = parsed.disablerEnabled;
                        }
                        options = readDisablerOptions(parsed || {});
                    } catch (e) {}
                }
                callback(enabled, options);
            });
        } catch (e) {
            callback(false, null);
        }
    }

    function injectDisablerIntoPage(options: Record<string, boolean> | null): void {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('disabler.js');
        if (options) {
            script.setAttribute('data-xd-disabler', JSON.stringify(options));
        }
        script.onload = function() {
            if (script.parentNode) {
                script.parentNode.removeChild(script);
            }
        };
        (document.head || document.documentElement).appendChild(script);
    }

    function runIfEnabled(): void {
        readSettings(function(enabled, options) {
            if (!enabled) return;
            if (window === window.top) incrementStat('bypassed');
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', function() {
                    injectDisablerIntoPage(options);
                });
            } else {
                injectDisablerIntoPage(options);
            }
        });
    }

    // Run as soon as possible
    runIfEnabled();
})();
