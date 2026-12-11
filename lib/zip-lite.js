'use strict';

const fs = require("node:fs");
const zlib = require("node:zlib");

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const UINT16_MAX = 0xffff;
const UINT32_MAX = 0xffffffff;

class ZipArchive {
  constructor(buffer) {
    this.buffer = buffer;
    this.entries = new Map();
    this.readCentralDirectory();
  }

  static fromFile(filePath) {
    return new ZipArchive(fs.readFileSync(filePath));
  }

  readUInt16(offset) {
    return this.buffer.readUInt16LE(offset);
  }

  readUInt32(offset) {
    return this.buffer.readUInt32LE(offset);
  }

  findEndOfCentralDirectory() {
    const minimum = Math.max(0, this.buffer.length - 65557);
    for (let offset = this.buffer.length - 22; offset >= minimum; offset -= 1) {
      if (this.readUInt32(offset) === EOCD_SIGNATURE) return offset;
    }
    throw new Error("invalid ZIP archive: end of central directory not found");
  }

  findZip64Locator() {
    const minimum = Math.max(0, this.buffer.length - 65557);
    for (let offset = this.buffer.length - 20; offset >= minimum; offset -= 1) {
      if (this.readUInt32(offset) === ZIP64_LOCATOR_SIGNATURE) return offset;
    }
    return -1;
  }

  parseZip64Extra(extra, sizes) {
    let offset = 0;
    while (offset + 4 <= extra.length) {
      const fieldId = extra.readUInt16LE(offset);
      const fieldSize = extra.readUInt16LE(offset + 2);
      let dataOffset = offset + 4;
      const dataEnd = Math.min(extra.length, dataOffset + fieldSize);
      if (fieldId === 1) {
        if (sizes.uncompressedSize === UINT32_MAX && dataOffset + 8 <= dataEnd) {
          sizes.uncompressedSize = Number(extra.readBigUInt64LE(dataOffset));
          dataOffset += 8;
        }
        if (sizes.compressedSize === UINT32_MAX && dataOffset + 8 <= dataEnd) {
          sizes.compressedSize = Number(extra.readBigUInt64LE(dataOffset));
          dataOffset += 8;
        }
        if (sizes.localOffset === UINT32_MAX && dataOffset + 8 <= dataEnd) {
          sizes.localOffset = Number(extra.readBigUInt64LE(dataOffset));
          dataOffset += 8;
        }
      }
      offset = dataOffset + fieldSize;
    }
  }

  readCentralDirectory() {
    const endOffset = this.findEndOfCentralDirectory();
    let entryCount = this.readUInt16(endOffset + 10);
    let directoryOffset = this.readUInt32(endOffset + 16);

    if (entryCount === UINT16_MAX || directoryOffset === UINT32_MAX) {
      const locatorOffset = this.findZip64Locator();
      if (locatorOffset >= 0) {
        const zip64EndOffset = Number(this.buffer.readBigUInt64LE(locatorOffset + 8));
        if (this.readUInt32(zip64EndOffset) === 0x06064b50) {
          entryCount = Number(this.buffer.readBigUInt64LE(zip64EndOffset + 32));
          directoryOffset = Number(this.buffer.readBigUInt64LE(zip64EndOffset + 48));
        }
      }
    }

    let offset = directoryOffset;
    for (let index = 0; index < entryCount; index += 1) {
      if (this.readUInt32(offset) !== CENTRAL_DIRECTORY_SIGNATURE) {
        throw new Error("invalid ZIP archive: central directory entry signature mismatch");
      }

      const method = this.readUInt16(offset + 10);
      const compressedSize = this.readUInt32(offset + 20);
      const uncompressedSize = this.readUInt32(offset + 24);
      const nameLength = this.readUInt16(offset + 28);
      const extraLength = this.readUInt16(offset + 30);
      const commentLength = this.readUInt16(offset + 32);
      const localOffset = this.readUInt32(offset + 42);
      const name = this.buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
      const extraStart = offset + 46 + nameLength;
      const extra = this.buffer.subarray(extraStart, extraStart + extraLength);
      const sizes = { compressedSize, uncompressedSize, localOffset };
      this.parseZip64Extra(extra, sizes);

      this.entries.set(name, {
        name,
        method,
        compressedSize: sizes.compressedSize,
        uncompressedSize: sizes.uncompressedSize,
        localOffset: sizes.localOffset,
      });
      offset += 46 + nameLength + extraLength + commentLength;
    }
  }

  has(name) {
    return this.entries.has(name);
  }

  names() {
    return Array.from(this.entries.keys());
  }

  read(name) {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`ZIP entry not found: ${name}`);
    const raw = this.readRaw(name);
    const compressed = raw.data;

    const localOffset = entry.localOffset;
    if (this.readUInt32(localOffset) !== LOCAL_FILE_SIGNATURE) {
      throw new Error(`invalid ZIP local header for ${name}`);
    }
    const nameLength = this.readUInt16(localOffset + 26);
    const extraLength = this.readUInt16(localOffset + 28);
    const dataStart = localOffset + 30 + nameLength + extraLength;

    if (entry.method === 0) return Buffer.from(compressed);
    if (entry.method === 8) return zlib.inflateRawSync(compressed);
    throw new Error(`unsupported ZIP compression method ${entry.method} for ${name}`);
  }

  readRaw(name) {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`ZIP entry not found: ${name}`);
    const localOffset = entry.localOffset;
    if (this.readUInt32(localOffset) !== LOCAL_FILE_SIGNATURE) {
      throw new Error(`invalid ZIP local header for ${name}`);
    }
    const nameLength = this.readUInt16(localOffset + 26);
    const extraLength = this.readUInt16(localOffset + 28);
    const dataStart = localOffset + 30 + nameLength + extraLength;
    const data = this.buffer.subarray(dataStart, dataStart + entry.compressedSize);
    return { entry, data };
  }

  releaseBuffer() {
    this.buffer = null;
  }
}

module.exports = { ZipArchive };
