/**
 * LOGO RASTER
 *
 * İşletme logosunu termal yazıcıya raster image olarak basar.
 * ESC/POS komutu: GS v 0 (GS v 0 m xL xH yL yH d1..dk)
 */

const sharp = require('sharp');
const https = require('https');
const http = require('http');

const GS = 0x1d;

/**
 * URL'den logo indir (http/https)
 */
function downloadImage(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    client
      .get(url, (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

/**
 * Logo URL'inden ESC/POS raster byte'ları üretir.
 * @param {string} logoUrl - Logo URL'i (data: URL da olur)
 * @param {number} maxWidth - Maksimum genişlik pixel (80mm=384, 58mm=256 varsayılan)
 * @returns {Promise<Buffer>} ESC/POS byte'ları (doğrudan yazıcıya gönderilebilir)
 */
async function buildLogoBytes(logoUrl, maxWidth = 200) {
  try {
    // 1. İndir (veya data URL'i decode et)
    let imgBuffer;
    if (logoUrl.startsWith('data:')) {
      const base64 = logoUrl.split(',')[1];
      imgBuffer = Buffer.from(base64, 'base64');
    } else {
      imgBuffer = await downloadImage(logoUrl);
    }

    // 2. Resize + grayscale + threshold (siyah-beyaz)
    // Width 8'in katı olmalı (ESC/POS raster requirement)
    const targetWidth = Math.floor(maxWidth / 8) * 8;

    // Sharp ile işle:
    // - Otomatik orient (EXIF)
    // - Aspect ratio koru
    // - Grayscale çevir
    // - Threshold 140 (siyah-beyaz, ortalama)
    // - Raw pixel data al
    const { data: rawData, info } = await sharp(imgBuffer)
      .rotate() // auto orient
      .resize({ width: targetWidth, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }) // transparent → beyaz
      .grayscale()
      .threshold(140)
      .raw()
      .toBuffer({ resolveWithObject: true });

    const width = info.width;
    const height = info.height;

    // Width 8'in katı değilse pad yap
    const paddedWidth = Math.ceil(width / 8) * 8;

    // 3. Pixel → bit dönüşümü (her 8 pixel = 1 byte, MSB=1 siyah)
    const widthBytes = paddedWidth / 8;
    const bitmap = Buffer.alloc(widthBytes * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < paddedWidth; x++) {
        if (x < width) {
          const pixel = rawData[y * width + x]; // grayscale: tek byte per pixel
          // 0 = siyah basılsın, 255 = beyaz basılmasın
          if (pixel === 0) {
            const byteIdx = y * widthBytes + Math.floor(x / 8);
            const bitIdx = 7 - (x % 8);
            bitmap[byteIdx] |= (1 << bitIdx);
          }
        }
      }
    }

    // 4. ESC/POS komutu: GS v 0 m xL xH yL yH (+ bitmap)
    // m = 0 (normal mode)
    // xL, xH = width bytes (little-endian)
    // yL, yH = height (little-endian)
    const xL = widthBytes & 0xff;
    const xH = (widthBytes >> 8) & 0xff;
    const yL = height & 0xff;
    const yH = (height >> 8) & 0xff;

    // Ortala: ESC a 1 (center), sonra GS v 0
    const bytes = Buffer.concat([
      Buffer.from([0x1b, 0x61, 0x01]), // ESC a 1 = center
      Buffer.from([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH]),
      bitmap,
      Buffer.from([0x1b, 0x61, 0x00]), // ESC a 0 = left (reset)
      Buffer.from([0x0a]), // LF
    ]);

    return bytes;
  } catch (err) {
    console.error('[logo-raster] Hata:', err.message);
    return null;
  }
}

module.exports = {
  buildLogoBytes,
};
