import type { BillRow } from './types.js';

function numberFrom(value: string): number {
  const parsed = Number(String(value).replace(/,/g, '').replace(/[₹\s]/g, '').replace(/^Rs\.?/i, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

const ignoredLine = /^(?:sub\s*total|total|grand total|gst|cgst|sgst|igst|tax(?:es)?|discount|round off|amount payable|balance|paid|payment|tax invoice|invoice no|bill no|bill date|date|patient name|patient id|doctor name|hospital name|address|phone|page|continued|printed by|terms|signature|thank you)\b/i;
const headingLine = /^(?:item(?: description)?|particulars|description|service name|qty|quantity|rate|unit rate|amount|total amount|sr\.?\s*(?:no\.?|number)?|serial(?: no\.?| number)?)\b/i;
const serialPrefix = /^\s*(\d{1,3})\s*[.)\-:]?\s+(?!lead\b)(?=[A-Za-z(]|\d+\s+[A-Za-z])/i;

function parseRowLine(line: string): BillRow | null {
  const full = line.match(/^(.+?)\s{1,}(\d+(?:\.\d+)?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$/i);
  if (full) {
    const description = full[1].trim();
    const quantity = Number(full[2]);
    const unitRate = numberFrom(full[3]);
    const total = numberFrom(full[4]);
    if (description.length > 2 && quantity > 0 && total > 0) {
      return { description, quantity, unitRate, total, date:'' };
    }
  }

  const amount = line.match(/^(.+?)\s{1,}(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$/i);
  if (amount) {
    const description = amount[1].trim();
    const total = numberFrom(amount[2]);
    if (description.length > 2 && total > 0 && !ignoredLine.test(description)) {
      return { description, quantity:1, unitRate:total, total, date:'' };
    }
  }
  return null;
}

function isContinuationLine(line: string, previousRow: BillRow | null): boolean {
  if (!previousRow || line.length < 3 || line.length > 220) return false;
  if (ignoredLine.test(line) || headingLine.test(line) || serialPrefix.test(line)) return false;
  if (!/[a-z]/i.test(line) || /^[\d\s₹.,/-]+$/.test(line)) return false;
  return true;
}

function stripSerialColumn(rows: BillRow[]): BillRow[] {
  const markers = rows.map((row, index) => {
    const match = row.description.match(serialPrefix);
    return match ? { index, number:Number(match[1]) } : null;
  }).filter((marker): marker is { index: number; number: number } => marker !== null);

  if (rows.length < 3 || markers.length < 3 || markers.length / rows.length < 0.6) return rows;

  const numbers = markers.map((marker) => marker.number);
  const steps = numbers.slice(1).map((number, index) => number - numbers[index]);
  const increasingSteps = steps.filter((step) => step > 0 && step <= 2).length;
  const consecutiveSteps = steps.filter((step) => step === 1).length;
  const span = Math.max(...numbers) - Math.min(...numbers);
  const sequenceLooksLikeSerials =
    increasingSteps / steps.length >= 0.8 &&
    consecutiveSteps >= Math.min(2, Math.ceil(steps.length * 0.6)) &&
    span <= markers.length * 2;

  if (!sequenceLooksLikeSerials) return rows;

  return rows.map((row) => {
    const match = row.description.match(serialPrefix);
    return match
      ? { ...row, serialNumber:match[1], description:row.description.replace(serialPrefix, '').trim() }
      : row;
  });
}

export function parseBillText(rawText: string = ''): BillRow[] {
  const rows: BillRow[] = [];
  let previousRow: BillRow | null = null;

  for (const sourceLine of String(rawText).split(/\r?\n/)) {
    const line = sourceLine.replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) continue;

    if (ignoredLine.test(line) || headingLine.test(line)) {
      previousRow = null;
      continue;
    }

    const row = parseRowLine(line);
    if (row) {
      rows.push(row);
      previousRow = row;
      continue;
    }

    if (previousRow && isContinuationLine(line, previousRow)) {
      const continuation = line.replace(/^[-•·]+\s*/, '').trim();
      if (continuation) previousRow.description = (previousRow.description + ' ' + continuation).replace(/\s+/g, ' ').trim();
      continue;
    }

    previousRow = null;
  }

  return stripSerialColumn(rows);
}
