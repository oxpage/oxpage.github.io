import { createOxPage } from "./index.js";
function toTransferList(data) {
    if (data.type === "renderPagePng" || data.type === "exportPdf") {
        const buf = data.bytes.buffer;
        if (buf instanceof ArrayBuffer && data.bytes.byteOffset === 0 && data.bytes.byteLength === buf.byteLength) {
            return [buf];
        }
    }
    return [];
}
function formatError(err) {
    if (err instanceof Error)
        return err.message;
    return String(err);
}
/**
 * Attach the `oxpage` WebAssembly worker RPC handler to a Web Worker global scope or
 * `MessagePort` (also works with Node.js `MessageChannel` for tests).
 */
export function attachOxPageWorker(port) {
    let engine = null;
    let nextDocId = 1;
    const docs = new Map();
    const requireEngine = () => {
        if (!engine) {
            throw new Error("OxPage worker engine is not initialized");
        }
        return engine;
    };
    const requireDoc = (docId) => {
        const doc = docs.get(docId);
        if (!doc) {
            throw new Error(`OxPage document handle ${docId} not found or already disposed`);
        }
        return doc;
    };
    const loadFontPayload = async (eng, font) => {
        return font.kind === "url" ? eng.loadFont(font.url) : eng.loadFont(font.bytes);
    };
    const handleRequest = async (req) => {
        const p = req.payload;
        switch (p.type) {
            case "init": {
                if (!engine) {
                    engine = await createOxPage({ wasm: p.wasm });
                }
                if (p.fonts && p.fonts.length > 0) {
                    for (const f of p.fonts) {
                        await loadFontPayload(engine, f);
                    }
                }
                return { type: "init", fontFaceCount: engine.fontFaceCount };
            }
            case "loadFont": {
                const count = await loadFontPayload(requireEngine(), p.font);
                return { type: "loadFont", fontFaceCount: count };
            }
            case "fontFaceCount": {
                return { type: "fontFaceCount", fontFaceCount: requireEngine().fontFaceCount };
            }
            case "open": {
                const doc = await requireEngine().open(p.filename, p.bytes, p.password);
                const docId = nextDocId++;
                docs.set(docId, doc);
                return { type: "open", docId, metadata: doc.metadata };
            }
            case "renderPageSvg": {
                const svg = requireDoc(p.docId).renderPageSvg(p.pageIndex);
                return { type: "renderPageSvg", svg };
            }
            case "renderPagePng": {
                const bytes = requireDoc(p.docId).renderPagePng(p.pageIndex, p.dpi);
                return { type: "renderPagePng", bytes };
            }
            case "renderSheetViewportSvg": {
                const svg = requireDoc(p.docId).renderSheetViewportSvg(p.sheetIndex, p.viewport);
                return { type: "renderSheetViewportSvg", svg };
            }
            case "exportPdf": {
                const bytes = requireDoc(p.docId).exportPdf();
                return { type: "exportPdf", bytes };
            }
            case "disposeDoc": {
                const doc = docs.get(p.docId);
                if (doc) {
                    docs.delete(p.docId);
                    doc.dispose();
                }
                return { type: "disposeDoc" };
            }
            case "disposeEngine": {
                for (const doc of docs.values()) {
                    doc.dispose();
                }
                docs.clear();
                if (engine) {
                    engine.dispose();
                    engine = null;
                }
                return { type: "disposeEngine" };
            }
        }
    };
    const onMessage = (event) => {
        const msg = event.data;
        if (!msg || typeof msg.id !== "number" || !msg.payload)
            return;
        void handleRequest(msg)
            .then((data) => {
            const resp = { id: msg.id, ok: true, data };
            port.postMessage(resp, toTransferList(data));
        })
            .catch((err) => {
            const resp = { id: msg.id, ok: false, error: formatError(err) };
            port.postMessage(resp);
        });
    };
    port.addEventListener("message", onMessage);
    port.start?.();
    return () => {
        port.removeEventListener("message", onMessage);
        for (const doc of docs.values()) {
            doc.dispose();
        }
        docs.clear();
        engine?.dispose();
        engine = null;
    };
}
// Auto-attach when loaded directly as a Dedicated Web Worker (`new Worker(new URL("oxpage/worker", ...))`)
const maybeWorkerSelf = globalThis;
if (typeof maybeWorkerSelf.document === "undefined" &&
    typeof maybeWorkerSelf.postMessage === "function" &&
    typeof maybeWorkerSelf.addEventListener === "function" &&
    typeof maybeWorkerSelf.removeEventListener === "function") {
    attachOxPageWorker(maybeWorkerSelf);
}
//# sourceMappingURL=worker-entry.js.map