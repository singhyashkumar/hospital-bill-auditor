import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const infrastructureRoot = resolve(here, '..');
const url = 'https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem';
const destination = resolve(infrastructureRoot, 'certs', 'global-bundle.pem');

const response = await fetch(url, { headers: { 'user-agent': 'CheckMyBill-infrastructure-build' } });
if (!response.ok) {
  throw new Error(`Could not download the official AWS RDS global CA bundle (${response.status}).`);
}
const pem = await response.text();
if (!pem.includes('-----BEGIN CERTIFICATE-----') || pem.length < 10_000) {
  throw new Error('The AWS RDS CA bundle did not pass its format check.');
}

await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, pem, { mode: 0o600 });
process.stdout.write('Downloaded and validated the official AWS RDS global CA bundle.\n');
