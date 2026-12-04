// src/providers/wayground/autoanswer.ts
// Wayground auto-answer: fill blanks and click choice/multiquiz options.
import type { WaygroundOption, WaygroundQuestionState } from './dom';

function cleanText(value: unknown): string {
    return String(value || '').replace(/\s+/g, ' ').trim();
}

function lower(value: unknown): string {
    return cleanText(value).toLowerCase();
}

function matches(candidate: string, wanted: string): boolean {
    const a = lower(candidate);
    const b = lower(wanted);
    if (!a || !b) return false;
    return a === b || a.includes(b) || b.includes(a);
}

function letterToIndex(letter: string): number {
    const upper = letter.toUpperCase();
    const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.indexOf(upper);
    if (latin >= 0) return latin;
    return 'АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯ'.indexOf(upper);
}

function parseParts(answerText: string): string[] {
    return answerText.split(/[;\n]+/).map(part => {
        let value = cleanText(part);
        value = value.replace(/^(?:відповідь|answer|option|варіант)\s*\d*\s*[:=.)-]\s*/i, '');
        value = value.replace(/^[A-ZА-ЯІЇЄҐ]\s*[:.)-]\s*/i, '');
        value = value.replace(/^\d+\s*[.):=\-–—]\s*/, '');
        return value.replace(/^["'«»„“”]+|["'«»„“”]+$/g, '').trim();
    }).filter(Boolean);
}

function resolveOption(options: WaygroundOption[], wanted: string): WaygroundOption | null {
    const exact = options.find(option => lower(option.text) === lower(wanted));
    if (exact) return exact;
    const fuzzy = options.find(option => matches(option.text, wanted));
    if (fuzzy) return fuzzy;
    const letter = cleanText(wanted).match(/^([A-ZА-ЯІЇЄҐ])(?:\s*[:.)-]|\s*$)/i);
    if (letter) return options[letterToIndex(letter[1])] || null;
    const number = cleanText(wanted).match(/^\d+$/);
    if (number) return options[Number(number[0]) - 1] || null;
    return null;
}

function clickOption(option: WaygroundOption): void {
    if (option.input && !option.input.disabled) {
        option.input.click();
        return;
    }
    option.element.click();
}

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function findSubmit(state: WaygroundQuestionState): HTMLButtonElement | null {
    const root: ParentNode = state.container || document;
    const direct = root.querySelector<HTMLButtonElement>(
        '[data-cy="submit-button"], .test-multiquiz-save-button, button[type="submit"], ' +
        '[data-cy="save"], .quiz-submit-btn'
    ) || document.querySelector<HTMLButtonElement>(
        '[data-cy="submit-button"], .test-multiquiz-save-button, button[type="submit"], ' +
        '[data-cy="save"], .quiz-submit-btn'
    );
    if (direct && !direct.disabled && isVisible(direct)) return direct;
    const optionSet = new Set(state.optionElements.map(option => option.element));
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button, [role="button"]'))
        .filter(button => !button.disabled && isVisible(button) && !optionSet.has(button));
    return buttons.find(button => /перевір|відповіст|submit|check|next|далі|зберегти/i.test(cleanText(button.innerText || button.textContent))) || null;
}

export function applyWaygroundChoice(state: WaygroundQuestionState, answerText: string): void {
    const parts = parseParts(answerText);
    if (!parts.length) return;

    if (state.isMulti) {
        const clicked = new Set<WaygroundOption>();
        for (const part of parts) {
            const pieces = /^[A-ZА-ЯІЇЄҐ ,]+$/i.test(part) && part.includes(',')
                ? part.split(',').map(piece => piece.trim())
                : [part];
            for (const piece of pieces) {
                const option = resolveOption(state.optionElements, piece);
                if (option && !clicked.has(option)) {
                    clicked.add(option);
                    clickOption(option);
                }
            }
        }
        window.setTimeout(() => {
            const submit = findSubmit(state);
            if (submit) submit.click();
        }, 350);
        return;
    }

    const option = resolveOption(state.optionElements, parts[0]);
    if (option) clickOption(option);
}

export function applyWaygroundAnswer(input: HTMLInputElement, answerText: string): void {
    const clean = answerText.replace(/^(?:FINAL_ANSWER|Відповідь)\s*:\s*/i, '').trim();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, clean);
    else input.value = clean;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.style.setProperty('outline', '2px solid #22c55e', 'important');
}
