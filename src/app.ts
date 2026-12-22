type AuditEngineModule = typeof import('./audit-engine.js');
type BenchmarkDataModule = typeof import('./benchmark-data.js');

let auditEnginePromise: Promise<AuditEngineModule> | null = null;
let benchmarkDataPromise: Promise<BenchmarkDataModule> | null = null;
let auditEngineModule: AuditEngineModule | null = null;

function loadAuditEngine(): Promise<AuditEngineModule> {
  if (!auditEnginePromise) {
    auditEnginePromise = import('./audit-engine.js').then((module) => {
      auditEngineModule = module;
      return module;
    });
  }
  return auditEnginePromise;
}
function loadBenchmarkData(): Promise<BenchmarkDataModule> {
  if (!benchmarkDataPromise) benchmarkDataPromise = import('./benchmark-data.js');
  return benchmarkDataPromise;
}
import { parseBillText } from './bill-parser.js';
import type { AppState, AuditContext, AuditFlagType, AuditReport, BillRow, TesseractWorker } from './types.js';

// Preserve the existing selector-based UI while checking that expected markup exists.
const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error('Required page element not found: ' + selector);
  return element as T;
};
const state: AppState = { rows: [], audit: null, confirmedMatches: {}, tesseractWorker: null, processingToken: 0, progressCallback: () => {} };
const els = {
  file: $('#billFile') as HTMLInputElement,
  drop: $('#dropZone'),
  status: $('#fileStatus'),
  progress: $('#progressWrap'),
  progressBar: $('#progressBar'),
  progressText: $('#progressText'),
  text: $('#extractedText') as HTMLTextAreaElement,
  parse: $('#parseText') as HTMLButtonElement,
  message: $('#parseMessage'),
  table: $('#lineItems') as HTMLTableSectionElement,
  count: $('#lineCount'),
  validation: $('#validationMessage'),
  results: $('#results'),
  summary: $('#summaryCards'),
  findings: $('#findingsList'),
  questions: $('#questionsSheet'),
  letter: $('#letterOutput'),
  toast: $('#toast'),
};

interface TesseractModule {
  createWorker(language: string, oem: number, options: {
    logger: (message: { status: string; progress?: number }) => void;
  }): Promise<TesseractWorker>;
}
interface PdfViewport { width: number; height: number; }
interface PdfPage {
  getTextContent(): Promise<{ items: Array<{ str: string; hasEOL?: boolean }> }>;
  getViewport(options: { scale: number }): PdfViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): { promise: Promise<unknown> };
}
interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}
interface PdfJsModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: { data: ArrayBuffer }): { promise: Promise<PdfDocument> };
}
function escapeHtml(value: unknown = ''): string {
  const entities: Record<string, string> = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  return String(value).replace(/[&<>"']/g, (character) => entities[character]);
}
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
}
function setFileStatus(message: string, ok = false): void {
  els.status.innerHTML = '<span class="status-dot ' + (ok ? 'ok' : '') + '"></span><span>' + escapeHtml(message) + '</span>';
}
function setProgress(percent: number, message: string): void {
  els.progress.hidden = false;
  els.progressBar.style.width = Math.max(0, Math.min(100, percent)) + '%';
  els.progressText.textContent = message;
}
function hideProgress(): void { els.progress.hidden = true; }

async function loadScript<T>(src: string, globalName: string): Promise<T> {
  const globals = window as unknown as Record<string, unknown>;
  if (globals[globalName]) return globals[globalName] as T;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error('The document-reading library could not load. Check your internet connection and try again.'));
    document.head.append(script);
  });
  if (!globals[globalName]) throw new Error('The document-reading library loaded, but its browser API was not found.');
  return globals[globalName] as T;
}
async function getTesseractWorker(): Promise<TesseractWorker> {
  if (state.tesseractWorker) return state.tesseractWorker;
  const tesseract = await loadScript<TesseractModule>('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', 'Tesseract');
  state.tesseractWorker = await tesseract.createWorker('eng', 1, {
    logger: (message) => {
      if (message.status === 'recognizing text') state.progressCallback(Math.round((message.progress || 0) * 100));
    },
  });
  return state.tesseractWorker;
}
async function ocrCanvas(canvas: HTMLCanvasElement, onProgress: (percent: number) => void = () => {}): Promise<string> {
  state.progressCallback = onProgress;
  const worker = await getTesseractWorker();
  const result = await worker.recognize(canvas);
  return result.data.text || '';
}
async function readImage(file: File, token: number): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1.8, 2400 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not prepare the image for text recognition.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.();
  return ocrCanvas(canvas, (percent) => {
    if (token === state.processingToken) setProgress(15 + percent * 0.8, 'Reading image text… ' + percent + '%');
  });
}
async function readPdf(file: File, token: number): Promise<string> {
  // @ts-expect-error PDF.js is loaded from its public CDN at runtime, not a local package.
  const pdfjs = await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs') as unknown as PdfJsModule;
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';
  const bytes = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const pages = Math.min(pdf.numPages, 8);
  const output: string[] = [];
  try {
    for (let pageNo = 1; pageNo <= pages; pageNo++) {
      if (token !== state.processingToken) return '';
      setProgress((pageNo - 1) / pages * 100, 'Reading PDF page ' + pageNo + ' of ' + pages + '…');
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      let pageText = content.items.map((item) => item.str + (item.hasEOL ? '\n' : ' '))
        .join('').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (pageText.length < 35) {
        const viewport = page.getViewport({ scale: 1.8 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) throw new Error('This browser could not prepare the PDF page for text recognition.');
        await page.render({ canvasContext, viewport }).promise;
        pageText = await ocrCanvas(canvas, (percent) => {
          if (token === state.processingToken) {
            setProgress(((pageNo - 1) / pages * 100) + percent / pages, 'OCR page ' + pageNo + ' of ' + pages + '… ' + percent + '%');
          }
        });
      }
      if (pageText) output.push('--- Page ' + pageNo + ' ---\n' + pageText);
    }
    if (pdf.numPages > pages) output.push('\n[Only the first ' + pages + ' pages were processed in this browser session. Remaining pages were not read.]');
    return output.join('\n\n');
  } finally {
    await pdf.destroy();
  }
}
async function processFile(file?: File | null): Promise<void> {
  if (!file) return;
  const token = ++state.processingToken;
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  const fallbackTypes: Record<string, string> = { pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp' };
  const type = file.type || fallbackTypes[extension] || '';
  if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(type)) {
    setFileStatus('Unsupported file type. Use a PDF, JPG, PNG or WebP image.');
    return;
  }
  if (!file.size) { setFileStatus('This file is empty. Choose another PDF or image.'); return; }
  if (file.size > 20 * 1024 * 1024) { setFileStatus('File is larger than 20 MB. Choose a smaller file.'); return; }
  state.rows = [];
  state.audit = null;
  renderRows();
  els.results.hidden = true;
  els.message.textContent = '';
  setFileStatus('Selected ' + file.name + ' · ' + (file.size / 1024 / 1024).toFixed(1) + ' MB');
  setProgress(3, 'Preparing document…');
  try {
    const text = type === 'application/pdf' ? await readPdf(file, token) : await readImage(file, token);
    if (token !== state.processingToken) return;
    els.text.value = text;
    setProgress(100, 'Text extraction finished. Review the text for OCR mistakes.');
    setFileStatus('Text extracted from ' + file.name + '. Review it below.', true);
    els.text.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast('Text extraction finished. Check all amounts before parsing.');
  } catch (error) {
    if (token !== state.processingToken) return;
    console.error(error);
    const message = error instanceof Error ? error.message : 'Could not read this file.';
    setFileStatus(message);
    setProgress(0, 'Extraction failed. Check the file and connection, then try again.');
    showToast(message);
  }
}
function newId(): string { return 'line-' + Date.now() + '-' + Math.random().toString(16).slice(2, 7); }
function addRow(row: Partial<BillRow> = {}): void {
  state.confirmedMatches = {};
  state.rows.push({ id:newId(), description:'', quantity:1, total:'', date:'', ...row });
  renderRows();
}
function renderRows(): void {
  if (!state.rows.length) {
    els.table.innerHTML = '<tr class="empty-row"><td colspan="5">No entries yet. Upload a bill or add a line manually.</td></tr>';
  } else {
    els.table.innerHTML = state.rows.map((row) =>
      '<tr data-id="' + escapeHtml(row.id) + '">' +
      '<td><div class="line-description-wrap">' +
      (row.serialNumber != null && row.serialNumber !== '' ? '<span class="line-serial" aria-label="Serial number ' + escapeHtml(row.serialNumber) + '" title="Serial number ' + escapeHtml(row.serialNumber) + '">' + escapeHtml(row.serialNumber) + '.</span>' : '') +
      '<input aria-label="Item or service" data-field="description" value="' + escapeHtml(row.description) + '" placeholder="e.g. Complete blood count" /></div></td>' +
      '<td><input aria-label="Quantity" data-field="quantity" inputmode="decimal" type="number" min="0.01" step="0.01" value="' + escapeHtml(row.quantity) + '" /></td>' +
      '<td><input aria-label="Billed total" data-field="total" inputmode="decimal" type="number" min="0" step="0.01" value="' + escapeHtml(row.total) + '" placeholder="0.00" /></td>' +
      '<td><input aria-label="Date" data-field="date" type="text" value="' + escapeHtml(row.date || '') + '" placeholder="DD/MM/YYYY" /></td>' +
      '<td><button type="button" class="remove-line" aria-label="Remove line" title="Remove line" data-remove="' + escapeHtml(row.id) + '">×</button></td></tr>'
    ).join('');
  }
  els.count.textContent = state.rows.length + ' line item' + (state.rows.length === 1 ? '' : 's');
}
async function syncLetter(): Promise<void> {
  let engine: AuditEngineModule;
  try { engine = await loadAuditEngine(); }
  catch { showToast('The letter helper could not load. Please try again.'); return; }
  const questions = state.audit ? engine.buildQuestions(state.audit) : [];
  const list = questions.length ? questions.map((q) => '<li>' + escapeHtml(q) + '</li>').join('')
    : '<li>No automated questions were triggered. You can still request an explanation of any unclear item.</li>';
  els.questions.innerHTML = '<h4>Questions to ask</h4><ul>' + list + '</ul>';
  els.letter.textContent = engine.buildLetter({
    hospitalName: $<HTMLInputElement>('#hospitalName').value,
    billNumber: $<HTMLInputElement>('#billNumber').value,
    questions,
  });
}
function money(value: unknown): string {
  return '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits:2 });
}
function renderResults(audit: AuditReport): void {
  const summary = audit.summary;
  const cards = [
    ['BILL TOTAL', money(summary.billTotal), 'Sum of the entered line items'],
    ['ENTRIES TO CHECK', summary.flagged, 'Possible issues or uncertain matches'],
    ['ABOVE REFERENCE', summary.aboveRate, 'Only where a selected rate applies'],
    ['NO REFERENCE', summary.noReference, 'Not covered by this starter dataset'],
  ];
  els.summary.innerHTML = cards.map((entry) =>
    '<div class="summary-card"><span class="summary-label">' + entry[0] + '</span><strong>' + entry[1] +
    '</strong><small>' + entry[2] + '</small></div>'
  ).join('');
  $('#resultsSummary').textContent = summary.lineCount + ' entries reviewed · ' + money(summary.billTotal) +
    ' total across entered lines. This report is a prompt for verification, not a verdict.';
  const icons: Record<AuditFlagType, string> = { 'above-rate':'₹', repeat:'↻', 'package-overlap':'⊕', 'possible-match':'?', 'qualifier-conflict':'!', 'no-rate':'—', unmatched:'⌕', context:'i', 'rate-ok':'✓' };
  els.findings.innerHTML = audit.items.map((entry) => {
    const benchmark = entry.match.matchLevel === 'matched' ? entry.match.item : null;
    const alert = entry.flags.some((flag) => flag.level === 'alert');
    const good = entry.flags.some((flag) => flag.level === 'good');
    const meta = entry.match.item
      ? entry.match.item.code + ' · ' + Math.round(entry.match.score * 100) + '% ' +
        (entry.match.userConfirmed ? 'user-confirmed' : entry.match.matchLevel === 'possible' ? 'possible match' : 'match')
      : Math.round(entry.match.score * 100) + '% closest text match';
    const priceFlag = entry.flags.find((flag) => flag.type === 'above-rate' || flag.type === 'rate-ok');
    const explanationFlags = entry.flags.filter((flag) => !['above-rate', 'rate-ok'].includes(flag.type));
    const details = explanationFlags.map((flag) => flag.title + '. ' + flag.detail).join(' ');
    const explanation = details
      ? '<div class="finding-explanation"><span class="finding-section-label">WHY THIS APPEARS</span><p>' +
        escapeHtml(details) + '</p></div>'
      : '';
    const questions = auditEngineModule?.buildQuestions({ items:[entry] }) ?? [];
    const questionText = questions.length
      ? questions.join(' ')
      : 'Please confirm that this service was provided, the quantity is correct and the billed amount follows the applicable tariff.';
    const pendingItem = entry.match.matchLevel === 'possible' ? entry.match.item : null;
    const pendingMatch = pendingItem !== null;
    const qualifierConflict = Boolean(entry.match.qualifierMismatch);
    const quantity = Number(entry.row.quantity);
    const billedUnitRate = quantity > 0 ? Number(entry.row.total) / quantity : Number(entry.row.total);
    const unitComparison = priceFlag
      ? '<span class="finding-unit-comparison">' + money(billedUnitRate) + ' per unit billed vs ' +
        money(priceFlag.benchmarkRate) + ' per unit selected CGHS reference' +
        (Number(entry.row.quantity) !== 1 ? ' · Quantity: ' + escapeHtml(entry.row.quantity) : '') + '</span>'
      : '';
    const conclusion = pendingMatch
      ? '<div class="finding-conclusion is-pending">' +
        '<span class="finding-section-label">REVIEW CONCLUSION</span>' +
        '<strong>Possible match: please confirm</strong>' +
        '<span class="finding-reference-line">Closest reference: <b>' + escapeHtml(pendingItem?.name ?? 'the selected reference') +
        '</b> · ' + Math.round(entry.match.score * 100) + '% text match</span>' +
        '<small>No price comparison has been made. Confirm only if this is the same service shown on the bill.</small>' +
        '<button type="button" class="button button-primary button-small finding-match-confirm" data-confirm-match="' +
        escapeHtml(entry.row.id) + '" data-match-code="' + escapeHtml(pendingItem?.code ?? '') +
        '">Yes, same service — compare</button></div>'
      : qualifierConflict
        ? '<div class="finding-conclusion is-conflict">' +
          '<span class="finding-section-label">REVIEW CONCLUSION</span>' +
          '<strong>Not compared: test qualifier differs</strong>' +
          '<span class="finding-reference-line">Closest reference: <b>' +
          escapeHtml(entry.match.item?.name || 'No compatible reference') + '</b></span>' +
          '<small>The bill and reference use different fasting, post-prandial, random or timed wording. CheckMyBill has not compared their prices.</small>' +
          '</div>'
      : priceFlag
        ? '<div class="finding-conclusion ' + (priceFlag.type === 'above-rate'
            ? (audit.context.billContext === 'informational' ? 'is-informational' : 'is-above')
            : 'is-within') + '">' +
          '<span class="finding-section-label">' +
          (audit.context.billContext === 'informational' ? 'INFORMATIONAL CGHS COMPARISON' : 'REVIEW CONCLUSION') +
          '</span>' +
          '<strong>' + (priceFlag.type === 'above-rate'
            ? money(priceFlag.difference) + (audit.context.billContext === 'informational'
              ? ' higher than CGHS reference (informational only)'
              : ' above the selected reference (total difference)')
            : 'At or below the selected reference') + '</strong>' +
          '<span class="finding-reference-line">Selected CGHS reference: <b>' + money(priceFlag.expectedTotal) +
          '</b> total · ' + money(priceFlag.benchmarkRate) + ' per unit</span>' +
          unitComparison +
          '<small>' + (audit.context.billContext === 'informational'
            ? 'This CGHS amount is an informational comparison only. It is not a private-hospital tariff or proof of overcharging.'
            : 'This is a reference comparison, not proof of an incorrect charge or a universal private-hospital price cap.') + '</small>' +
          '</div>'
        : '<div class="finding-conclusion is-unavailable">' +
          '<span class="finding-section-label">REVIEW CONCLUSION</span>' +
          '<strong>' + (benchmark ? 'No applicable reference rate to compare' : 'No close reference match found') + '</strong>' +
          '<small>' + (benchmark
            ? 'The selected reference could not be applied using the information and coverage available.'
            : 'This description is not covered by the current reference subset.') + '</small>' +
          '</div>';
    const reference = benchmark
      ? '<p class="finding-source">Source: ' + escapeHtml(benchmark.name) + ' (' + escapeHtml(benchmark.code) +
        ') · CGHS ' + escapeHtml(audit.context.cityTier || '—') + ' category · Printed page ' +
        escapeHtml(benchmark.page?.[audit.context.cityTier] ?? '—') + '.</p>' : '';
    return '<article class="finding"><span class="finding-icon ' + (alert ? 'alert' : good ? 'good' : 'info') + '">' +
      (entry.flags[0] ? icons[entry.flags[0].type] : 'i') + '</span><div class="finding-content">' +
      '<h4>' + (entry.row.serialNumber != null && entry.row.serialNumber !== ''
        ? '<span class="finding-serial" aria-label="Serial number ' + escapeHtml(entry.row.serialNumber) + '" title="Serial number ' + escapeHtml(entry.row.serialNumber) + '">' + escapeHtml(entry.row.serialNumber) + '.</span>' : '') +
        escapeHtml(entry.row.description) + '</h4>' +
      '<div class="finding-billed-price"><span>HOSPITAL BILLED</span><strong>' + money(entry.row.total) + '</strong></div>' +
      conclusion +
      '<div class="finding-question"><span class="finding-section-label">QUESTION TO ASK</span><p>' +
      escapeHtml(questionText) + '</p></div>' +
      explanation +
      reference + '<span class="finding-meta">' + escapeHtml(meta) + '</span></div></article>';
  }).join('') || '<p>No line items were available to review.</p>';
  syncLetter();
  els.results.hidden = false;
  els.results.scrollIntoView({ behavior:'smooth', block:'start' });
}
function getAuditContext(): AuditContext {
  return {
    cityTier: $<HTMLSelectElement>('#cityTier').value as AuditContext['cityTier'],
    accreditation: $<HTMLSelectElement>('#accreditation').value as AuditContext['accreditation'],
    billContext: $<HTMLSelectElement>('#billContext').value as AuditContext['billContext'],
    treatmentDate: $<HTMLInputElement>('#treatmentDate').value,
    eligibleBeneficiary: $<HTMLSelectElement>('#eligibleBeneficiary').value as AuditContext['eligibleBeneficiary'],
    empanelledHospital: $<HTMLSelectElement>('#empanelledHospital').value as AuditContext['empanelledHospital'],
  };
}
async function runAudit(): Promise<void> {
  const validation: string[] = [];
  if (!state.rows.length) validation.push('Add at least one bill entry.');
  if (!$<HTMLSelectElement>('#cityTier').value) validation.push('Select a hospital city category or choose Not sure.');
  if (!$<HTMLSelectElement>('#accreditation').value) validation.push('Select hospital accreditation/type or choose Not sure.');
  if (!$<HTMLInputElement>('#treatmentDate').value) validation.push('Select the treatment or discharge date.');
  if (state.rows.some((row) => !String(row.description || '').trim() || !(Number(row.quantity) > 0) || !(Number(row.total) > 0))) {
    validation.push('Every row needs a description, quantity above zero and billed total greater than zero.');
  }
  if (validation.length) {
    els.results.hidden = true;
    els.validation.textContent = validation.join(' ');
    return;
  }
  els.validation.textContent = '';
  const context = getAuditContext();
  try {
    const [engine, benchmarkData] = await Promise.all([loadAuditEngine(), loadBenchmarkData()]);
    state.audit = engine.analyzeBill(state.rows, context, benchmarkData.BENCHMARKS, state.confirmedMatches);
    renderResults(state.audit);
  } catch {
    els.validation.textContent = 'The review engine could not load. Check your internet connection and try again.';
  }
}
function loadSample(): void {
  state.confirmedMatches = {};
  state.processingToken++;
  els.file.value = '';
  hideProgress();
  setFileStatus('Fictional demo bill loaded.');
  $<HTMLSelectElement>('#cityTier').value = 'X';
  $<HTMLSelectElement>('#accreditation').value = 'nabh';
  $<HTMLSelectElement>('#billContext').value = 'cghs';
  $<HTMLInputElement>('#treatmentDate').value = '2026-11-18';
  $<HTMLSelectElement>('#eligibleBeneficiary').value = 'yes';
  $<HTMLSelectElement>('#empanelledHospital').value = 'yes';
  $('#cghsFields').hidden = false;
  state.rows = [
    { id:newId(), description:'OPD consultation', quantity:1, total:500, date:'18/11/2026' },
    { id:newId(), description:'CBC', quantity:1, total:900, date:'18/11/2026' },
    { id:newId(), description:'Haemoglobin test', quantity:1, total:180, date:'18/11/2026' },
    { id:newId(), description:'TLC test', quantity:1, total:220, date:'18/11/2026' },
    { id:newId(), description:'Urine routine', quantity:1, total:150, date:'18/11/2026' },
    { id:newId(), description:'Disposable syringe', quantity:2, total:120, date:'18/11/2026' },
  ];
  els.text.value = 'SAMPLE BILL — FICTIONAL DATA ONLY\nOPD consultation 1 500 500\nCBC 1 900 900\nHaemoglobin test 1 180 180\nTLC test 1 220 220\nUrine routine 1 150 150\nDisposable syringe 2 60 120';
  renderRows();
  state.audit = null;
  $<HTMLInputElement>('#hospitalName').value = 'Example City Hospital';
  $<HTMLInputElement>('#billNumber').value = 'DEMO-2026-041';
  els.results.hidden = true;
  showToast('Fictional sample loaded. Run the review to see how flags work.');
  $('#auditor').scrollIntoView({ behavior:'smooth' });
}
function downloadCsv(): void {
  if (!state.audit) return;
  const rows: unknown[][] = [['Bill serial no.','Description','Quantity','Billed total INR','Bill date','Reference candidate / confirmed match','Reference code','Match confidence %','Match status','Flags']];
  for (const entry of state.audit.items) {
    const matchStatus = entry.match.userConfirmed ? 'User confirmed'
      : entry.match.matchLevel === 'matched' ? 'Automatic strong match'
      : entry.match.matchLevel === 'possible' ? 'Possible — unconfirmed'
      : entry.match.qualifierMismatch ? 'Qualifier conflict — not compared'
      : 'No close match';
    rows.push([entry.row.serialNumber ?? '',entry.row.description,entry.row.quantity,entry.row.total,entry.row.date,
      entry.match.item?.name || '',entry.match.item?.code || '',Math.round(entry.match.score * 100),matchStatus,
      entry.flags.map((flag) => flag.title).join('; ')]);
  }
  const safeCell = (cell: unknown): string => {
    const value = String(cell ?? '');
    const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const csv = '\uFEFF' + rows.map((row) => row.map(safeCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type:'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'checkmybill-review.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

els.file.addEventListener('change', (event) => {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  processFile(file);
  input.value = '';
});
els.drop.addEventListener('dragover', (event) => { event.preventDefault(); els.drop.classList.add('drag-over'); });
els.drop.addEventListener('dragleave', () => els.drop.classList.remove('drag-over'));
els.drop.addEventListener('drop', (event) => {
  event.preventDefault();
  els.drop.classList.remove('drag-over');
  processFile(event.dataTransfer?.files?.[0]);
});
els.parse.addEventListener('click', () => {
  const rows = parseBillText(els.text.value);
  if (!rows.length) {
    els.message.textContent = 'No clear line items found. Add them manually below.';
    return;
  }
  state.confirmedMatches = {};
  state.rows = rows.map((row) => ({ id:newId(), ...row }));
  state.audit = null;
  renderRows();
  els.results.hidden = true;
  els.message.textContent = 'Created ' + rows.length + ' draft entries. Verify every amount and quantity.';
  showToast('Draft line items created. Check every amount before review.');
});
els.table.addEventListener('input', (event) => {
  if (!(event.target instanceof Element)) return;
  const input = event.target.closest<HTMLInputElement>('input[data-field]');
  if (!input) return;
  const row = state.rows.find((item) => item.id === input.closest('tr')?.dataset.id);
  if (row) {
    const field = input.dataset.field;
    if (field === 'description') row.description = input.value;
    else if (field === 'quantity') row.quantity = input.value;
    else if (field === 'total') row.total = input.value;
    else if (field === 'date') row.date = input.value;
  }
  state.confirmedMatches = {};
  state.audit = null;
  els.results.hidden = true;
});
els.table.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[data-remove]');
  if (!button) return;
  state.rows = state.rows.filter((row) => row.id !== button.dataset.remove);
  state.confirmedMatches = {};
  state.audit = null;
  renderRows();
  els.results.hidden = true;
});
$('#addLine').addEventListener('click', () => { state.audit = null; els.results.hidden = true; addRow(); });
$('#runAudit').addEventListener('click', () => { void runAudit(); });
els.findings.addEventListener('click', async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[data-confirm-match]');
  if (!button || !state.audit) return;
  const rowId = button.dataset.confirmMatch;
  const code = button.dataset.matchCode;
  if (!rowId || !code) return;
  const entry = state.audit.items.find((item) => item.row.id === rowId);
  if (!entry || entry.match.matchLevel !== 'possible' || entry.match.item?.code !== code) return;
  try {
    const [engine, benchmarkData] = await Promise.all([loadAuditEngine(), loadBenchmarkData()]);
    state.confirmedMatches[rowId] = code;
    state.audit = engine.analyzeBill(state.rows, getAuditContext(), benchmarkData.BENCHMARKS, state.confirmedMatches);
    renderResults(state.audit);
    showToast('Match confirmed by you. The selected reference comparison is now shown.');
  } catch {
    showToast('The review engine could not load. Please try again.');
  }
});
$('#loadSample').addEventListener('click', loadSample);
$('#printReport').addEventListener('click', () => window.print());
$('#downloadCsv').addEventListener('click', downloadCsv);
$('#copyLetter').addEventListener('click', async () => {
  await syncLetter();
  try {
    await navigator.clipboard.writeText(els.letter.textContent ?? '');
    showToast('Draft letter copied.');
  } catch {
    showToast('Clipboard access is unavailable. Select and copy the letter manually.');
  }
});
$('#hospitalName').addEventListener('input', () => { void syncLetter(); });
$('#billNumber').addEventListener('input', () => { void syncLetter(); });
$('#billContext').addEventListener('change', () => {
  state.audit = null;
  els.results.hidden = true;
  $('#cghsFields').hidden = $<HTMLSelectElement>('#billContext').value !== 'cghs';
});
['accreditation','treatmentDate','eligibleBeneficiary','empanelledHospital'].forEach((id) => {
  $('#' + id).addEventListener('change', () => { state.audit = null; els.results.hidden = true; });
});
$('#cityTier').addEventListener('change', () => {
  state.audit = null;
  els.results.hidden = true;
  const tier = $<HTMLSelectElement>('#cityTier').value;
  $('#tierWarning').innerHTML = tier === 'Y'
    ? '<span class="warning-symbol">i</span><span><strong>Tier II rates are not loaded yet.</strong> Do not substitute Tier I or Tier III rates.</span>'
    : '<span class="warning-symbol">i</span><span><strong>Reference coverage is limited.</strong> Tier II rates and most procedures are not yet included. Unmatched entries are not treated as compliant or non-compliant.</span>';
});
$('#year').textContent = String(new Date().getFullYear());
renderRows();
window.addEventListener('pagehide', () => {
  state.tesseractWorker?.terminate?.();
  state.tesseractWorker = null;
});
