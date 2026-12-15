// src/providers/vseosvita/apply.ts
// Answer application for vseosvita premium formats: clicks, native value sets,
// menu actions and drag simulation driven by the meta captured in ./dom.ts.
// Publishes its API on window.xdAnswers._internal.providerModules.vseosvita.apply.

import type { VseosvitaMeta } from './dom';

export interface VseosvitaApplyApi {
    installCustomApplier(meta: VseosvitaMeta | null | undefined): void;
    makeCustomApplier(meta: VseosvitaMeta): (answerText: string) => void;
}

(function () {
    'use strict';

    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    const I = window.xdAnswers._internal;
    I.providerModules = I.providerModules || {};
    const ns = (I.providerModules.vseosvita = I.providerModules.vseosvita || {});

    function normalize(text: unknown): string {
        return String(text || '').replace(/[\u00A0\u200B\u200C\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function normLower(text: unknown): string {
        return normalize(text).toLowerCase();
    }

    function sleep(ms: number): Promise<void> {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

    function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
        const proto = el instanceof HTMLTextAreaElement
            ? window.HTMLTextAreaElement.prototype
            : (el instanceof HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype);
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function click(el: Element | null | undefined): void {
        if (!el) return;
        (el as HTMLElement).click();
    }

    function dispatchMouse(type: string, x: number, y: number, target: EventTarget = document): void {
        target.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'mouseup' ? 0 : 1
        }));
    }

    function parseKeyedAnswer(answerText: string): Map<string, string> {
        const out = new Map<string, string>();
        if (!answerText) return out;
        const parts = answerText.split(/[;\n]/).map(s => s.trim()).filter(Boolean);
        for (const part of parts) {
            const m = part.match(/^([A-Za-z]\d+)\s*[=:\-\u2013\u2014]\s*(.+)$/);
            if (m) out.set(m[1].toUpperCase(), m[2].trim());
        }
        return out;
    }

    function parsePairs(answerText: string): Array<{ left: string; right: string }> {
        const out: Array<{ left: string; right: string }> = [];
        const parts = answerText.split(/[;\n]/).map(s => s.trim()).filter(Boolean);
        for (const part of parts) {
            const m = part.match(/^(.+?)\s*(?:=|->|\u2192)\s*(.+)$/);
            if (!m) continue;
            out.push({ left: normalize(m[1]), right: normalize(m[2]) });
        }
        return out;
    }

    function parseWordList(answerText: string): string[] {
        return answerText.split(/[;\n]+/).map(part => {
            let value = normalize(part).replace(/^[\s"'«»„“”]+|[\s"'«»„“”]+$/g, '');
            value = value.replace(/^(?:слова|слово|відповіді|відповідь|answer)\s*\d*\s*[:=.)-]\s*/i, '');
            value = value.replace(/^\d+\s*[.):=\-\u2013\u2014]\s*/, '');
            return value.replace(/\s+/g, '').replace(/[.,;:!?]+$/, '').trim();
        }).filter(Boolean);
    }

    function parseNumberedWords(answerText: string): Map<string, string> {
        const out = new Map<string, string>();
        for (const part of answerText.split(/[;\n]+/)) {
            const match = normalize(part).match(/^(\d+)\s*[.):=\-\u2013\u2014]\s*(.+)$/);
            if (!match) continue;
            const word = normalize(match[2]).replace(/^[\s"'«»„“”]+|[\s"'«»„“”]+$/g, '').replace(/\s+/g, '');
            if (word) out.set(match[1], word);
        }
        return out;
    }

    function matches(candidate: string, wanted: string): boolean {
        const a = normLower(candidate);
        const b = normLower(wanted);
        if (!a || !b) return false;
        return a === b || a.includes(b) || b.includes(a);
    }

    function findFuzzy<T>(items: T[], getText: (item: T) => string, wanted: string): T | null {
        const exact = items.find(item => normLower(getText(item)) === normLower(wanted));
        if (exact) return exact;
        return items.find(item => matches(getText(item), wanted)) || null;
    }

    function letterToIndex(letter: string): number {
        const upper = letter.toUpperCase();
        const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.indexOf(upper);
        if (latin >= 0) return latin;
        return 'АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯ'.indexOf(upper);
    }

    // ── true/false statement buttons ─────────────────────────────────
    function applyTrueFalse(meta: VseosvitaMeta, answerText: string): void {
        const buttons: any[] = meta.buttons || [];
        const answer = normalize(answerText.split(/[;\n]/)[0] || answerText);

        // The runtime type 12 is a single-choice list of statements. First try
        // the exact statement text, then the legacy truthy/falsy class mapping.
        let target = findFuzzy(buttons, b => b.text, answer)?.element as Element | null;
        if (!target) {
            const letter = answer.match(/^[A-ZА-ЯІЇЄҐ]$/i)?.[0];
            if (letter) {
                const idx = letterToIndex(letter);
                target = buttons[idx]?.element || null;
            }
        }

        const norm = normLower(answer);
        const truthy = /(^|\s)(правда|так|вірно|істина|true|yes)(\s|$)/;
        const falsy = /(^|\s)(неправда|ні|невірно|хибно|хиба|хибне|false|no)(\s|$)/;
        if (!target && truthy.test(norm)) {
            target = buttons.find(b => b.element.classList.contains('green'))?.element || null;
        }
        if (!target && falsy.test(norm)) {
            target = buttons.find(b => b.element.classList.contains('red'))?.element || null;
        }
        click(target);
    }

    // ── picture-only radio/checkbox answers ─────────────────────────
    function applyImageQuiz(meta: VseosvitaMeta, answerText: string): void {
        const options: any[] = meta.options || [];
        if (!options.length) return;

        const resolvePart = (part: string): any | null => {
            const answer = normalize(part);
            if (!answer) return null;

            const byText = findFuzzy(options, option => option.text, answer);
            if (byText) return byText;

            const imageMatch = answer.match(/\[?зображення\s*(\d+)\]?/i);
            if (imageMatch) {
                const index = Number(imageMatch[1]) - 1;
                if (options[index]) return options[index];
            }

            const letterMatch = answer.match(/^(?:варіант|option|variant)?\s*([A-ZА-ЯІЇЄҐ])(?:\s*[:.)-]|\s*$)/i);
            if (letterMatch) {
                const index = letterToIndex(letterMatch[1]);
                if (options[index]) return options[index];
            }
            return null;
        };

        for (const part of answerText.split(/[;\n]/).map(s => s.trim()).filter(Boolean)) {
            const target = resolvePart(part);
            if (target) click(target.element);
        }
    }

    // ── image search: click points on the image ─────────────────────
    function parseHotspotPoints(answerText: string): Array<{ x: number; y: number }> {
        const points: Array<{ x: number; y: number }> = [];
        const sections = String(answerText || '').replace(/%/g, '')
            .split(/\s*;\s*|\n+/)
            .map(value => normalize(value))
            .filter(Boolean);
        for (const section of sections) {
            const pair = section.match(/(-?\d{1,3}(?:[.,]\d+)?)\s*[,;]\s*(-?\d{1,3}(?:[.,]\d+)?)/);
            if (pair) {
                const x = Number(pair[1].replace(',', '.'));
                const y = Number(pair[2].replace(',', '.'));
                if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y });
                continue;
            }
            const xMatch = section.match(/x\s*[=:]\s*(-?\d{1,3}(?:[.,]\d+)?)/i);
            const yMatch = section.match(/y\s*[=:]\s*(-?\d{1,3}(?:[.,]\d+)?)/i);
            if (xMatch && yMatch) {
                const x = Number(xMatch[1].replace(',', '.'));
                const y = Number(yMatch[1].replace(',', '.'));
                if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y });
            }
        }
        return points
            .map(point => ({
                x: Math.max(0, Math.min(100, point.x)),
                y: Math.max(0, Math.min(100, point.y))
            }))
            .slice(0, 20);
    }

    function applyImageArea(meta: VseosvitaMeta, answerText: string): void {
        const surface = (meta.surface || meta.element) as Element | null;
        if (!surface) return;
        const points = parseHotspotPoints(answerText);
        for (const point of points) {
            const rect = surface.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            const clientX = rect.left + rect.width * point.x / 100;
            const clientY = rect.top + rect.height * point.y / 100;
            surface.dispatchEvent(new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                view: window,
                clientX,
                clientY,
                button: 0
            }));
        }
    }

    // ── text inputs ──────────────────────────────────────────────────
    function applyTextInputSingle(meta: VseosvitaMeta, answerText: string): void {
        const map = parseKeyedAnswer(answerText);
        const input = meta.inputs?.[0]?.element;
        if (input) setNativeValue(input, map.values().next().value || answerText);
    }

    function applyTextInputMulti(meta: VseosvitaMeta, answerText: string): void {
        const map = parseKeyedAnswer(answerText);
        const parts = map.size
            ? Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'uk')).map(([, value]) => value)
            : answerText.split(/[;\n]/).map(s => s.trim()).filter(Boolean);
        (meta.inputs || []).forEach((field: any, idx: number) => {
            const val = parts[idx];
            if (val != null && field.element) setNativeValue(field.element, val);
        });
    }

    // ── positional/keyed answer helpers ──────────────────────────────
    function parsePositionalAnswers(answerText: string, count: number): string[] {
        const raw = normalize(answerText)
            .replace(/^(?:final[_ ]?answer|answer|відповідь)\s*[:\-–—]\s*/i, '')
            .trim();
        if (!raw) return [];
        let parts = raw.split(/[;|\n]+/).map(s => normalize(s)).filter(Boolean);
        if (parts.length === 1 && count > 1) {
            const commaParts = raw.split(',').map(s => normalize(s)).filter(Boolean);
            if (commaParts.length === count) parts = commaParts;
        }
        return parts.slice(0, count);
    }

    function blankValue(blank: any, index: number, map: Map<string, string>, positional: string[]): string | null {
        const keyed = map.get(String(blank.key).toUpperCase());
        if (keyed != null) return keyed;
        const pos = Number(blank.position || index + 1) - 1;
        return positional[pos] != null ? positional[pos] : null;
    }

    function setGapValue(live: Element | null | undefined, input: HTMLInputElement | HTMLTextAreaElement | null, val: string): void {
        if (live) {
            const field = input || (live.matches('input, textarea, [contenteditable="true"]')
                ? live
                : live.querySelector('input[type="text"], input:not([type]), textarea, [contenteditable="true"]')) as
                HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
            if (field) {
                if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
                    setNativeValue(field, val);
                } else {
                    field.setAttribute('contenteditable', 'true');
                    field.textContent = val;
                    field.dispatchEvent(new Event('input', { bubbles: true }));
                    field.dispatchEvent(new Event('change', { bubbles: true }));
                }
                field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
                return;
            }
        }
        if (input) setNativeValue(input, val);
    }

    function findGapLive(meta: VseosvitaMeta, selector: string, blank: any, index: number): Element | null {
        const scope = meta.vrQuest || document;
        const key = String(blank.key || '');
        const byKey = key ? scope.querySelector(`${selector}[data-key="${CSS.escape(key)}"]`) : null;
        if (byKey) return byKey;
        const all = Array.from(scope.querySelectorAll(selector))
            .filter(el => !el.classList.contains('vr-fill-the-gap-select') || selector.includes('fill-the-gap-select'))
            .filter(el => !(el as HTMLElement).hidden && el.getAttribute('aria-hidden') !== 'true');
        const pos = Number(blank.position || index + 1) - 1;
        return all[pos] || blank.element || null;
    }

    // ── fill-in-the-gap inputs ───────────────────────────────────────
    function applyFillBlanks(meta: VseosvitaMeta, answerText: string): void {
        const blanks = (meta.blanks || []) as any[];
        const map = parseKeyedAnswer(answerText);
        const positional = parsePositionalAnswers(answerText, blanks.length);
        blanks.forEach((blank, index) => {
            const val = blankValue(blank, index, map, positional);
            if (val == null) return;
            const live = findGapLive(meta, '.vr-fill-the-gap', blank, index);
            if (!live) return;
            const input = live.querySelector('input[type="text"], input[data-key], textarea') as HTMLInputElement | HTMLTextAreaElement | null;
            setGapValue(live, input, val);
        });
    }

    // ── select-in-the-gap dropdowns ──────────────────────────────────
    function applySelectInText(meta: VseosvitaMeta, answerText: string): void {
        const blanks = (meta.blanks || []) as any[];
        const map = parseKeyedAnswer(answerText);
        const positional = parsePositionalAnswers(answerText, blanks.length);
        blanks.forEach((blank, index) => {
            const val = blankValue(blank, index, map, positional);
            if (val == null) return;
            const live = findGapLive(meta, '.vr-fill-the-gap-select', blank, index);
            const select = (live?.querySelector('select') || blank.select) as HTMLSelectElement | null;
            if (select) {
                const options = Array.from(select.options);
                const wanted = normLower(val);
                const option = options.find(o => normLower(o.textContent) === wanted)
                    || options.find(o => normLower(o.value) === wanted)
                    || options.find(o => matches(o.textContent, val))
                    || options[Number(val)];
                if (option) setNativeValue(select, option.value);
                return;
            }
            // Static preview fallback: make the visible span show the answer.
            if (live) {
                live.setAttribute('contenteditable', 'true');
                live.textContent = val;
                live.dispatchEvent(new Event('input', { bubbles: true }));
                live.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
    }

    // ── drag helpers ────────────────────────────────────────────────
    async function dragTo(source: Element, clientX: number, clientY: number): Promise<void> {
        const rect = source.getBoundingClientRect();
        const sx = rect.left + rect.width / 2;
        const sy = rect.top + rect.height / 2;
        dispatchMouse('mousedown', sx, sy, source);
        await sleep(30);
        for (let step = 1; step <= 8; step++) {
            const x = sx + ((clientX - sx) * step) / 8;
            const y = sy + ((clientY - sy) * step) / 8;
            dispatchMouse('mousemove', x, y, document);
            await sleep(20);
        }
        dispatchMouse('mouseup', clientX, clientY, document);
        await sleep(180);
    }

    async function reorderTokenRow(row: Element, wanted: string[]): Promise<void> {
        if (!wanted.length) return;
        const liveTokens = (): Element[] => Array.from(row.querySelectorAll('.word-queue-test_question_sentence-item'));

        for (let targetIndex = 0; targetIndex < wanted.length; targetIndex++) {
            const tokens = liveTokens();
            if (targetIndex >= tokens.length) break;
            const wantedText = wanted[targetIndex];
            const fromIndex = tokens.findIndex((token, idx) => idx >= targetIndex && matches(token.textContent || '', wantedText));
            if (fromIndex < 0 || fromIndex === targetIndex) continue;
            const source = tokens[fromIndex];
            const target = tokens[targetIndex];
            const rect = target.getBoundingClientRect();
            // Drop on the left half of the target token so SortableJS inserts
            // the dragged token before it.
            await dragTo(source, rect.left + rect.width * 0.25, rect.top + rect.height / 2);
        }
    }

    async function applyOrderWords(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const scope = meta.vrQuest || document;
        const rowMetas: any[] = meta.rows || [];
        const rows: Element[] = rowMetas.length
            ? rowMetas.map(row => row.element).filter(Boolean)
            : [scope.querySelector('.word-queue-test_question_sentence-row')].filter(Boolean) as Element[];
        if (!rows.length) return;

        const cleanLine = (line: string): string => normalize(line.replace(/^рядок\s*\d+\s*[:.)-]?\s*/i, ''));
        const lines = answerText.split(/\n|\|/).map(cleanLine).filter(Boolean);
        const flat = answerText.split(/[;\n]/).map(s => normalize(s)).filter(Boolean);
        if (!flat.length) return;

        let sequences: string[][] = [flat];
        if (rows.length > 1 && lines.length === rows.length) {
            sequences = lines.map(line => line.split(/[;,]/).map(s => normalize(s)).filter(Boolean));
        } else if (rows.length > 1) {
            // The model may return one flat semicolon list. Split it between
            // rows using the number of tokens each row actually contains.
            const counts = rowMetas.map(row => row.tokens?.length || 0);
            const total = counts.reduce((sum, count) => sum + count, 0);
            if (total === flat.length) {
                let cursor = 0;
                sequences = counts.map(count => {
                    const part = flat.slice(cursor, cursor + count);
                    cursor += count;
                    return part;
                });
            }
        }

        for (let i = 0; i < rows.length; i++) {
            await reorderTokenRow(rows[i], sequences[i] || []);
        }
    }

    // ── queue ordering (up/down arrows) ─────────────────────────────
    async function applyQueueOrdering(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const scope = meta.vrQuest || document;
        const parts = answerText.split(/[;\n]/).map(s => normalize(s)).filter(Boolean);
        if (!parts.length) return;

        const getBlocks = (): Element[] => Array.from(scope.querySelectorAll('.row_draggable-question .v-test-questions-select-block, .draggable-question-box .v-test-questions-select-block, .v-test-questions-select-block'));

        // Accept a plain sequence of numbers as positions as well as item text.
        let wanted = parts;
        if (parts.every(part => /^\d+$/.test(part))) {
            const sourceItems = meta.items || [];
            wanted = parts.map(part => sourceItems[Number(part) - 1]?.text).filter(Boolean);
        }

        const findBlockIndex = (blocks: Element[], wantedText: string): number => {
            const metaItem = findFuzzy((meta.items || []) as any[], item => item.text, wantedText);
            if (metaItem?.id) {
                const byId = blocks.findIndex(block => block.getAttribute('data-xd-vseosvita-order-id') === metaItem.id);
                if (byId >= 0) return byId;
            }
            return blocks.findIndex(block => matches(block.querySelector('.t-text-guest, .t-text')?.textContent || '', wantedText));
        };

        for (let targetIndex = 0; targetIndex < wanted.length; targetIndex++) {
            let blocks = getBlocks();
            if (targetIndex >= blocks.length) break;
            let currentIndex = findBlockIndex(blocks, wanted[targetIndex]);
            if (currentIndex < 0) continue;

            // Compatibility with the old select-based type 8 layout.
            const currentSelect = blocks[currentIndex]?.querySelector('select') as HTMLSelectElement | null;
            if (currentSelect) {
                setNativeValue(currentSelect, String(targetIndex + 1));
                continue;
            }

            let guard = 0;
            while (currentIndex > targetIndex && guard++ < blocks.length + 2) {
                blocks = getBlocks();
                const block = blocks[currentIndex];
                const up = block?.querySelector('a[title="Поставити вище"], button[title="Поставити вище"], .vr-queue-select a:first-child');
                if (!up) break;
                click(up);
                await sleep(120);
                blocks = getBlocks();
                const nextIndex = findBlockIndex(blocks, wanted[targetIndex]);
                currentIndex = nextIndex < 0 ? currentIndex - 1 : nextIndex;
            }
        }
    }

    // ── free response (ProseMirror / textarea) ──────────────────────
    function applyFreeResponse(meta: VseosvitaMeta, answerText: string): void {
        let target = meta.element as HTMLElement | null;
        if (!target || !target.isConnected) {
            target = (meta.vrQuest?.querySelector('.a-test-lab-inp .ProseMirror[contenteditable="true"], .ProseMirror[contenteditable="true"], .a-test-lab-inp [contenteditable="true"], textarea') || null) as HTMLElement | null;
        }
        if (!target) return;

        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
            setNativeValue(target as HTMLTextAreaElement | HTMLInputElement, answerText);
            return;
        }

        target.focus();
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(target);
        selection?.removeAllRanges();
        selection?.addRange(range);
        let inserted = false;
        try {
            inserted = document.execCommand('insertText', false, answerText);
        } catch {
            inserted = false;
        }
        if (!inserted || normalize(target.textContent) !== normalize(answerText)) {
            target.textContent = answerText;
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    // ── date / time inputs ─────────────────────────────────────────
    function applyDateTime(meta: VseosvitaMeta, answerText: string): void {
        const text = normalize(answerText);
        const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
        const dmy = text.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
        const time = text.match(/\b(\d{1,2}):(\d{2})\b/);

        let isoDate = '';
        let displayDate = '';
        if (iso) {
            isoDate = `${iso[1]}-${iso[2]}-${iso[3]}`;
            displayDate = `${iso[3]}.${iso[2]}.${iso[1]}`;
        } else if (dmy) {
            const day = String(Number(dmy[1])).padStart(2, '0');
            const month = String(Number(dmy[2])).padStart(2, '0');
            isoDate = `${dmy[3]}-${month}-${day}`;
            displayDate = `${day}.${month}.${dmy[3]}`;
        }
        const displayTime = time ? `${String(Number(time[1])).padStart(2, '0')}:${time[2]}` : '';

        const dateInput = meta.dateElement as HTMLInputElement | null;
        if (dateInput && (isoDate || displayDate)) {
            if (dateInput.type === 'date' || dateInput.type === 'datetime-local') {
                setNativeValue(dateInput, displayTime && dateInput.type === 'datetime-local' ? `${isoDate}T${displayTime}` : isoDate);
            } else {
                setNativeValue(dateInput, displayDate);
            }
        }

        (meta.timeElements as Element[] || []).forEach(el => {
            if (!displayTime) return;
            if ((el as HTMLInputElement).type === 'time') setNativeValue(el as HTMLInputElement, displayTime);
            else setNativeValue(el as HTMLInputElement, displayTime);
        });
    }

    // ── matching: cross-pair columns ────────────────────────────────
    function crossItems(meta: VseosvitaMeta): { left: any[]; right: any[] } {
        const wrapper = meta.vrQuest?.querySelector('.v-block-answers-cross-wrapper')
            || document.querySelector('.v-block-answers-cross-wrapper');
        if (!wrapper) return { left: [], right: [] };
        const row = wrapper.querySelector('.v-block-answers-cross_row:not(.overflow)') || wrapper;
        const columns = Array.from(row.querySelectorAll('.v-col-6'));
        const leftCol = columns.find(col => !col.classList.contains('v-col-last')) || columns[0] || null;
        const rightCol = columns.find(col => col.classList.contains('v-col-last')) || columns[1] || null;
        const collect = (col: Element | null): any[] => {
            if (!col) return [];
            return Array.from(col.querySelectorAll('.v-block-answers-cross-block')).map(block => ({
                key: normalize(block.querySelector('.numb-item')?.textContent),
                text: normalize(block.querySelector('.n-answer-p, p')?.textContent),
                id: block.getAttribute('data-xd-vseosvita-cross-id') || '',
                element: block
            }));
        };
        return { left: collect(leftCol), right: collect(rightCol) };
    }

    async function applyCrossPairs(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const pairs = parsePairs(answerText);
        const resolve = (items: any[], wanted: string): any | null => {
            const byKey = items.find(item => normLower(item.key) === normLower(wanted));
            return byKey || findFuzzy(items, item => item.text, wanted);
        };

        for (const pair of pairs) {
            const leftMeta = resolve(meta.left || [], pair.left);
            const rightMeta = resolve(meta.right || [], pair.right);
            if (!leftMeta || !rightMeta) continue;

            const current = crossItems(meta);
            const left = current.left.find(item => item.id === leftMeta.id)
                || resolve(current.left, pair.left);
            if (!left) continue;
            click(left.element);
            await sleep(140);

            // Re-query by the stable collector id. Image-only pairs may have
            // empty text and renumbered fallback labels after each pairing.
            const refreshed = crossItems(meta);
            const liveRight = refreshed.right.find(item => item.id === rightMeta.id)
                || resolve(refreshed.right, pair.right);
            if (liveRight) click(liveRight.element);
            await sleep(260);
        }
    }

    // ── matching: MatchQuest drag cards ─────────────────────────────
    function matchQuestCardKind(card: Element): 'title' | 'description' | '' {
        const cls = String(card.className || '');
        if (/\btitle\b/i.test(cls)) return 'title';
        if (/\bdescription\b/i.test(cls)) return 'description';
        const inner = card.querySelector('.title, .description');
        if (inner) {
            const innerCls = String(inner.className || '');
            if (/\btitle\b/i.test(innerCls)) return 'title';
            if (/\bdescription\b/i.test(innerCls)) return 'description';
        }
        return '';
    }

    function matchQuestCards(meta: VseosvitaMeta): { container: Element | null; left: any[]; right: any[] } {
        const saved = meta.container as Element | null;
        const container: Element | null = (saved && saved.isConnected ? saved : null)
            || meta.vrQuest?.querySelector('.question-match-quest_container')
            || document.querySelector('.question-match-quest_container')
            || document.querySelector('.question-match-quest_wrap');
        if (!container) return { container: null, left: [], right: [] };
        const left: any[] = [];
        const right: any[] = [];
        const cards = Array.from(container.querySelectorAll(
            ':scope > .card.match-quest_card, :scope > .match-quest_card, .match-quest_card, .card.match-quest_card'
        )).filter((card, idx, arr) => arr.indexOf(card) === idx);
        cards.forEach((card: Element) => {
            if (card.closest('.match-quest_card-connected')) return;
            const kind = matchQuestCardKind(card);
            if (!kind) return;
            const text = normalize(card.querySelector('.matcher_item-content-box, .match-quest_card_text, .match-quest_title, .match-quest_description')?.textContent)
                || normalize(card.textContent);
            const id = card.getAttribute('data-xd-vseosvita-match-id') || '';
            if (!text && !id) return;
            if (kind === 'title') left.push({ text, id, element: card });
            else right.push({ text, id, element: card });
        });
        if ((!left.length || !right.length)) {
            container.querySelectorAll('.match-quest_left .match-quest_item, .match-quest-left .match-quest-item, [class*="match_left"] [class*="match_item"]').forEach(el => {
                const text = normalize((el as HTMLElement).innerText || el.textContent);
                if (text) left.push({ text, id: el.getAttribute('data-xd-vseosvita-match-id') || '', element: el });
            });
            container.querySelectorAll('.match-quest_right .match-quest_item, .match-quest-right .match-quest-item, [class*="match_right"] [class*="match_item"]').forEach(el => {
                const text = normalize((el as HTMLElement).innerText || el.textContent);
                if (text) right.push({ text, id: el.getAttribute('data-xd-vseosvita-match-id') || '', element: el });
            });
        }
        return { container, left, right };
    }

    function isMatchCardActive(el: Element): boolean {
        const list = [el, ...Array.from(el.querySelectorAll('*')).slice(0, 40)];
        return list.some(node => {
            if (node.getAttribute('aria-selected') === 'true' || node.getAttribute('aria-pressed') === 'true') return true;
            const cls = String(node.className || '').toLowerCase();
            return /(?:^|[\s_-])(active|selected|chosen|connected|matched|paired|success)(?:$|[\s_-])/.test(cls);
        });
    }

    function dispatchPointerDrag(el: EventTarget, type: string, x: number, y: number): void {
        const init: PointerEventInit = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true
        };
        if (typeof PointerEvent !== 'undefined') {
            el.dispatchEvent(new PointerEvent(type, init));
        }
    }

    async function pointerDrag(source: Element, target: Element): Promise<void> {
        const sourceRect = source.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const sx = sourceRect.left + sourceRect.width / 2;
        const sy = sourceRect.top + sourceRect.height / 2;
        const tx = targetRect.left + targetRect.width / 2;
        const ty = targetRect.top + targetRect.height / 2;
        dispatchPointerDrag(source, 'pointerdown', sx, sy);
        for (let step = 1; step <= 10; step++) {
            const x = sx + ((tx - sx) * step) / 10;
            const y = sy + ((ty - sy) * step) / 10;
            await sleep(30);
            dispatchPointerDrag(source, 'pointermove', x, y);
            dispatchPointerDrag(document, 'pointermove', x, y);
        }
        dispatchPointerDrag(target, 'pointerup', tx, ty);
        dispatchPointerDrag(document, 'pointerup', tx, ty);
        await sleep(250);
    }

    async function connectMatchQuestCards(source: Element, target: Element): Promise<void> {
        // New MatchQuest layout supports click-source then click-target as well
        // as dragging. Try the click flow first, then fall back to a pointer drag
        // when the source is still selected and the target has not connected.
        click(source);
        await sleep(320);
        click(target);
        await sleep(380);
        if (source.isConnected && target.isConnected
            && isMatchCardActive(source) && !isMatchCardActive(target)) {
            await pointerDrag(source, target);
            await sleep(300);
        } else if (source.isConnected && target.isConnected
            && !source.closest('.match-quest_card-connected') && !target.closest('.match-quest_card-connected')
            && !isMatchCardActive(target)) {
            await pointerDrag(source, target);
            await sleep(300);
        }
    }

    function resolveMatchQuestSide(items: any[], wanted: string): any | null {
        const text = normalize(wanted);
        if (!text) return null;
        const numeric = text.match(/^(\d+)$/);
        if (numeric) {
            const index = Number(numeric[1]) - 1;
            if (items[index]) return items[index];
            const byIndex = items.find(item => Number(item.index) === Number(numeric[1]));
            if (byIndex) return byIndex;
        }
        const letter = text.match(/^([A-ZА-ЯІЇЄҐ])$/i);
        if (letter) {
            const index = letterToIndex(letter[1]);
            if (items[index]) return items[index];
        }
        return findFuzzy(items, item => item.text, text);
    }

    async function applyMatchQuestPairs(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const pairs = parsePairs(answerText);
        if (!pairs.length) return;
        for (const pair of pairs) {
            const leftMeta = resolveMatchQuestSide((meta.left || []) as any[], pair.left);
            const rightMeta = resolveMatchQuestSide((meta.right || []) as any[], pair.right);
            if (!leftMeta || !rightMeta) continue;

            const current = matchQuestCards(meta);
            if (!current.container) return;
            const source = (current.left.find(item => item.id && item.id === leftMeta.id)
                || current.left.find(item => item.text === leftMeta.text))?.element as Element | undefined;
            const target = (current.right.find(item => item.id && item.id === rightMeta.id)
                || current.right.find(item => item.text === rightMeta.text))?.element as Element | undefined;
            if (!source || !target) continue;
            await connectMatchQuestCards(source, target);
        }
    }

    // ── categorization / word basket ───────────────────────────────
    function parseCategorization(answerText: string): Map<string, string[]> {
        const out = new Map<string, string[]>();
        const segments = answerText.split(/;\s*(?=[А-ЯІЇЄҐA-Z][^:]*:)/);
        for (const seg of segments) {
            const colonIdx = seg.indexOf(':');
            if (colonIdx < 0) continue;
            const category = normalize(seg.slice(0, colonIdx));
            const items = seg.slice(colonIdx + 1).split(/,\s*|\n/).map(s => normalize(s)).filter(Boolean);
            if (category && items.length) out.set(category, items);
        }
        return out;
    }

    async function applyCategorization(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const categoryMap = parseCategorization(answerText);
        if (!categoryMap.size) return;

        const scope = meta.vrQuest || document;
        const getAreas = (): Array<{ title: string; addButton: Element | null; element: Element }> => {
            return Array.from(scope.querySelectorAll('.vr-area_wrap')).map((area, idx) => {
                const img = area.querySelector('img');
                const title = normalize(area.querySelector('.area_title, .area_title_con')?.textContent)
                    || normalize(img?.getAttribute('alt') || img?.getAttribute('title'))
                    || `Категорія ${idx + 1}`;
                return {
                    title,
                    addButton: area.querySelector('.area-add_btn.vr-add, .area-add_btn, .vr-add'),
                    element: area
                };
            });
        };

        for (const [category, items] of categoryMap) {
            let areas = getAreas();
            let area = findFuzzy(areas, a => a.title, category);
            if (!area && /^категорія\s*\d+$/i.test(category)) {
                area = areas[Number(category.match(/\d+/)?.[0]) - 1] || null;
            }
            if (!area?.addButton) continue;

            for (const item of items) {
                areas = getAreas();
                area = findFuzzy(areas, a => a.title, category) || area;
                if (!area?.addButton) break;

                click(area.addButton);
                await sleep(180);

                const menu = scope.querySelector('.dlg_question-sort') || document.querySelector('.dlg_question-sort');
                if (!menu) continue;
                const rows = Array.from(menu.querySelectorAll('tr'));
                const itemMeta = findFuzzy((meta.items || []) as any[], it => it.text, item);
                const itemSrc = String(itemMeta?.src || '').split('?')[0];
                const row = rows.find(tr => {
                    const rowText = tr.querySelector('.dlg-text')?.textContent
                        || tr.querySelector('img')?.getAttribute('alt')
                        || tr.querySelector('img')?.getAttribute('title')
                        || tr.textContent
                        || '';
                    if (matches(rowText, item)) return true;
                    const rowSrc = String(tr.querySelector('img')?.src || '').split('?')[0];
                    return !!itemSrc && !!rowSrc && rowSrc === itemSrc;
                });
                if (!row) continue;
                const plus = row.querySelector('button.dlg-circle_btn.blue, button.dlg-circle_btn, button');
                click(plus);
                await sleep(180);
            }
        }
    }

    // ── fillword / crossword ───────────────────────────────────────
    type FillWordCell = {
        x: number;
        y: number;
        char: string;
        element: Element;
    };

    type CrosswordEntry = {
        num: string;
        dir: number;
        cells: Array<{ x: number; y: number }>;
    };

    function findFillWordPath(cells: FillWordCell[], word: string): FillWordCell[] | null {
        const wanted = normalize(word).replace(/\s+/g, '').toUpperCase();
        if (wanted.length < 2) return null;
        const byCoord = new Map<string, FillWordCell>();
        for (const cell of cells) {
            if (normalize(cell.char)) byCoord.set(`${cell.x},${cell.y}`, cell);
        }
        const directions = [
            [1, 0], [-1, 0], [0, 1], [0, -1],
            [1, 1], [1, -1], [-1, 1], [-1, -1]
        ];
        let fallback: FillWordCell[] | null = null;
        for (const start of byCoord.values()) {
            for (const [dx, dy] of directions) {
                const path: FillWordCell[] = [];
                let x = start.x;
                let y = start.y;
                for (let index = 0; index < wanted.length; index++) {
                    const cell = byCoord.get(`${x},${y}`);
                    if (!cell || normalize(cell.char).toUpperCase() !== wanted[index]) break;
                    path.push(cell);
                    x += dx;
                    y += dy;
                }
                if (path.length !== wanted.length) continue;
                if (path.every(cell => cell.element.classList.contains('word'))) {
                    fallback = fallback || path;
                    continue;
                }
                return path;
            }
        }
        return fallback;
    }

    async function selectFillWordPath(path: FillWordCell[]): Promise<void> {
        if (path.length < 2) return;
        const startRect = path[0].element.getBoundingClientRect();
        dispatchMouse('mousedown', startRect.left + startRect.width / 2, startRect.top + startRect.height / 2, path[0].element);
        await sleep(25);
        for (let index = 1; index < path.length; index++) {
            const rect = path[index].element.getBoundingClientRect();
            path[index].element.dispatchEvent(new MouseEvent('mouseenter', {
                bubbles: false,
                cancelable: true,
                view: window,
                clientX: rect.left + rect.width / 2,
                clientY: rect.top + rect.height / 2
            }));
            await sleep(25);
        }
        const endRect = path[path.length - 1].element.getBoundingClientRect();
        dispatchMouse('mouseup', endRect.left + endRect.width / 2, endRect.top + endRect.height / 2, path[path.length - 1].element);
        await sleep(160);
    }

    async function applyFillWord(meta: VseosvitaMeta, answerText: string): Promise<void> {
        const cells = (meta.cells || []) as FillWordCell[];
        if (!cells.length) return;
        const words = parseWordList(answerText);
        for (const word of words) {
            const path = findFillWordPath(cells, word);
            if (!path || path.every(cell => cell.element.classList.contains('word'))) continue;
            await selectFillWordPath(path);
        }
    }

    function placeCrosswordWord(
        entry: CrosswordEntry,
        word: string,
        grid: Map<string, string>
    ): string[] | null {
        const changes: string[] = [];
        for (let index = 0; index < entry.cells.length; index++) {
            const cell = entry.cells[index];
            const key = `${cell.x},${cell.y}`;
            const char = word[index];
            if (!char) {
                for (const changed of changes) grid.delete(changed);
                return null;
            }
            const existing = grid.get(key);
            if (existing && existing !== char) {
                for (const changed of changes) grid.delete(changed);
                return null;
            }
            if (!existing) {
                grid.set(key, char);
                changes.push(key);
            }
        }
        return changes;
    }

    function solveCrossword(
        entries: CrosswordEntry[],
        words: string[],
        numbered: Map<string, string>
    ): Map<number, string> | null {
        const assignment = new Map<number, string>();
        const used = new Set<number>();
        const grid = new Map<string, string>();

        for (const [num, rawWord] of numbered) {
            const entryIndex = entries.findIndex((entry, index) => !assignment.has(index) && String(entry.num) === num);
            if (entryIndex < 0) continue;
            const entry = entries[entryIndex];
            const word = normalize(rawWord).replace(/\s+/g, '');
            const normalized = word.toUpperCase();
            if (normalized.length !== entry.cells.length) continue;
            const changes = placeCrosswordWord(entry, normalized, grid);
            if (!changes) continue;
            const wordIndex = words.findIndex((candidate, index) => !used.has(index) && candidate.toUpperCase() === normalized);
            if (wordIndex >= 0) used.add(wordIndex);
            assignment.set(entryIndex, word);
        }

        const remaining = entries
            .map((entry, index) => index)
            .filter(index => !assignment.has(index))
            .sort((a, b) => {
                const lengthA = entries[a].cells.length;
                const lengthB = entries[b].cells.length;
                const count = (length: number): number => words.reduce(
                    (total, word, index) => total + (!used.has(index) && word.length === length ? 1 : 0),
                    0
                );
                return count(lengthA) - count(lengthB);
            });

        const search = (position: number): boolean => {
            if (position >= remaining.length) return true;
            const entryIndex = remaining[position];
            const entry = entries[entryIndex];
            for (let wordIndex = 0; wordIndex < words.length; wordIndex++) {
                const word = words[wordIndex];
                if (used.has(wordIndex) || word.length !== entry.cells.length) continue;
                const changes = placeCrosswordWord(entry, word.toUpperCase(), grid);
                if (!changes) continue;
                used.add(wordIndex);
                assignment.set(entryIndex, word);
                if (search(position + 1)) return true;
                assignment.delete(entryIndex);
                used.delete(wordIndex);
                for (const changed of changes) grid.delete(changed);
            }
            return false;
        };
        search(0);
        return assignment.size ? assignment : null;
    }

    function applyCrossword(meta: VseosvitaMeta, answerText: string): void {
        const table = meta.element as Element | null;
        const entries = (meta.entries || []) as CrosswordEntry[];
        if (!table || !entries.length) return;
        const words = parseWordList(answerText);
        const assignment = solveCrossword(entries, words, parseNumberedWords(answerText));
        if (!assignment) return;
        for (const [entryIndex, word] of assignment) {
            const entry = entries[entryIndex];
            for (let index = 0; index < entry.cells.length; index++) {
                const cell = entry.cells[index];
                const input = table.querySelector(`input[x="${cell.x}"][y="${cell.y}"]`) as HTMLInputElement | null;
                if (input) setNativeValue(input, word[index] || '');
            }
        }
    }

    // ── range slider ───────────────────────────────────────────────
    function applyRange(meta: VseosvitaMeta, answerText: string): void {
        const numberMatch = answerText.replace(',', '.').match(/-?\d+(?:\.\d+)?/);
        if (!numberMatch) return;
        const target = Number(numberMatch[0]);
        if (!Number.isFinite(target)) return;

        const wrap = meta.element as Element | null;
        const slider = (wrap?.querySelector('.vue-slider') || meta.slider) as HTMLElement | null;
        const dot = (wrap?.querySelector('[role="slider"]') || meta.dot) as HTMLElement | null;
        const rail = (wrap?.querySelector('.vue-slider-rail') || meta.rail) as HTMLElement | null;
        if (!slider || !rail) return;

        const min = Number(dot?.getAttribute('aria-valuemin') ?? meta.min ?? 0);
        const max = Number(dot?.getAttribute('aria-valuemax') ?? meta.max ?? 100);
        if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;

        const clamped = Math.max(min, Math.min(max, target));
        const fraction = (clamped - min) / (max - min);
        const rect = rail.getBoundingClientRect();
        const x = rect.left + rect.width * fraction;
        const y = rect.top + rect.height / 2;

        // VueSlider handles clicks on the slider root.
        slider.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: x,
            clientY: y
        }));
        dot?.focus();
    }

    // ── image puzzle ───────────────────────────────────────────────
    function applyImagePuzzle(): void {
        // The jigsaw has no textual answer. The page-world disabler owns the
        // Vue/jigsaw instance; ask it to merge the pieces there.
        try {
            window.postMessage({
                source: 'xd-answers',
                provider: 'vseosvita',
                type: 'solve-image-puzzle'
            }, '*');
        } catch (e) { /* page bridge unavailable */ }
    }

    // Central applier dispatcher used as window.xdAnswers._customAutoAnswer.
    function makeCustomApplier(meta: VseosvitaMeta): (answerText: string) => void {
        return function (answerText: string): void {
            if (!answerText || !meta) return;
            const run = async (): Promise<void> => {
                try {
                    switch (meta.formatType) {
                        case 'true_false':       applyTrueFalse(meta, answerText); break;
                        case 'image_quiz':       applyImageQuiz(meta, answerText); break;
                        case 'text_input_single':applyTextInputSingle(meta, answerText); break;
                        case 'text_input_multi': applyTextInputMulti(meta, answerText); break;
                        case 'fill_blank':       applyFillBlanks(meta, answerText); break;
                        case 'select_in_text':   applySelectInText(meta, answerText); break;
                        case 'order_words':      await applyOrderWords(meta, answerText); break;
                        case 'ordering_select':  await applyQueueOrdering(meta, answerText); break;
                        case 'categorization':   await applyCategorization(meta, answerText); break;
                        case 'free_response':    applyFreeResponse(meta, answerText); break;
                        case 'match_pairs':
                            if (meta.layout === 'match_quest') await applyMatchQuestPairs(meta, answerText);
                            else await applyCrossPairs(meta, answerText);
                            break;
                        case 'range':            applyRange(meta, answerText); break;
                        case 'date_time':        applyDateTime(meta, answerText); break;
                        case 'image_area':       applyImageArea(meta, answerText); break;
                        case 'image_puzzle':     applyImagePuzzle(); break;
                        case 'fill_word':
                            if (meta.layout === 'crossword') applyCrossword(meta, answerText);
                            else await applyFillWord(meta, answerText);
                            break;
                    }
                } catch (e) {
                    console.warn('[xdAnswers/vseosvita] customApplier error:', e);
                }
            };
            void run();
        };
    }

    // Formats that need a custom applier. Simple radio/checkbox quizzes still use
    // the generic auto-selector; grid/likert/scale/dropdown are also left to it.
    const CUSTOM_APPLIER_FORMATS = new Set([
        'true_false',
        'image_quiz',
        'text_input_single',
        'text_input_multi',
        'fill_blank',
        'select_in_text',
        'order_words',
        'ordering_select',
        'categorization',
        'match_pairs',
        'free_response',
        'range',
        'date_time',
        'image_area',
        'image_puzzle',
        'fill_word'
    ]);

    function installCustomApplier(meta: VseosvitaMeta | null | undefined): void {
        if (meta && CUSTOM_APPLIER_FORMATS.has(meta.formatType)) {
            window.xdAnswers._customAutoAnswer = makeCustomApplier(meta);
        }
    }

    ns.apply = {
        installCustomApplier,
        makeCustomApplier
    } as VseosvitaApplyApi;
})();
