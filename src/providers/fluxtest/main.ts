// src/providers/fluxtest/main.ts
// FluxTest provider entry: watches the active exam stage, forwards the
// question to the AI pipeline and applies the answer through the provider's
// React-aware applier.
import type { FluxtestDomApi, FluxtestQuestionState } from './dom';
import { applyFluxtestAnswer } from './autoanswer';

(function() {
    'use strict';
    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    let lastQuestionKey = '';
    let imageEpoch = 0;
    let checkTimer: number | undefined;

    const waitForUtils = setInterval(async () => {
        if (window.xdAnswers && window.xdAnswers.loadSettings) {
            clearInterval(waitForUtils);
            await window.xdAnswers.loadSettings();
            initFluxtest();
        }
    }, 50);

    function initFluxtest(): void {
        const domApi = window.xdAnswers._internal.providerModules?.fluxtest?.dom as FluxtestDomApi | undefined;
        if (!domApi) {
            console.warn('[xdAnswers] fluxtest: dom module missing');
            return;
        }
        const api: FluxtestDomApi = domApi;

        installHelperMounting();

        window.xdAnswers.onRefresh = () => {
            lastQuestionKey = '';
            imageEpoch++;
            window.xdAnswers._customAutoAnswer = null;
            if (window.xdAnswers.settings.silentMode === 'oneclick') {
                window.xdAnswers.clearOneClickHandlers();
            }
            checkQuestion();
        };

        const observer = new MutationObserver(scheduleCheck);
        const target = document.body || document.documentElement;
        if (target) {
            observer.observe(target, { childList: true, subtree: true });
        }
        setInterval(checkQuestion, 900);
        checkQuestion();

        function scheduleCheck(): void {
            if (checkTimer !== undefined) return;
            checkTimer = window.setTimeout(() => {
                checkTimer = undefined;
                checkQuestion();
            }, 220);
        }

        function clean(value: string | null | undefined): string {
            return api.cleanText(value);
        }

        function letter(index: number): string {
            return String.fromCharCode(65 + index);
        }

        function combinedText(state: FluxtestQuestionState): string {
            const instruction = clean(state.instruction);
            const text = clean(state.text);
            if (!instruction) return text;
            const left = instruction.toLowerCase().replace(/[.!?:;\s]+$/g, '');
            if (text.toLowerCase().includes(left)) return text;
            return instruction + '\n\n' + text;
        }

        function buildOptionsText(state: FluxtestQuestionState): string | undefined {
            if (state.kind === 'single' || state.kind === 'multi' || state.kind === 'tf') {
                return state.options
                    .map((option, index) => `${letter(index)}: ${option.text}`)
                    .join('\n');
            }
            if (state.kind === 'match' && state.match && state.match.lefts.length && state.match.rights.length) {
                const rows = state.match.lefts
                    .map((item, index) => `${index + 1}. ${item.text}`)
                    .join('\n');
                const variants = state.match.rights
                    .map((item, index) => `${item.letter || letter(index)}: ${item.text}`)
                    .join('\n');
                return `Рядки:\n${rows}\nВаріанти:\n${variants}`;
            }
            if (state.kind === 'order' && state.orderItems.length) {
                return state.orderItems
                    .map((item, index) => `${index + 1}. ${item.text}`)
                    .join('\n');
            }
            return undefined;
        }

        function questionType(state: FluxtestQuestionState): string {
            switch (state.kind) {
                case 'single':
                case 'multi':
                    return 'quiz';
                case 'tf':
                    return 'true_false';
                case 'fill':
                    return 'fill_blank';
                case 'match':
                    return 'match_pairs';
                case 'order':
                    return 'ordering';
                case 'short':
                    return 'short_text';
                case 'open':
                default:
                    return 'paragraph';
            }
        }

        function topic(): string | undefined {
            const subtitle = document.querySelector<HTMLElement>('.test-header-subtitle');
            const text = clean(subtitle?.innerText || subtitle?.textContent || '');
            if (text) return text;
            return undefined;
        }

        function buildQuestionData(state: FluxtestQuestionState, images: string[]): XdQuestionData {
            return {
                text: combinedText(state),
                optionsText: buildOptionsText(state),
                base64Images: images,
                topic: topic(),
                questionType: questionType(state),
                isMulti: state.kind === 'multi' ? true : undefined,
                hasImages: images.length > 0 || undefined
            };
        }

        function installApplier(state: FluxtestQuestionState): void {
            const expectedKey = state.key;
            window.xdAnswers._customAutoAnswer = (answerText: string): void => {
                const current = api.readQuestion();
                if (!current || current.key !== expectedKey) return;
                void applyFluxtestAnswer(current, answerText).catch(error => {
                    console.warn('[xdAnswers] fluxtest: apply answer failed:', error);
                });
            };
        }

        function oneClickContainer(state: FluxtestQuestionState): HTMLElement | null {
            if (state.kind === 'fill' || state.fillSlots.length > 0) {
                return state.container.querySelector<HTMLElement>('.fill-v2-passage')
                    || state.container.querySelector<HTMLElement>('.test-prompt-box');
            }
            return state.container.querySelector<HTMLElement>('.test-prompt-title')
                || state.container.querySelector<HTMLElement>('.test-prompt-box')
                || state.container;
        }

        function checkQuestion(): void {
            if (window.xdAnswers.isProcessingAI) return;
            const state = api.readQuestion();
            if (!state) return;
            if (state.key === lastQuestionKey) return;
            lastQuestionKey = state.key;
            const epoch = ++imageEpoch;

            api.loadImages(state.imageUrls).then(images => {
                if (epoch !== imageEpoch) return;
                const current = api.readQuestion();
                if (!current || current.key !== state.key) return;

                const questionData = buildQuestionData(current, images);
                installApplier(current);

                if (window.xdAnswers.settings.silentMode === 'oneclick') {
                    const container = oneClickContainer(current) || current.container;
                    window.xdAnswers.clearOneClickHandlers();
                    window.xdAnswers.setupOneClickHandler(container, async () => {
                        const fresh = api.readQuestion() || current;
                        installApplier(fresh);
                        const freshImages = await api.loadImages(fresh.imageUrls);
                        window.xdAnswers._answerContainer = fresh.container;
                        return buildQuestionData(fresh, freshImages);
                    });
                } else {
                    window.xdAnswers._answerContainer = current.container;
                    window.xdAnswers.processQuestion(questionData)
                        .catch(error => console.warn('[xdAnswers] fluxtest: processQuestion failed:', error))
                        .finally(() => {
                            if (window.xdAnswers._answerContainer === current.container) {
                                window.xdAnswers._answerContainer = null;
                            }
                        });
                }
            }).catch(error => {
                console.warn('[xdAnswers] fluxtest: image load failed:', error);
            });
        }
    }

    function installHelperMounting(): void {
        const w = window as any;
        if (w.__xdAnswersFluxtestHelperMount) return;
        w.__xdAnswersFluxtestHelperMount = true;

        const originalAttach = window.xdAnswers.attachAndPositionHelper;
        if (typeof originalAttach === 'function') {
            window.xdAnswers.attachAndPositionHelper = function(targetContainerOverride?: HTMLElement | null): void {
                const root = document.getElementById('root');
                const target = targetContainerOverride || root || document.body;
                originalAttach.call(window.xdAnswers, target);
            };
        }

        const internal = window.xdAnswers._internal as any;
        if (internal && typeof internal.addSilentExitButton === 'function') {
            const originalAddExit = internal.addSilentExitButton;
            internal.addSilentExitButton = function(...args: unknown[]): void {
                originalAddExit.apply(internal, args);
                const button = window.xdAnswers._silentExitBtn;
                const root = document.getElementById('root');
                if (button && root && button.parentElement !== root) {
                    try { root.appendChild(button); } catch (e) { /* ignore */ }
                }
            };
        }
    }
})();
