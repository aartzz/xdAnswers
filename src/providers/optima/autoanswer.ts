// src/providers/optima/autoanswer.ts
// Answer application for Optima Osvita: choice/multi clicks, short-answer
// fields and matching table selects.
import type { OptimaMatchRow, OptimaOption, OptimaQuestionState } from './dom/question';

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

function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLElement, value: string): void {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        setNativeValue(element, value);
        element.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        return;
    }
    if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
        element.focus();
        let inserted = false;
        try {
            document.execCommand('selectAll', false);
            inserted = document.execCommand('insertText', false, value);
        } catch {
            inserted = false;
        }
        if (!inserted || normalize(element.textContent) !== normalize(value)) {
            element.textContent = value;
            element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
    }
    element.textContent = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
}

function parseAnswerParts(answerText: string): string[] {
    return answerText.split(/[;\n]+/).map(part => {
        let value = normalize(part);
        value = value.replace(/^(?:відповідь|answer)\s*\d*\s*[:=.)-]\s*/i, '');
        value = value.replace(/^(?:варіант|option|variant)\s*/i, '');
        value = value.replace(/^[A-ZА-ЯІЇЄҐ]\s*[:.)-]\s*/i, '');
        value = value.replace(/^\d+\s*[.):=\-–—]\s*/, '');
        return value.replace(/^["'«»„“”]+|["'«»„“”]+$/g, '').trim();
    }).filter(Boolean);
}

function resolveOption(options: OptimaOption[], answer: string): OptimaOption | null {
    const wanted = normalize(answer);
    if (!wanted) return null;
    const exact = options.find(option => lower(option.text) === lower(wanted));
    if (exact) return exact;
    const fuzzy = options.find(option => matches(option.text, wanted));
    if (fuzzy) return fuzzy;
    const letterMatch = wanted.match(/^([A-ZА-ЯІЇЄҐ])(?:\s*[:.)-]|\s*$)/i)
        || wanted.match(/^(?:варіант|option|variant)\s*([A-ZА-ЯІЇЄҐ])$/i);
    if (letterMatch) {
        const index = letterToIndex(letterMatch[1]);
        if (options[index]) return options[index];
    }
    const number = wanted.match(/^\d+$/);
    if (number) {
        const option = options[Number(number[0]) - 1];
        if (option) return option;
    }
    return null;
}

function clickChoice(option: OptimaOption): void {
    if (option.input && !option.input.disabled) {
        option.input.click();
        return;
    }
    option.element.click();
}

function applyChoice(state: OptimaQuestionState, answerText: string): void {
    const parts = parseAnswerParts(answerText);
    if (!parts.length) return;

    if (state.kind === 'multi') {
        const selected = new Set<OptimaOption>();
        for (const part of parts) {
            const pieces = /^[A-ZА-ЯІЇЄҐ0-9 ,]+$/i.test(part) && part.includes(',')
                ? part.split(',').map(piece => piece.trim())
                : [part];
            for (const piece of pieces) {
                const option = resolveOption(state.options, piece);
                if (option && !selected.has(option)) {
                    selected.add(option);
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
    const text = answerText.replace(/\r/g, '');
    for (const part of text.split(/[;\n]+/)) {
        const normalized = normalize(part)
            .replace(/^FINAL_MATCH\s*[:=]\s*/i, '')
            .replace(/^(\d+)\s*[.):-]\s*/, '$1 ');
        const match = normalized.match(/^(.+?)\s*(?:=|->|\u2192|->)\s*(.+)$/);
        if (!match) continue;
        out.push({ left: normalize(match[1]), right: normalize(match[2]) });
    }
    return out;
}

function resolveMatchRow(rows: OptimaMatchRow[], wanted: string): OptimaMatchRow | null {
    const text = normalize(wanted);
    if (!text) return null;
    const exact = rows.find(row => lower(row.left) === lower(text));
    if (exact) return exact;
    const fuzzy = rows.find(row => matches(row.left, text));
    if (fuzzy) return fuzzy;
    const number = text.match(/^\d+$/);
    if (number) return rows[Number(number[0]) - 1] || null;
    const letter = text.match(/^[A-ZА-ЯІЇЄҐ]$/i);
    if (letter) return rows[letterToIndex(letter[0])] || null;
    return null;
}

function resolveMatchOption(row: OptimaMatchRow, wanted: string): { text: string; value: string } | null {
    const text = normalize(wanted);
    if (!text) return null;
    const exact = row.options.find(option => lower(option.text) === lower(text) || lower(option.value) === lower(text));
    if (exact) return exact;
    const fuzzy = row.options.find(option => matches(option.text, text));
    if (fuzzy) return fuzzy;
    const number = text.match(/^\d+$/);
    if (number) return row.options[Number(number[0]) - 1] || null;
    const letter = text.match(/^(?:варіант\s*)?([A-ZА-ЯІЇЄҐ])$/i);
    if (letter) return row.options[letterToIndex(letter[1])] || null;
    return null;
}

function applyMatching(state: OptimaQuestionState, answerText: string): void {
    for (const pair of parsePairs(answerText)) {
        const row = resolveMatchRow(state.matchRows, pair.left);
        if (!row) continue;
        const option = resolveMatchOption(row, pair.right);
        if (option) setNativeValue(row.select, option.value);
    }
}

function parseFallbackLines(answerText: string, count: number): string[] {
    if (count <= 1) return [normalize(answerText)];
    const values = answerText.split(/[;\n]+/).map(normalize).filter(Boolean);
    return values.slice(0, count);
}

function keyedFieldMap(answerText: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of answerText.split(/[;\n]+/)) {
        const match = normalize(part).match(/^([A-Za-z]?\d+|[A-Za-z])\s*[=:.)-]\s*(.+)$/);
        if (!match) continue;
        out.set(match[1].toUpperCase(), normalize(match[2]));
    }
    return out;
}

function applyText(state: OptimaQuestionState, answerText: string): void {
    const fields = state.fields;
    if (!fields.length) {
        const fallback = state.container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            '.answer input[type="text"], .answer input[type="number"], .answer textarea, input[name="answer"], .answeroption input[type="text"]'
        );
        if (fallback) setFieldValue(fallback, normalize(answerText));
        return;
    }

    const map = keyedFieldMap(answerText);
    if (map.size && fields.length > 1) {
        fields.forEach((field, index) => {
            const value = map.get(`A${index + 1}`)
                || map.get(`${index + 1}`)
                || map.get(field.label.toUpperCase());
            if (value != null) setFieldValue(field.element, value);
        });
        return;
    }

    const values = parseFallbackLines(answerText, fields.length);
    fields.forEach((field, index) => {
        const value = values[index];
        if (value != null && value !== '') setFieldValue(field.element, value);
    });
}

export function applyOptimaAnswer(state: OptimaQuestionState, answerText: string): void {
    if (!state || !answerText) return;
    if (state.kind === 'matching') {
        applyMatching(state, answerText);
        return;
    }
    if (state.kind === 'text') {
        applyText(state, answerText);
        return;
    }
    applyChoice(state, answerText);
}
