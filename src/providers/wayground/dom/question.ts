// src/providers/wayground/dom/question.ts
// Wayground question and options extraction: multiple choice, true/false,
// multiquiz and fill-in-the-blank. Option elements are kept so the applier can
// click the correct answer buttons instead of relying on generic selectors.
export interface WaygroundOption {
    text: string;
    element: HTMLElement;
    input: HTMLInputElement | null;
}

export interface WaygroundQuestionState {
    text: string;
    options: string[];
    optionElements: WaygroundOption[];
    imageUrls: string[];
    questionType: 'choice' | 'text';
    isMulti: boolean;
    inputElement: HTMLInputElement | null;
    container: HTMLElement | null;
}

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

export function readQuestion(): WaygroundQuestionState | null {
    // 1. Locate question text. Wayground uses several renderers; these are the
    // stable class names used by the current player.
    const questionEl = document.querySelector<HTMLElement>(
        '.question-text-color, #questionText .resizeable-text, .resizeable-text .text-ds-light-500, ' +
        '.drag-drop-text, .content-slot .question-text-color, .task-text, .question-content, ' +
        '[data-testid="question-text"], h1, h2'
    );
    if (!questionEl) return null;

    const text = (questionEl.innerText || questionEl.textContent || '').trim();
    if (!text) return null;

    // 2. Locate the current question container before looking for options.
    const container = questionEl.closest<HTMLElement>(
        '.question-container, [data-testid="question-container"], [class*="question-card"], ' +
        '[class*="task-container"], [class*="quiz"], [class*="question"]'
    ) || questionEl.parentElement;

    // 3. Locate option buttons. `.option` is the stable Wayground class; the
    // generic selectors are only a fallback for older renderers.
    const roots: ParentNode[] = container ? [container] : [document];
    let optionNodes: HTMLElement[] = [];
    for (const root of roots) {
        optionNodes = Array.from(root.querySelectorAll<HTMLElement>('.option')).filter(isVisible);
        if (optionNodes.length) break;
    }
    if (!optionNodes.length) {
        optionNodes = Array.from(document.querySelectorAll<HTMLElement>(
            'button[class*="option"], [class*="option-item"], [class*="choice"], ' +
            '.answer-option, [role="button"][class*="answer"]'
        )).filter(isVisible);
    }
    const seenOptions = new Set<HTMLElement>();
    const optionEls = optionNodes.filter(element => !seenOptions.has(element) && !!seenOptions.add(element));
    const optionElements: WaygroundOption[] = optionEls.map(element => {
        const textNode = element.querySelector<HTMLElement>(
            '.content-slot .text-ds-light-500, .bpl-content-container, .option-text, .text-ds-light-500'
        );
        return {
            text: ((textNode || element).innerText || (textNode || element).textContent || '').trim(),
            element,
            input: element.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')
        };
    }).filter(option => option.text);

    const options = optionElements.map(option => option.text);

    // 4. Locate fill-in-the-blank input.
    const inputEl = document.querySelector<HTMLInputElement>(
        '.fib-text-input, input[type="text"], [class*="blank"] input, [class*="fill"] input, .task-input'
    );

    // 5. Multiquiz is exposed by Wayground's is-msq marker or checkbox rows.
    const scope = container || document;
    const isMulti = optionElements.some(option => option.input?.type === 'checkbox')
        || !!scope.querySelector('.is-msq, .msq-text, [role="checkbox"], [aria-multiselectable="true"], [class*="multi-select"], [class*="multiselect"]');

    const imageUrls: string[] = [];
    if (container) {
        container.querySelectorAll('img').forEach(img => {
            if (img.src && !img.src.startsWith('data:image/gif') && !imageUrls.includes(img.src)) {
                imageUrls.push(img.src);
            }
        });
    }

    return {
        text,
        options,
        optionElements,
        imageUrls,
        questionType: options.length > 0 ? 'choice' : 'text',
        isMulti,
        inputElement: inputEl || null,
        container: container || questionEl.parentElement
    };
}
