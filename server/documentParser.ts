import path from 'node:path';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

const ALLOWED_DOC_EXTS = new Set(['.pdf', '.docx', '.txt', '.md']);

export async function extractTextFromDocument(
  buffer: Buffer,
  originalName: string,
): Promise<{ text: string; fileName: string; ext: string }> {
  const safeName = path.basename(originalName || 'belge.txt');
  const ext = path.extname(safeName).toLowerCase();

  if (!ALLOWED_DOC_EXTS.has(ext)) {
    throw new Error('Desteklenmeyen dosya türü. Sadece PDF, DOCX, TXT veya MD yükleyebilirsiniz.');
  }

  if (ext === '.txt' || ext === '.md') {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('Yüklenen metin dosyası boş.');
    return { text, fileName: safeName, ext };
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || '').trim();
    if (!text) throw new Error('DOCX dosyasından okunabilir metin çıkarılamadı.');
    return { text, fileName: safeName, ext };
  }

  if (ext === '.pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const text = (result.text || '').trim();
      if (!text) {
        throw new Error('PDF taranmış görsel olabilir; okunabilir metin bulunamadı. Metni yapıştırarak ekleyebilirsiniz.');
      }
      return { text, fileName: safeName, ext };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  throw new Error('Dosya okunamadı.');
}
