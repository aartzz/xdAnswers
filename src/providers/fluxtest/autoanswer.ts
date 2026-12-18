// src/providers/fluxtest/autoanswer.ts
// FluxTest answer application: choice/true-false cards, gap-fill inputs and
// word popovers, matching pairs, ordering rows, short answers and open
// responses. Clicks and text changes are dispatched through the same React
// handlers the student uses.
import type {
    FluxtestFillSlot,
    FluxtestMatchLeft,
    FluxtestMatchRight,
    FluxtestOption,
    FluxtestOrderItem,
    FluxtestQuestionState
} from './dom/question';

const ANSWER_PREFIX = /^(?:FINAL_ANSWER|Відповідь|Ответ|Answer)\s*[:：-]\s*/i;
const LIST_PREFIX = /^\s*(?:[-*•]\s*)?(?:\d{1,2}[.)]|[A-Za-zА-Яа-яІіЇїЄєҐґ][.)])\s+/;
const MATCH_LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Є', 'Ж', 'З', 'И', 'І', 'Ї', 'Й', 'К', 'Л', 'М'];
const TRUE_WORDS = /^(?:правда|так|вірно|правильно|істина|true|верно|да)$/i;
const FALSE_WORDS = /^(?:неправда|ні|невірно|неправильно|хиба|false|неверно|нет)$/i;

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

function norm(value: string | null | undefined): string {
    return String(value || '')
        .replace(/[\u200B\u200C\u200D\uFEFF\u2060]/g, '')
        .replace(/\u00A0/g, ' ')
        .toLowerCase()
        .replace(/[’ʼ`´']/g, "'")
        .replace(/[–—−]/g, '-')
        .replace(/[«»"“”„]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function similarity(a: string, b: string): number {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const internal = window.xdAnswers._internal;
    if (internal && typeof internal.textSimilarity === 'function') {
        try {
            const score = internal.textSimilarity(a, b);
            if (typeof score === 'number' && Number.isFinite(score)) return score;
        } catch (e) { /* fall back */ }
    }
    if (a.includes(b) || b.includes(a)) {
        return Math.min(a.length, b.length) / Math.max(a.length, b.length);
    }
    return 0;
}

function bestMatch<T>(
    wanted: string,
    items: T[],
    getText: (item: T) => string,
    threshold = 0.45,
    used?: Set<number>,
    getIndex?: (item: T) => number
): T | null {
    const target = norm(wanted);
    if (!target) return null;
    const available = used && getIndex ? items.filter(item => !used.has(getIndex(item))) : items;
    const exact = available.find(item => norm(getText(item)) === target);
    if (exact) return exact;
    let best: T | null = null;
    let bestScore = threshold;
    for (const item of available) {
        const score = similarity(norm(getText(item)), target);
        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }
    return best;
}

function stripAnswer(raw: string): string {
    return String(raw || '')
        .replace(/```[a-zA-Z]*\s*/g, '')
        .replace(/```/g, '')
        .trim()
        .replace(ANSWER_PREFIX, '')
        .replace(/^\*\*|\*\*$/g, '')
        .trim();
}

function stripQuotes(value: string): string {
    return String(value || '').trim().replace(/^["'«»„“”]+|["'«»„“”]+$/g, '').trim();
}

function stripListPrefix(value: string): string {
    return stripQuotes(String(value || '').replace(LIST_PREFIX, '').trim());
}

function stripSlotKey(value: string): string {
    return stripListPrefix(value)
        .replace(/^(?:A\d+|\d+)\s*[=:]\s*/i, '')
        .trim();
}

function letterToIndex(letter: string): number {
    const upper = String(letter || '').toUpperCase();
    const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.indexOf(upper);
    if (latin >= 0) return latin;
    return 'АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯ'.indexOf(upper);
}

function matchLetterIndex(letter: string, index: number): number {
    const upper = String(letter || '').toUpperCase();
    const direct = MATCH_LETTERS.indexOf(upper);
    if (direct >= 0) return direct;
    const latin = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.indexOf(upper);
    if (latin >= 0) return latin;
    return index;
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    const proto = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
}

function markHighlight(element: HTMLElement | null): void {
    if (!element) return;
    element.classList.add('xd-highlight-correct');
    element.style.setProperty('outline', '3px solid #22c55e', 'important');
    element.style.setProperty('background-color', 'rgba(34, 197, 94, 0.15)', 'important');
    element.style.setProperty('border-radius', '6px', 'important');
}

function addIndicator(element: HTMLElement | null, title: string): void {
    if (!element) return;
    element.style.position = element.style.position || 'relative';
    const dot = document.createElement('span');
    dot.className = 'xd-indicator-dot';
    dot.style.cssText = 'position:absolute;top:50%;right:8px;transform:translateY(-50%);width:7px;height:7px;background:#22c55e;border-radius:50%;box-shadow:0 0 5px rgba(34,197,94,0.5);pointer-events:none;z-index:2;';
    dot.title = title;
    element.appendChild(dot);
}

function clearIndicators(container: HTMLElement): void {
    container.querySelectorAll('.xd-indicator-dot').forEach(dot => dot.remove());
}

function resolveChoiceOption(options: FluxtestOption[], part: string): FluxtestOption | null {
    const cleaned = stripQuotes(String(part || '')
        .replace(/^(?:варіант|option|variant|answer|відповідь)\s*[:.-]?\s*/i, '')
        .trim());
    if (!cleaned) return null;
    const target = norm(cleaned);

    const labelled = /^([A-Za-zА-Яа-яІіЇїЄєҐґ])\s*[.):\-]\s*(.+)$/.exec(cleaned);
    if (labelled) {
        const byRest = bestMatch(labelled[2], options, option => option.text, 0.5);
        if (byRest) return byRest;
        const index = letterToIndex(labelled[1]);
        if (index >= 0 && options[index]) return options[index];
    }

    const byText = bestMatch(cleaned, options, option => option.text, 0.45);
    if (byText) return byText;

    if (/^[A-Za-zА-Яа-яІіЇїЄєҐґ]$/.test(cleaned)) {
        const index = letterToIndex(cleaned);
        if (index >= 0 && options[index]) return options[index];
    }

    const num = /^(\d{1,2})$/.exec(cleaned);
    if (num) {
        const index = Number(num[1]) - 1;
        if (options[index]) return options[index];
    }

    const includes = options.find(option => {
        const text = norm(option.text);
        return !!text && (text.includes(target) || target.includes(text));
    });
    return includes || null;
}

function resolveTfOption(options: FluxtestOption[], answer: string): FluxtestOption | null {
    const cleaned = stripQuotes(stripAnswer(answer).split(/[\n;]/)[0] || '').trim();
    const direct = resolveChoiceOption(options, cleaned);
    if (direct) return direct;

    const firstWord = norm(cleaned).replace(/[.!?,]+$/g, '');
    if (TRUE_WORDS.test(firstWord)) {
        return options.find(option => TRUE_WORDS.test(norm(option.text)))
            || options.find(option => /правда|true|так|вірно/i.test(option.text))
            || options[0]
            || null;
    }
    if (FALSE_WORDS.test(firstWord)) {
        return options.find(option => FALSE_WORDS.test(norm(option.text)))
            || options.find(option => /неправда|false|ні|хиба|невірно/i.test(option.text))
            || options[1]
            || null;
    }
    return null;
}

function splitMultiParts(answer: string): string[] {
    const cleaned = stripAnswer(answer);
    const parts = cleaned.split(/[;\n]+/).map(part => part.trim()).filter(Boolean);
    if (parts.length <= 1) {
        const commaParts = cleaned.split(/,\s*/).map(part => part.trim()).filter(Boolean);
        if (commaParts.length > 1) return commaParts;
    }
    return parts;
}

function resolveChoiceTargets(state: FluxtestQuestionState, answer: string): FluxtestOption[] {
    if (state.kind === 'tf') {
        const tf = resolveTfOption(state.options, answer);
        return tf ? [tf] : [];
    }
    if (state.kind === 'single') {
        const option = resolveChoiceOption(state.options, stripAnswer(answer).split(/\n+/)[0] || answer);
        return option ? [option] : [];
    }
    const matched = new Map<number, FluxtestOption>();
    for (const part of splitMultiParts(answer)) {
        const pieces = /^[A-Za-zА-Яа-яІіЇїЄєҐґ0-9 ,]+$/.test(part) && part.includes(',')
            ? part.split(',').map(piece => piece.trim())
            : [part];
        for (const piece of pieces) {
            const option = resolveChoiceOption(state.options, piece);
            if (option && !matched.has(option.index)) matched.set(option.index, option);
        }
    }
    return Array.from(matched.values());
}

function applyChoice(
    state: FluxtestQuestionState,
    answerText: string,
    canApply: boolean,
    canHighlight: boolean,
    canIndicate: boolean
): boolean {
    const targets = resolveChoiceTargets(state, answerText);
    if (!targets.length) return false;

    for (const option of targets) {
        if (canHighlight) markHighlight(option.element);
        if (canIndicate) addIndicator(option.element, answerText);
        if (canApply) {
            if (state.kind === 'multi') {
                if (!option.selected) option.element.click();
            } else {
                option.element.click();
            }
        }
    }
    return true;
}

function cleanFieldAnswer(raw: string, multiline: boolean): string {
    let value = stripAnswer(raw);
    if (!multiline) value = stripQuotes(value.replace(/\n+/g, ' ').trim());
    return value;
}

function parseFillValues(answerText: string, count: number): string[] {
    const raw = stripAnswer(answerText);
    if (count <= 1) return [stripSlotKey(raw)];
    let parts = raw.split(/[;\n]+/).map(part => stripSlotKey(part)).filter(Boolean);
    if (parts.length < count && raw.includes('|||')) {
        parts = raw.split('|||').map(part => stripSlotKey(part)).filter(Boolean);
    }
    if (parts.length < count && parts.length === 1 && raw.includes(',')) {
        parts = raw.split(/,\s*/).map(part => stripSlotKey(part)).filter(Boolean);
    }
    return parts;
}

async function chooseSelectOption(button: HTMLButtonElement, wanted: string): Promise<boolean> {
    const wantedNorm = norm(wanted);
    if (!wantedNorm) return false;

    const current = button.querySelector<HTMLElement>('.fill-v2-slot-val');
    if (current && norm(current.textContent) === wantedNorm) return true;

    try { button.click(); } catch (e) { return false; }
    let choices: HTMLButtonElement[] = [];
    for (let attempt = 0; attempt < 10; attempt++) {
        await sleep(40);
        choices = Array.from(document.querySelectorAll<HTMLButtonElement>('.fill-v2-popover .fill-v2-choice-btn'));
        if (choices.length) break;
    }
    if (!choices.length) {
        try { button.click(); } catch (e) { /* ignore */ }
        return false;
    }

    let chosen: HTMLButtonElement | null = null;
    let bestScore = 0;
    for (const choice of choices) {
        const text = norm(choice.textContent);
        if (!text) continue;
        if (text === wantedNorm) {
            chosen = choice;
            break;
        }
        const score = similarity(text, wantedNorm);
        if (score > bestScore && score > 0.45) {
            bestScore = score;
            chosen = choice;
        }
    }

    if (chosen) {
        try { chosen.click(); } catch (e) { /* ignore */ }
        await sleep(60);
        return true;
    }

    const close = document.querySelector<HTMLButtonElement>('.fill-v2-popover .test-blank-sheet-close');
    if (close) {
        try { close.click(); } catch (e) { /* ignore */ }
    } else {
        try { button.click(); } catch (e) { /* ignore */ }
    }
    return false;
}

async function applyFill(
    state: FluxtestQuestionState,
    answerText: string,
    canApply: boolean,
    canHighlight: boolean,
    canIndicate: boolean
): Promise<boolean> {
    const slots = state.fillSlots;
    if (!slots.length) return false;
    const values = parseFillValues(answerText, slots.length);
    if (!values.length) return false;

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const value = values[i] ?? '';
        const wrapper = slot.input
            ? (slot.input.closest<HTMLElement>('.fill-v2-input-wrap') || slot.input)
            : (slot.selectButton?.closest<HTMLElement>('.fill-v2-slot-wrap') || slot.selectButton || null);

        if (value && canHighlight) markHighlight(wrapper);
        if (value && canIndicate) addIndicator(wrapper, value);
        if (!value || !canApply) continue;

        if (slot.input) {
            setNativeValue(slot.input, value);
        } else if (slot.selectButton) {
            await chooseSelectOption(slot.selectButton, value);
        }
    }
    return true;
}

function applyText(
    state: FluxtestQuestionState,
    answerText: string,
    canApply: boolean,
    canHighlight: boolean,
    canIndicate: boolean
): boolean {
    const input = state.textInput;
    if (!input) return false;
    const value = state.textInputKind === 'open'
        ? cleanFieldAnswer(answerText, true)
        : cleanFieldAnswer(answerText, false);
    if (!value) return false;

    const wrapper = input.closest<HTMLElement>('.fill-v2-input-wrap')
        || input.closest<HTMLElement>('.test-open-frame')
        || input;
    if (canHighlight) markHighlight(wrapper);
    if (canIndicate) addIndicator(wrapper, value);
    if (canApply) setNativeValue(input, value);
    return true;
}

interface MatchPairAnswer {
    left: string;
    right: string;
}

function splitPairBlock(block: string): MatchPairAnswer | null {
    const separators = [/\s*(?:=>|->|→|↔)\s*/, /\s*=\s*/, /\s+[—–-]\s+/, /\s*:\s*/];
    for (const pattern of separators) {
        const match = pattern.exec(block);
        if (!match || match.index <= 0) continue;
        const left = block.slice(0, match.index).trim();
        const right = block.slice(match.index + match[0].length).trim();
        if (left && right) return { left, right };
    }
    const compact = /^(\d{1,2})\s*[-–—=:.)]\s*(.+)$/i.exec(block);
    if (compact) {
        return { left: compact[1], right: compact[2].trim() };
    }
    return null;
}

function parseMatchPairsAnswer(answerText: string): MatchPairAnswer[] {
    const cleaned = stripAnswer(answerText);
    if (!cleaned) return [];

    let blocks = cleaned.split(/[;\n]+/).map(block => block.trim()).filter(Boolean);
    if (blocks.length === 1 && /,\s*\d{1,2}\s*[-–—=:.)]/.test(blocks[0])) {
        blocks = blocks[0].split(/,\s*(?=\d{1,2}\s*[-–—=:.)])/).map(block => block.trim()).filter(Boolean);
    }

    const pairs: MatchPairAnswer[] = [];
    for (const block of blocks) {
        const parsed = splitPairBlock(block);
        if (parsed) {
            pairs.push(parsed);
            continue;
        }
        // Compact "1-А, 2-Б" where the whole line stayed together.
        const regex = /(\d{1,2})\s*[-–—=:.)]\s*([A-Za-zА-Яа-яІіЇїЄєҐґ])(?=\s*(?:[,;\n]|$))/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(block)) !== null) {
            pairs.push({ left: match[1], right: match[2] });
        }
    }
    return pairs;
}

function resolveMatchLeft(part: string, lefts: FluxtestMatchLeft[]): FluxtestMatchLeft | null {
    const cleaned = stripListPrefix(stripQuotes(part));
    const exact = bestMatch(cleaned, lefts, item => item.text, 0.5);
    if (exact) return exact;

    const num = /^(\d{1,2})$/.exec(cleaned);
    if (num) {
        const index = Number(num[1]) - 1;
        if (lefts[index]) return lefts[index];
    }
    const extra = bestMatch(part, lefts, item => item.text, 0.45);
    return extra;
}

function resolveMatchRight(part: string, rights: FluxtestMatchRight[]): FluxtestMatchRight | null {
    const cleaned = stripQuotes(String(part || '').replace(/^(?:варіант|option|variant)\s*[:.-]?\s*/i, '').trim());
    if (!cleaned) return null;

    if (/^[A-Za-zА-Яа-яІіЇїЄєҐґ]$/.test(cleaned)) {
        const upper = cleaned.toUpperCase();
        const byLetter = rights.find(item => norm(item.letter) === norm(upper));
        if (byLetter) return byLetter;
        const index = matchLetterIndex(upper, -1);
        if (index >= 0 && rights[index]) return rights[index];
        const latinIndex = letterToIndex(upper);
        if (latinIndex >= 0 && rights[latinIndex]) return rights[latinIndex];
    }

    const exact = bestMatch(cleaned, rights, item => item.text, 0.5);
    if (exact) return exact;

    const num = /^(\d{1,2})$/.exec(cleaned);
    if (num) {
        const index = Number(num[1]) - 1;
        if (rights[index]) return rights[index];
    }

    const lettered = /^([A-Za-zА-Яа-яІіЇїЄєҐґ])\s*[.):\-]\s*(.+)$/.exec(cleaned);
    if (lettered) {
        const byText = bestMatch(lettered[2], rights, item => item.text, 0.45);
        if (byText) return byText;
        const byLetter = rights.find(item => norm(item.letter) === norm(lettered[1]));
        if (byLetter) return byLetter;
        const index = letterToIndex(lettered[1]);
        if (index >= 0 && rights[index]) return rights[index];
    }

    return bestMatch(part, rights, item => item.text, 0.4);
}

async function applyMatching(
    state: FluxtestQuestionState,
    answerText: string,
    canApply: boolean,
    canHighlight: boolean,
    canIndicate: boolean
): Promise<boolean> {
    const match = state.match;
    if (!match) return false;

    if (!match.lefts.length || !match.rights.length) {
        if (!state.textInput) return false;
        return applyText(state, answerText, canApply, canHighlight, canIndicate);
    }

    const pairs = parseMatchPairsAnswer(answerText);
    if (!pairs.length) return false;

    const resolved = new Map<number, { left: FluxtestMatchLeft; right: FluxtestMatchRight }>();
    for (const pair of pairs) {
        const left = resolveMatchLeft(pair.left, match.lefts);
        if (!left) continue;
        const right = resolveMatchRight(pair.right, match.rights);
        if (!right) continue;
        resolved.set(left.index, { left, right });
    }
    if (!resolved.size) return false;

    const targets = Array.from(resolved.values());
    for (const target of targets) {
        if (canHighlight) {
            markHighlight(target.left.element);
            markHighlight(target.right.element);
        }
        if (canIndicate) {
            addIndicator(target.left.element, answerText);
            addIndicator(target.right.element, answerText);
        }
    }

    if (canApply) {
        for (const target of targets) {
            try { target.left.element.click(); } catch (e) { /* ignore */ }
            await sleep(45);
            try { target.right.element.click(); } catch (e) { /* ignore */ }
            await sleep(55);
        }
    }
    return true;
}

function parseOrderParts(answerText: string): string[] {
    const cleaned = stripAnswer(answerText);
    let parts = cleaned.split(/[;\n]+/).map(part => stripListPrefix(part)).filter(Boolean);
    if (parts.length <= 1 && cleaned.includes('|||')) {
        parts = cleaned.split('|||').map(part => stripListPrefix(part)).filter(Boolean);
    }
    return parts;
}

function readOrderRows(container: HTMLElement): FluxtestOrderItem[] {
    return Array.from(container.querySelectorAll<HTMLElement>('.test-order-row'))
        .map((element, position) => ({
            position,
            text: (element.querySelector<HTMLElement>('.test-order-text')?.textContent || element.textContent || '').trim(),
            element
        }))
        .filter(item => !!item.text);
}

function resolveOrderItem(part: string, rows: FluxtestOrderItem[]): FluxtestOrderItem | null {
    const direct = bestMatch(part, rows, item => item.text, 0.45);
    if (direct) return direct;
    const cleaned = stripListPrefix(stripQuotes(part));
    const num = /^(\d{1,2})$/.exec(cleaned);
    if (num) {
        const index = Number(num[1]) - 1;
        if (rows[index]) return rows[index];
    }
    return null;
}

async function applyOrdering(
    state: FluxtestQuestionState,
    answerText: string,
    canApply: boolean,
    canHighlight: boolean,
    canIndicate: boolean
): Promise<boolean> {
    const rows = readOrderRows(state.container);
    if (!rows.length) return false;
    const parts = parseOrderParts(answerText);
    if (!parts.length) return false;

    const desired: FluxtestOrderItem[] = [];
    const used = new Set<number>();
    for (const part of parts) {
        const item = resolveOrderItem(part, rows);
        if (!item) continue;
        const rowIndex = rows.indexOf(item);
        if (rowIndex < 0 || used.has(rowIndex)) continue;
        used.add(rowIndex);
        desired.push(item);
    }
    if (desired.length !== rows.length) return false;

    if (!canApply) {
        for (const item of desired) {
            if (canHighlight) markHighlight(item.element);
            if (canIndicate) addIndicator(item.element, answerText);
        }
        return true;
    }

    // Move each desired item to its target position using the arrow controls,
    // re-reading the DOM after every React render.
    for (let target = 0; target < desired.length; target++) {
        const wantedNorm = norm(desired[target].text);
        for (let guard = 0; guard < rows.length + 3; guard++) {
            const current = readOrderRows(state.container);
            let index = current.findIndex(row => norm(row.text) === wantedNorm);
            if (index < 0) {
                let bestScore = 0.45;
                current.forEach((row, i) => {
                    const score = similarity(norm(row.text), wantedNorm);
                    if (score > bestScore) {
                        bestScore = score;
                        index = i;
                    }
                });
            }
            if (index < 0) break;
            if (index === target) break;
            const row = current[index];
            const arrows = Array.from(row.element.querySelectorAll<HTMLButtonElement>('.test-order-arrow'));
            const arrow = index > target ? arrows[0] : arrows[1];
            if (!arrow || arrow.disabled) break;
            try { arrow.click(); } catch (e) { break; }
            await sleep(45);
        }
    }

    const confirm = state.container.querySelector<HTMLButtonElement>('.test-order-confirm-btn');
    if (confirm && !confirm.disabled) {
        try { confirm.click(); } catch (e) { /* ignore */ }
        await sleep(60);
    }

    if (canHighlight || canIndicate) {
        const finalRows = readOrderRows(state.container);
        desired.forEach((item, index) => {
            const row = finalRows[index];
            if (!row) return;
            if (canHighlight) markHighlight(row.element);
            if (canIndicate) addIndicator(row.element, answerText);
        });
    }
    return true;
}

export async function applyFluxtestAnswer(state: FluxtestQuestionState, answerText: string): Promise<boolean> {
    if (!state || !answerText) return false;
    const settings = window.xdAnswers.settings;
    const canApply = !!settings.autoAnswer || settings.silentMode === 'oneclick';
    const canHighlight = !!settings.highlightCorrect && !settings.silentMode;
    const canIndicate = settings.silentMode === 'indicators';
    if (!canApply && !canHighlight && !canIndicate) return false;

    clearIndicators(state.container);

    switch (state.kind) {
        case 'single':
        case 'multi':
        case 'tf':
            return applyChoice(state, answerText, canApply, canHighlight, canIndicate);
        case 'fill':
            return applyFill(state, answerText, canApply, canHighlight, canIndicate);
        case 'match':
            return applyMatching(state, answerText, canApply, canHighlight, canIndicate);
        case 'order':
            return applyOrdering(state, answerText, canApply, canHighlight, canIndicate);
        case 'short':
        case 'open':
            return applyText(state, answerText, canApply, canHighlight, canIndicate);
        default:
            return false;
    }
}
