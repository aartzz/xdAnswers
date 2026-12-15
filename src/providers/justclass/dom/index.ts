// src/providers/justclass/dom/index.ts
// JustClass page helpers entry: publishes the combined dom API from the dom/ topic modules.
import type { JustclassEntry } from '../api';
import { applySelections, closePanels, isAlreadyCorrect, matchOption, selectWidget, selectedText } from './select';
import { collectQuestionImages, questionRoot, questionStem, readWidgetOptions } from './question';
import { getHash, getQuestionKey, getQuestionNumber, getSelect, getTrainingRoot, getWidgetType, getWidgets, isDndWidget, isVisible, lower, norm, rowLabel, sameWidgets, sleep } from './shared';

export interface JustclassDomApi {
    norm(value: unknown): string;
    lower(value: unknown): string;
    sleep(ms: number): Promise<void>;
    isVisible(el: Element | null): boolean;
    isDndWidget(widget: Element): boolean;
    getHash(): string | null;
    getTrainingRoot(): Element | null;
    getWidgetType(widget: Element): 'select' | 'dnd' | 'input' | 'unscramble' | 'choice';
    getQuestionNumber(): number;
    getWidgets(): Element[];
    getSelect(widget: Element | null): Element | null;
    getQuestionKey(widgets: Element[]): string;
    sameWidgets(a: Element[], b: Element[]): boolean;
    rowLabel(widget: Element): string;
    selectedText(select: Element | null): string;
    isAlreadyCorrect(widget: Element, entry: JustclassEntry | null): boolean;
    matchOption(options: Element[], values: string[]): Element | null;
    selectWidget(widget: Element, entry: JustclassEntry): Promise<boolean>;
    applySelections(widgets: Element[], entries: Array<JustclassEntry | null>, triggerKey: string, userTriggered: boolean): Promise<boolean>;
    questionRoot(widgets: Element[]): Element | null;
    questionStem(widgets: Element[]): string;
    collectQuestionImages(widgets: Element[]): Promise<string[]>;
    readWidgetOptions(widget: Element): Promise<string[]>;
    closePanels(): Promise<void>;
}

(function () {
    'use strict';

    window.xdAnswers = window.xdAnswers || ({} as XdAnswers);
    window.xdAnswers._internal = window.xdAnswers._internal || ({} as XdAnswersInternal);
    const I = window.xdAnswers._internal;
    I.providerModules = I.providerModules || {};
    const ns = (I.providerModules.justclass = I.providerModules.justclass || {});

    ns.dom = {
        norm,
        lower,
        sleep,
        isVisible,
        isDndWidget,
        getHash,
        getTrainingRoot,
        getWidgetType,
        getQuestionNumber,
        getWidgets,
        getSelect,
        getQuestionKey,
        sameWidgets,
        rowLabel,
        selectedText,
        isAlreadyCorrect,
        matchOption,
        selectWidget,
        applySelections,
        questionRoot,
        questionStem,
        collectQuestionImages,
        readWidgetOptions,
        closePanels
    } as JustclassDomApi;
})();
