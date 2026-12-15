// src/providers/optima/dom/index.ts
// Optima DOM extraction entry: publishes the extraction API on
// window.xdAnswers._internal.providerModules.optima.dom.
import type { OptimaQuestionState } from './question';
import { readQuestion, readQuestions } from './question';
import { loadImages } from './images';

export type {
    OptimaQuestionState,
    OptimaQuestionKind,
    OptimaOption,
    OptimaTextView,
    OptimaMatchRow
} from './question';

export interface OptimaDomApi {
    readQuestion(container?: Element | null): OptimaQuestionState | null;
    readQuestions(): OptimaQuestionState[];
    loadImages(urls: string[]): Promise<string[]>;
}

window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);

const api: OptimaDomApi = { readQuestion, readQuestions, loadImages };
const modules = window.xdAnswers._internal.providerModules || (window.xdAnswers._internal.providerModules = {});
const provider = (modules.optima = modules.optima || {});
provider.dom = api;
