import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const infrastructureRoot = resolve(here, '..');
const region = process.env.CDK_DEFAULT_REGION || process.env.AWS_REGION || 'ap-south-1';
const url = `https://truststore.pki.rds.amazonaws.com/${region}/${region}-bundle.pem`;
const destination = resolve(infrastructureRoot, 'certs', `${region}-bundle.pem`);

const response = await fetch(url, { headers: { 'user-agent': 'CheckMyBill-infrastructure-build' } });
if (!response.ok) {
  throw new Error(`Could not download the official AWS RDS CA bundle (${response.status}).`);
}
const pem = await response.text();
if (!pem.includes('-----BEGIN CERTIFICATE-----') || pem.length < 5_000) {
  throw new Error('The downloaded AWS RDS CA bundle did not pass its format check.');
}

await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, pem, { mode: 0o600 });
process.stdout.write(`Downloaded and validated the AWS RDS CA bundle for ${region}.\n`);
