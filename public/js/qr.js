/**
 * AppMap: QR code generator (ISO/IEC 18004)
 *
 * Byte mode with medium (15%) error correction, which suits any URL.
 * Runs in the browser and, for the tests, in Node.
 */

// Medium error correction, indexed by version (size) 1 to 40
const QR_ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
  26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const QR_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
  17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const QR_QUIET_ZONE = 4;

const QR_MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0
];

/** Centres of the small alignment squares along one axis. */
function qrAlignment(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const last = version * 4 + 10;
  const centres = Array.from({ length: count - 1 }, (_, i) => last - i * step);
  return [6, ...centres.reverse()];
}

/** Bytes that fit in a version, data and error correction together. */
function qrTotalBytes(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    modules -= (25 * count - 10) * count - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

function qrDataBytes(version) {
  return qrTotalBytes(version) - QR_ECC_PER_BLOCK[version] * QR_BLOCKS[version];
}

/** Multiplication in GF(256), the arithmetic that error correction uses. */
function qrMultiply(a, b) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    if ((b >>> bit) & 1) product ^= a;
  }
  return product;
}

function qrDivisor(degree) {
  const divisor = new Array(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = qrMultiply(divisor[j], root) ^ (divisor[j + 1] || 0);
    }
    root = qrMultiply(root, 2);
  }
  return divisor;
}

function qrErrorCorrection(data, divisor) {
  const remainder = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    divisor.forEach((d, i) => { remainder[i] ^= qrMultiply(d, factor); });
  }
  return remainder;
}

/** Mode, length and text, padded to fill the version. */
function qrPackData(bytes, version) {
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  const capacity = qrDataBytes(version) * 8;
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);

  const packed = [];
  for (let i = 0; i < bits.length; i += 8) packed.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  return packed;
}

/** Splits the data into blocks, adds error correction and interleaves them. */
function qrInterleave(data, version) {
  const blockCount = QR_BLOCKS[version];
  const eccLength = QR_ECC_PER_BLOCK[version];
  const shortLength = Math.floor(data.length / blockCount);
  const shortBlocks = blockCount - data.length % blockCount;
  const divisor = qrDivisor(eccLength);
  const blocks = [];
  for (let i = 0, start = 0; i < blockCount; i++) {
    const end = start + shortLength + (i < shortBlocks ? 0 : 1);
    const block = data.slice(start, end);
    blocks.push({ data: block, ecc: qrErrorCorrection(block, divisor) });
    start = end;
  }
  const result = [];
  for (let i = 0; i <= shortLength; i++) {
    for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
  }
  for (let i = 0; i < eccLength; i++) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

/** Appends the check bits of a BCH code, used by the format and version areas. */
function qrWithCheckBits(value, generator, checkLength) {
  let remainder = value;
  for (let i = 0; i < checkLength; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> (checkLength - 1)) * generator);
  }
  return (value << checkLength) | remainder;
}

function qrDrawFormat(set, size, mask) {
  // Medium error correction is 00, so the format value is the mask alone
  const bits = qrWithCheckBits(mask, 0x537, 10) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));

  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

/** Everything a scanner uses to find and read the code. */
function qrDrawPatterns(set, size, version) {
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const centres = qrAlignment(version);
  const last = centres.length - 1;
  centres.forEach((cx, i) => centres.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }));
  if (version >= 7) {
    const bits = qrWithCheckBits(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3;
      const b = Math.floor(i / 3);
      const dark = ((bits >>> i) & 1) === 1;
      set(a, b, dark);
      set(b, a, dark);
    }
  }
}

/** Data runs in two-module columns, up and down, from the bottom right. */
function qrDrawData(modules, reserved, bytes) {
  const size = modules.length;
  let i = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the vertical timing line
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (reserved[y][x]) continue;
        modules[y][x] = i < bytes.length * 8 && ((bytes[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
    upward = !upward;
  }
}

/** Lower is easier to scan: penalizes runs, blocks, false finders and imbalance. */
function qrPenalty(modules) {
  const size = modules.length;
  let score = 0;
  let dark = 0;
  const lines = [...modules, ...modules.map((_, x) => modules.map(row => row[x]))];
  for (const line of lines) {
    const text = line.map(Number).join('');
    for (const run of text.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
    for (const finder of ['10111010000', '00001011101']) {
      for (let at = text.indexOf(finder); at !== -1; at = text.indexOf(finder, at + 1)) score += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) dark++;
      if (x && y && modules[y][x] === modules[y][x - 1] && modules[y][x] === modules[y - 1][x] &&
        modules[y][x] === modules[y - 1][x - 1]) score += 3;
    }
  }
  return score + 10 * Math.floor(Math.abs(dark * 20 / (size * size) - 10));
}

/** Rows of booleans, true for dark. Throws a RangeError if the text cannot fit. */
function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > qrDataBytes(version) * 8) version++;
  if (version > 40) throw new RangeError('Too long for a QR code');

  const size = version * 4 + 17;
  const grid = () => Array.from({ length: size }, () => new Array(size).fill(false));
  const base = grid();
  const reserved = grid();
  const setIn = (modules) => (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    reserved[y][x] = true;
  };
  qrDrawPatterns(setIn(base), size, version);
  qrDrawFormat(setIn(base), size, 0); // reserves the area; each mask writes its own
  qrDrawData(base, reserved, qrInterleave(qrPackData(bytes, version), version));

  let best = null;
  QR_MASKS.forEach((isFlipped, mask) => {
    const modules = base.map((row, y) => row.map((dark, x) => (reserved[y][x] ? dark : dark !== isFlipped(x, y))));
    qrDrawFormat(setIn(modules), size, mask);
    const penalty = qrPenalty(modules);
    if (!best || penalty < best.penalty) best = { modules, penalty };
  });
  return best.modules;
}

/** Always black on white: many scanners cannot read light-on-dark codes. */
function qrSvg(text) {
  const modules = qrMatrix(text);
  const full = modules.length + QR_QUIET_ZONE * 2;
  let path = '';
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) path += `M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h1v1h-1z`;
  }));
  return `<svg viewBox="0 0 ${full} ${full}" role="img" aria-label="QR code" shape-rendering="crispEdges">` +
    `<rect width="${full}" height="${full}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

if (typeof module !== 'undefined') module.exports = { qrMatrix, qrSvg };
