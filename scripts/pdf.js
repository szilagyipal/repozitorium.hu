'use strict';

function escapePdf(text) {
  return String(text).replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function minimalPdf(title, body) {
  const content = `BT /F1 16 Tf 72 720 Td (${escapePdf(title)}) Tj T* /F1 12 Tf (${escapePdf(body)}) Tj ET`;
  const objects = [];
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  objects.push('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n');
  objects.push('3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n');
  objects.push(`4 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj\n`);
  objects.push('5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n');
  let offset = 9;
  const offsets = [0];
  let bodyText = '%PDF-1.4\n';
  for (const obj of objects) {
    offsets.push(offset);
    bodyText += obj;
    offset += obj.length;
  }
  const xrefStart = offset;
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(bodyText + xref + trailer, 'utf8');
}

module.exports = { minimalPdf };
