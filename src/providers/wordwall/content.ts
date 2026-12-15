// src/providers/wordwall/content.ts
// Wordwall content model fetch and normalization. Supports the content shapes
// used by current Wordwall templates (pairs, questions, sentences, groups,
// words/anagrams, cards and generic items) and resolves CDN image fallbacks.
export interface WordwallItem {
    primary: string;
    secondary: string;
    primaryImage: string | null;
    secondaryImage: string | null;
    primaryImages?: string[][];
    secondaryImages?: string[][];
}

export interface WordwallContent {
    kind: 'pairs' | 'sentences' | 'questions' | 'groups' | 'words' | 'cards' | 'items' | 'unknown';
    items: WordwallItem[];
    instruction: string | null;
    raw: unknown;
    title?: string;
    html?: string;
    lines?: string[];
    short?: string;
    count?: number;
    guid?: string | null;
}

export interface WordwallContentApi {
    fetchContent(baseUrl: string): Promise<WordwallContent | null>;
    parseContent(data: unknown, options?: { userCdn?: string; guid?: string | null }): WordwallContent | null;
    normalizeModel(data: unknown): unknown | null;
    bindImageFallbacks(root: ParentNode): void;
}

(function() {
    'use strict';
    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);
    const modules = (window.xdAnswers._internal.providerModules = window.xdAnswers._internal.providerModules || {});

    const DEFAULT_IMAGE_CDN = 'https://user.cdn.wordwall.net/content-images/';

    function clean(text: unknown): string {
        if (typeof text === 'number') return String(text);
        if (typeof text !== 'string') return '';
        if (!text) return '';
        // Wordwall uses <n> markers for line breaks and light HTML in texts.
        try {
            const el = document.createElement('div');
            el.innerHTML = text.replace(/<n>/gi, '<br>').replace(/<\/n>/gi, '');
            return (el.textContent || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
        } catch (e) {
            return text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
        }
    }

    function escapeHtml(value: unknown): string {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function imageBase(userCdn?: string): string {
        if (!userCdn) return DEFAULT_IMAGE_CDN;
        let cdn = userCdn.trim();
        if (cdn.startsWith('//')) cdn = 'https:' + cdn;
        cdn = cdn.replace(/\/+$/, '');
        if (/\/content-images$/i.test(cdn)) return cdn + '/';
        return cdn + '/content-images/';
    }

    function imageCandidates(value: unknown, base: string): string[][] {
        const out: string[][] = [];
        const seen = new Set<string>();
        const pushString = (raw: string): void => {
            let text = raw.trim();
            if (!text) return;
            if (/^data:image\//i.test(text) || /^https?:\/\//i.test(text)) {
                if (!seen.has(text)) { seen.add(text); out.push([text]); }
                return;
            }
            if (text.startsWith('//')) {
                const url = 'https:' + text;
                if (!seen.has(url)) { seen.add(url); out.push([url]); }
                return;
            }
            if (!/^user\//i.test(text) && !/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(text)
                && !/^[^\s"'<>]+\/[^\s"'<>]+-\d+$/i.test(text)
                && !/^[^\s"'<>]+\/[^\s"'<>]+$/i.test(text)) {
                return;
            }
            const cleaned = text.replace(/^\/+/, '').replace(/^content-images\//i, '');
            const stripped = cleaned.replace(/-\d+(?=\.[a-z0-9]+$|$)/i, '');
            const urls = [base + cleaned];
            if (stripped && stripped !== cleaned) urls.push(base + stripped);
            const key = urls.join('|');
            if (!seen.has(key)) { seen.add(key); out.push(urls); }
        };
        const walk = (val: unknown, depth: number): void => {
            if (val == null || depth > 4) return;
            if (typeof val === 'string') { pushString(val); return; }
            if (Array.isArray(val)) { val.forEach(item => walk(item, depth + 1)); return; }
            if (typeof val === 'object') {
                const obj = val as Record<string, unknown>;
                const imageVal = obj.image !== undefined ? obj.image
                    : obj.img !== undefined ? obj.img
                    : obj.picture !== undefined ? obj.picture
                    : obj.photo !== undefined ? obj.photo
                    : obj.images !== undefined ? obj.images
                    : null;
                if (imageVal !== null) walk(imageVal, depth + 1);
                for (const key of ['url', 'src', 'path']) {
                    if (obj[key] !== undefined) walk(obj[key], depth + 1);
                }
            }
        };
        walk(value, 0);
        return out;
    }

    interface ExtractedValue {
        text: string;
        images: string[][];
    }

    function extractValue(value: unknown, base: string, depth = 0): ExtractedValue {
        if (value == null || depth > 4) return { text: '', images: [] };
        if (typeof value === 'string' || typeof value === 'number') {
            const raw = String(value);
            const images: string[][] = [];
            try {
                const el = document.createElement('div');
                el.innerHTML = raw;
                el.querySelectorAll('img').forEach(img => {
                    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
                    if (src) images.push(...imageCandidates(src, base));
                });
            } catch (e) { /* ignore */ }
            return { text: clean(raw), images };
        }
        if (Array.isArray(value)) {
            const texts = value.map(item => extractValue(item, base, depth + 1));
            return {
                text: texts.map(item => item.text).filter(Boolean).join(', '),
                images: texts.flatMap(item => item.images)
            };
        }
        if (typeof value !== 'object') return { text: '', images: [] };
        const obj = value as Record<string, unknown>;
        let text = '';
        for (const key of ['markupText', 'sentence', 'text', 'word', 'name', 'title', 'label', 'value', 'header', 'question']) {
            const val = obj[key];
            if (val == null || val === '') continue;
            if (typeof val === 'object' || Array.isArray(val)) {
                const nested = extractValue(val, base, depth + 1);
                if (!text && nested.text) text = nested.text;
            } else {
                const cleaned = clean(val);
                if (cleaned) { text = cleaned; break; }
            }
        }
        const images: string[][] = [];
        for (const key of ['image', 'img', 'picture', 'photo', 'images', 'primaryImage', 'secondaryImage']) {
            if (obj[key] !== undefined) images.push(...imageCandidates(obj[key], base));
        }
        if (!text) {
            // Nested question/header/secondary object may carry the text.
            for (const key of ['question', 'header', 'secondary', 'primary']) {
                if (obj[key] && typeof obj[key] === 'object') {
                    const nested = extractValue(obj[key], base, depth + 1);
                    if (nested.text) { text = nested.text; break; }
                    images.push(...nested.images);
                }
            }
        }
        return { text, images };
    }

    function renderImages(images: string[][], alt: string): string {
        return images.map(candidates => {
            if (!candidates.length) return '';
            const fallback = candidates.slice(1).join('|');
            return '<img src="' + escapeHtml(candidates[0]) + '" data-ww-img="' + escapeHtml(fallback)
                + '" alt="' + escapeHtml(alt || 'Зображення') + '" loading="lazy" '
                + 'style="max-width:140px;max-height:88px;display:block;object-fit:contain;border-radius:6px;'
                + 'border:1px solid rgba(128,128,128,0.25);background:rgba(128,128,128,0.1);margin:3px 0;">';
        }).join('');
    }

    function bindImageFallbacks(root: ParentNode): void {
        root.querySelectorAll('img[data-ww-img]').forEach(img => {
            const el = img as HTMLImageElement;
            if (el.dataset.wwBound) return;
            el.dataset.wwBound = '1';
            const fallbacks = (el.dataset.wwImg || '').split('|').filter(Boolean);
            let index = 0;
            const next = (): void => {
                if (index < fallbacks.length) {
                    el.src = fallbacks[index++];
                } else {
                    el.style.display = 'none';
                }
            };
            el.addEventListener('error', next);
            if (el.complete && el.naturalWidth === 0) next();
        });
    }

    function normalizeModel(data: unknown): any | null {
        if (!data || typeof data !== 'object') return null;
        const value = data as Record<string, any>;
        if (value.content && typeof value.content === 'object') return value;
        const listKeys = [
            'questions', 'groups', 'sentences', 'items', 'pairs', 'words', 'cards',
            'matching', 'associations', 'targets', 'elements', 'clues'
        ];
        for (const key of listKeys) {
            if (Array.isArray(value[key])) {
                return {
                    content: { [key]: value[key] },
                    templateId: value.templateId || 0,
                    type: value.type,
                    instruction: value.instruction,
                    title: value.title
                };
            }
        }
        for (const key of ['activity', 'model', 'data', 'payload', 'activityData', 'result']) {
            if (value[key]) {
                const nested = normalizeModel(value[key]);
                if (nested) return nested;
            }
        }
        return null;
    }

    function isFlagTrue(value: unknown): boolean {
        if (value === true || value === 1) return true;
        return typeof value === 'string' && /^(true|1|yes|так)$/i.test(value.trim());
    }

    function sectionHtml(wrapperStyle: string, inner: string): string {
        return '<div style="' + wrapperStyle + '">' + inner + '</div>';
    }

    const CARD_STYLE = 'margin-bottom:8px;padding:8px 10px;border:1px solid rgba(128,128,128,0.22);border-radius:8px;font-size:12px;line-height:1.4;';
    const ANSWER_STYLE = 'font-weight:600;color:#22c55e;background:rgba(34,197,94,0.1);padding:3px 8px;border-radius:6px;border:1px solid rgba(34,197,94,0.25);display:inline-block;';

    function parseContent(data: unknown, options?: { userCdn?: string; guid?: string | null }): WordwallContent | null {
        const model = normalizeModel(data);
        if (!model) return null;
        const content = model.content as Record<string, any>;
        if (!content || typeof content !== 'object') return null;
        const base = imageBase(options?.userCdn);
        const instruction = clean(model.instruction) || clean(content.instruction) || null;
        const guidRaw = model.activityGuid || model.guid || content.activityGuid || null;
        const guid = guidRaw ? String(guidRaw) : null;

        const result: WordwallContent = {
            kind: 'unknown',
            items: [],
            instruction,
            raw: model,
            guid
        };

        const headerHtml = (title: string): string => {
            const parts: string[] = [];
            parts.push('<div style="font-weight:700;font-size:13px;margin-bottom:8px;">' + escapeHtml(title) + '</div>');
            if (instruction) {
                parts.push('<div style="font-size:11px;opacity:0.75;margin-bottom:8px;">' + escapeHtml(instruction) + '</div>');
            }
            return parts.join('');
        };

        const buildSentences = (sentences: any[]): WordwallContent => {
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            sentences.forEach((item, index) => {
                const rawText = typeof item === 'object' ? (item.markupText || item.sentence || item.text || '') : item;
                const textEntry = extractValue(rawText, base);
                const text = textEntry.text || clean(rawText);
                const answers: ExtractedValue[] = [];
                const seenAnswers = new Set<string>();
                const addAnswer = (value: unknown): void => {
                    const entry = extractValue(value, base);
                    if (!entry.text && !entry.images.length) return;
                    const key = entry.text + '|' + entry.images.map(list => list[0]).join(',');
                    if (seenAnswers.has(key)) return;
                    seenAnswers.add(key);
                    answers.push(entry);
                };
                if (item && typeof item === 'object') {
                    if (Array.isArray(item.targetWords)) {
                        item.targetWords.forEach((word: unknown) => addAnswer(word));
                    }
                    if (Array.isArray(item.answers)) {
                        const flagged = item.answers.filter((answer: any) => answer && (isFlagTrue(answer.isCorrect) || isFlagTrue(answer.correct)));
                        const source = flagged.length ? flagged : (item.answers.length === 1 ? item.answers : []);
                        source.forEach((answer: unknown) => addAnswer(answer));
                    }
                    if (answers.length === 0 && (item.correctAnswer || item.answer)) {
                        addAnswer(item.correctAnswer || item.answer);
                    }
                    if (answers.length === 0 && typeof rawText === 'string') {
                        const bracketMatches = rawText.match(/\[([^\]]+)\]/g) || [];
                        bracketMatches.forEach(match => addAnswer(match.replace(/^\[|\]$/g, '')));
                    }
                } else if (item && typeof item === 'string') {
                    // Bracket markers in markupText: [answer]
                    const bracketMatches = item.match(/\[([^\]]+)\]/g) || [];
                    bracketMatches.forEach(match => addAnswer(match.replace(/^\[|\]$/g, '')));
                }
                const correctText = answers.map(entry => entry.text).filter(Boolean).join(', ');
                const imageHtml = renderImages(textEntry.images, text || 'Запитання');
                const answerImages = renderImages(answers.flatMap(entry => entry.images), correctText || 'Відповідь');
                const correctHtml = answers.length
                    ? '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">'
                        + answers.map((entry: ExtractedValue) => (entry.text
                            ? '<span style="' + ANSWER_STYLE + '">✓ ' + escapeHtml(entry.text) + '</span>'
                            : '')).join('') + '</div>'
                    : '';
                html += sectionHtml(CARD_STYLE,
                    '<div style="margin-bottom:4px;">' + (index + 1) + '. ' + escapeHtml(text || '') + '</div>'
                    + imageHtml + correctHtml + answerImages);
                const plainAnswers = answers.map(entry => entry.text || '[зображення]').filter(Boolean).join(', ');
                lines.push((index + 1) + '. ' + (text || '[зображення]') + (plainAnswers ? ' — ✓ ' + plainAnswers : ''));
                if (plainAnswers) shortParts.push(plainAnswers);
            });
            const title = 'Пропущені слова (' + sentences.length + ')';
            return {
                kind: 'sentences',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: sentences.length
            };
        };

        const buildQuestions = (questions: any[]): WordwallContent => {
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            questions.forEach((item, index) => {
                const questionEntry = extractValue(item && typeof item === 'object'
                    ? (item.question || item.title || item.prompt || item)
                    : item, base);
                const questionText = questionEntry.text || ('Питання ' + (index + 1));
                const questionImages = [
                    ...questionEntry.images,
                    ...imageCandidates(item && item.questionImage, base),
                    ...imageCandidates(item && item.image, base)
                ];
                const answers: ExtractedValue[] = [];
                if (item && typeof item === 'object') {
                    const rawAnswers = Array.isArray(item.answers) ? item.answers : [];
                    const flagged = rawAnswers.filter((answer: any) => answer && (isFlagTrue(answer.isCorrect) || isFlagTrue(answer.correct)));
                    if (flagged.length) {
                        flagged.forEach((answer: unknown) => answers.push(extractValue(answer, base)));
                    } else if (rawAnswers.length === 1) {
                        answers.push(extractValue(rawAnswers[0], base));
                    } else if (item.correctAnswer || item.answer) {
                        answers.push(extractValue(item.correctAnswer || item.answer, base));
                    }
                    if (item.secondary) {
                        const secondary = extractValue(item.secondary, base);
                        if (secondary.images.length) answers.push(secondary);
                    }
                }
                const answerText = answers.map(entry => entry.text).filter(Boolean).join(', ');
                const answerImages = answers.flatMap(entry => entry.images);
                const imageHtml = renderImages(questionImages, questionText || 'Питання');
                const answerHtml = answers.map((entry: ExtractedValue) => entry.text
                    ? '<span style="' + ANSWER_STYLE + '">' + escapeHtml(entry.text) + '</span>'
                    : '').join(' ');
                html += sectionHtml(CARD_STYLE,
                    '<div style="margin-bottom:4px;">' + (index + 1) + '. ' + escapeHtml(questionText) + '</div>'
                    + imageHtml
                    + (answerHtml || renderImages(answerImages, answerText || 'Відповідь'))
                    + (answerHtml && answerImages.length ? renderImages(answerImages, answerText) : ''));
                lines.push((index + 1) + '. ' + questionText + (answerText ? ' — ✓ ' + answerText : ''));
                if (answerText) shortParts.push(answerText);
            });
            const title = 'Тест (' + questions.length + ' питань)';
            return {
                kind: 'questions',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: questions.length
            };
        };

        const buildGroups = (groups: any[]): WordwallContent => {
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            groups.forEach(group => {
                const headerEntry = extractValue(group && (group.header || group.name || group.title || ''), base);
                const header = headerEntry.text || 'Група';
                const rawItems = Array.isArray(group && group.items) ? group.items : [];
                const items = rawItems.map((item: unknown) => extractValue(item, base));
                const itemHtml = items.map((entry: ExtractedValue) => {
                    const image = renderImages(entry.images, entry.text || 'Елемент');
                    const text = entry.text || (entry.images.length ? '' : '[Елемент]');
                    return '<span style="display:inline-flex;align-items:center;gap:4px;background:rgba(128,128,128,0.12);'
                        + 'border:1px solid rgba(128,128,128,0.2);padding:3px 7px;border-radius:6px;font-size:11px;margin:2px;">'
                        + image + escapeHtml(text) + '</span>';
                }).join('');
                html += sectionHtml(CARD_STYLE,
                    '<div style="font-weight:600;margin-bottom:4px;">' + escapeHtml(header) + ' (' + rawItems.length + ')</div>'
                    + '<div style="display:flex;flex-wrap:wrap;gap:2px;">' + (itemHtml || '<span style="opacity:0.5;">Порожньо</span>') + '</div>');
                const itemText = items.map((entry: ExtractedValue) => entry.text || '[зображення]').filter(Boolean).join(', ');
                lines.push(header + ': ' + itemText);
                if (itemText) shortParts.push(header + ': ' + itemText);
            });
            const title = 'Сортування (' + groups.length + ' груп)';
            return {
                kind: 'groups',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: groups.length
            };
        };

        const buildPairs = (pairs: any[]): WordwallContent => {
            const items: WordwallItem[] = [];
            pairs.forEach(pair => {
                if (!pair) return;
                const leftRaw = pair.left !== undefined ? pair.left
                    : pair.prompt !== undefined ? pair.prompt
                    : pair.primary !== undefined ? pair.primary
                    : pair.question !== undefined ? pair.question
                    : pair.key !== undefined ? pair.key
                    : Array.isArray(pair) ? pair[0] : pair;
                const rightRaw = pair.right !== undefined ? pair.right
                    : pair.match !== undefined ? pair.match
                    : pair.secondary !== undefined ? pair.secondary
                    : pair.value !== undefined ? pair.value
                    : pair.answer !== undefined ? pair.answer
                    : Array.isArray(pair) ? pair[1] : '';
                const left = extractValue(leftRaw, base);
                const right = extractValue(rightRaw, base);
                const extraLeftImages = imageCandidates(pair.primaryImage, base);
                const extraRightImages = imageCandidates(pair.secondaryImage, base);
                if (extraLeftImages.length) left.images.push(...extraLeftImages);
                if (extraRightImages.length) right.images.push(...extraRightImages);
                if (!left.text && !right.text && !left.images.length && !right.images.length) return;
                items.push({
                    primary: left.text,
                    secondary: right.text,
                    primaryImage: left.images[0]?.[0] || null,
                    secondaryImage: right.images[0]?.[0] || null,
                    primaryImages: left.images,
                    secondaryImages: right.images
                });
            });
            if (!items.length) return { kind: 'unknown', items: [], instruction, raw: model, guid };
            const sorted = items.slice().sort((a, b) =>
                a.primary.localeCompare(b.primary, undefined, { numeric: true, sensitivity: 'base' })
                || a.secondary.localeCompare(b.secondary, undefined, { numeric: true, sensitivity: 'base' }));
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            sorted.forEach((item, index) => {
                const leftText = item.primary || (item.primaryImages?.length ? '' : '[Елемент]');
                const rightText = item.secondary || (item.secondaryImages?.length ? '' : '[Відповідність]');
                const leftHtml = renderImages(item.primaryImages || [], leftText || 'Елемент')
                    + (leftText ? '<span>' + escapeHtml(leftText) + '</span>' : '');
                const rightHtml = renderImages(item.secondaryImages || [], rightText || 'Відповідність')
                    + (rightText ? '<span style="' + ANSWER_STYLE + '">' + escapeHtml(rightText) + '</span>' : '');
                html += sectionHtml(CARD_STYLE,
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">'
                    + '<div style="display:flex;flex-direction:column;gap:2px;min-width:0;"><span style="opacity:0.6;">' + (index + 1) + '.</span>' + leftHtml + '</div>'
                    + '<span style="opacity:0.5;">→</span>'
                    + '<div style="display:flex;flex-direction:column;gap:2px;align-items:flex-end;min-width:0;">' + rightHtml + '</div>'
                    + '</div>');
                lines.push((index + 1) + '. **' + (leftText || '(картинка)') + '** — ' + (rightText || '(картинка)'));
                shortParts.push((leftText || '[зображення]') + ' — ' + (rightText || '[зображення]'));
            });
            const title = 'Відповідності (' + items.length + ')';
            return {
                kind: 'pairs',
                items,
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: items.length
            };
        };

        const buildWords = (words: any[]): WordwallContent => {
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            words.forEach((item, index) => {
                const wordEntry = typeof item === 'string'
                    ? extractValue(item, base)
                    : extractValue(item && (item.word || item.text || item.target || item.answer || item), base);
                const clueEntry = typeof item === 'object' && item
                    ? extractValue(item.clue || item.hint || item.definition || item.prompt || item.question || '', base)
                    : { text: '', images: [] };
                const word = wordEntry.text || (wordEntry.images.length ? '' : '[Слово]');
                html += sectionHtml(CARD_STYLE,
                    (clueEntry.text ? '<div style="opacity:0.75;margin-bottom:4px;">' + (index + 1) + '. ' + escapeHtml(clueEntry.text) + '</div>' : '<span style="opacity:0.5;margin-right:4px;">' + (index + 1) + '.</span>')
                    + renderImages([...clueEntry.images, ...wordEntry.images], word || 'Слово')
                    + (word ? '<span style="' + ANSWER_STYLE + 'letter-spacing:1px;">' + escapeHtml(word) + '</span>' : ''));
                lines.push((clueEntry.text ? clueEntry.text + ' — ' : '') + '**' + word + '**');
                if (word) shortParts.push(word);
            });
            const title = 'Слова (' + words.length + ')';
            return {
                kind: 'words',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: words.length
            };
        };

        const buildCards = (cards: any[]): WordwallContent => {
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            cards.forEach((item, index) => {
                const front = extractValue(item && (item.front || item.face || item.question || item.title || item.prompt || item.primary || item), base);
                const back = extractValue(item && (item.back || item.answer || item.description || item.definition || item.secondary || ''), base);
                const frontText = front.text || (front.images.length ? '' : '[Картка]');
                const backText = back.text || (back.images.length ? '' : 'Відповідь');
                html += sectionHtml(CARD_STYLE,
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">'
                    + '<div style="display:flex;flex-direction:column;gap:2px;min-width:0;"><span style="opacity:0.5;">' + (index + 1) + '.</span>'
                    + renderImages(front.images, frontText || 'Картка')
                    + (frontText ? '<span>' + escapeHtml(frontText) + '</span>' : '') + '</div>'
                    + '<span style="opacity:0.5;">→</span>'
                    + '<div style="display:flex;flex-direction:column;gap:2px;align-items:flex-end;min-width:0;">'
                    + renderImages(back.images, backText || 'Відповідь')
                    + (backText ? '<span style="' + ANSWER_STYLE + '">' + escapeHtml(backText) + '</span>' : '') + '</div>'
                    + '</div>');
                lines.push((index + 1) + '. **' + frontText + '** — ' + backText);
                if (backText) shortParts.push(frontText + ' — ' + backText);
            });
            const title = 'Картки (' + cards.length + ')';
            return {
                kind: 'cards',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: cards.length
            };
        };

        const buildItems = (items: any[]): WordwallContent => {
            if (items.length) {
                const first = items[0];
                if (first && typeof first === 'object') {
                    if (first.markupText !== undefined || first.sentence !== undefined) return buildSentences(items);
                    if (Array.isArray(first.answers)) return buildQuestions(items);
                    if (first.header !== undefined || (first.name !== undefined && Array.isArray(first.items))) return buildGroups(items);
                    if (first.match !== undefined || first.right !== undefined || first.primary !== undefined || first.secondary !== undefined) return buildPairs(items);
                }
            }
            const lines: string[] = [];
            const shortParts: string[] = [];
            let html = '';
            items.forEach((item, index) => {
                const entry = extractValue(item, base);
                const text = entry.text || (entry.images.length ? '' : JSON.stringify(item));
                html += sectionHtml(CARD_STYLE,
                    '<span style="opacity:0.5;margin-right:4px;">' + (index + 1) + '.</span>'
                    + renderImages(entry.images, text || 'Елемент')
                    + (text ? '<span>' + escapeHtml(text) + '</span>' : ''));
                lines.push((index + 1) + '. ' + (text || '[зображення]'));
                if (entry.text) shortParts.push(entry.text);
            });
            const title = 'Елементи (' + items.length + ')';
            return {
                kind: 'items',
                items: [],
                instruction,
                raw: model,
                guid,
                title,
                html: headerHtml(title) + html,
                lines,
                short: shortParts.join('; '),
                count: items.length
            };
        };

        if (Array.isArray(content.sentences) && content.sentences.length) return buildSentences(content.sentences);
        if (Array.isArray(content.questions) && content.questions.length) return buildQuestions(content.questions);
        if (Array.isArray(content.groups) && content.groups.length) return buildGroups(content.groups);
        const pairSource = content.pairs || content.matching || content.associations;
        if (Array.isArray(pairSource) && pairSource.length) return buildPairs(pairSource);
        const wordSource = content.words || content.anagrams || content.clues;
        if (Array.isArray(wordSource) && wordSource.length) return buildWords(wordSource);
        const cardSource = content.cards || content.flashcards;
        if (Array.isArray(cardSource) && cardSource.length) return buildCards(cardSource);
        const itemSource = content.items || content.elements || content.targets || content.list || content.tokens;
        if (Array.isArray(itemSource) && itemSource.length) return buildItems(itemSource);

        for (const key of Object.keys(content)) {
            if (Array.isArray(content[key]) && content[key].length > 0) {
                return buildItems(content[key]);
            }
        }

        result.html = '<div style="font-size:12px;opacity:0.75;">Дані Wordwall розпізнано, але формат відповідей нестандартний.</div>';
        return result;
    }

    async function fetchContent(baseUrl: string): Promise<WordwallContent | null> {
        try {
            // page-origin fetch would hit CORS on user.cdn.wordwall.net — go through background
            const resp = await window.xdAnswers.makeRequest({ url: baseUrl, method: 'GET', responseType: 'text' });
            const data: unknown = JSON.parse(resp.data);
            const userCdn = baseUrl.match(/^(https?:\/\/[^/]+)/)?.[1];
            const parsed = parseContent(data, { userCdn });
            if (parsed) return parsed;
            return { kind: 'unknown', items: [], instruction: null, raw: data };
        } catch {
            return null;
        }
    }

    modules.wordwall = modules.wordwall || {};
    modules.wordwall.content = {
        fetchContent,
        parseContent,
        normalizeModel,
        bindImageFallbacks
    } as WordwallContentApi;
})();
