// @ts-nocheck — page-world script injected by src/core/disabler/disabler-inject.ts via a
// <script src> tag, so it runs in the page context where it can monkey-patch
// non-standard browser APIs (webkit/moz/ms fullscreen members, prototype
// overrides, visibility state). Typing these overrides would require `any`
// casts on nearly every line, so the file is intentionally left unchecked.
//
// Topic modules (focus, fullscreen, timing) sit next to this file. Provider-specific
// patches live in src/providers/<name>/disabler.ts and are bundled into this same
// page script (see scripts/build.js); they gate themselves on location.hostname.
import { installStealthGuard } from './stealth';
import { installFocusBypass } from './focus';
import { installFullscreenBypass } from './fullscreen';
import { installTimingGuard } from './timing';
import { installDetectionBypass } from './detect';
import { getDisablerOptions } from './options';

(function() {
    'use strict';

    const options = getDisablerOptions();
    const active = Object.keys(options).filter(key => options[key as keyof typeof options]);

    // FluxTest installs dynamically activated proxies in its MAIN-world early
    // script (src/providers/fluxtest/early.ts) before the app captures native
    // APIs. Its integrity check compares captured native references with the
    // current prototypes, so the generic re-definitions must not replace them.
    const earlyGuard = (window as any).__xdAnswersFluxtestGuard;
    if (earlyGuard) {
        console.log('[xdAnswers Disabler] Active options:', active.join(', ') || 'none');
        return;
    }

    // Each module re-reads the same snapshot, so provider patches can gate the
    // same flags without another bridge.
    if (options.stealth) installStealthGuard();
    installFocusBypass();
    installFullscreenBypass();
    installTimingGuard();
    installDetectionBypass();

    console.log('[xdAnswers Disabler] Active options:', active.join(', ') || 'none');
})();
