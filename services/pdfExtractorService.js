const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function hasPdfMagicHeaderBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function extractTextFallbackFromBuffer(buffer) {
  const raw = buffer.toString('latin1');
  const chunks = [];

  const directMatches = raw.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
  for (const m of directMatches) {
    const inner = m.replace(/^\(/, '').replace(/\)\s*Tj$/, '');
    chunks.push(inner.replace(/\\([()\\])/g, '$1'));
  }

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const compressed = Buffer.from(match[1], 'latin1');
      const inflated = zlib.inflateSync(compressed).toString('latin1');
      const ops = inflated.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g) || [];
      for (const op of ops) {
        chunks.push(op.replace(/^\(/, '').replace(/\)\s*Tj$/, '').replace(/\\([()\\])/g, '$1'));
      }
    } catch {
      // Skip non-flate streams
    }
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

const PdfExtractorService = {
  hasPdfMagicHeaderBuffer,

  async extractFromBuffer(buffer) {
    try {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return { success: false, text: '', status: 'Failed' };
      }

      let extractedText = '';
      try {
        const { PDFParse } = require('pdf-parse');
        const parser = new PDFParse({ data: buffer });
        const result = await parser.getText();
        await parser.destroy().catch(() => {});
        extractedText = String(result?.text || '');
      } catch {
        extractedText = extractTextFallbackFromBuffer(buffer);
      }

      if (!extractedText.trim()) {
        extractedText = extractTextFallbackFromBuffer(buffer);
      }

      const cleaned = extractedText.replace(/\s+/g, ' ').trim().slice(0, 60000);
      return {
        success: true,
        text: cleaned,
        status: 'Indexed'
      };
    } catch (_err) {
      return {
        success: false,
        text: '',
        status: 'Failed'
      };
    }
  },

  async extractFromFile(filePath) {
    try {
      const absPath = path.resolve(filePath);
      if (!fs.existsSync(absPath)) {
        return { success: false, text: '', status: 'Failed' };
      }
      const buffer = fs.readFileSync(absPath);
      return this.extractFromBuffer(buffer);
    } catch (_err) {
      return {
        success: false,
        text: '',
        status: 'Failed'
      };
    }
  }
};

module.exports = PdfExtractorService;
