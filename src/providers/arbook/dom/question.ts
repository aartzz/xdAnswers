// src/providers/arbook/dom/question.ts
// Arbook pupil player extraction. Arbook renders the active task inside a
// whiteboard stage: a CKEditor content block, radio/checkbox option cards,
// sortable matching cards or a rich-text answer field.
export type ArbookQuestionKind = 'quiz' | 'multiquiz' | 'match' | 'open';

export interface ArbookOption {
    index: number;
    text: string;
    imageUrl: string;
    imageIndex: number;
    element: HTMLElement;
    input: HTMLInputElement | null;
}

export interface ArbookMatchItem {
    index: number;
    text: string;
    sortable: HTMLElement;
    card: HTMLElement;
}

export interface ArbookQuestionState {
    kind: ArbookQuestionKind;
    text: string;
    options: ArbookOption[];
    matchLeft: ArbookMatchItem[];
    matchRight: ArbookMatchItem[];
    openEditor: HTMLElement | null;
    imageUrls: string[];
    container: HTMLElement;
}

export function cleanText(value: unknown): string {
    return String(value || '').replace(/[\u00A0\u200B\u200C\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const style = window.getComputedStyle(el as HTMLElement);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function visibleFirst(selector: string, root: ParentNode = document): Element | null {
    return Array.from(root.querySelectorAll(selector)).find(isVisible) || null;
}

function visibleAll(selector: string, root: ParentNode = document): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(isVisible);
}

function imageUrl(img: HTMLImageElement): string {
    return img.currentSrc || img.src || img.getAttribute('data-src') || '';
}

function collectImages(root: Element): string[] {
    const urls: string[] = [];
    root.querySelectorAll('img').forEach(img => {
        const url = imageUrl(img as HTMLImageElement);
        if (url && !url.startsWith('data:')) urls.push(url);
    });
    return [...new Set(urls)];
}

function optionContainer(input: HTMLInputElement): HTMLElement | null {
    return input.closest<HTMLElement>('label, .sc-ojnmC, .sc-nBSJG, .flex.items-center')
        || input.parentElement?.parentElement
        || input.parentElement;
}

function optionText(element: Element): string {
    const contents = Array.from(element.querySelectorAll('.ck-content'));
    const last = contents[contents.length - 1] || element;
    return cleanText((last as HTMLElement).innerText || last.textContent);
}

function collectOptions(stage: HTMLElement): ArbookOption[] {
    const containers = Array.from(stage.querySelectorAll<HTMLElement>('.sc-ojnmC, .sc-nBSJG'));
    if (!containers.length) {
        stage.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]').forEach(input => {
            const container = optionContainer(input);
            if (container && !containers.includes(container)) containers.push(container);
        });
    }

    const options: ArbookOption[] = [];
    const seen = new Set<HTMLElement>();
    for (const container of containers) {
        if (seen.has(container) || !isVisible(container)) continue;
        seen.add(container);
        const input = container.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]');
        const img = container.querySelector<HTMLImageElement>('img:not(button img)');
        const text = optionText(container) || img?.getAttribute('alt') || '';
        if (!text && !img) continue;
        options.push({
            index: options.length + 1,
            text,
            imageUrl: img ? imageUrl(img) : '',
            imageIndex: 0,
            element: container,
            input
        });
    }
    return options;
}

function matchItems(stage: HTMLElement, side: 'left' | 'right'): ArbookMatchItem[] {
    const selector = side === 'left'
        ? '#question'
        : '[aria-roledescription="sortable"]';
    const elements = visibleAll(selector, stage);
    return elements.map((element, index) => {
        if (side === 'right') {
            const card = element.querySelector<HTMLElement>('.sc-fwqCGX') || element.firstElementChild as HTMLElement || element;
            const text = cleanText(
                card.querySelector('#answer .ck-content, #answer, .ck-content')?.textContent
                || card.textContent
            );
            return { index: index + 1, text, sortable: element, card };
        }
        const text = cleanText(
            element.querySelector('.ck-content')?.textContent
            || element.textContent
        );
        return { index: index + 1, text, sortable: element, card: element };
    }).filter(item => item.text);
}

export function readQuestion(): ArbookQuestionState | null {
    const stage = visibleFirst('[data-whiteboard-content="tagged-element"]') as HTMLElement | null;
    if (!stage) return null;

    const questionNode = stage.querySelector<HTMLElement>(':scope > .ck-content')
        || Array.from(stage.querySelectorAll<HTMLElement>('.ck-content'))
            .find(el => !el.closest('.sc-ojnmC, .sc-nBSJG, #question, #answer, .sc-fwqCGX, .sc-iiCUAV, .richTextField'))
        || stage.querySelector<HTMLElement>('.ck-content');
    const text = cleanText(questionNode?.innerText || questionNode?.textContent);
    const openEditor = visibleFirst('.richTextField [contenteditable="true"], .richTextField [contenteditable]', stage) as HTMLElement | null;
    const matchLeft = matchItems(stage, 'left');
    const matchRight = matchItems(stage, 'right');
    const options = collectOptions(stage);

    if (!text && !openEditor) return null;

    // Question images come first, then option images in A/B/C order. The
    // shared image prompt uses this exact order when it describes options.
    const imageUrls = questionNode ? collectImages(questionNode) : [];
    for (const option of options) {
        if (!option.imageUrl) continue;
        let index = imageUrls.indexOf(option.imageUrl);
        if (index < 0) {
            imageUrls.push(option.imageUrl);
            index = imageUrls.length - 1;
        }
        option.imageIndex = index + 1;
    }

    let kind: ArbookQuestionKind = 'quiz';
    if (openEditor) {
        kind = 'open';
    } else if (matchRight.length > 0) {
        kind = 'match';
    } else if (options.some(option => option.input?.type === 'checkbox')) {
        kind = 'multiquiz';
    }

    return {
        kind,
        text,
        options,
        matchLeft,
        matchRight,
        openEditor,
        imageUrls,
        container: stage
    };
}
