// src/providers/arbook/dom/index.ts
// Publishes the Arbook pupil-player reader on window.xdAnswers._internal so the
// provider entry does not import the DOM module a second time.
import { cleanText, readQuestion } from './question';
import type { ArbookQuestionState } from './question';

export type {
    ArbookQuestionState,
    ArbookQuestionKind,
    ArbookOption,
    ArbookMatchItem
} from './question';

export interface ArbookDomApi {
    readQuestion: () => ArbookQuestionState | null;
    cleanText: (value: unknown) => string;
}

window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

const modules = (window.xdAnswers._internal.providerModules = window.xdAnswers._internal.providerModules || {});
const api: ArbookDomApi = { readQuestion, cleanText };
modules.arbook = modules.arbook || {};
modules.arbook.dom = api;
