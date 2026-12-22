import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';

const assetDirectory = resolve('dist/assets');
const outputDirectory = resolve(assetDirectory, 'optimized');

const responsiveImages = [
  { file: 'checkmybill-main-banner.webp', widths: [480, 820] },
  { file: 'checkmybill-logo.webp', widths: [48, 96] },
  { file: 'how-it-works/01-bill-extraction.webp', widths: [400, 680] },
  { file: 'how-it-works/02-duplicate-charge-detection.webp', widths: [360, 560] },
  { file: 'how-it-works/03-patient-audit-report.webp', widths: [360, 560] },
  { file: 'how-it-works/04-billed-vs-reference-price.webp', widths: [360, 480] },
];

await mkdir(outputDirectory, { recursive: true });

for (const image of responsiveImages) {
  const input = resolve(assetDirectory, image.file);
  const metadata = await sharp(input).metadata();

  if (!metadata.width) {
    throw new Error('Could not determine image width: ' + image.file);
  }

  const basename = image.file.split('/').pop().replace(/\.webp$/i, '');

  for (const width of image.widths) {
    if (width >= metadata.width) continue;

    const output = resolve(outputDirectory, basename + '-' + width + '.webp');

    await sharp(input)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 82, effort: 5, smartSubsample: true })
      .toFile(output);
  }
}

console.log('Generated responsive WebP variants for ' + responsiveImages.length + ' image assets.');
