// src/providers/fluxtest/dom/index.ts
// FluxTest DOM layer: publishes question extraction to the provider entry.
import { readQuestion, loadImages, cleanText } from './question';
import type { FluxtestQuestionState } from './question';

export type {
    FluxtestQuestionState,
    FluxtestQuestionKind,
    FluxtestOption,
    FluxtestMatchState,
    FluxtestMatchLeft,
    FluxtestMatchRight,
    FluxtestOrderItem,
    FluxtestFillSlot,
    FluxtestTextInputKind
} from './question';

export interface FluxtestDomApi {
    readQuestion(): FluxtestQuestionState | null;
    loadImages(urls: string[]): Promise<string[]>;
    cleanText(value: string | null | undefined): string;
}

(function() {
    'use strict';
    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

    const modules = (window.xdAnswers._internal.providerModules = window.xdAnswers._internal.providerModules || {});

    const api: FluxtestDomApi = { readQuestion, loadImages, cleanText };
    modules.fluxtest = modules.fluxtest || {};
    modules.fluxtest.dom = api;
})();
