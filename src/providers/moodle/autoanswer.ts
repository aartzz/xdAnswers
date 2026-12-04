// src/providers/moodle/autoanswer.ts
// Answer application for Moodle: choice/multi clicks, matching selects,
// short-answer fields, cloze fields and essay editors.
import type { MoodleField, MoodleMatchRow, MoodleOption, MoodleQuestionState } from './dom';

function normalize(value: unknown): string {
    return String(value || '').replace(/[\u00A0\u200B\u200C\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
}

function lower(value: unknown): string {
    return normalize(value).toLowerCase();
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

function setNativeValue(
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    value: string
): void {
    const proto = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : (element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
}

function setEditorValue(element: HTMLElement, value: string): void {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
        setNativeValue(element, value);
        return;
    }
    if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
        element.focus();
        element.textContent = value;
        element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
        return;
    }
    element.textContent = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
}

function parseAnswerParts(answerText: string): string[] {
    return answerText.split(/[;\n]+/).map(part => {
        let value = normalize(part);
        value = value.replace(/^(?:відповідь|answer)\s*\d*\s*[:=.)-]\s*/i, '');
        value = value.replace(/^[A-ZА-ЯІЇЄҐ]\s*[:.)-]\s*/i, '');
        value = value.replace(/^\d+\s*[.):=\-–—]\s*/, '');
        return value.replace(/^["'«»„“”]+|["'«»„“”]+$/g, '').trim();
    }).filter(Boolean);
}

function resolveOption(options: MoodleOption[], answer: string): MoodleOption | null {
    const wanted = normalize(answer);
    if (!wanted) return null;
    const exact = options.find(option => lower(option.text) === lower(wanted));
    if (exact) return exact;
    const fuzzy = options.find(option => matches(option.text, wanted));
    if (fuzzy) return fuzzy;
    const letter = wanted.match(/^(?:варіант|option|variant)?\s*([A-ZА-ЯІЇЄҐ])(?:\s*[:.)-]|\s*$)/i);
    if (letter) {
        const index = letterToIndex(letter[1]);
        if (options[index]) return options[index];
    }
    const number = wanted.match(/^\d+$/);
    if (number) {
        const index = Number(number[0]) - 1;
        if (options[index]) return options[index];
    }
    return null;
}

function clickChoice(option: MoodleOption): void {
    if (option.input && !option.input.disabled) {
        option.input.click();
        return;
    }
    option.element.click();
}

function applyChoice(state: MoodleQuestionState, answerText: string): void {
    const parts = parseAnswerParts(answerText);
    if (!parts.length) return;
    if (state.kind === 'multi') {
        const seen = new Set<MoodleOption>();
        for (const part of parts) {
            const pieces = /^[A-ZА-ЯІЇЄҐ ,]+$/i.test(part) && part.includes(',')
                ? part.split(',').map(piece => piece.trim())
                : [part];
            for (const piece of pieces) {
                const option = resolveOption(state.options, piece);
                if (option && !seen.has(option)) {
                    seen.add(option);
                    clickChoice(option);
                }
            }
        }
        return;
    }
    const option = resolveOption(state.options, parts[0]);
    if (option) clickChoice(option);
}

function parsePairs(answerText: string): Array<{ left: string; right: string }> {
    const out: Array<{ left: string; right: string }> = [];
    for (const part of answerText.split(/[;\n]+/)) {
        const match = normalize(part).match(/^(.+?)\s*(?:=|->|\u2192)\s*(.+)$/);
        if (!match) continue;
        out.push({ left: normalize(match[1]), right: normalize(match[2]) });
    }
    return out;
}

function resolveMatchRow(rows: MoodleMatchRow[], wanted: string): MoodleMatchRow | null {
    const exact = rows.find(row => lower(row.left) === lower(wanted));
    if (exact) return exact;
    const fuzzy = rows.find(row => matches(row.left, wanted));
    if (fuzzy) return fuzzy;
    const number = wanted.match(/^\d+$/);
    if (number) return rows[Number(number[0]) - 1] || null;
    const letter = wanted.match(/^[A-ZА-ЯІЇЄҐ]$/i);
    if (letter) {
        const index = letterToIndex(letter[0]);
        return rows[index] || null;
    }
    return null;
}

function resolveMatchOption(row: MoodleMatchRow, wanted: string): { text: string; value: string } | null {
    const exact = row.options.find(option => lower(option.text) === lower(wanted));
    if (exact) return exact;
    const fuzzy = row.options.find(option => matches(option.text, wanted));
    if (fuzzy) return fuzzy;
    const number = wanted.match(/^\d+$/);
    if (number) return row.options[Number(number[0]) - 1] || null;
    const letter = wanted.match(/^[A-ZА-ЯІЇЄҐ]$/i);
    if (letter) return row.options[letterToIndex(letter[0])] || null;
    return null;
}

function applyMatching(state: MoodleQuestionState, answerText: string): void {
    for (const pair of parsePairs(answerText)) {
        const row = resolveMatchRow(state.matchRows, pair.left);
        if (!row) continue;
        const option = resolveMatchOption(row, pair.right);
        if (!option) continue;
        setNativeValue(row.select, option.value);
    }
}

function answerMap(answerText: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of answerText.split(/[;\n]+/)) {
        const match = normalize(part).match(/^([A-Za-z]\d+|[A-Za-z]|\d+)\s*[=:.)-]\s*(.+)$/);
        if (!match) continue;
        out.set(match[1].toUpperCase(), normalize(match[2]));
    }
    return out;
}

function setField(field: MoodleField, value: string): void {
    const wanted = normalize(value);
    if (!wanted) return;
    if (field.kind === 'select' && field.element instanceof HTMLSelectElement) {
        const select = field.element;
        const exact = Array.from(select.options).find(option => lower(option.text) === lower(wanted));
        const fuzzy = exact || Array.from(select.options).find(option => matches(option.text, wanted));
        const indexed = fuzzy || (wanted.match(/^\d+$/) ? select.options[Number(wanted) - 1] : undefined);
        if (indexed) setNativeValue(select, indexed.value);
        return;
    }
    setEditorValue(field.element as HTMLElement, wanted);
}

function applyFields(state: MoodleQuestionState, answerText: string): void {
    const fields = state.fields;
    if (!fields.length) return;
    const map = answerMap(answerText);
    if (map.size) {
        for (const field of fields) {
            const byKey = map.get(field.answerKey.toUpperCase()) || map.get(field.key.toUpperCase());
            if (byKey) setField(field, byKey);
        }
        return;
    }
    const values = parseAnswerParts(answerText);
    fields.forEach((field, index) => {
        if (values[index] != null) setField(field, values[index]);
    });
}

function applyEssay(state: MoodleQuestionState, answerText: string): void {
    const editor = state.fields.find(field => field.kind === 'editor')
        || state.fields[0]
        || null;
    if (editor) {
        setEditorValue(editor.element as HTMLElement, answerText);
        return;
    }
    const fallback = state.container.querySelector<HTMLElement>('.answer textarea, .answer [contenteditable="true"]');
    if (fallback) setEditorValue(fallback, answerText);
}

export function applyMoodleAnswer(state: MoodleQuestionState, answerText: string): void {
    if (!state || !answerText) return;
    switch (state.kind) {
        case 'multi':
        case 'choice':
            applyChoice(state, answerText);
            break;
        case 'matching':
            applyMatching(state, answerText);
            break;
        case 'cloze':
            applyFields(state, answerText);
            break;
        case 'essay':
            applyEssay(state, answerText);
            break;
        case 'text':
        default:
            applyFields(state, answerText);
            break;
    }
}
