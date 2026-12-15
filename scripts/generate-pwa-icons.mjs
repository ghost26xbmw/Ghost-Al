import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const publicDir = path.resolve(process.cwd(), 'public');
const generatedLogoPath = path.resolve(
  process.cwd(),
  'src/assets/images/ghost_minimal_logo_1795617964328.jpg'
);

// Minimalist jet-black ghost SVG with softly wavy bottom edge and blood-red glowing eyes
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <radialGradient id="redAura" cx="50%" cy="44%" r="36%">
      <stop offset="0%" stop-color="#DC2626" stop-opacity="0.45"/>
      <stop offset="55%" stop-color="#991B1B" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#0A0A0F" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="eyeGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FF3B3B"/>
      <stop offset="55%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#7F1D1D" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#0A0A0F"/>
  <rect width="512" height="512" rx="112" fill="url(#redAura)"/>
  <path d="M256 98C178 98 118 158 118 236C118 286 105 322 92 346C108 366 135 370 162 358C186 347 210 388 236 394C266 401 292 374 322 364C352 354 388 372 414 352C398 320 394 282 394 236C394 158 334 98 256 98Z" fill="#040406"/>
  <circle cx="206" cy="236" r="42" fill="url(#eyeGlow)"/>
  <circle cx="306" cy="236" r="42" fill="url(#eyeGlow)"/>
  <path d="M180 226C198 228 214 234 224 244C212 252 194 252 182 242C178 237 177 231 180 226Z" fill="#FF1E1E"/>
  <path d="M332 226C314 228 298 234 288 244C300 252 318 252 330 242C334 237 335 231 332 226Z" fill="#FF1E1E"/>
</svg>`;

const ogCardSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" fill="none">
  <defs>
    <radialGradient id="ogRedGlow" cx="24%" cy="50%" r="44%">
      <stop offset="0%" stop-color="#DC2626" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0A0A0F" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ogButton" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#7F1D1D"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="#0A0A0F"/>
  <rect width="1200" height="630" fill="url(#ogRedGlow)"/>
  <rect x="64" y="64" width="1072" height="502" rx="36" fill="#111118" stroke="#24242F" stroke-width="2"/>
  <text x="455" y="236" fill="#EDEDF5" font-family="system-ui, -apple-system, sans-serif" font-size="72" font-weight="700" letter-spacing="-1">@GHOST AI</text>
  <text x="455" y="294" fill="#EF4444" font-family="system-ui, -apple-system, sans-serif" font-size="28" font-weight="600">Fast, intelligent voice assistant</text>
  <text x="455" y="352" fill="#9A9AB0" font-family="system-ui, -apple-system, sans-serif" font-size="22">Talk naturally, get instant answers, and let Ghost</text>
  <text x="455" y="384" fill="#9A9AB0" font-family="system-ui, -apple-system, sans-serif" font-size="22">work quietly in the shadows while you get things done.</text>
  <rect x="455" y="432" width="248" height="52" rx="16" fill="url(#ogButton)"/>
  <text x="579" y="466" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, -apple-system, sans-serif" font-size="21" font-weight="600">Install Web App</text>
</svg>`;

function wrapPngAsIco(pngBuffer, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuffer.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, pngBuffer]);
}

async function run() {
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'icon.svg'), iconSvg, 'utf8');

  const sourceLogo = await fs.readFile(generatedLogoPath);
  const roundedMask348 = Buffer.from(
    '<svg width="348" height="348"><rect width="348" height="348" rx="72" fill="#fff"/></svg>'
  );
  const maskableInset = await sharp(sourceLogo)
    .resize(348, 348, { fit: 'cover' })
    .composite([{ input: roundedMask348, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const roundedMask270 = Buffer.from(
    '<svg width="270" height="270"><rect width="270" height="270" rx="44" fill="#fff"/></svg>'
  );
  const ogLogoTile = await sharp(sourceLogo)
    .resize(270, 270, { fit: 'cover' })
    .composite([{ input: roundedMask270, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const faviconPng = await sharp(sourceLogo)
    .resize(64, 64, { fit: 'cover' })
    .png()
    .toBuffer();

  await Promise.all([
    sharp(sourceLogo).resize(192, 192, { fit: 'cover' }).png().toFile(path.join(publicDir, 'pwa-192x192.png')),
    sharp(sourceLogo).resize(512, 512, { fit: 'cover' }).png().toFile(path.join(publicDir, 'pwa-512x512.png')),
    sharp({
      create: {
        width: 512,
        height: 512,
        channels: 4,
        background: { r: 10, g: 10, b: 15, alpha: 1 },
      },
    })
      .composite([{ input: maskableInset, left: 82, top: 82 }])
      .png()
      .toFile(path.join(publicDir, 'pwa-maskable-512x512.png')),
    sharp(sourceLogo).resize(180, 180, { fit: 'cover' }).png().toFile(path.join(publicDir, 'apple-touch-icon.png')),
    sharp(Buffer.from(ogCardSvg))
      .resize(1200, 630)
      .composite([{ input: ogLogoTile, left: 132, top: 180 }])
      .png()
      .toFile(path.join(publicDir, 'og-preview.png')),
    fs.writeFile(path.join(publicDir, 'favicon.ico'), wrapPngAsIco(faviconPng, 64)),
  ]);

  const androidResDir = path.resolve(process.cwd(), 'android/app/src/main/res');
  const mipmapDensities = [
    { dir: 'mipmap-mdpi', size: 48 },
    { dir: 'mipmap-hdpi', size: 72 },
    { dir: 'mipmap-xhdpi', size: 96 },
    { dir: 'mipmap-xxhdpi', size: 144 },
    { dir: 'mipmap-xxxhdpi', size: 192 },
  ];

  await Promise.all(
    mipmapDensities.map(async ({ dir, size }) => {
      const targetDir = path.join(androidResDir, dir);
      await fs.mkdir(targetDir, { recursive: true });
      const radius = Math.round(size * 0.22);
      const squareMask = Buffer.from(
        `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="#fff"/></svg>`
      );
      const roundMask = Buffer.from(
        `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`
      );
      await Promise.all([
        sharp(sourceLogo)
          .resize(size, size, { fit: 'cover' })
          .composite([{ input: squareMask, blend: 'dest-in' }])
          .png()
          .toFile(path.join(targetDir, 'ic_launcher.png')),
        sharp(sourceLogo)
          .resize(size, size, { fit: 'cover' })
          .composite([{ input: roundMask, blend: 'dest-in' }])
          .png()
          .toFile(path.join(targetDir, 'ic_launcher_round.png')),
      ]);
    })
  );

  console.log(
    'Generated PWA PNG icons, SVG icon, favicon.ico, apple-touch-icon, og-preview.png, and Android mipmap launcher icons.'
  );
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
