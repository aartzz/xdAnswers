// src/providers/fluxtest/dom/question.ts
// FluxTest exam stage extraction. The player renders one active question
// inside .test-stage-card and switches question types with different widget
// layouts: single/multi choice, true/false, fill-in-the-gaps, matching,
// ordering, short answer and open response.

export type FluxtestQuestionKind =
    | 'single'
    | 'multi'
    | 'tf'
    | 'fill'
    | 'match'
    | 'order'
    | 'short'
    | 'open';

export interface FluxtestOption {
    index: number;
    text: string;
    element: HTMLElement;
    selected: boolean;
}

export interface FluxtestMatchLeft {
    index: number;
    text: string;
    element: HTMLElement;
}

export interface FluxtestMatchRight {
    index: number;
    letter: string;
    text: string;
    element: HTMLElement;
}

export interface FluxtestMatchState {
    lefts: FluxtestMatchLeft[];
    rights: FluxtestMatchRight[];
}

export interface FluxtestOrderItem {
    position: number;
    text: string;
    element: HTMLElement;
}

export interface FluxtestFillSlot {
    index: number;
    input?: HTMLInputElement;
    selectButton?: HTMLButtonElement;
    value: string;
}

export type FluxtestTextInputKind = 'short' | 'open' | 'match_fallback';

export interface FluxtestQuestionState {
    kind: FluxtestQuestionKind;
    text: string;
    instruction: string;
    typeLabel: string;
    options: FluxtestOption[];
    imageUrls: string[];
    match: FluxtestMatchState | null;
    orderItems: FluxtestOrderItem[];
    fillSlots: FluxtestFillSlot[];
    fillMode: 'input' | 'select' | 'none';
    textInput: HTMLInputElement | HTMLTextAreaElement | null;
    textInputKind: FluxtestTextInputKind | null;
    container: HTMLElement;
    key: string;
}

const ZERO_WIDTH = /[\u200B\u200C\u200D\uFEFF\u2060]/g;
const MATCH_LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Є', 'Ж', 'З', 'И', 'І', 'Ї', 'Й', 'К', 'Л', 'М'];

export function cleanText(value: string | null | undefined): string {
    return String(value || '')
        .replace(ZERO_WIDTH, '')
        .replace(/\u00A0/g, ' ')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function cleanInline(value: string | null | undefined): string {
    return String(value || '')
        .replace(ZERO_WIDTH, '')
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ');
}

function cleanLabel(value: string | null | undefined): string {
    return cleanInline(value).trim();
}

function absoluteUrl(src: string): string {
    try {
        return new URL(src, location.href).href;
    } catch (e) {
        return src;
    }
}

function selectedFlag(element: HTMLElement): boolean {
    return element.classList.contains('selected')
        || element.getAttribute('aria-pressed') === 'true'
        || element.getAttribute('aria-checked') === 'true';
}

function textWithBlanks(element: Element): string {
    let blankIndex = 0;
    const parts: string[] = [];

    const walk = (node: Node): void => {
        if (node.nodeType === Node.TEXT_NODE) {
            parts.push(node.nodeValue || '');
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node as HTMLElement;
        if (el.classList.contains('q-inline-blank')) {
            blankIndex++;
            parts.push(`[_____${blankIndex}]`);
            return;
        }
        if (el.tagName === 'BR') {
            parts.push('\n');
            return;
        }
        for (const child of Array.from(el.childNodes)) walk(child);
    };

    for (const child of Array.from(element.childNodes)) walk(child);
    return cleanText(parts.join(''));
}

function readOptions(root: HTMLElement): FluxtestOption[] {
    const cards = Array.from(root.querySelectorAll<HTMLElement>('.test-opt-card, .test-tf-card'));
    const options: FluxtestOption[] = [];
    cards.forEach((element, index) => {
        const tfText = element.querySelector<HTMLElement>('.test-tf-label');
        const optText = element.querySelector<HTMLElement>('.test-opt-text');
        const text = cleanLabel((tfText || optText)?.textContent || element.textContent);
        if (!text) return;
        options.push({
            index: options.length,
            text,
            element,
            selected: selectedFlag(element)
        });
    });
    return options;
}

function readMatch(root: HTMLElement): FluxtestMatchState | null {
    const wrap = root.querySelector<HTMLElement>('.match-v2-wrap');
    if (!wrap) return null;
    const lefts = Array.from(wrap.querySelectorAll<HTMLElement>('.match-v2-left-card')).map((element, index) => ({
        index,
        text: cleanLabel(element.querySelector<HTMLElement>('.match-v2-text')?.textContent || element.textContent),
        element
    })).filter(item => !!item.text);
    const rights = Array.from(wrap.querySelectorAll<HTMLElement>('.match-v2-right-card')).map((element, index) => ({
        index,
        letter: cleanLabel(element.querySelector<HTMLElement>('.match-v2-letter')?.textContent || '') || MATCH_LETTERS[index] || String(index + 1),
        text: cleanLabel(element.querySelector<HTMLElement>('.match-v2-text')?.textContent || element.textContent),
        element
    })).filter(item => !!item.text);
    return { lefts, rights };
}

function readOrder(root: HTMLElement): FluxtestOrderItem[] {
    const stage = root.querySelector<HTMLElement>('.test-order-stage');
    if (!stage) return [];
    return Array.from(stage.querySelectorAll<HTMLElement>('.test-order-row')).map((element, index) => ({
        position: index,
        text: cleanLabel(element.querySelector<HTMLElement>('.test-order-text')?.textContent || element.textContent),
        element
    })).filter(item => !!item.text);
}

interface FillExtraction {
    mode: 'input' | 'select' | 'none';
    slots: FluxtestFillSlot[];
    text: string;
}

function readFill(root: HTMLElement): FillExtraction {
    const passage = root.querySelector<HTMLElement>('.fill-v2-passage');
    if (!passage) return { mode: 'none', slots: [], text: '' };

    let mode: FillExtraction['mode'] = 'none';
    const slots: FluxtestFillSlot[] = [];
    const lineEls = Array.from(passage.querySelectorAll<HTMLElement>('.fill-v2-line'));
    const lines = (lineEls.length ? lineEls : [passage]).map(line => {
        let lineText = '';
        const nodes = Array.from(line.childNodes);
        for (const node of nodes) {
            if (node.nodeType === Node.TEXT_NODE) {
                lineText += cleanInline(node.nodeValue || '');
                continue;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            const el = node as HTMLElement;
            if (el.classList.contains('fill-v2-text')) {
                lineText += cleanInline(el.textContent || '');
                continue;
            }
            if (el.classList.contains('fill-v2-slot-wrap')) {
                const button = el.querySelector<HTMLButtonElement>('.fill-v2-select-btn');
                if (button) {
                    mode = 'select';
                    const valueEl = button.querySelector<HTMLElement>('.fill-v2-slot-val');
                    let value = cleanLabel(valueEl?.textContent || '');
                    if (/^Оберіть…?$/.test(value)) value = '';
                    slots.push({ index: slots.length, selectButton: button, value });
                }
                lineText += `[_____${slots.length}]`;
                continue;
            }
            if (el.classList.contains('fill-v2-input-wrap')) {
                const input = el.querySelector<HTMLInputElement>('input.fill-v2-input');
                if (input) {
                    if (mode === 'none') mode = 'input';
                    slots.push({ index: slots.length, input, value: input.value || '' });
                }
                lineText += `[_____${slots.length}]`;
                continue;
            }
            lineText += cleanInline(el.textContent || '');
        }
        return cleanText(lineText);
    }).filter(Boolean);

    return { mode, slots, text: cleanText(lines.join('\n')) };
}

function readImages(container: HTMLElement): string[] {
    const urls: string[] = [];
    const seen = new Set<string>();
    container.querySelectorAll<HTMLImageElement>('img.test-qimage, .qstage-image-wrap img').forEach(img => {
        const src = (img.getAttribute('src') || img.src || '').trim();
        if (!src || /^data:/i.test(src)) return;
        const absolute = absoluteUrl(src);
        if (seen.has(absolute)) return;
        seen.add(absolute);
        urls.push(absolute);
    });
    return urls;
}

export function readQuestion(): FluxtestQuestionState | null {
    const root = document.querySelector<HTMLElement>('.test-stage-card .qstage-root')
        || document.querySelector<HTMLElement>('.qstage-root');
    if (!root) return null;
    const container = root.closest<HTMLElement>('.test-stage-card') || root;
    if (!container) return null;

    const typeLabel = cleanLabel(container.querySelector<HTMLElement>('.test-stage-type-label')?.textContent || '');
    const instruction = cleanText(
        container.querySelector<HTMLElement>('.q-instruction-body')?.innerText
        || container.querySelector<HTMLElement>('.q-instruction-body')?.textContent
        || ''
    );
    const promptEl = root.querySelector<HTMLElement>('.test-prompt-title');
    let text = promptEl ? textWithBlanks(promptEl) : '';

    const fillPassage = root.querySelector<HTMLElement>('.fill-v2-passage');
    const matchWrap = root.querySelector<HTMLElement>('.match-v2-wrap');
    const orderStage = root.querySelector<HTMLElement>('.test-order-stage');
    const tfGrid = root.querySelector<HTMLElement>('.test-tf-grid');
    const optionsList = root.querySelector<HTMLElement>('.test-options-list');
    const textarea = root.querySelector<HTMLTextAreaElement>('textarea.test-open-textarea');
    const shortInput = root.querySelector<HTMLInputElement>('input.test-short-input');

    let kind: FluxtestQuestionKind | null = null;
    if (fillPassage) kind = 'fill';
    else if (matchWrap) kind = 'match';
    else if (orderStage) kind = 'order';
    else if (tfGrid) kind = 'tf';
    else if (optionsList) {
        kind = optionsList.querySelector('.test-opt-marker.is-checkbox') ? 'multi' : 'single';
    } else if (textarea) kind = 'open';
    else if (shortInput) kind = /відповідн/i.test(typeLabel) ? 'match' : 'short';
    if (!kind) return null;

    const options = kind === 'single' || kind === 'multi' || kind === 'tf' ? readOptions(root) : [];
    let match: FluxtestMatchState | null = null;
    let fill: FillExtraction = { mode: 'none', slots: [], text: '' };
    let textInput: HTMLInputElement | HTMLTextAreaElement | null = null;
    let textInputKind: FluxtestTextInputKind | null = null;
    let orderItems: FluxtestOrderItem[] = [];

    if (kind === 'match') {
        match = readMatch(root);
        if (!match || !match.lefts.length || !match.rights.length) {
            textInput = shortInput;
            textInputKind = textInput ? 'match_fallback' : null;
        }
    } else if (kind === 'order') {
        orderItems = readOrder(root);
    } else if (kind === 'fill') {
        fill = readFill(root);
        if (fill.text) text = fill.text;
        if (!fill.slots.length && shortInput) {
            // Fill question rendered as a single inline/short input.
            kind = 'short';
            textInput = shortInput;
            textInputKind = 'short';
        }
    } else if (kind === 'open') {
        textInput = textarea;
        textInputKind = textarea ? 'open' : null;
    } else if (kind === 'short') {
        textInput = shortInput;
        textInputKind = shortInput ? 'short' : null;
    }

    const promptForFallback = text || cleanText(container.querySelector<HTMLElement>('.test-prompt-box')?.innerText || '');
    if (!promptForFallback) return null;
    if (!text) text = promptForFallback;

    const imageUrls = readImages(container);
    const qBadge = cleanLabel(container.querySelector<HTMLElement>('.test-q-badge')?.textContent || '');
    const key = JSON.stringify([
        kind,
        qBadge,
        typeLabel,
        text,
        instruction,
        options.map(option => option.text),
        match ? { lefts: match.lefts.map(i => i.text), rights: match.rights.map(i => [i.letter, i.text]) } : null,
        orderItems.map(item => item.text).slice().sort(),
        fill.slots.map(slot => slot.selectButton ? 'select' : 'input'),
        imageUrls
    ]);

    return {
        kind,
        text,
        instruction,
        typeLabel,
        options,
        imageUrls,
        match,
        orderItems,
        fillSlots: fill.slots,
        fillMode: fill.mode,
        textInput,
        textInputKind,
        container,
        key
    };
}

export async function loadImages(urls: string[]): Promise<string[]> {
    const images = await Promise.all(urls.map(async url => {
        try {
            return await window.xdAnswers.imageToBase64(url);
        } catch (e) {
            return null;
        }
    }));
    return images.filter((image): image is string => !!image);
}
