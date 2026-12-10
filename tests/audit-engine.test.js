import test from 'node:test';
import assert from 'node:assert/strict';
import { BENCHMARKS } from '../src/benchmark-data.js';
import { analyzeBill, buildLetter, buildQuestions, findBestMatch, getApplicableRate, normalizeText } from '../src/audit-engine.js';
import { parseBillText } from '../src/bill-parser.js';

const validCghs = { cityTier:'X', accreditation:'nabh', billContext:'cghs', treatmentDate:'2026-11-18', eligibleBeneficiary:'yes', empanelledHospital:'yes' };

test('normalization handles case, punctuation and spaces', () => {
  assert.equal(normalizeText('  CBC / Complete-Blood Count '), 'cbc complete blood count');
});
test('exact source alias matches with full score', () => {
  assert.equal(findBestMatch('OPD consultation', BENCHMARKS).score, 1);
});
test('fuzzy matcher ranks common OCR wording variants above unrelated items', () => {
  const likely = findBestMatch('Total leukocyte count TLC', BENCHMARKS);
  const unrelated = findBestMatch('Hospital room rent', BENCHMARKS);
  assert.ok(likely.score > unrelated.score);
  assert.equal(likely.item.code, 'LB008');
});
test('Tier I NABH consultation rate is source-listed amount', () => {
  const item = BENCHMARKS.find((row) => row.code === 'CN001');
  assert.equal(getApplicableRate(item, validCghs), 350);
});
test('Tier III laboratory rate is separate and Tier II is intentionally missing', () => {
  const item = BENCHMARKS.find((row) => row.code === 'LB001');
  assert.equal(getApplicableRate(item, { ...validCghs, cityTier:'Z' }), 80);
  assert.equal(getApplicableRate(item, { ...validCghs, cityTier:'Y' }), null);
});
test('CGHS rate difference is a flag, not a verdict', () => {
  const audit = analyzeBill([{ description:'OPD consultation', quantity:1, total:500 }], validCghs, BENCHMARKS);
  const flag = audit.items[0].flags.find((entry) => entry.type === 'above-rate');
  assert.ok(flag);
  assert.equal(flag.benchmarkRate, 350);
  assert.match(flag.title, /Above the selected CGHS reference/);
  assert.doesNotMatch(flag.title, /fraud|illegal|overcharged/i);
});
test('private/self-pay context adds informational-only warning', () => {
  const audit = analyzeBill([{ description:'OPD consultation', quantity:1, total:500 }], { ...validCghs, billContext:'informational' }, BENCHMARKS);
  assert.ok(audit.items[0].flags.some((entry) => entry.type === 'context'));
});
test('identical descriptions are flagged as possible repeats, not definite duplicate billing', () => {
  const audit = analyzeBill([
    { description:'Urine routine', quantity:1, total:100 },
    { description:'Urine routine', quantity:1, total:100 },
  ], validCghs, BENCHMARKS);
  assert.ok(audit.items.every((item) => item.flags.some((entry) => entry.type === 'repeat')));
});
test('CBC component overlap is raised only in CGHS context', () => {
  const rows = [
    { description:'CBC', quantity:1, total:300, date:'18/11/2026' },
    { description:'Haemoglobin', quantity:1, total:50, date:'18/11/2026' },
  ];
  const cghs = analyzeBill(rows, validCghs, BENCHMARKS);
  const privateBill = analyzeBill(rows, { ...validCghs, billContext:'informational' }, BENCHMARKS);
  assert.ok(cghs.items[1].flags.some((entry) => entry.type === 'package-overlap'));
  assert.ok(!privateBill.items[1].flags.some((entry) => entry.type === 'package-overlap'));
});
test('PM-JAY does not reuse CGHS as a substitute dataset', () => {
  const audit = analyzeBill([{ description:'OPD consultation', quantity:1, total:500 }], { ...validCghs, billContext:'pmjay' }, BENCHMARKS);
  assert.equal(audit.items[0].flags.some((entry) => entry.type === 'above-rate'), false);
  assert.match(audit.items[0].flags[0].detail, /AB-PMJAY/);
});
test('letter questions include source/rate context and do not allege misconduct', () => {
  const audit = analyzeBill([{ description:'OPD consultation', quantity:1, total:500 }], validCghs, BENCHMARKS);
  const questions = buildQuestions(audit);
  const letter = buildLetter({ hospitalName:'Demo Hospital', billNumber:'B-101', questions });
  assert.match(questions[0], /selected CGHS reference/);
  assert.match(letter, /Demo Hospital/);
  assert.match(letter, /not making an allegation/i);
});
test('CGHS comparison requires beneficiary, empanelment and in-period date', () => {
  const item = BENCHMARKS.find((row) => row.code === 'CN001');
  assert.equal(getApplicableRate(item, { ...validCghs, eligibleBeneficiary:'unsure' }), null);
  assert.equal(getApplicableRate(item, { ...validCghs, empanelledHospital:'no' }), null);
  assert.equal(getApplicableRate(item, { ...validCghs, treatmentDate:'2025-10-12' }), null);
});
test('bill parser reads quantity, unit rate and total from a text row', () => {
  const rows = parseBillText('OPD consultation 2 350 700');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantity, 2);
  assert.equal(rows[0].unitRate, 350);
  assert.equal(rows[0].total, 700);
});
test('bill parser reads amount-only rows and skips subtotal lines', () => {
  const rows = parseBillText('Urine routine 120\nSubtotal 120\nGrand Total 120');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].description, 'Urine routine');
});
test('different aliases for the same matched service are recognised as possible repeats', () => {
  const audit = analyzeBill([
    { description:'Haemoglobin', quantity:1, total:50 },
    { description:'Hb test', quantity:1, total:50 },
  ], validCghs, BENCHMARKS);
  assert.ok(audit.items.every((item) => item.flags.some((entry) => entry.type === 'repeat')));
});
test('fractional quantities are preserved for unit-based bill entries', () => {
  const audit = analyzeBill([{ description:'Urine routine', quantity:.5, total:40 }], { ...validCghs, billContext:'informational' }, BENCHMARKS);
  assert.equal(audit.items[0].row.quantity, .5);
  assert.equal(audit.summary.billTotal, 40);
});
test('unknown city and accreditation do not silently fall back to another rate', () => {
  const item = BENCHMARKS.find((row) => row.code === 'CN001');
  assert.equal(getApplicableRate(item, { ...validCghs, cityTier:'unknown' }), null);
  assert.equal(getApplicableRate(item, { ...validCghs, accreditation:'unknown' }), null);
});


test('expanded dataset contains 129 traceable entries and corrected Tier III pages',()=>{
  assert.equal(BENCHMARKS.length,129);
  assert.equal(BENCHMARKS.find((item)=>item.code==='CN001').page.Z,215);
  assert.equal(BENCHMARKS.find((item)=>item.code==='LB126').page.X,12);
  assert.equal(BENCHMARKS.find((item)=>item.code==='LB126').page.Z,219);
});
test('common new aliases map to the intended laboratory items',()=>{
  assert.equal(findBestMatch('HbA1c',BENCHMARKS).item.code,'LB122');
  assert.equal(findBestMatch('KFT',BENCHMARKS).item.code,'LB123');
  assert.equal(findBestMatch('SGPT',BENCHMARKS).item.code,'LB086');
  assert.equal(findBestMatch('lipid profile',BENCHMARKS).item.code,'LB125');
});
test('expanded reference values resolve separately for Tier I and Tier III',()=>{
  const item=BENCHMARKS.find((row)=>row.code==='LB122');
  assert.equal(getApplicableRate(item,validCghs),300);
  assert.equal(getApplicableRate(item,{...validCghs,cityTier:'Z'}),240);
});
test('inpatient consultation is text-matched but not price-compared without ward applicability',()=>{
  const item=BENCHMARKS.find((row)=>row.code==='CN002');
  assert.equal(getApplicableRate(item,validCghs),null);
  const audit=analyzeBill([{description:'Consultation for Inpatients',quantity:1,total:500}],validCghs,BENCHMARKS);
  assert.match(audit.items[0].flags[0].title,/Ward applicability not modelled/);
  assert.ok(buildQuestions(audit).some((question)=>/ward entitlement/.test(question)));
});
test('unmatched bill entries generate a practical tariff-evidence question',()=>{
  const audit=analyzeBill([{description:'Disposable syringe',quantity:1,total:60}],validCghs,BENCHMARKS);
  assert.ok(audit.items[0].flags.some((flag)=>flag.type==='unmatched'));
  assert.ok(buildQuestions(audit).some((question)=>question.includes('exact service/item code')));
});
test('matched but non-applicable scheme entries generate a clarification question',()=>{
  const audit=analyzeBill([{description:'OPD consultation',quantity:1,total:500}],{...validCghs,billContext:'pmjay'},BENCHMARKS);
  assert.ok(buildQuestions(audit).some((question)=>/which scheme/.test(question)));
});


test('parser strips a consistent serial-number column from bill entries',()=>{
  const rows=parseBillText([
    '1 CBC 1 300 300',
    '2 OPD consultation 1 350 350',
    '3 Urine routine 1 100 100',
  ].join('\n'));
  assert.equal(rows.length,3);
  assert.deepEqual(rows.map((row)=>row.description),['CBC','OPD consultation','Urine routine']);
  assert.deepEqual(rows.map((row)=>row.serialNumber),['1','2','3']);
});

test('parser does not strip a genuine leading number from 12 Lead ECG',()=>{
  const rows=parseBillText([
    '12 Lead ECG 1 500 500',
    'Urine routine 1 100 100',
    'OPD consultation 1 350 350',
  ].join('\n'));
  assert.equal(rows[0].description,'12 Lead ECG');
});

test('parser strips serials while preserving a service name that starts with a number',()=>{
  const rows=parseBillText([
    '1 12 Lead ECG 1 500 500',
    '2 OPD consultation 1 350 350',
    '3 Urine routine 1 100 100',
  ].join('\n'));
  assert.equal(rows[0].description,'12 Lead ECG');
  assert.equal(rows[0].serialNumber,'1');
});

test('parser joins a wrapped description to the preceding amount-bearing row',()=>{
  const rows=parseBillText([
    '1 CBC, TLC, DLC, 1 300 300',
    'platelet, ESR and peripheral smear)',
    '2 OPD consultation 1 350 350',
    '3 Urine routine 1 100 100',
  ].join('\n'));
  assert.equal(rows[0].description,'CBC, TLC, DLC, platelet, ESR and peripheral smear)');
  assert.equal(rows[0].serialNumber,'1');
  assert.equal(rows[1].description,'OPD consultation');
  assert.equal(rows[1].serialNumber,'2');
});

test('word-order differences and generic extra words still produce a strong OPD match',()=>{
  const match=findBestMatch('OPD Consultation - General Physician',BENCHMARKS);
  assert.equal(match.item.code,'CN001');
  assert.ok(match.score>=0.9);
  const audit=analyzeBill([{description:'Consultation OPD',quantity:1,total:500}],validCghs,BENCHMARKS);
  assert.equal(audit.items[0].match.matchLevel,'matched');
});

test('wrapped CBC components identify the complete haemogram entry',()=>{
  const match=findBestMatch('CBC, TLC, DLC, platelet, ESR and peripheral smear',BENCHMARKS);
  assert.equal(match.item.code,'LB012');
  assert.ok(match.score>=0.9);
});

test('fasting and post-prandial qualifiers cannot cross-match',()=>{
  const fastingOnly=[{
    code:'FBS-1',name:'Fasting blood glucose',aliases:['FBS'],
    rates:{X:{nabh:100}},page:{X:7},
  }];
  const audit=analyzeBill([
    {id:'qualifier-row',description:'Post-prandial blood sugar',quantity:1,total:250},
  ],validCghs,fastingOnly);
  assert.equal(audit.items[0].match.matchLevel,'none');
  assert.equal(audit.items[0].match.qualifierMismatch,true);
  assert.ok(audit.items[0].flags.some((flag)=>flag.type==='qualifier-conflict'));
  assert.equal(audit.items[0].flags.some((flag)=>flag.type==='above-rate'),false);
});

test('possible matches are not price-compared until the user confirms the service',()=>{
  const mockBenchmarks=[{
    code:'CBC-PANEL',name:'CBC Panel',aliases:['CBC'],
    rates:{X:{nabh:300}},page:{X:7},
  }];
  const row={id:'review-row',description:'CBC panel extended',quantity:2,total:1800};
  const pending=analyzeBill([row],validCghs,mockBenchmarks);
  assert.equal(pending.items[0].match.matchLevel,'possible');
  assert.equal(pending.items[0].flags.some((flag)=>flag.type==='above-rate'),false);

  const confirmed=analyzeBill([row],validCghs,mockBenchmarks,{'review-row':'CBC-PANEL'});
  const comparison=confirmed.items[0].flags.find((flag)=>flag.type==='above-rate');
  assert.ok(comparison);
  assert.equal(confirmed.items[0].match.userConfirmed,true);
  assert.equal(comparison.billedUnitRate,900);
  assert.equal(comparison.benchmarkRate,300);
  assert.equal(comparison.expectedTotal,600);
  assert.equal(comparison.difference,1200);
});


test('fasting and post-prandial glucose are not flagged as repeat entries',()=>{
  const audit=analyzeBill([
    {description:'Blood Glucose Fasting',quantity:1,total:150},
    {description:'Blood Glucose Postprandial',quantity:2,total:360},
  ],validCghs,BENCHMARKS);
  assert.equal(audit.items[0].match.item.code,'LB055');
  assert.equal(audit.items[1].match.item.code,'LB055');
  assert.equal(audit.items[0].match.matchLevel,'matched');
  assert.equal(audit.items[1].match.matchLevel,'matched');
  assert.ok(!audit.items[0].flags.some((flag)=>flag.type==='repeat'));
  assert.ok(!audit.items[1].flags.some((flag)=>flag.type==='repeat'));
  assert.equal(audit.items[0].flags.find((flag)=>flag.type==='above-rate').benchmarkRate,40);
  assert.equal(audit.items[1].flags.find((flag)=>flag.type==='above-rate').expectedTotal,80);
});

test('Sugar test (F) is a possible fasting-glucose match and waits for confirmation',()=>{
  const audit=analyzeBill([
    {id:'sugar-f',description:'Sugar test (F)',quantity:1,total:180},
  ],validCghs,BENCHMARKS);
  assert.equal(audit.items[0].match.item.code,'LB055');
  assert.equal(audit.items[0].match.matchLevel,'possible');
  assert.ok(audit.items[0].flags.some((flag)=>flag.type==='possible-match'));
  assert.equal(audit.items[0].flags.some((flag)=>flag.type==='above-rate'),false);
});


test('urine routine examination is a strong curated alias for the CGHS urine routine row',()=>{
  const match=findBestMatch('Urine Routine Examination',BENCHMARKS);
  assert.equal(match.item.code,'LB001');
  assert.equal(match.score,1);
  const audit=analyzeBill([
    {description:'Urine Routine Examination',quantity:1,total:150},
  ],validCghs,BENCHMARKS);
  assert.equal(audit.items[0].match.matchLevel,'matched');
  assert.equal(audit.items[0].flags.find((flag)=>flag.type==='above-rate').benchmarkRate,100);
});


test('the 15-line fictional hospital bill parses cleanly and produces the expected audit states',()=>{
  const documentText=[
    'SUNRISE CITY HOSPITAL (FICTIONAL)',
    '12 Test Road, Sample Nagar - 000000 | Ph: 00000 00000 | TEST DOCUMENT - NOT A REAL BILL',
    'ITEMISED HOSPITAL BILL',
    'Bill No: TEST-0001',
    'Patient: Test Patient',
    'Bill Date: 12/12/2026',
    'UHID: XXXX-0000',
    'Date of Service: 12/12/2026',
    'Ward: General',
    'Sr Description Qty Rate (Rs) Amount (Rs)',
    '1 OPD Consultation - General Physician 1 500 500',
    '2 Complete Blood Count (CBC) 1 450 450',
    '3 Complete Blood Count (CBC) 1 450 450',
    '4 Blood Glucose Fasting 1 150 150',
    '5 Blood Glucose Postprandial 2 180 360',
    '6 HbA1c 1 700 700',
    '7 Lipid Profile 1 900 900',
    '8 Serum Creatinine 1 300 300',
    '9 Liver Function Test (LFT) 1 1200 1200',
    '10 Thyroid Stimulating Hormone (TSH) 1 600 600',
    '11 Urine Routine Examination 1 150 150',
    '12 Sugar test (F) 1 180 180',
    '13 MRI Brain Plain 1 6500 6500',
    '14 Room Rent - General Ward (1 day) 1 2500 2500',
    '15 Tab Paracetamol 500mg x 10 1 25 25',
    'TOTAL Rs 14965.00',
  ].join('\n');

  const rows=parseBillText(documentText);
  assert.equal(rows.length,15);
  assert.equal(rows.reduce((sum,row)=>sum+row.total,0),14965);
  assert.deepEqual(rows.map((row)=>row.serialNumber),Array.from({length:15},(_,index)=>String(index+1)));
  assert.equal(rows[0].description,'OPD Consultation - General Physician');
  assert.equal(rows[1].description,'Complete Blood Count (CBC)');
  assert.equal(rows[4].quantity,2);
  assert.equal(rows[4].unitRate,180);
  assert.equal(rows[4].total,360);
  assert.equal(rows[14].description,'Tab Paracetamol 500mg x 10');
  assert.ok(rows.every((row)=>!/^\\d{1,3}\\s+/.test(row.description)));

  const informational={...validCghs,billContext:'informational'};
  const audit=analyzeBill(rows,informational,BENCHMARKS);
  const expectedCodes=['CN001','LB012','LB012','LB055','LB055','LB122','LB125','LB058','LB124',null,'LB001','LB055',null,null,null];
  assert.deepEqual(audit.items.map((entry)=>entry.match.matchLevel==='none'?null:entry.match.item.code),expectedCodes);
  assert.equal(audit.items[11].match.matchLevel,'possible');
  assert.equal(audit.items[11].flags.some((flag)=>flag.type==='above-rate'),false);
  assert.equal(audit.summary.aboveRate,10);
  assert.equal(audit.summary.repeats,2);
  assert.equal(audit.summary.noReference,4);
  assert.ok(audit.items[0].flags.some((flag)=>flag.type==='context'));
  assert.ok(!audit.items[3].flags.some((flag)=>flag.type==='repeat'));
  assert.ok(!audit.items[4].flags.some((flag)=>flag.type==='repeat'));
});
