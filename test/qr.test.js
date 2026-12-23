const test = require('node:test');
const assert = require('node:assert');
const jsQR = require('jsqr');
const { qrMatrix, qrSvg } = require('../public/js/qr');

/** Draws the code as an image and reads it back with an independent decoder. */
function scan(modules) {
  const scale = 3;
  const quiet = 4;
  const width = (modules.length + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      if (modules[Math.floor(y / scale) - quiet]?.[Math.floor(x / scale) - quiet]) {
        pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
  }
  return jsQR(pixels, width, width);
}

test('addresses scan back exactly', () => {
  for (const url of ['http://192.168.1.42:5173/', 'https://10.0.0.7:3000/dashboard?tab=a&x=1#top', 'http://[fd00::1]:8080/']) {
    assert.strictEqual(scan(qrMatrix(url))?.data, url);
  }
});

test('every code size scans, up to the largest', () => {
  const seen = new Set();
  // Most text that fits each version at medium error correction
  const capacities = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666,
    711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331];
  capacities.forEach((length, i) => {
    const text = 'http://a/'.padEnd(length, 'abcdefghij0123456789');
    const modules = qrMatrix(text);
    assert.strictEqual(modules.length, (i + 1) * 4 + 17, `size for ${length} characters`);
    const result = scan(modules);
    assert.strictEqual(result?.data, text, `version ${i + 1}`);
    seen.add(result.version);
  });
  assert.strictEqual(seen.size, 40);
});

test('text that cannot fit is refused', () => {
  assert.throws(() => qrMatrix('x'.repeat(2332)), RangeError);
});

test('the drawing is dark on white and carries no text from the address', () => {
  const svg = qrSvg('http://localhost/"><script>');
  assert.match(svg, /^<svg viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /fill="#fff"/);
  assert.ok(!svg.includes('script'));
});
