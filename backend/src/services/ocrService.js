import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { env } from '../config/env.js';

const require = createRequire(import.meta.url);

// Text extraction for uploaded documents.
//   PDF with a text layer -> pdf.js (exact, instant, also yields the document metadata used for tamper checks)
//   Image (JPG/PNG)       -> Tesseract OCR via tesseract.js, one lazily created worker, serialised through a queue
// Tesseract is an optionalDependency: if it (or its language data, which downloads once) is unavailable the
// pipeline degrades to "metadata + integrity checks only" instead of failing the application.

let pdfjs = null;
async function loadPdfjs() {
  // The "legacy" build runs in plain Node (no canvas / DOM). It is only used for text + metadata, never for rendering.
  pdfjs ||= await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

export async function extractPdf(buffer) {
  let task = null;
  try {
    const { getDocument } = await loadPdfjs();
    task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata().catch(() => ({ info: {} }));

    let text = '';
    const pages = Math.min(pdf.numPages, 5);
    for (let number = 1; number <= pages; number += 1) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      text += `${content.items.map((item) => item.str).join(' ')}\n`;
    }
    return { ok: true, text, info: info || {}, pages: pdf.numPages };
  } catch (error) {
    return { ok: false, text: '', info: {}, pages: 0, error: error.message };
  } finally {
    await task?.destroy?.();
  }
}

let workerPromise = null;
let queue = Promise.resolve();

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const cachePath = path.join(path.dirname(env.uploadDir), 'tessdata-cache');
      fs.mkdirSync(cachePath, { recursive: true });
      return createWorker('eng', 1, { cachePath, ...(process.env.TESSDATA_PATH ? { langPath: process.env.TESSDATA_PATH } : {}) });
    })();
  }
  return workerPromise;
}

async function resetWorker() {
  const pending = workerPromise;
  workerPromise = null;
  try {
    const worker = await pending;
    await worker?.terminate();
  } catch {
    /* worker never started; nothing to clean up */
  }
}

export function isOcrAvailable() {
  if (!env.ocrEnabled) return false;
  try {
    require.resolve('tesseract.js');
    return true;
  } catch {
    return false;
  }
}

export async function extractImageText(buffer) {
  if (!isOcrAvailable()) {
    return { ok: false, text: '', confidence: 0, error: 'OCR engine unavailable' };
  }

  const job = queue.then(async () => {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('OCR timed out')), env.ocrTimeoutMs));
    const run = (async () => {
      const worker = await getWorker();
      const { data } = await worker.recognize(buffer);
      return { ok: true, text: data.text || '', confidence: Number(data.confidence) || 0 };
    })();
    try {
      return await Promise.race([run, timeout]);
    } catch (error) {
      await resetWorker();
      return { ok: false, text: '', confidence: 0, error: error.message };
    }
  });

  queue = job.catch(() => undefined);
  return job;
}

export async function shutdownOcr() {
  await resetWorker();
}
