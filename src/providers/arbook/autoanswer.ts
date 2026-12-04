// src/providers/arbook/autoanswer.ts
// Applies answers inside the Arbook pupil player: option clicks, sortable
// matching-card order, CKEditor/open response text, and the answer button.
import type { ArbookMatchItem, ArbookOption, ArbookQuestionState } from './dom';

function cleanText(value: unknown): string {
    return String(value || '').replace(/[\u00A0\u200B\u200C\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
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

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const style = window.getComputedStyle(el as HTMLElement);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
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

function resolveOption(options: ArbookOption[], wanted: string): ArbookOption | null {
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

function clickOption(option: ArbookOption): void {
    if (option.input && !option.input.disabled) {
        option.input.click();
        return;
    }
    option.element.click();
}

function findAnswerButton(): HTMLButtonElement | null {
    const roots = Array.from(document.querySelectorAll<HTMLElement>('#PupilTestButtons'));
    const buttons = roots.flatMap(root => Array.from(root.querySelectorAll<HTMLButtonElement>('button')))
        .filter(isVisible)
        .filter(button => !button.disabled);
    const text = (button: HTMLButtonElement): string => lower(button.innerText || button.textContent || '');
    return buttons.find(button => /відповіст|зберегти|перевірити/i.test(text(button))) || null;
}

function clickAnswerButton(): void {
    const button = findAnswerButton();
    if (button) window.setTimeout(() => button.click(), 250);
}

function applyChoice(state: ArbookQuestionState, answerText: string): void {
    const parts = parseParts(answerText);
    if (!parts.length) return;
    if (state.kind === 'multiquiz') {
        const clicked = new Set<ArbookOption>();
        for (const part of parts) {
            const pieces = /^[A-ZА-ЯІЇЄҐ ,]+$/i.test(part) && part.includes(',')
                ? part.split(',').map(piece => piece.trim())
                : [part];
            for (const piece of pieces) {
                const option = resolveOption(state.options, piece);
                if (option && !clicked.has(option)) {
                    clicked.add(option);
                    clickOption(option);
                }
            }
        }
    } else {
        const option = resolveOption(state.options, parts[0]);
        if (option) clickOption(option);
    }
    clickAnswerButton();
}

function parsePairs(answerText: string): Array<{ left: string; right: string }> {
    return answerText.split(/[;\n]+/).map(part => {
        const match = cleanText(part).match(/^(.+?)\s*(?:=|->|\u2192)\s*(.+)$/);
        return match ? { left: cleanText(match[1]), right: cleanText(match[2]) } : null;
    }).filter((pair): pair is { left: string; right: string } => !!pair);
}

function resolveMatchItem(items: ArbookMatchItem[], wanted: string): ArbookMatchItem | null {
    const exact = items.find(item => lower(item.text) === lower(wanted));
    if (exact) return exact;
    const fuzzy = items.find(item => matches(item.text, wanted));
    if (fuzzy) return fuzzy;
    const number = cleanText(wanted).match(/^\d+$/);
    if (number) return items[Number(number[0]) - 1] || null;
    const letter = cleanText(wanted).match(/^[A-ZА-ЯІЇЄҐ]$/i);
    if (letter) return items[letterToIndex(letter[0])] || null;
    return null;
}

function dragHandle(item: ArbookMatchItem): HTMLButtonElement | null {
    return item.card.querySelector<HTMLButtonElement>('button')
        || item.sortable.querySelector<HTMLButtonElement>('button')
        || null;
}

function applyMatching(state: ArbookQuestionState, answerText: string): void {
    if (!state.matchLeft.length || !state.matchRight.length) return;
    const pairs = parsePairs(answerText);
    const desired: ArbookMatchItem[] = [];
    for (const pair of pairs) {
        const left = resolveMatchItem(state.matchLeft, pair.left);
        const right = resolveMatchItem(state.matchRight, pair.right);
        if (left && right && !desired.includes(right)) desired.push(right);
    }
    if (!desired.length) return;

    for (const item of state.matchRight) {
        if (!desired.includes(item)) desired.push(item);
    }

    const parent = state.matchRight[0].sortable.parentElement;
    if (!parent) return;
    for (const item of desired) {
        parent.appendChild(item.sortable);
        const handle = dragHandle(item);
        if (handle) {
            handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            handle.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        }
    }
    clickAnswerButton();
}

function setEditorValue(editor: HTMLElement, value: string): void {
    const wrapper = editor.closest('.ck-editor') || editor.parentElement;
    const instance = (editor as any).ckeditorInstance
        || (wrapper as any)?.ckeditorInstance
        || (wrapper as any)?.__vueParentComponent?.ctx?.editor
        || null;
    if (instance && typeof instance.setData === 'function') {
        instance.setData('<p>' + value + '</p>');
        return;
    }

    editor.focus();
    const paragraph = editor.querySelector('p') || (() => {
        const p = document.createElement('p');
        editor.innerHTML = '';
        editor.appendChild(p);
        return p;
    })();
    paragraph.textContent = value;
    editor.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: value
    }));
    editor.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: value
    }));
    editor.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
    editor.dispatchEvent(new Event('change', { bubbles: true }));
}

function applyOpen(state: ArbookQuestionState, answerText: string): void {
    const editor = state.openEditor && state.openEditor.isConnected
        ? state.openEditor
        : document.querySelector<HTMLElement>('.richTextField [contenteditable="true"], .richTextField [contenteditable]');
    if (!editor) return;
    setEditorValue(editor, answerText);
    clickAnswerButton();
}

export function applyArbookAnswer(state: ArbookQuestionState, answerText: string): void {
    if (!state || !answerText) return;
    switch (state.kind) {
        case 'match':
            applyMatching(state, answerText);
            break;
        case 'open':
            applyOpen(state, answerText);
            break;
        case 'multiquiz':
        case 'quiz':
        default:
            applyChoice(state, answerText);
            break;
    }
}
