// src/providers/moodle/main.ts
// Moodle provider entry: watches the active question and forwards it to the
// shared answer pipeline. Moodle renders one .que at a time; generated theme
// selectors are avoided in favour of Moodle's stable question classes.
import type { MoodleDomApi, MoodleQuestionState } from './dom';
import { applyMoodleAnswer } from './autoanswer';

(function() {
    'use strict';
    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    let lastQuestionKey = '';
    let imageEpoch = 0;

    const waitForUtils = setInterval(async () => {
        if (window.xdAnswers && window.xdAnswers.loadSettings) {
            clearInterval(waitForUtils);
            await window.xdAnswers.loadSettings();
            initMoodle();
        }
    }, 50);

    function initMoodle(): void {
        const modules = window.xdAnswers._internal.providerModules || (window.xdAnswers._internal.providerModules = {});
        const domApi = modules.moodle?.dom as MoodleDomApi | undefined;
        if (!domApi) {
            console.warn('[xdAnswers] Moodle: dom module missing');
            return;
        }
        const api: MoodleDomApi = domApi;

        window.xdAnswers.onRefresh = () => {
            lastQuestionKey = '';
            imageEpoch++;
            window.xdAnswers._customAutoAnswer = null;
            if (window.xdAnswers.settings.silentMode === 'oneclick') {
                window.xdAnswers.clearOneClickHandlers();
            }
            checkQuestion();
        };

        const observer = new MutationObserver(() => checkQuestion());
        observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
        setInterval(checkQuestion, 800);
        checkQuestion();

        function optionLetter(index: number): string {
            return String.fromCharCode(65 + index);
        }

        function buildOptionsText(state: MoodleQuestionState): string | undefined {
            if (state.kind === 'choice' || state.kind === 'multi') {
                return state.options
                    .map((option, index) => {
                        const marker = option.imageIndex ? ` [зображення ${option.imageIndex}]` : '';
                        return `${optionLetter(index)}: ${option.text}${marker}`;
                    })
                    .join('\n');
            }
            if (state.kind === 'matching') {
                const rows = state.matchRows
                    .map((row, index) => `${index + 1}. ${row.left}`)
                    .join('\n');
                const variants: string[] = [];
                for (const row of state.matchRows) {
                    for (const option of row.options) {
                        if (!variants.includes(option.text)) variants.push(option.text);
                    }
                }
                return `Рядки:\n${rows}\nВаріанти:\n${variants.map((text, index) => `${optionLetter(index)}: ${text}`).join('\n')}`;
            }
            if (state.kind === 'cloze') {
                return state.fields
                    .map(field => {
                        const options = field.options.length
                            ? ` [${field.options.map(option => option.text).join(' | ')}]`
                            : '';
                        return `${field.answerKey}: ${field.label}${options}`;
                    })
                    .join('\n');
            }
            return undefined;
        }

        function questionType(state: MoodleQuestionState): string | undefined {
            switch (state.kind) {
                case 'choice':
                case 'multi':
                    return 'quiz';
                case 'matching':
                    return 'match_pairs';
                case 'cloze':
                    return 'inline_fill';
                case 'essay':
                    return 'paragraph';
                case 'text':
                default:
                    return 'short_text';
            }
        }

        function questionKey(state: MoodleQuestionState): string {
            return JSON.stringify([
                state.kind,
                state.text,
                state.imageUrls,
                state.options.map(option => [option.text, option.imageUrl]),
                state.matchRows.map(row => [row.left, row.options.map(option => option.text)]),
                state.fields.map(field => [field.key, field.label, field.options.map(option => option.text)])
            ]);
        }

        function buildQuestionData(state: MoodleQuestionState, images: string[]): XdQuestionData {
            return {
                text: state.text,
                optionsText: buildOptionsText(state),
                base64Images: images,
                questionType: questionType(state),
                isMulti: state.kind === 'multi' ? true : undefined,
                hasImages: images.length > 0 || undefined
            };
        }

        function installApplier(state: MoodleQuestionState): void {
            const expectedKey = questionKey(state);
            window.xdAnswers._customAutoAnswer = (answerText: string): void => {
                const current = api.readQuestion();
                if (!current || questionKey(current) !== expectedKey) return;
                applyMoodleAnswer(current, answerText);
            };
        }

        function checkQuestion(): void {
            if (window.xdAnswers.isProcessingAI) return;

            const state = api.readQuestion();
            if (!state) return;

            const key = questionKey(state);
            if (key === lastQuestionKey) return;
            lastQuestionKey = key;
            const epoch = ++imageEpoch;

            api.loadImages(state.imageUrls).then(images => {
                if (epoch !== imageEpoch) return;
                const current = api.readQuestion();
                if (!current || questionKey(current) !== key) return;

                const data = buildQuestionData(current, images);
                installApplier(current);

                if (window.xdAnswers.settings.silentMode === 'oneclick') {
                    window.xdAnswers.clearOneClickHandlers();
                    window.xdAnswers.setupOneClickHandler(current.container, async () => {
                        const fresh = api.readQuestion() || current;
                        const freshImages = await api.loadImages(fresh.imageUrls);
                        installApplier(fresh);
                        window.xdAnswers._answerContainer = fresh.container;
                        return buildQuestionData(fresh, freshImages);
                    });
                    window.xdAnswers.attachAndPositionHelper();
                    return;
                }

                window.xdAnswers._answerContainer = current.container;
                window.xdAnswers.processQuestion(data)
                    .catch(error => console.error('[xdAnswers] Moodle: processQuestion failed:', error))
                    .finally(() => {
                        if (window.xdAnswers._answerContainer === current.container) {
                            window.xdAnswers._answerContainer = null;
                        }
                    });
                window.xdAnswers.attachAndPositionHelper();
            }).catch(error => {
                console.error('[xdAnswers] Moodle: image load failed:', error);
            });
        }
    }
})();
