import type { AuditContext, AuditFlag, AuditItem, AuditReport, BenchmarkItem, BillRow, MatchResult } from './types.js';

export function normalizeText(value: string = ''): string {
  return String(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
const STOP_WORDS = new Set([
  'a','an','and','at','by','for','from','general','includes','include','of','on','the','to','with',
  'doctor','physician','test','tests',
]);

function extractQualifiers(value: string = ''): Set<string> {
  const text = normalizeText(value).replace(/\b(sugar|glucose)\s+test\s+f\b/g, '$1 fasting');
  const qualifiers = new Set<string>();
  if (/\b(?:fasting|fbs)\b/.test(text)) qualifiers.add('fasting');
  if (/\b(?:post\s+prandial|postprandial|ppbs|after\s+meal)\b/.test(text)) qualifiers.add('postprandial');
  if (/\b(?:random|rbs)\b/.test(text)) qualifiers.add('random');
  if (/\b(?:2\s*(?:hour|hr|h)|two\s+hour)\b/.test(text)) qualifiers.add('two-hour');
  return qualifiers;
}

function qualifiersAgree(left: string, right: string): boolean {
  const a = extractQualifiers(left);
  const b = extractQualifiers(right);
  return a.size === b.size && [...a].every((qualifier) => b.has(qualifier));
}

function matchingTokens(value: string = ''): Set<string> {
  const original = normalizeText(value)
    .replace(/\b(sugar|glucose)\s+test\s+f\b/g, '$1 fasting')
    .replace(/\bglucose\b/g, 'sugar');
  const hasCbc = /\bcbc\b|\bcomplete\s+blood\s+count\b|\bcomplete\s+(?:haemogram|hemogram)\b/.test(original);
  const cbcComponents = [
    /\btlc\b/, /\bdlc\b/, /\bplatelet\b/, /\besr\b/,
    /\bperipheral\s+smear\b/, /\brbc\b/,
  ].filter((pattern) => pattern.test(original)).length;

  // A CBC label plus several of its listed constituents is the same composite service,
  // not a request to match one of those constituents separately.
  if (hasCbc && cbcComponents >= 2) return new Set(['cbc']);

  const expanded = original
    .replace(/\bcomplete\s+blood\s+count\b/g, ' cbc ')
    .replace(/\bcomplete\s+(?:haemogram|hemogram)\b|\b(?:haemogram|hemogram)\b/g, ' cbc ')
    .replace(/\bhemoglobin\b/g, ' haemoglobin ')
    .replace(/\bleukocyte(?:s)?\b|\bleukocytic\b|\bleucocytic\b/g, ' leucocyte ')
    .replace(/\bpost\s+prandial\b/g, ' postprandial ')
    .replace(/\bfbs\b/g, ' fasting blood sugar ')
    .replace(/\bppbs\b/g, ' postprandial blood sugar ')
    .replace(/\brbs\b/g, ' random blood sugar ')
    .replace(/\btlc\b/g, ' total leucocyte count ')
    .replace(/\bdlc\b/g, ' differential leucocyte count ')
    .replace(/\s+/g, ' ')
    .trim();

  return new Set(expanded.split(' ').filter((token) => token.length > 1 && !STOP_WORDS.has(token)));
}

export function similarity(left: string, right: string): number {
  const a = matchingTokens(left);
  const b = matchingTokens(right);
  if (!a.size || !b.size) return 0;
  const common = [...a].filter((token) => b.has(token)).length;
  if (common === a.size && common === b.size) return 1;
  // Token F1 is insensitive to word order and penalises both missing and extra terms.
  return (2 * common) / (a.size + b.size);
}

export function findBestMatch(description: string, benchmarks: BenchmarkItem[]): MatchResult {
  let bestCompatible: MatchResult | null = null;
  let bestAny: MatchResult | null = null;

  for (const item of benchmarks) {
    const candidates = [item.name, ...(item.aliases || [])];
    for (const candidate of candidates) {
      const score = similarity(description, candidate);
      const compatible = qualifiersAgree(description, candidate);
      const match = { item, score, candidate, qualifierMismatch:!compatible };

      if (!bestAny || score > bestAny.score) bestAny = match;
      if (compatible && (!bestCompatible || score > bestCompatible.score)) bestCompatible = match;
    }
  }

  return bestCompatible || bestAny || { item:null, score:0, candidate:'', qualifierMismatch:false };
}

function matchingItem(row: BillRow, benchmarks: BenchmarkItem[], confirmedMatches: Record<string, string> = {}): MatchResult {
  const best = findBestMatch(row.description, benchmarks);
  if (!best.item) return { ...best, matchLevel:'none' };
  if (best.qualifierMismatch) return { ...best, matchLevel:'none' };

  const userConfirmed = confirmedMatches[row.id ?? ''] === best.item.code;
  if (userConfirmed) return { ...best, matchLevel:'matched', userConfirmed:true };
  if (best.score >= 0.9) return { ...best, matchLevel:'matched', userConfirmed:false };
  if (best.score >= 0.55) return { ...best, matchLevel:'possible', userConfirmed:false };
  return { ...best, matchLevel:'none', userConfirmed:false };
}
export function getApplicableRate(item: BenchmarkItem, context: AuditContext): number | null {
  if (item.compareDisabled) return null;
  if (context.billContext === 'pmjay') return null;
  if (!context.treatmentDate || context.treatmentDate < '2025-10-13') return null;
  if (context.billContext === 'cghs' &&
      (context.eligibleBeneficiary !== 'yes' || context.empanelledHospital !== 'yes')) return null;
  if (!context.cityTier || !context.accreditation) return null;
  const tierRates = item.rates?.[context.cityTier];
  if (!tierRates) return null;
  const rate = tierRates[context.accreditation];
  return rate !== undefined && Number.isFinite(rate) ? rate : null;
}
export function analyzeBill(rows: BillRow[], context: AuditContext, benchmarks: BenchmarkItem[], confirmedMatches: Record<string, string> = {}): AuditReport {
  const normalizedRows = rows.map((row, index) => ({
    ...row,
    id: row.id ?? 'row-' + (index + 1),
    quantity: Math.max(.01, Number(row.quantity) || 1),
    total: Math.max(0, Number(row.total) || 0),
    date: String(row.date || '').trim(),
    description: String(row.description || '').trim(),
  }));
  const items = normalizedRows.map((row) => {
    const match = matchingItem(row, benchmarks, confirmedMatches);
    const flags: AuditFlag[] = [];
    if (match.matchLevel === 'matched' && match.item) {
      const benchmarkRate = getApplicableRate(match.item, context);
      if (benchmarkRate === null) {
        let title = 'No applicable reference rate loaded';
        let detail = 'This item or selected city tier is not covered by the starter dataset. Absence of a reference is not evidence that the charge is correct or incorrect.';
        if (match.item.compareDisabled) {
          title = 'Ward applicability not modelled';
          detail = 'This inpatient consultation row is retained for text matching, but the prototype does not capture ward entitlement and therefore does not compare its price. Ask the hospital for the applicable ward-specific tariff.';
        } else if (context.billContext === 'pmjay') {
          detail = 'The current starter dataset contains selected CGHS entries only. No AB-PMJAY package-rate comparison is available.';
        } else if (!context.treatmentDate || context.treatmentDate < '2025-10-13') {
          title = 'Treatment date is outside this source version';
          detail = 'This starter schedule version is effective from 13 October 2025. Earlier rate schedules are not included.';
        } else if (context.billContext === 'cghs' && context.eligibleBeneficiary !== 'yes') {
          title = 'CGHS beneficiary eligibility not confirmed';
          detail = 'A CGHS comparison was not run because beneficiary eligibility was not confirmed. Check the applicable beneficiary and reimbursement rules.';
        } else if (context.billContext === 'cghs' && context.empanelledHospital !== 'yes') {
          title = 'CGHS hospital applicability not confirmed';
          detail = 'A CGHS comparison was not run. Non-empanelled cases may be considered under separate exception and reimbursement instructions; this prototype does not calculate those cases.';
        }
        flags.push({ type:'no-rate', level:'info', title, detail });
      } else {
        const billedUnitRate = row.total / row.quantity;
        const expectedTotal = benchmarkRate * row.quantity;
        const difference = row.total - expectedTotal;
        const percent = expectedTotal > 0 ? difference / expectedTotal * 100 : 0;
        if (difference > .005) {
          flags.push({
            type:'above-rate', level:'alert', title:'Above the selected CGHS reference',
            detail:'Billed average: ₹' + roundMoney(billedUnitRate) + ' per unit. Selected CGHS reference: ₹' +
              roundMoney(benchmarkRate) + ' per unit. Difference: ₹' + roundMoney(difference) +
              ' (' + roundMoney(percent) + '%). Ask whether this reference applies to this hospital, beneficiary and service.',
            difference, percent, benchmarkRate, expectedTotal, billedUnitRate,
          });
        } else {
          flags.push({
            type:'rate-ok', level:'good', title:'At or below selected reference',
            detail:'Billed average: ₹' + roundMoney(billedUnitRate) + ' per unit. Selected reference: ₹' +
              roundMoney(benchmarkRate) + ' per unit. This is a rate comparison only; it does not validate whether the service was required or correctly billed.',
            benchmarkRate, expectedTotal, billedUnitRate,
          });
        }
      }
      if (context.billContext === 'informational') {
        flags.push({
          type:'context', level:'info', title:'Informational comparison only',
          detail:'You selected private/self-pay. CGHS rates are not a universal private-hospital price cap and may not govern this bill.',
        });
      }
    } else if (match.qualifierMismatch) {
      flags.push({
        type:'qualifier-conflict', level:'info', title:'Test qualifier does not match the reference',
        detail:'The bill description includes a fasting, post-prandial, random or timed qualifier that differs from the closest reference wording. No price comparison was made. Check the exact test with the hospital.',
      });
    } else if (match.matchLevel === 'possible' && match.item) {
      flags.push({
        type:'possible-match', level:'info', title:'Possible reference match — confirm the item',
        detail:'Closest starter reference: ' + (match.item?.name ?? 'the selected reference') + ' (' + Math.round(match.score * 100) +
          '% text similarity). Do not use this rate until you confirm the bill description refers to the same service.',
      });
    } else {
      flags.push({
        type:'unmatched', level:'info', title:'No reference found',
        detail:'No sufficiently close item is present in the selected starter dataset. This is a coverage gap, not a finding about the charge.',
      });
    }
    return { row, match, flags };
  });

  const groups = new Map<string, AuditItem[]>();
  for (const entry of items) {
    const qualifierKey = [...extractQualifiers(entry.row.description)].sort().join('+') || 'none';
    const matchedCode = entry.match.matchLevel === 'matched' ? entry.match.item?.code : undefined;
    const key = matchedCode
      ? 'code:' + matchedCode + ':qualifiers:' + qualifierKey
      : 'text:' + normalizeText(entry.row.description);
    if (!key || key === 'text:') continue;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  for (const group of groups.values()) {
    if (group.length > 1) {
      for (const entry of group) entry.flags.push({
        type:'repeat', level:'alert', title:'Repeated description on the bill',
        detail:'The same or almost identical description appears more than once. Ask for the separate service dates, orders and reports; repeated tests can be clinically appropriate.',
      });
    }
  }

  if (context.billContext === 'cghs') {
    for (const packageEntry of items) {
      const packageItem = packageEntry.match.item;
      if (!packageItem?.includedComponents || packageEntry.match.matchLevel !== 'matched') continue;
      for (const componentEntry of items) {
        const componentItem = componentEntry.match.item;
        if (componentEntry === packageEntry || componentEntry.match.matchLevel !== 'matched' || !componentItem) continue;
        const isIncluded = packageItem.includedComponents.some((name) =>
          similarity(name, componentItem.name) > .82);
        const datesCompatible = !packageEntry.row.date || !componentEntry.row.date ||
          packageEntry.row.date === componentEntry.row.date;
        if (isIncluded && datesCompatible) componentEntry.flags.push({
          type:'package-overlap', level:'alert', title:'Possible package-component overlap',
          detail:componentItem.name + ' is named within the CGHS description for ' +
            packageItem.name + '. Ask whether it was already included in the applicable package, or separately ordered and payable in these circumstances.',
        });
      }
    }
  }

  const aboveRate = items.filter((item) => item.flags.some((flag) => flag.type === 'above-rate')).length;
  const repeats = items.filter((item) => item.flags.some((flag) => flag.type === 'repeat')).length;
  const overlap = items.filter((item) => item.flags.some((flag) => flag.type === 'package-overlap')).length;
  const noReference = items.filter((item) =>
    (item.match.matchLevel === 'none' && !item.match.qualifierMismatch) ||
    item.flags.some((flag) => flag.type === 'no-rate')).length;
  const flagged = items.filter((item) =>
    item.flags.some((flag) => ['above-rate','repeat','package-overlap','possible-match','qualifier-conflict'].includes(flag.type))).length;
  const billTotal = normalizedRows.reduce((sum, row) => sum + row.total, 0);
  return { items, summary:{ lineCount:items.length, billTotal, aboveRate, repeats, overlap, noReference, flagged }, context };
}
export function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
export function buildQuestions(audit: Pick<AuditReport, 'items'>): string[] {
  const questions: string[] = [];
  for (const { row, match, flags } of audit.items) {
    for (const flag of flags) {
      if (flag.type === 'above-rate') questions.push(
        'For “' + row.description + '”, please confirm the rate basis and explain why the billed amount is above the selected CGHS reference of ₹' +
        roundMoney(flag.benchmarkRate ?? 0) + ' per unit. Does this reference apply to this hospital, beneficiary and service?');
      if (flag.type === 'repeat') questions.push(
        '“' + row.description + '” appears more than once. Please share the separate dates, orders and reports for each entry, and confirm that each charge relates to a distinct service.');
      if (flag.type === 'package-overlap') questions.push(
        'For “' + row.description + '”, please clarify whether it is separately chargeable or was included in the applicable “' +
        (match.item?.name ?? 'the selected reference') + '” package. Please point to the relevant package inclusion or separate order.');
      if (flag.type === 'qualifier-conflict') questions.push(
        'For “' + row.description + '”, please confirm the exact test qualifier (fasting, post-prandial, random or timed) and provide the matching tariff entry. The tool deliberately did not compare a differently qualified reference.');
      if (flag.type === 'possible-match') questions.push(
        'Please confirm the exact service represented by “' + row.description + '”. The closest reference match is “' +
        (match.item?.name ?? 'the selected reference') + '”, but the descriptions are not identical.');
      if (flag.type === 'no-rate') questions.push(
        'For “' + row.description + '”, please share the applicable tariff and explain which scheme, city category, hospital status, ward entitlement and treatment-date rules were used. The available reference could not be applied in this review.');
      if (flag.type === 'unmatched') questions.push(
        'For “' + row.description + '”, please provide the exact service/item code, detailed description, unit rate, quantity basis and the tariff or package term supporting the charge. This item is not covered by the current public reference subset.');
    }
  }
  return [...new Set(questions)];
}
export function buildLetter({ hospitalName = '', billNumber = '', questions = [] }: { hospitalName?: string; billNumber?: string; questions?: string[] } = {}): string {
  const hospital = hospitalName.trim() || '[Hospital name]';
  const bill = billNumber.trim() || '[Bill / invoice number]';
  const questionLines = questions.length
    ? questions.map((question, index) => (index + 1) + '. ' + question).join('\n\n')
    : 'I would appreciate an itemised explanation of the rates, quantities and services charged on this bill.';
  return 'Date: [Date]\n\nTo,\nThe Billing Department\n' + hospital +
    '\n\nSubject: Request for clarification of itemised bill ' + bill +
    '\n\nDear Billing Team,\n\nI am reviewing the itemised bill referenced above and request your help in understanding a few entries. I am not making an allegation; I would like to reconcile the charges with the services provided and the applicable tariff or package terms.\n\nPlease provide a written clarification and, where relevant, copies of the supporting tariff, service orders, investigation reports and package-inclusion details for the following points:\n\n' +
    questionLines + '\n\nPlease also confirm whether any package rate, concession, insurance/TPA arrangement or scheme-specific rule applied to this admission, and provide the detailed itemised bill if the current copy is incomplete.\n\nThank you for your assistance.\n\nYours faithfully,\n[Patient / authorised representative]\n[Contact details]';
}
