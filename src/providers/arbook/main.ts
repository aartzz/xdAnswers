// src/providers/arbook/main.ts
// Arbook provider entry: watches the whiteboard task and forwards quiz,
// multiquiz, matching and open-response questions to the shared AI pipeline.
import type { ArbookDomApi, ArbookQuestionState } from './dom';
import { applyArbookAnswer } from './autoanswer';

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
            initArbook();
        }
    }, 50);

    function initArbook(): void {
        const modules = window.xdAnswers._internal.providerModules || (window.xdAnswers._internal.providerModules = {});
        const domApi = modules.arbook?.dom as ArbookDomApi | undefined;
        if (!domApi) {
            console.warn('[xdAnswers] Arbook: dom module missing');
            return;
        }
        const api: ArbookDomApi = domApi;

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

        function buildOptionsText(state: ArbookQuestionState): string | undefined {
            if (state.kind === 'quiz' || state.kind === 'multiquiz') {
                return state.options
                    .map((option, index) => {
                        const marker = option.imageIndex ? ` [зображення ${option.imageIndex}]` : '';
                        return `${optionLetter(index)}: ${option.text || (marker ? marker.trim() : '[зображення]')}${option.text ? marker : ''}`;
                    })
                    .join('\n');
            }
            if (state.kind === 'match') {
                const rows = state.matchLeft
                    .map((item, index) => `${index + 1}. ${item.text}`)
                    .join('\n');
                const variants = state.matchRight
                    .map((item, index) => `${optionLetter(index)}: ${item.text}`)
                    .join('\n');
                return `Рядки:\n${rows}\nВаріанти:\n${variants}`;
            }
            return undefined;
        }

        function questionType(state: ArbookQuestionState): string | undefined {
            switch (state.kind) {
                case 'match':
                    return 'match_pairs';
                case 'open':
                    return 'paragraph';
                case 'multiquiz':
                case 'quiz':
                default:
                    return 'quiz';
            }
        }

        function questionKey(state: ArbookQuestionState): string {
            return JSON.stringify([
                state.kind,
                state.text,
                state.imageUrls,
                state.options.map(option => [option.text, option.imageUrl]),
                state.matchLeft.map(item => item.text),
                state.matchRight.map(item => item.text)
            ]);
        }

        function buildQuestionData(state: ArbookQuestionState, images: string[]): XdQuestionData {
            return {
                text: state.text || (state.kind === 'open' ? 'Дай відповідь на завдання.' : ''),
                optionsText: buildOptionsText(state),
                base64Images: images,
                questionType: questionType(state),
                isMulti: state.kind === 'multiquiz' ? true : undefined,
                hasImages: images.length > 0 || undefined
            };
        }

        function installApplier(state: ArbookQuestionState): void {
            const expectedKey = questionKey(state);
            window.xdAnswers._customAutoAnswer = (answerText: string): void => {
                const current = api.readQuestion();
                if (!current || questionKey(current) !== expectedKey) return;
                applyArbookAnswer(current, answerText);
            };
        }

        function loadImages(state: ArbookQuestionState): Promise<string[]> {
            return Promise.all(state.imageUrls.map(url => window.xdAnswers.imageToBase64(url)))
                .then(images => images.filter((image): image is string => !!image));
        }

        function checkQuestion(): void {
            if (window.xdAnswers.isProcessingAI) return;

            const state = api.readQuestion();
            if (!state) return;
            if ((state.kind === 'quiz' || state.kind === 'multiquiz') && state.options.length === 0) return;

            const key = questionKey(state);
            if (key === lastQuestionKey) return;
            lastQuestionKey = key;
            const epoch = ++imageEpoch;

            loadImages(state).then(images => {
                if (epoch !== imageEpoch) return;
                const current = api.readQuestion();
                if (!current || questionKey(current) !== key) return;

                const data = buildQuestionData(current, images);
                installApplier(current);

                if (window.xdAnswers.settings.silentMode === 'oneclick') {
                    window.xdAnswers.clearOneClickHandlers();
                    window.xdAnswers.setupOneClickHandler(current.container, async () => {
                        const fresh = api.readQuestion() || current;
                        const freshImages = await loadImages(fresh);
                        installApplier(fresh);
                        window.xdAnswers._answerContainer = fresh.container;
                        return buildQuestionData(fresh, freshImages);
                    });
                    window.xdAnswers.attachAndPositionHelper();
                    return;
                }

                window.xdAnswers._answerContainer = current.container;
                window.xdAnswers.processQuestion(data)
                    .catch(error => console.error('[xdAnswers] Arbook: processQuestion failed:', error))
                    .finally(() => {
                        if (window.xdAnswers._answerContainer === current.container) {
                            window.xdAnswers._answerContainer = null;
                        }
                    });
                window.xdAnswers.attachAndPositionHelper();
            }).catch(error => {
                console.error('[xdAnswers] Arbook: image load failed:', error);
            });
        }
    }
})();
