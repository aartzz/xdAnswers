// src/providers/fluxtest/disabler.ts
// Page-world activation for FluxTest (fluxtest.fun). The actual API proxies
// live in src/providers/fluxtest/early.ts (MAIN world, document_start); this
// module runs from the injected dist/disabler.js and switches them on when the
// user has enabled the Disabler. It also clears anti-cheat warning gates if a
// detector still manages to fire.
import { getDisablerOptions } from '../../core/disabler/options';

(function() {
    'use strict';

    const host = location.hostname;
    if (host !== 'fluxtest.fun' && !host.endsWith('.fluxtest.fun')) return;

    const disablerOptions = getDisablerOptions();
    const w = window as any;

    try {
        const guard = w.__xdAnswersFluxtestGuard;
        if (guard && typeof guard === 'object') {
            guard.options = disablerOptions;
            guard.active = true;
        }
    } catch (e) { /* ignore */ }

    // Anti-cheat warning/penalty gate ("Продовжити тестування"). The event
    // counter itself is stripped by early.ts; dismissing the gate keeps the
    // student from getting stuck behind it. Freeze gates are teacher controls
    // and intentionally left alone.
    try {
        if (disablerOptions.overlays) {
            setInterval(function() {
                const buttons = document.querySelectorAll<HTMLButtonElement>(
                    '.pf-overlay:not(.freeze-gate-overlay) .pf-v2-cta:not([disabled])'
                );
                buttons.forEach(function(button) {
                    try {
                        if (button.isConnected) button.click();
                    } catch (e) { /* ignore */ }
                });
            }, 300);
        }
    } catch (e) { /* ignore */ }

    console.log('[xdAnswers Disabler] Anti-detect active for FluxTest (focus/fullscreen/network/report filter)');
})();
