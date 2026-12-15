// src/providers/justclass/dom/shared.ts
// JustClass shared DOM helpers: text normalization, widget discovery and question keys.

export const PANEL_SELECTOR = '.mat-select-panel';
export const PANEL_WAIT_MS = 1400;
export const OPTION_WAIT_MS = 1000;

const TRAINING_ROOT_SELECTOR = 'justkids-training-preview, .preview-content, justkids-lesson-training-page';
const WIDGET_SELECTOR = [
    'justkids-select',
    'justkids-select-dynamic',
    'justkids-input',
    'justkids-input-dynamic',
    'justkids-dnd-text-answer-drop',
    'justkids-dnd-text-answer-drop-dynamic',
    'justkids-image-set-dnd-answer-drop',
    'justkids-image-set-dnd-answer-drop-dynamic',
    'justkids-dnd-image-answer-drop',
    'justkids-dnd-image-answer-drop-dynamic'
].join(', ');

const DND_WIDGET_SELECTOR = [
    'justkids-dnd-text-answer-drop',
    'justkids-dnd-text-answer-drop-dynamic',
    'justkids-image-set-dnd-answer-drop',
    'justkids-image-set-dnd-answer-drop-dynamic',
    'justkids-dnd-image-answer-drop',
    'justkids-dnd-image-answer-drop-dynamic'
].join(', ');

export function norm(s: unknown): string {
    return String(s == null ? '' : s)
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function lower(s: unknown): string {
    return norm(s).toLocaleLowerCase('uk');
}

export function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function isVisible(el: Element | null): boolean {
    if (!el || !el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return el.getClientRects().length > 0;
}

export function getHash(): string | null {
    const m = location.pathname.match(/\/hw\/([^/?#]+)/);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}

export function getTrainingRoot(): Element | null {
    const roots = Array.from(document.querySelectorAll(TRAINING_ROOT_SELECTOR)).filter(isVisible);
    return roots.find(root => root.matches('justkids-training-preview, .preview-content')) || roots[0] || null;
}

export function getQuestionNumber(): number {
    const widgets = getWidgets();
    const scope = widgets.length
        ? (widgets[0].closest('.preview-block')
            || widgets[0].closest('justkids-training-preview')
            || widgets[0].closest('justkids-lesson-training-page'))
        : null;

    const candidates: Element[] = [];
    if (scope) candidates.push(scope);
    document.querySelectorAll('.preview-block, justkids-training-preview, justkids-homework-training, justkids-lesson-training-page').forEach(el => {
        if (isVisible(el)) candidates.push(el);
    });
    candidates.push(document.body);

    for (const root of candidates) {
        const text = norm((root as HTMLElement).innerText);
        const m = text.match(/(\d+)\s*із\s*(\d+)/i);
        if (m) return parseInt(m[1], 10) || 0;
    }
    return 0;
}

export function getWidgets(): Element[] {
    const root = getTrainingRoot();
    if (!root) return [];
    const widgets = Array.from(root.querySelectorAll(WIDGET_SELECTOR)).filter(isVisible);
    return outermostWidgets(widgets);
}

export function isDndWidget(widget: Element): boolean {
    return widget.matches(DND_WIDGET_SELECTOR);
}

export function getWidgetType(widget: Element): 'select' | 'dnd' | 'input' | 'unscramble' | 'choice' {
    if (widget.matches('justkids-select, justkids-select-dynamic') || widget.querySelector('mat-select')) return 'select';
    if (widget.matches('justkids-input, justkids-input-dynamic') || widget.querySelector('input, textarea')) return 'input';
    if (isDndWidget(widget)
        || widget.closest('justkids-text-dnd, justkids-image-set-dnd, justkids-dnd-image')) return 'dnd';
    if (widget.closest('justkids-image-set-input, justkids-image-set-select, justkids-image-set-dnd')) return 'unscramble';
    return 'choice';
}

export function getSelect(widget: Element | null): Element | null {
    if (!widget) return null;
    if (widget.matches('mat-select')) return widget;
    return widget.querySelector('mat-select');
}

export function getQuestionKey(widgets: Element[]): string {
    const tags = widgets.map(widget => widget.tagName.toLowerCase()).join(',');
    return (getHash() || '') + '|' + getQuestionNumber() + '|' + tags;
}

export function sameWidgets(a: Element[], b: Element[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

// Keep only the outermost matching widget when an old dynamic wrapper contains
// the newer non-dynamic component (or vice versa).
export function outermostWidgets(widgets: Element[]): Element[] {
    return widgets.filter(widget => !widgets.some(other => other !== widget && other.contains(widget)));
}

export function rowLabel(widget: Element): string {
    let node: Element | null = widget;
    for (let depth = 0; depth < 3 && node; depth++) {
        let prev = node.previousElementSibling;
        while (prev && !norm(prev.textContent)) prev = prev.previousElementSibling;
        if (prev && !prev.querySelector('justkids-select, justkids-select-dynamic, justkids-input, justkids-input-dynamic, justkids-dnd-text-answer-drop, justkids-dnd-text-answer-drop-dynamic, justkids-image-set-dnd-answer-drop, justkids-image-set-dnd-answer-drop-dynamic, justkids-dnd-image-answer-drop, justkids-dnd-image-answer-drop-dynamic, mat-select, .select-wrapper, .input__wrapper')) {
            const text = norm(prev.textContent);
            if (text && text.length <= 180) return text;
        }
        node = node.parentElement;
    }
    return '';
}
