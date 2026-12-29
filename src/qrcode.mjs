import zlib from "node:zlib";

/**
 * 零依赖 QR Code 编码器（Byte 模式，ECC-L，Version 1..10，支持最长 271 字节 UTF-8 URL）
 * 输出终端半块字符二维码（▀ ▄ █）、独立矢量 SVG 与标准 PNG Buffer。
 */

// Version 1..10 在 ECC Level L 下的参数：[总码字数, ECC 码字数/块, Group1 块数, Group1 数据码字/块, Group2 块数, Group2 数据码字/块]
const VERSION_TABLE_L = [
  null,
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
];

const ALIGNMENT_POSITIONS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// GF(256) 指数/对数表（本原多项式 0x11d）
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, degree) {
  const gen = rsGeneratorPoly(degree);
  const rem = new Uint8Array(degree);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[degree - 1] = 0;
    for (let i = 0; i < degree; i++) {
      rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function pickVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const [, , g1, k1, g2, k2] = VERSION_TABLE_L[v];
    const totalData = g1 * k1 + g2 * k2;
    const countBits = v <= 9 ? 8 : 16;
    const capacity = Math.floor((totalData * 8 - 4 - countBits) / 8);
    if (byteLen <= capacity) return v;
  }
  throw new Error(`QR payload too long (${byteLen} bytes, max 271)`);
}

function buildCodewords(bytes, version) {
  const [, eccPerBlock, g1, k1, g2, k2] = VERSION_TABLE_L[version];
  const totalData = g1 * k1 + g2 * k2;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < totalData; i++, p ^= 1) {
    dataBytes[i] = pads[p];
  }

  const dataBlocks = [];
  const eccBlocks = [];
  let offset = 0;
  const addBlocks = (count, len) => {
    for (let i = 0; i < count; i++) {
      const blk = dataBytes.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(blk);
      eccBlocks.push(rsRemainder(blk, eccPerBlock));
    }
  };
  addBlocks(g1, k1);
  addBlocks(g2, k2);

  const result = [];
  const maxDataLen = Math.max(k1, k2);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (const blk of eccBlocks) result.push(blk[i]);
  }
  return result;
}

function createMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(top + dr, left + dc, inOuter && (onBorder || inInner));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  const align = ALIGNMENT_POSITIONS[version];
  for (const r of align) {
    for (const c of align) {
      if (
        (r === 6 && c === 6) ||
        (r === 6 && c === size - 7) ||
        (r === size - 7 && c === 6)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info bits & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  return { size, modules, isFunc };
}

function drawFormatBits(modules, isFunc, size, mask) {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;

  const setBit = (r, c, idx) => {
    modules[r][c] = (bits >>> idx) & 1;
    isFunc[r][c] = 1;
  };

  for (let i = 0; i <= 5; i++) setBit(8, i, 14 - i);
  setBit(8, 7, 8);
  setBit(8, 8, 7);
  setBit(7, 8, 6);
  for (let i = 9; i < 15; i++) setBit(14 - i, 8, 14 - i);

  for (let i = 0; i < 8; i++) setBit(8, size - 1 - i, i);
  for (let i = 8; i < 15; i++) setBit(size - 15 + i, 8, i);
  modules[size - 8][8] = 1;
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(modules, size) {
  let score = 0;
  const runPenalty = (get) => {
    for (let i = 0; i < size; i++) {
      let runColor = get(i, 0);
      let runLen = 1;
      for (let j = 1; j < size; j++) {
        const c = get(i, j);
        if (c === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runColor = c;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
  };
  runPenalty((r, c) => modules[r][c]);
  runPenalty((c, r) => modules[r][c]);

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  return score;
}

export function encodeQrMatrix(text) {
  const bytes = Buffer.from(String(text), "utf-8");
  const version = pickVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const base = createMatrix(version);

  // Place data bits in upward/downward 2-col zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = base.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < base.size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? base.size - 1 - vert : vert;
        if (!base.isFunc[r][c] && bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3];
          base.modules[r][c] = (byte >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
      }
    }
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;

  for (let mask = 0; mask < 8; mask++) {
    const copy = base.modules.map((row) => Uint8Array.from(row));
    const funcCopy = base.isFunc.map((row) => Uint8Array.from(row));
    for (let r = 0; r < base.size; r++) {
      for (let c = 0; c < base.size; c++) {
        if (!funcCopy[r][c] && maskBit(mask, r, c)) {
          copy[r][c] ^= 1;
        }
      }
    }
    drawFormatBits(copy, funcCopy, base.size, mask);
    const s = penaltyScore(copy, base.size);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestModules = copy;
    }
  }

  return { size: base.size, version, mask: bestMask, modules: bestModules };
}

/**
 * 渲染为紧凑的终端 Unicode 半块二维码（白底黑码，深浅色终端均可直接微信扫码）
 */
export function renderQrTerminal(text, border = 2) {
  const { size, modules } = encodeQrMatrix(text);
  const full = size + border * 2;
  const isDark = (r, c) => {
    const mr = r - border;
    const mc = c - border;
    if (mr < 0 || mr >= size || mc < 0 || mc >= size) return false;
    return modules[mr][mc] === 1;
  };

  const lines = [];
  for (let r = 0; r < full; r += 2) {
    let line = "";
    for (let c = 0; c < full; c++) {
      const top = isDark(r, c);
      const bottom = r + 1 < full ? isDark(r + 1, c) : false;
      // 反转渲染：深色模块为空格、浅色背景为实心亮块，兼容暗黑终端扫码
      if (!top && !bottom) line += "█";
      else if (!top && bottom) line += "▀";
      else if (top && !bottom) line += "▄";
      else line += " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * 渲染为独立矢量 SVG 字符串（可直接保存 .svg 或在 IDE / 浏览器预览）
 */
export function renderQrSvg(text, { scale = 8, border = 4 } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const dim = (size + border * 2) * scale;
  const rects = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c] === 1) {
        rects.push(`M${(c + border) * scale},${(r + border) * scale}h${scale}v${scale}h-${scale}z`);
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" shape-rendering="crispEdges">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    `<path d="${rects.join("")}" fill="#111111"/>`,
    `</svg>`,
  ].join("");
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * 零依赖渲染标准 8-bit 灰度 PNG Buffer（白底深灰码，可直接作为 MCP image 内容块返回）
 */
export function renderQrPng(text, { scale = 8, border = 4 } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const s = Math.max(1, Math.round(Number(scale) || 8));
  const b = Math.max(0, Math.round(Number(border) || 4));
  const fullModules = size + b * 2;
  const dim = fullModules * s;

  // 每行：1 字节 filter(0) + dim 字节灰度像素
  const stride = 1 + dim;
  const raw = Buffer.alloc(stride * dim, 0xff);

  for (let y = 0; y < dim; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // Filter type 0 (None)
    const mr = Math.floor(y / s) - b;
    if (mr < 0 || mr >= size) continue;
    for (let mc = 0; mc < size; mc++) {
      if (modules[mr][mc] !== 1) continue;
      const xStart = (mc + b) * s;
      raw.fill(0x11, rowOffset + 1 + xStart, rowOffset + 1 + xStart + s);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dim, 0);
  ihdr.writeUInt32BE(dim, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type: grayscale
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}
