'use strict';

const fs = require("node:fs");
const zlib = require("node:zlib");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 12;

class ZipWriter {
  constructor() {
    this.files = [];
  }

  add(name, data, options = {}) {
    const content = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
    const compress = options.compress !== false;
    const compressed = compress ? zlib.deflateRawSync(content, { level: options.level || 6 }) : content;
    this.files.push({
      name,
      nameBuffer: Buffer.from(name, "utf8"),
      content,
      compressed,
      method: compress ? 8 : 0,
      crc: crc32(content),
    });
    return this;
  }

  toBuffer() {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of this.files) {
      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0x0800, 6);
      localHeader.writeUInt16LE(file.method, 8);
      localHeader.writeUInt16LE(DOS_TIME, 10);
      localHeader.writeUInt16LE(DOS_DATE, 12);
      localHeader.writeUInt32LE(file.crc, 14);
      localHeader.writeUInt32LE(file.compressed.length, 18);
      localHeader.writeUInt32LE(file.content.length, 22);
      localHeader.writeUInt16LE(file.nameBuffer.length, 26);
      localHeader.writeUInt16LE(0, 28);

      localParts.push(localHeader, file.nameBuffer, file.compressed);
      const localOffset = offset;
      offset += localHeader.length + file.nameBuffer.length + file.compressed.length;

      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE(20, 4);
      centralHeader.writeUInt16LE(20, 6);
      centralHeader.writeUInt16LE(0x0800, 8);
      centralHeader.writeUInt16LE(file.method, 10);
      centralHeader.writeUInt16LE(DOS_TIME, 12);
      centralHeader.writeUInt16LE(DOS_DATE, 14);
      centralHeader.writeUInt32LE(file.crc, 16);
      centralHeader.writeUInt32LE(file.compressed.length, 20);
      centralHeader.writeUInt32LE(file.content.length, 24);
      centralHeader.writeUInt16LE(file.nameBuffer.length, 28);
      centralHeader.writeUInt16LE(0, 30);
      centralHeader.writeUInt16LE(0, 32);
      centralHeader.writeUInt16LE(0, 34);
      centralHeader.writeUInt16LE(0, 36);
      centralHeader.writeUInt32LE(0, 38);
      centralHeader.writeUInt32LE(localOffset, 42);
      centralParts.push(centralHeader, file.nameBuffer);
    }

    const centralDirectory = Buffer.concat(centralParts);
    const endRecord = Buffer.alloc(22);
    endRecord.writeUInt32LE(0x06054b50, 0);
    endRecord.writeUInt16LE(0, 4);
    endRecord.writeUInt16LE(0, 6);
    endRecord.writeUInt16LE(this.files.length, 8);
    endRecord.writeUInt16LE(this.files.length, 10);
    endRecord.writeUInt32LE(centralDirectory.length, 12);
    endRecord.writeUInt32LE(offset, 16);
    endRecord.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDirectory, endRecord]);
  }

  writeFile(filePath) {
    fs.mkdirSync(require("node:path").dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, this.toBuffer());
    return filePath;
  }
}

module.exports = { ZipWriter, crc32 };
