// src/providers/optima/dom/images.ts
// Optima image loading: converts question/option image URLs to base64 data.
export function loadImages(urls: string[]): Promise<string[]> {
    const unique = [...new Set(urls.filter(Boolean))];
    return Promise.all(unique.map(url => window.xdAnswers.imageToBase64(url).catch(() => null)))
        .then(images => images.filter((img): img is string => !!img));
}
