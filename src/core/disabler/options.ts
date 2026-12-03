// src/core/disabler/options.ts
// Per-feature disabler configuration. disabler-inject.ts reads the popup
// settings and passes the flags on the injected page script as
// data-xd-disabler='{"fullscreen":true,...}'. Both the global modules and the
// provider patches read the same object so one popup toggle is honoured
// everywhere. Defaults are "everything on", matching the historical behaviour
// when no attribute is present.

export interface XdDisablerOptions {
    fullscreen: boolean;
    focus: boolean;
    clipboard: boolean;
    keyboard: boolean;
    network: boolean;
    overlays: boolean;
    timing: boolean;
    detect: boolean;
    stealth: boolean;
}

export const DISABLER_OPTION_KEYS: Array<keyof XdDisablerOptions> = [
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

const DEFAULT_OPTIONS: XdDisablerOptions = {
    fullscreen: true,
    focus: true,
    clipboard: true,
    keyboard: true,
    network: true,
    overlays: true,
    timing: true,
    detect: true,
    stealth: true
};

function readOptions(): XdDisablerOptions {
    const options = { ...DEFAULT_OPTIONS };
    try {
        const raw = document.currentScript && document.currentScript.getAttribute('data-xd-disabler');
        if (!raw) return options;
        const parsed = JSON.parse(raw) as Partial<XdDisablerOptions>;
        for (const key of DISABLER_OPTION_KEYS) {
            if (parsed[key] === false) options[key] = false;
        }
    } catch (e) { /* malformed attribute — keep defaults */ }
    return options;
}

// Read once while disabler.js is the executing script; provider modules are
// evaluated in the same task and reuse this snapshot.
const OPTIONS = readOptions();

export function getDisablerOptions(): XdDisablerOptions {
    return OPTIONS;
}
