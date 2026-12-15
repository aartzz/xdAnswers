// src/providers/optima/dom/question.ts
// Optima Osvita (Moodle-based) question extraction. Handles both quiz pages
// with .que blocks and single-question forms (form.mform + .answeroption).
import { getText } from './text';

export type OptimaQuestionKind = 'choice' | 'multi' | 'text' | 'matching';

export interface OptimaOption {
    index: number;
    text: string;
    imageUrl: string;
    imageIndex: number;
    element: HTMLElement;
    input: HTMLInputElement | null;
}

export interface OptimaTextView {
    label: string;
    element: HTMLInputElement | HTMLTextAreaElement | HTMLElement;
}

export interface OptimaMatchRow {
    index: number;
    left: string;
    select: HTMLSelectElement;
    options: Array<{ text: string; value: string }>;
}

export interface OptimaQuestionState {
    mode: 'form' | 'quiz';
    kind: OptimaQuestionKind;
    key: string;
    text: string;
    options: OptimaOption[];
    fields: OptimaTextView[];
    matchRows: OptimaMatchRow[];
    imageUrls: string[];
    container: HTMLElement;
    saveButton: HTMLElement | null;
}

function isVisible(el: Element | null): boolean {
    if (!el) return false;
    const style = window.getComputedStyle(el as HTMLElement);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return (el as HTMLElement).offsetParent !== null || el.getClientRects().length > 0;
}

function imageUrl(img: HTMLImageElement): string {
    return img.currentSrc || img.src || img.getAttribute('data-src') || '';
}

function shouldUseImage(img: HTMLImageElement): boolean {
    if (!isVisible(img)) return false;
    const width = img.naturalWidth || img.width || 0;
    if (width && width < 48) return false;
    const url = imageUrl(img);
    return !!url && !url.startsWith('data:');
}

function collectImages(root: Element | null): string[] {
    if (!root) return [];
    const urls: string[] = [];
    root.querySelectorAll<HTMLImageElement>('img').forEach(img => {
        if (shouldUseImage(img)) urls.push(imageUrl(img));
    });
    return [...new Set(urls)];
}

function collectOptionImages(option: HTMLElement | null): string[] {
    if (!option) return [];
    return collectImages(option);
}

function collectOptions(container: HTMLElement, mode: 'form' | 'quiz'): OptimaOption[] {
    const selector = mode === 'form'
        ? '.answeroption'
        : '.answer .r0, .answer .r1, .ablock .r0, .ablock .r1, [data-region="answer"] .r0, [data-region="answer"] .r1';
    const rows = Array.from(container.querySelectorAll<HTMLElement>(selector));
    const out: OptimaOption[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
        if (!isVisible(row)) continue;
        const input = row.querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]');
        if (input && input.disabled) continue;
        const label = row.querySelector<HTMLElement>('[data-region="answer-label"], .form-check-label, label')
            || row;
        const img = row.querySelector<HTMLImageElement>('img');
        const imgUrl = img && shouldUseImage(img) ? imageUrl(img) : '';
        let text = getText(label);
        if (!text && imgUrl) {
            const index = out.length + 1;
            text = `[зображення ${index}]`;
        }
        if (!text) continue;
        const dedupe = text + '|' + imgUrl;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        out.push({
            index: out.length + 1,
            text,
            imageUrl: imgUrl,
            imageIndex: 0,
            element: row,
            input: input || null
        });
    }

    // Some Moodle themes render clickable option labels without .r0/.r1 rows.
    if (out.length === 0) {
        const inputs = Array.from(container.querySelectorAll<HTMLInputElement>(
            '.answer input[type="radio"], .answer input[type="checkbox"], ' +
            '.answeroption input[type="radio"], .answeroption input[type="checkbox"]'
        ));
        for (const input of inputs) {
            if (input.disabled || !isVisible(input)) continue;
            const label = input.closest('label')
                || (input.id ? container.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(input.id)}"]`) : null)
                || input.closest<HTMLElement>('.answeroption, .r0, .r1, .answer > div')
                || input.parentElement;
            if (!label) continue;
            const img = label.querySelector<HTMLImageElement>('img');
            const imgUrl = img && shouldUseImage(img) ? imageUrl(img) : '';
            const text = getText(label) || img?.getAttribute('alt') || (imgUrl ? `[зображення ${out.length + 1}]` : '');
            if (!text) continue;
            const dedupe = text + '|' + imgUrl;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            out.push({
                index: out.length + 1,
                text,
                imageUrl: imgUrl,
                imageIndex: 0,
                element: label as HTMLElement,
                input
            });
        }
    }

    return out;
}

function collectQuizFields(container: HTMLElement): OptimaTextView[] {
    const fields: OptimaTextView[] = [];
    container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        '.answer input[type="text"], .answer input[type="number"], .answer textarea'
    ).forEach(el => {
        if (!isVisible(el) || (el as HTMLInputElement).disabled) return;
        fields.push({
            label: el.getAttribute('aria-label') || el.getAttribute('placeholder') || `Поле ${fields.length + 1}`,
            element: el
        });
    });
    if (fields.length === 0) {
        container.querySelectorAll<HTMLElement>('.answer [contenteditable="true"]').forEach(el => {
            if (!isVisible(el)) return;
            fields.push({
                label: el.getAttribute('aria-label') || `Поле ${fields.length + 1}`,
                element: el
            });
        });
    }
    return fields;
}

function collectFormFields(container: HTMLElement): OptimaTextView[] {
    const fields: OptimaTextView[] = [];
    const seen = new Set<Element>();
    container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        'input[name="answer"], .answeroption input[type="text"], .answeroption textarea, textarea'
    ).forEach(el => {
        if (seen.has(el) || !isVisible(el) || el.disabled) return;
        seen.add(el);
        fields.push({
            label: el.getAttribute('aria-label') || el.getAttribute('placeholder') || `Поле ${fields.length + 1}`,
            element: el
        });
    });
    return fields;
}

function collectMatchRows(container: HTMLElement): OptimaMatchRow[] {
    const rows: OptimaMatchRow[] = [];
    container.querySelectorAll<HTMLTableRowElement>('table.answer tr').forEach(row => {
        if (!isVisible(row)) return;
        const select = row.querySelector<HTMLSelectElement>('select');
        if (!select || select.disabled) return;
        const textCell = row.querySelector<HTMLElement>('td.text')
            || Array.from(row.querySelectorAll<HTMLElement>('td')).find(td => !td.querySelector('select'));
        const left = getText(textCell || row);
        if (!left) return;
        const options: Array<{ text: string; value: string }> = [];
        Array.from(select.options).forEach(option => {
            const value = String(option.value || '');
            const text = getText(option);
            if (option.disabled || !value || value === '0' || !text) return;
            if (/^(вибрати|виберіть|оберіть|выберите|выбрать|choose|select|none|—|–|-)$/i.test(text)) return;
            options.push({ text, value });
        });
        if (options.length === 0) return;
        rows.push({ index: rows.length + 1, left, select, options });
    });
    return rows;
}

function readQuizQuestion(questionEl: HTMLElement): OptimaQuestionState | null {
    if (!isVisible(questionEl)) return null;
    const qtext = questionEl.querySelector<HTMLElement>('.qtext');
    if (!qtext) return null;
    const text = getText(qtext) || getText(questionEl.querySelector('.formulation, .questiontext, .content'));
    if (!text) return null;

    const options = collectOptions(questionEl, 'quiz');
    const fields = collectQuizFields(questionEl);
    const matchRows = collectMatchRows(questionEl);

    let kind: OptimaQuestionKind = 'choice';
    if (matchRows.length > 0) kind = 'matching';
    else if (options.some(option => option.input?.type === 'checkbox')) kind = 'multi';
    else if (options.length > 0) kind = 'choice';
    else if (fields.length > 0) kind = 'text';
    else return null;

    const imageUrls = collectImages(qtext);
    for (const option of options) {
        if (!option.imageUrl) continue;
        let index = imageUrls.indexOf(option.imageUrl);
        if (index < 0) {
            imageUrls.push(option.imageUrl);
            index = imageUrls.length - 1;
        }
        option.imageIndex = index + 1;
        if (option.text === `[зображення ${option.index}]`) {
            option.text += ` [зображення ${index + 1}]`;
        }
    }

    const key = JSON.stringify([
        'quiz',
        kind,
        text,
        imageUrls,
        options.map(option => [option.text, option.imageUrl]),
        matchRows.map(row => [row.left, row.options.map(option => option.text)]),
        fields.map(field => field.label)
    ]);

    return {
        mode: 'quiz',
        kind,
        key,
        text,
        options,
        fields,
        matchRows,
        imageUrls,
        container: questionEl,
        saveButton: questionEl.querySelector<HTMLElement>('input[name="submitbutton"], #id_submitbutton')
    };
}

function readSingleForm(form: HTMLElement): OptimaQuestionState | null {
    if (!isVisible(form)) return null;
    const textRoot = document.querySelector<HTMLElement>(
        '#id_pageheadercontainer .formatted-content, #id_pageheadercontainer .no-overflow'
    ) || form.querySelector<HTMLElement>('.formulation, .qtext, .questiontext, legend, .formatted-content');
    const wrap = document.querySelector<HTMLElement>('#id_pageheadercontainer') || textRoot || form;

    let text = getText(textRoot || wrap);
    if (!text) {
        const clone = form.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('.answeroption, input, textarea, button, select, .mform').forEach(el => el.remove());
        text = getText(clone);
    }
    if (!text) return null;

    const options = collectOptions(form, 'form');
    const fields = collectFormFields(form);

    let kind: OptimaQuestionKind = 'choice';
    if (options.some(option => option.input?.type === 'checkbox')) kind = 'multi';
    else if (options.length > 0) kind = 'choice';
    else if (fields.length > 0) kind = 'text';
    else return null;

    const imageUrls = collectImages(wrap);
    for (const option of options) {
        if (!option.imageUrl) continue;
        let index = imageUrls.indexOf(option.imageUrl);
        if (index < 0) {
            imageUrls.push(option.imageUrl);
            index = imageUrls.length - 1;
        }
        option.imageIndex = index + 1;
        if (option.text === `[зображення ${option.index}]`) {
            option.text += ` [зображення ${index + 1}]`;
        }
    }
    // Images inside option rows are already collected into imageUrls above;
    // collect them even when the question wrap is not around the form.
    collectOptionImages(form).forEach(url => {
        if (!imageUrls.includes(url)) imageUrls.push(url);
    });

    const key = JSON.stringify([
        'form',
        kind,
        text,
        imageUrls,
        options.map(option => [option.text, option.imageUrl]),
        fields.map(field => field.label)
    ]);

    return {
        mode: 'form',
        kind,
        key,
        text,
        options,
        fields,
        matchRows: [],
        imageUrls,
        container: form,
        saveButton: form.querySelector<HTMLElement>('input[name="submitbutton"], #id_submitbutton')
    };
}

export function readQuestions(): OptimaQuestionState[] {
    const blocks = Array.from(document.querySelectorAll<HTMLElement>('.que'))
        .filter(el => isVisible(el) && el.querySelector('.qtext'));
    if (blocks.length > 0) {
        return blocks.map(readQuizQuestion).filter((state): state is OptimaQuestionState => !!state);
    }
    const forms = Array.from(document.querySelectorAll<HTMLElement>('form.mform'));
    for (const form of forms) {
        if (!isVisible(form)) continue;
        if (!form.querySelector('.answeroption, input[name="answer"], textarea')) continue;
        const state = readSingleForm(form);
        if (state) return [state];
    }
    return [];
}

export function readQuestion(container?: Element | null): OptimaQuestionState | null {
    if (container) {
        const el = container as HTMLElement;
        if (el.classList.contains('que')) return readQuizQuestion(el);
        return readSingleForm(el);
    }
    const states = readQuestions();
    return states[0] || null;
}
