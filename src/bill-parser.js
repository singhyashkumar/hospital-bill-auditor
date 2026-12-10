function numberFrom(value) {
  const parsed = Number(String(value).replace(/,/g, '').replace(/[₹\s]/g, '').replace(/^Rs\.?/i, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}
export function parseBillText(rawText = '') {
  const rows = [];
  const ignored = /^(?:sub\s*total|total|grand total|gst|cgst|sgst|igst|discount|round off|amount payable|balance|paid|tax invoice|invoice no|bill no|date|patient name|doctor|hospital|address)\b/i;
  const linePattern = /^(.+?)\s{1,}(\d+(?:\.\d+)?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$/i;
  const amountPattern = /^(.+?)\s{1,}(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$/i;
  for (const sourceLine of String(rawText).split(/\r?\n/)) {
    const line = sourceLine.replace(/[|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line || ignored.test(line) || line.length < 4) continue;
    const full = line.match(linePattern);
    if (full) {
      const description = full[1].trim();
      const quantity = Number(full[2]);
      const unitRate = numberFrom(full[3]);
      const total = numberFrom(full[4]);
      if (description.length > 2 && quantity > 0 && total > 0) {
        rows.push({ description, quantity, unitRate, total, date:'' });
        continue;
      }
    }
    const amount = line.match(amountPattern);
    if (amount) {
      const description = amount[1].trim();
      const total = numberFrom(amount[2]);
      if (description.length > 2 && total > 0 && !ignored.test(description)) {
        rows.push({ description, quantity:1, unitRate:total, total, date:'' });
      }
    }
  }
  return rows;
}
