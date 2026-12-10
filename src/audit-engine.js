export function normalizeText(value = '') {
  return String(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length:b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}
export function similarity(left, right) {
  const a = normalizeText(left), b = normalizeText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const leftTokens = new Set(a.split(' ')), rightTokens = new Set(b.split(' '));
  const common = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const tokenScore = (2 * common) / (leftTokens.size + rightTokens.size);
  const characterScore = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  return Math.max(0, Math.min(1, tokenScore * .58 + characterScore * .42));
}
export function findBestMatch(description, benchmarks) {
  let best = null;
  for (const item of benchmarks) {
    const candidates = [item.name, ...(item.aliases || [])];
    const score = Math.max(...candidates.map((candidate) => similarity(description, candidate)));
    if (!best || score > best.score) best = { item, score };
  }
  return best;
}
export function getApplicableRate(item, context) {
  if (item.compareDisabled) return null;
  if (context.billContext === 'pmjay') return null;
  if (!context.treatmentDate || context.treatmentDate < '2025-10-13') return null;
  if (context.billContext === 'cghs' &&
      (context.eligibleBeneficiary !== 'yes' || context.empanelledHospital !== 'yes')) return null;
  if (!context.cityTier || !context.accreditation) return null;
  const tierRates = item.rates?.[context.cityTier];
  if (!tierRates) return null;
  const rate = tierRates[context.accreditation];
  return Number.isFinite(rate) ? rate : null;
}
function matchingItem(row, benchmarks) {
  const best = findBestMatch(row.description, benchmarks);
  if (best.score >= .78) return { ...best, matchLevel:'matched' };
  if (best.score >= .55) return { ...best, matchLevel:'possible' };
  return { ...best, matchLevel:'none' };
}
export function analyzeBill(rows, context, benchmarks) {
  const normalizedRows = rows.map((row, index) => ({
    ...row,
    id: row.id ?? 'row-' + (index + 1),
    quantity: Math.max(.01, Number(row.quantity) || 1),
    total: Math.max(0, Number(row.total) || 0),
    date: String(row.date || '').trim(),
    description: String(row.description || '').trim(),
  }));
  const items = normalizedRows.map((row) => {
    const match = matchingItem(row, benchmarks);
    const flags = [];
    if (match.matchLevel === 'matched') {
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
            difference, percent, benchmarkRate, expectedTotal,
          });
        } else {
          flags.push({
            type:'rate-ok', level:'good', title:'At or below selected reference',
            detail:'Billed average: ₹' + roundMoney(billedUnitRate) + ' per unit. Selected reference: ₹' +
              roundMoney(benchmarkRate) + ' per unit. This is a rate comparison only; it does not validate whether the service was required or correctly billed.',
            benchmarkRate, expectedTotal,
          });
        }
      }
      if (context.billContext === 'informational') {
        flags.push({
          type:'context', level:'info', title:'Informational comparison only',
          detail:'You selected private/self-pay. CGHS rates are not a universal private-hospital price cap and may not govern this bill.',
        });
      }
    } else if (match.matchLevel === 'possible') {
      flags.push({
        type:'possible-match', level:'info', title:'Possible reference match — confirm the item',
        detail:'Closest starter reference: ' + match.item.name + ' (' + Math.round(match.score * 100) +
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

  const groups = new Map();
  for (const entry of items) {
    const key = entry.match.matchLevel === 'matched'
      ? 'code:' + entry.match.item.code
      : 'text:' + normalizeText(entry.row.description);
    if (!key || key === 'text:') continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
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
      if (!packageEntry.match.item?.includedComponents || packageEntry.match.matchLevel !== 'matched') continue;
      for (const componentEntry of items) {
        if (componentEntry === packageEntry || componentEntry.match.matchLevel !== 'matched') continue;
        const isIncluded = packageEntry.match.item.includedComponents.some((name) =>
          similarity(name, componentEntry.match.item.name) > .82);
        const datesCompatible = !packageEntry.row.date || !componentEntry.row.date ||
          packageEntry.row.date === componentEntry.row.date;
        if (isIncluded && datesCompatible) componentEntry.flags.push({
          type:'package-overlap', level:'alert', title:'Possible package-component overlap',
          detail:componentEntry.match.item.name + ' is named within the CGHS description for ' +
            packageEntry.match.item.name + '. Ask whether it was already included in the applicable package, or separately ordered and payable in these circumstances.',
        });
      }
    }
  }

  const aboveRate = items.filter((item) => item.flags.some((flag) => flag.type === 'above-rate')).length;
  const repeats = items.filter((item) => item.flags.some((flag) => flag.type === 'repeat')).length;
  const overlap = items.filter((item) => item.flags.some((flag) => flag.type === 'package-overlap')).length;
  const noReference = items.filter((item) =>
    item.match.matchLevel !== 'matched' || item.flags.some((flag) => flag.type === 'no-rate')).length;
  const flagged = items.filter((item) =>
    item.flags.some((flag) => ['above-rate','repeat','package-overlap','possible-match'].includes(flag.type))).length;
  const billTotal = normalizedRows.reduce((sum, row) => sum + row.total, 0);
  return { items, summary:{ lineCount:items.length, billTotal, aboveRate, repeats, overlap, noReference, flagged }, context };
}
export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
export function buildQuestions(audit) {
  const questions = [];
  for (const { row, match, flags } of audit.items) {
    for (const flag of flags) {
      if (flag.type === 'above-rate') questions.push(
        'For “' + row.description + '”, please confirm the rate basis and explain why the billed amount is above the selected CGHS reference of ₹' +
        roundMoney(flag.benchmarkRate) + ' per unit. Does this reference apply to this hospital, beneficiary and service?');
      if (flag.type === 'repeat') questions.push(
        '“' + row.description + '” appears more than once. Please share the separate dates, orders and reports for each entry, and confirm that each charge relates to a distinct service.');
      if (flag.type === 'package-overlap') questions.push(
        'For “' + row.description + '”, please clarify whether it is separately chargeable or was included in the applicable “' +
        match.item.name + '” package. Please point to the relevant package inclusion or separate order.');
      if (flag.type === 'possible-match') questions.push(
        'Please confirm the exact service represented by “' + row.description + '”. The closest reference match is “' +
        match.item.name + '”, but the descriptions are not identical.');
      if (flag.type === 'no-rate') questions.push(
        'For “' + row.description + '”, please share the applicable tariff and explain which scheme, city category, hospital status, ward entitlement and treatment-date rules were used. The available reference could not be applied in this review.');
      if (flag.type === 'unmatched') questions.push(
        'For “' + row.description + '”, please provide the exact service/item code, detailed description, unit rate, quantity basis and the tariff or package term supporting the charge. This item is not covered by the current public reference subset.');
    }
  }
  return [...new Set(questions)];
}
export function buildLetter({ hospitalName = '', billNumber = '', questions = [] } = {}) {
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
