import { inflateRawSync } from "node:zlib";
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
// El índice no admite más bytes de texto extraído que el presupuesto de
// entrada. Protege memoria, almacenamiento y expansiones de PDF/Office.
const MAX_INDEX_BYTES = MAX_DOCUMENT_BYTES;
const types = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", txt: "text/plain", md: "text/markdown", csv: "text/csv" } as const;
export function validarDocumento(name: string, mime: string, data: Buffer, maxBytes = MAX_DOCUMENT_BYTES) {
    const ext = name.split(".").pop()?.toLowerCase() as keyof typeof types;
    const declarado = mime.split(";", 1)[0]?.trim();
    const textoPlano = declarado === "text/plain" && (ext === "md" || ext === "csv");
    if (!Object.hasOwn(types, ext) || (declarado && declarado !== "application/octet-stream" && declarado !== types[ext] && !textoPlano))
        throw new Error("Usa PDF con texto, DOCX, TXT, Markdown o CSV UTF-8.");
    if (!data.length || data.length > maxBytes)
        throw new Error(`El documento debe pesar entre 1 byte y ${maxBytes / 1048576} MiB.`);
    if (ext === "pdf" && data.subarray(0, 5).toString() !== "%PDF-")
        throw new Error("El archivo no es un PDF válido.");
    if (ext === "docx")
        validarZip(data, maxBytes > MAX_DOCUMENT_BYTES ? maxBytes : 20 * 1024 * 1024,
            maxBytes > MAX_DOCUMENT_BYTES ? maxBytes : 10 * 1024 * 1024);
    return { ext, mime: types[ext] };
}
/** Límites antes de descomprimir DOCX: no ZIP64, cifrado ni bombas ZIP. */
function validarZip(b: Buffer, maxTotal: number, maxEntrada: number) {
    let end = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--)
        if (b.readUInt32LE(i) === 0x06054b50) {
            end = i;
            break;
        }
    if (end < 0 || b.readUInt16LE(end + 4) || b.readUInt16LE(end + 6))
        throw new Error("DOCX inválido.");
    const count = b.readUInt16LE(end + 10);
    let pos = b.readUInt32LE(end + 16), total = 0, document = false;
    if (count > 3000 || count === 65535 || pos >= end)
        throw new Error("DOCX excede los límites.");
    for (let i = 0; i < count; i++) {
        if (pos + 46 > end || b.readUInt32LE(pos) !== 0x02014b50 || (b.readUInt16LE(pos + 8) & 1))
            throw new Error("DOCX inválido o cifrado.");
        const size = b.readUInt32LE(pos + 24), len = b.readUInt16LE(pos + 28);
        const compressed = b.readUInt32LE(pos + 20), local = b.readUInt32LE(pos + 42), method = b.readUInt16LE(pos + 10);
        if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50 || ![0, 8].includes(method))
            throw new Error("DOCX inválido.");
        const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
        if (start + compressed > pos || size > maxEntrada || total + size > maxTotal)
            throw new Error("DOCX inválido o demasiado grande.");
        const body = b.subarray(start, start + compressed);
        const inflated = method === 8 ? inflateRawSync(body, { maxOutputLength: Math.max(1, size) }) : body;
        if (inflated.length !== size)
            throw new Error("DOCX con tamaños inconsistentes.");
        total += size;
        if (b.subarray(pos + 46, pos + 46 + len).toString() === "word/document.xml")
            document = true;
        pos += 46 + len + b.readUInt16LE(pos + 30) + b.readUInt16LE(pos + 32);
    }
    if (!document || pos > end)
        throw new Error("Falta el texto del DOCX.");
}
export function fragmentarTexto(text: string) {
    const clean = text.replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim();
    if (!clean || !/[\p{L}\p{N}]/u.test(clean))
        throw new Error("El documento no contiene texto extraíble. Los PDF escaneados requieren OCR externo.");
    if (Buffer.byteLength(clean) > MAX_INDEX_BYTES)
        throw new Error("El texto extraído supera 5 MiB. Divídelo por tema o sección.");
    const chunks: string[] = [];
    for (let start = 0; start < clean.length;) {
        let end = Math.min(start + 2000, clean.length);
        if (end < clean.length) {
            const cut = clean.lastIndexOf(" ", end);
            if (cut > start + 1000)
                end = cut;
        }
        chunks.push(clean.slice(start, end));
        if (end === clean.length)
            break;
        start = Math.max(start + 1, end - 150);
    }
    return chunks;
}
export async function extraerTextoDocx(name: string, mime: string, data: Buffer, maxBytes: number) {
    if (validarDocumento(name, mime, data, maxBytes).ext !== "docx")
        throw new Error("El archivo no es DOCX.");
    const mammoth = await import("mammoth");
    return (await mammoth.extractRawText({ buffer: data })).value;
}
export async function extraerDocumento(name: string, mime: string, data: Buffer, maxBytes = MAX_DOCUMENT_BYTES) {
    const { ext } = validarDocumento(name, mime, data, maxBytes);
    let text: string;
    if (ext === "txt" || ext === "md" || ext === "csv")
        text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    else if (ext === "docx") {
        text = await extraerTextoDocx(name, mime, data, maxBytes);
    }
    else {
        const { PDFParse } = await import("pdf-parse");
        const parser = new PDFParse({ data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: false });
        try {
            const info = await parser.getInfo();
            const paginated: string[] = [];
            let bytes = 0;
            // PDF.js reutiliza el documento abierto. Procesar por lotes
            // permite controlar la expansión antes de leer el resto.
            const batchSize = 16;
            for (let start = 1; start <= info.total; start += batchSize) {
                const partial = Array.from({ length: Math.min(batchSize, info.total - start + 1) }, (_, i) => start + i);
                const result = await parser.getText({ partial, pageJoiner: "" });
                for (const page of result.pages) {
                    if (!page.text.trim()) continue;
                    const contenido = `Página ${page.num}\n${page.text}`;
                    bytes += Buffer.byteLength(contenido) + 2;
                    if (bytes > MAX_INDEX_BYTES)
                        throw new Error("El texto extraído supera 5 MiB. Divídelo por tema o sección.");
                    paginated.push(contenido);
                }
            }
            text = paginated.join("\n\n");
        }
        finally {
            await parser.destroy();
        }
    }
    return fragmentarTexto(text);
}
