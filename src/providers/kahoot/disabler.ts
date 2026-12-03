// src/providers/kahoot/disabler.ts
// Page-world patches for Kahoot. Bundled into the injected page disabler (see
// scripts/build.js) and gated on location.hostname.
//
// Kahoot injects a visual watermark marker for proctored tests. The marker
// should NOT be removed (that triggers detection), but its functional hooks
// must be neutralized so it doesn't affect submission behavior.
import { getDisablerOptions } from '../../core/disabler/options';

(function () {
    'use strict';

    if (location.hostname.indexOf('kahoot.it') === -1) return;

    const disablerOptions = getDisablerOptions();

    // Neutralize proctoring watermark hooks & telemetry while keeping DOM element intact
    try {
        const w = window as any;
        if (disablerOptions.focus && !w.__xdAnswersKahootHooked) {
            w.__xdAnswersKahootHooked = true;
            const vcAdd = EventTarget.prototype.addEventListener;
            EventTarget.prototype.addEventListener = function (
                this: EventTarget,
                type: string,
                listener: EventListenerOrEventListenerObject,
                options?: boolean | AddEventListenerOptions
            ) {
                if (type === 'visibilitychange' || type === 'webkitvisibilitychange' || type === 'blur') {
                    // Drop page-level blur & visibility handlers used by proctoring
                    if (this === window || this === document) return;
                }
                return vcAdd.call(this, type, listener, options);
            } as typeof EventTarget.prototype.addEventListener;

            // Prevent watermark detection loops from overriding user focus
            Object.defineProperty(window, 'onblur', {
                get: () => null,
                set: () => {},
                configurable: true
            });
        }
    } catch (e) { /* ignore */ }

    // Prevent page from resetting input focus (Kahoot watermarks track this)
    try {
        if (disablerOptions.focus) {
            const bhOrig = HTMLInputElement.prototype.blur;
            HTMLInputElement.prototype.blur = function (this: HTMLInputElement) {
                // Only block blur if no explicit user action is happening
                if (document.querySelector('[data-functional-selector*="answer"]')) {
                    return; // ignore blur during answer flow
                }
                return bhOrig.apply(this, arguments as any);
            } as typeof HTMLInputElement.prototype.blur;
        }
    } catch (e) { /* ignore */ }

    console.log('[xdAnswers Disabler] Anti-detect active for kahoot.it (watermark + blur bypass)');
})();
