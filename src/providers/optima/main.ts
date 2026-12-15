// src/providers/optima/main.ts
// Optima Osvita provider entry: watches quiz .que blocks and single-question
// forms, queues multi-question pages, and applies answers through the custom
// applier in ./autoanswer.ts.
import type { OptimaDomApi, OptimaQuestionState } from './dom';
import { applyOptimaAnswer } from './autoanswer';

(function () {
    'use strict';

    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    let initialized = false;
    let queueRunning = false;
    let queueToken = 0;
    let debounceTimer: number | undefined;
    const doneKeys = new Set<string>();
    const oneClickRoots = new Set<Element>();
    let lastKeySnapshot = '';

    const waitForUtils = setInterval(async () => {
        if (window.xdAnswers && window.xdAnswers.loadSettings) {
            clearInterval(waitForUtils);
            await window.xdAnswers.loadSettings();
            initOptima();
        }
    }, 50);

    function sleep(ms: number): Promise<void> {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

    function domApi(): OptimaDomApi | null {
        return (window.xdAnswers._internal.providerModules?.optima?.dom as OptimaDomApi | undefined) || null;
    }

    function optionLetter(index: number): string {
        return String.fromCharCode(65 + index);
    }

    function buildOptionsText(state: OptimaQuestionState): string | undefined {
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
            return `Рядки:\n${rows}\nВаріанти:\n${variants
                .map((text, index) => `${optionLetter(index)}: ${text}`)
                .join('\n')}`;
        }
        if (state.kind === 'text' && state.fields.length > 1) {
            return state.fields.map((field, index) => `${index + 1}. ${field.label}`).join('\n');
        }
        return undefined;
    }

    function questionType(state: OptimaQuestionState): string {
        switch (state.kind) {
            case 'matching':
                return 'match_pairs';
            case 'text':
                return state.fields.length > 1 ? 'text_input_multi' : 'short_text';
            case 'choice':
            case 'multi':
            default:
                return 'quiz';
        }
    }

    function buildQuestionData(state: OptimaQuestionState, images: string[]): XdQuestionData {
        return {
            text: state.text,
            optionsText: buildOptionsText(state),
            base64Images: images,
            questionType: questionType(state),
            isMulti: state.kind === 'multi' ? true : undefined,
            isMultiQuiz: state.kind === 'multi' ? true : undefined,
            hasImages: images.length > 0 || undefined,
            cacheScope: state.mode === 'quiz' ? 'optima-quiz' : 'optima-form'
        };
    }

    function installApplier(state: OptimaQuestionState): void {
        const expectedKey = state.key;
        window.xdAnswers._customAutoAnswer = (answerText: string): void => {
            const api = domApi();
            if (!api) return;
            const current = api.readQuestion(state.container);
            if (!current || current.key !== expectedKey) return;
            applyOptimaAnswer(current, answerText);
        };
    }

    function snapshotStates(states: OptimaQuestionState[]): string {
        return states.map(state => state.key).join('\u0000');
    }

    function registerOneClick(states: OptimaQuestionState[]): void {
        const api = domApi();
        if (!api) return;
        for (const state of states) {
            if (oneClickRoots.has(state.container)) continue;
            oneClickRoots.add(state.container);
            window.xdAnswers.setupOneClickHandler(state.container, async () => {
                const fresh = api.readQuestion(state.container);
                if (!fresh) return null;
                const freshImages = await api.loadImages(fresh.imageUrls);
                installApplier(fresh);
                window.xdAnswers._answerContainer = fresh.container;
                return buildQuestionData(fresh, freshImages);
            });
        }
        window.xdAnswers.attachAndPositionHelper();
    }

    async function runQueue(): Promise<void> {
        if (queueRunning || window.xdAnswers.isProcessingAI) return;
        const api = domApi();
        if (!api) return;
        const token = ++queueToken;
        queueRunning = true;
        try {
            while (token === queueToken) {
                if (window.xdAnswers.isProcessingAI) {
                    await sleep(250);
                    continue;
                }
                const states = api.readQuestions();
                const next = states.find(state => !doneKeys.has(state.key));
                if (!next) return;

                let images: string[];
                try {
                    images = await api.loadImages(next.imageUrls);
                } catch (error) {
                    console.warn('[xdAnswers optima] image load failed:', error);
                    images = [];
                }
                if (token !== queueToken) return;

                const fresh = api.readQuestion(next.container);
                if (!fresh || fresh.key !== next.key) continue;

                window.xdAnswers._answerContainer = fresh.container;
                installApplier(fresh);
                try {
                    await window.xdAnswers.processQuestion(buildQuestionData(fresh, images));
                } catch (error) {
                    console.warn('[xdAnswers optima] question failed:', error);
                } finally {
                    if (window.xdAnswers._answerContainer === fresh.container) {
                        window.xdAnswers._answerContainer = null;
                    }
                }
                if (token !== queueToken) return;
                doneKeys.add(next.key);

                const cooldown = Number(window.xdAnswers.settings.autoAnswerCooldown) || 0;
                await sleep(Math.max(350, cooldown + 250));
            }
        } finally {
            if (token === queueToken) queueRunning = false;
        }
    }

    function checkStates(force = false): void {
        const api = domApi();
        if (!api) return;
        const states = api.readQuestions();
        const snapshot = snapshotStates(states);

        if (force) {
            doneKeys.clear();
            queueToken++;
            queueRunning = false;
            oneClickRoots.clear();
            window.xdAnswers.clearOneClickHandlers();
        }

        if (window.xdAnswers.settings.silentMode === 'oneclick') {
            if (states.length) registerOneClick(states);
            lastKeySnapshot = snapshot;
            return;
        }

        if (!states.length) {
            doneKeys.clear();
            lastKeySnapshot = snapshot;
            return;
        }

        // A changed page/question set should not stay permanently marked done
        // from an earlier visit to the same page.
        if (snapshot !== lastKeySnapshot) {
            lastKeySnapshot = snapshot;
        }

        void runQueue();
    }

    function scheduleCheck(force = false): void {
        if (debounceTimer !== undefined) clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
            debounceTimer = undefined;
            checkStates(force);
        }, 250);
    }

    function initOptima(): void {
        if (initialized) return;
        if (!domApi()) {
            console.warn('[xdAnswers optima] dom module missing');
            return;
        }
        initialized = true;

        window.xdAnswers.onRefresh = () => {
            window.xdAnswers._customAutoAnswer = null;
            scheduleCheck(true);
        };

        const observer = new MutationObserver(() => scheduleCheck(false));
        observer.observe(document.body || document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true
        });
        setInterval(() => checkStates(false), 1000);
        checkStates(true);
    }
})();
