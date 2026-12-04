// src/providers/kahoot/autoanswer.ts
// Kahoot custom auto-answer: character-by-character numeric and text typing with timing simulation.
import type { KahootQuestionState } from './dom';

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function findMultiSubmit(): HTMLButtonElement | null {
    const direct = document.querySelector<HTMLButtonElement>(
        '[data-functional-selector="multi-select-submit-button"], [data-testid="multi-select-submit-button"]'
    );
    if (direct && !direct.disabled && isVisible(direct)) return direct;
    return Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => !button.disabled && isVisible(button)
            && /^(submit|next|далі|продовж|відповіст)/i.test((button.innerText || button.textContent || '').trim())) || null;
}

export function applyKahootMultiAnswer(_state: KahootQuestionState, answerText: string): void {
    // Reuse the shared option matcher so answer text, letters and fuzzy texts
    // all resolve exactly as they do for ordinary Kahoot questions. The shared
    // matcher splits only on semicolons, while models often use newlines.
    let normalized = answerText.replace(/\n+/g, ';');
    if (/^\s*[A-ZА-ЯІЇЄҐ](?:\s*,\s*[A-ZА-ЯІЇЄҐ])+\s*$/i.test(normalized)) {
        normalized = normalized.split(',').map(part => part.trim()).join(';');
    }
    window.xdAnswers._internal.autoSelectAnswer(normalized, true);
    const cooldown = Number(window.xdAnswers.settings.autoAnswerCooldown) || 0;
    window.setTimeout(() => {
        const submit = findMultiSubmit();
        if (submit) submit.click();
    }, cooldown + 450);
}

export function applyKahootAnswer(input: HTMLInputElement, answerText: string): void {
    const proto = window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (nativeSetter) nativeSetter.call(input, '');
    else input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // Type character by character at 15ms intervals (matching InRoute anti-detect).
    // Keep Ukrainian letters and apostrophes for open-ended answers.
    const cleanAnswer = answerText.replace(/[^\p{L}\p{N}\s.,!?'’"\-]/gu, '').trim();
    const chars = cleanAnswer.split('');
    let idx = 0;

    const typeInterval = setInterval(function() {
        if (idx >= chars.length) {
            clearInterval(typeInterval);

            // Dot animation buffer (400ms) — anti-detect settling before submitting
            setTimeout(function() {
                if (nativeSetter) nativeSetter.call(input, cleanAnswer);
                else input.value = cleanAnswer;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
                input.style.setProperty('outline', '2px solid #22c55e', 'important');
                const submit = document.querySelector<HTMLButtonElement>(
                    '[data-functional-selector="text-answer-submit"], ' +
                    'button[data-functional-selector*="text-answer-submit"], ' +
                    'button[data-functional-selector*="submit"], ' +
                    'form[class*="text-input-board"] button[type="submit"], button[type="submit"]'
                );
                if (submit && !submit.disabled) submit.click();
            }, 400);

            return;
        }

        const current = chars.slice(0, idx + 1).join('');
        if (nativeSetter) nativeSetter.call(input, current);
        else input.value = current;

        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', {
            bubbles: true,
            key: chars[idx],
            code: 'Key' + chars[idx].toUpperCase()
        }));
        input.dispatchEvent(new KeyboardEvent('keyup', {
            bubbles: true,
            key: chars[idx],
            code: 'Key' + chars[idx].toUpperCase()
        }));

        idx++;
    }, 15);
}
