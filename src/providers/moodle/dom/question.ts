// src/providers/moodle/dom/question.ts
// Moodle question extraction: text, common question kinds, choices, inline
// fields, matching rows and images. Moodle themes vary a lot, so stable
// classes/data attributes are preferred over generated theme selectors.
import { getText } from './text';

export type MoodleQuestionKind = 'choice' | 'multi' | 'matching' | 'text' | 'essay' | 'cloze';

export interface MoodleOption {
    text: string;
    imageUrl: string;
    imageIndex: number;
    element: HTMLElement;
    input: HTMLInputElement | null;
}

export interface MoodleField {
    key: string;
    answerKey: string;
    label: string;
    kind: 'text' | 'select' | 'editor';
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;
    options: Array<{ text: string; value: string }>;
}

export interface MoodleMatchRow {
    left: string;
    select: HTMLSelectElement;
    options: Array<{ text: string; value: string }>;
}

export interface MoodleQuestionState {
    kind: MoodleQuestionKind;
    text: string;
    options: MoodleOption[];
    fields: MoodleField[];
    matchRows: MoodleMatchRow[];
    imageUrls: string[];
    container: HTMLElement;
}

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const style = window.getComputedStyle(el as HTMLElement);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function imageUrl(img: HTMLImageElement): string {
    return img.currentSrc || img.src || img.getAttribute('data-src') || '';
}

function collectImages(questionEl: HTMLElement): string[] {
    const urls: string[] = [];
    questionEl.querySelectorAll('img').forEach(img => {
        const url = imageUrl(img as HTMLImageElement);
        if (url && !url.startsWith('data:')) urls.push(url);
    });
    return [...new Set(urls)];
}

function optionElements(questionEl: HTMLElement): HTMLElement[] {
    const direct = Array.from(questionEl.querySelectorAll<HTMLElement>(
        '.answer .r0, .answer .r1, .answer > div, .ablock .r0, .ablock .r1, ' +
        '[data-region="answer"] .r0, [data-region="answer"] .r1'
    ));
    if (direct.length) return direct;
    return Array.from(questionEl.querySelectorAll<HTMLElement>('.answer label, .ablock label'));
}

function collectChoiceOptions(questionEl: HTMLElement): MoodleOption[] {
    const inputs = Array.from(questionEl.querySelectorAll<HTMLInputElement>(
        '.answer input[type="radio"], .answer input[type="checkbox"], ' +
        '.ablock input[type="radio"], .ablock input[type="checkbox"], ' +
        '[data-region="answer"] input[type="radio"], [data-region="answer"] input[type="checkbox"]'
    ));
    const out: MoodleOption[] = [];
    const seenInputs = new Set<HTMLInputElement>();

    for (const input of inputs) {
        if (seenInputs.has(input) || input.disabled) continue;
        seenInputs.add(input);
        const label = input.closest('label')
            || (input.id ? questionEl.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(input.id)}"]`) : null)
            || input.closest<HTMLElement>('.r0, .r1, .answer > div, .ablock > div')
            || input.parentElement;
        if (!label) continue;
        const img = label.querySelector<HTMLImageElement>('img');
        const text = getText(label) || input.getAttribute('aria-label') || img?.getAttribute('alt') || input.value || `Варіант ${out.length + 1}`;
        out.push({
            text,
            imageUrl: img ? imageUrl(img) : '',
            imageIndex: 0,
            element: label as HTMLElement,
            input
        });
    }

    // Some themes render clickable option rows without a real input.
    if (out.length === 0) {
        for (const element of optionElements(questionEl)) {
            const text = getText(element);
            const img = element.querySelector<HTMLImageElement>('img');
            if (text || img) {
                out.push({
                    text: text || img?.getAttribute('alt') || `Варіант ${out.length + 1}`,
                    imageUrl: img ? imageUrl(img) : '',
                    imageIndex: 0,
                    element,
                    input: null
                });
            }
        }
    }
    return out;
}

function collectMatchRows(questionEl: HTMLElement): MoodleMatchRow[] {
    const rows: MoodleMatchRow[] = [];
    questionEl.querySelectorAll('.matchtable tr').forEach(row => {
        const cells = row.querySelectorAll('td');
        const select = row.querySelector('select') as HTMLSelectElement | null;
        if (!select || cells.length < 2) return;
        const options = Array.from(select.options)
            .filter(option => option.value !== '')
            .map(option => ({ text: getText(option), value: option.value }));
        rows.push({
            left: getText(cells[0]),
            select,
            options
        });
    });
    return rows;
}

function fieldKey(element: Element, index: number): string {
    return element.getAttribute('name') || element.id || `field-${index + 1}`;
}

function fieldLabel(questionEl: HTMLElement, element: Element): string {
    if (element.id) {
        const label = questionEl.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(element.id)}"]`);
        if (label) return getText(label);
    }
    return element.getAttribute('aria-label')
        || element.getAttribute('placeholder')
        || element.closest('.subquestion, .answer, .formulation')?.querySelector('.qtext, label')?.textContent
        || '';
}

function collectFields(questionEl: HTMLElement, qtextEl: HTMLElement): MoodleField[] {
    const fields: MoodleField[] = [];
    const seen = new Set<Element>();
    const addField = (
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement,
        kind: MoodleField['kind']
    ): void => {
        if (seen.has(element)) return;
        seen.add(element);
        const rawName = fieldKey(element, fields.length);
        const label = fieldLabel(questionEl, element).replace(/\s+/g, ' ').trim() || `Поле ${fields.length + 1}`;
        const options = element instanceof HTMLSelectElement
            ? Array.from(element.options)
                .filter(option => option.value !== '')
                .map(option => ({ text: getText(option), value: option.value }))
            : [];
        fields.push({
            key: rawName,
            answerKey: `A${fields.length}`,
            label,
            kind,
            element,
            options
        });
    };

    qtextEl.querySelectorAll<HTMLInputElement>('input[type="text"], input[type="number"]').forEach(input => {
        if (!seen.has(input) && !input.disabled) addField(input, 'text');
    });
    qtextEl.querySelectorAll<HTMLSelectElement>('select').forEach(select => {
        if (!seen.has(select) && !select.disabled) addField(select, 'select');
    });
    questionEl.querySelectorAll<HTMLTextAreaElement>('.answer textarea').forEach(textarea => {
        if (!seen.has(textarea) && !textarea.disabled) addField(textarea, 'editor');
    });
    questionEl.querySelectorAll<HTMLElement>('.answer input[type="text"], .answer input[type="number"]').forEach(input => {
        if (!seen.has(input) && !(input as HTMLInputElement).disabled) addField(input as HTMLInputElement, 'text');
    });
    questionEl.querySelectorAll<HTMLElement>('.answer [contenteditable="true"]').forEach(editor => {
        if (!seen.has(editor) && isVisible(editor)) addField(editor, 'editor');
    });
    return fields;
}

export function readQuestion(): MoodleQuestionState | null {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('.que'));
    const questionEl = candidates.find(isVisible) || candidates[0];
    if (!questionEl) return null;
    const qtextEl = questionEl.querySelector<HTMLElement>('.qtext');
    if (!qtextEl) return null;

    const text = getText(qtextEl)
        || getText(questionEl.querySelector('.formulation, .questiontext, .content'));
    if (!text) return null;

    const choiceOptions = collectChoiceOptions(questionEl);
    const matchRows = collectMatchRows(questionEl);
    const fields = collectFields(questionEl, qtextEl);
    const cls = questionEl.className || '';
    const inlineFields = Array.from(qtextEl.querySelectorAll('input[type="text"], input[type="number"], select'))
        .filter(el => !(el as HTMLInputElement).disabled);

    const clozeClass = /(^|\s)(multianswer|cloze|gapselect)(\s|$)/.test(cls);
    const hasSelectField = fields.some(field => field.kind === 'select');
    let kind: MoodleQuestionKind = 'text';
    if (matchRows.length > 0 || /(^|\s)match(\s|$)/.test(cls)) {
        kind = 'matching';
    } else if (clozeClass || inlineFields.length > 0 || (hasSelectField && fields.length > 1)) {
        kind = 'cloze';
    } else if (questionEl.querySelector('.answer textarea, .answer [contenteditable="true"]')) {
        kind = 'essay';
    } else if (choiceOptions.length > 0) {
        kind = choiceOptions.some(option => option.input?.type === 'checkbox') ? 'multi' : 'choice';
    } else if (fields.length > 0) {
        kind = 'text';
    }

    const imageUrls = collectImages(qtextEl);
    for (const option of choiceOptions) {
        if (!option.imageUrl) continue;
        let index = imageUrls.indexOf(option.imageUrl);
        if (index < 0) {
            imageUrls.push(option.imageUrl);
            index = imageUrls.length - 1;
        }
        option.imageIndex = index + 1;
    }

    return {
        kind,
        text,
        options: choiceOptions,
        fields,
        matchRows,
        imageUrls,
        container: questionEl
    };
}
