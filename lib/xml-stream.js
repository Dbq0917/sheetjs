'use strict';

const { parseAttributes } = require("./xml-lite");

const LESS_THAN = 0x3c;
const GREATER_THAN = 0x3e;

function isNameDelimiter(byte) {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x2f || byte === GREATER_THAN;
}

class XmlStreamParser {
  constructor(visitor) {
    this.visitor = visitor;
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, incoming]) : incoming;
    this.process();
  }

  handleTag(tag) {
    const first = tag[1];
    if (first === 0x21 || first === 0x3f) return;

    const closing = first === 0x2f;
    const nameStart = closing ? 2 : 1;
    let nameEnd = nameStart;
    while (nameEnd < tag.length && !isNameDelimiter(tag[nameEnd])) nameEnd += 1;
    const name = tag.toString("latin1", nameStart, nameEnd);
    const selfClosing = tag[tag.length - 2] === 0x2f;
    const attributeEnd = selfClosing ? tag.length - 2 : tag.length - 1;
    const attributes = parseAttributes(tag.toString("latin1", nameEnd, attributeEnd));

    if (closing) {
      if (this.visitor.close) this.visitor.close(name, attributes);
    } else {
      if (this.visitor.open) this.visitor.open(name, attributes, { selfClosing });
      if (selfClosing && this.visitor.close) this.visitor.close(name, attributes);
    }
  }

  process() {
    const buffer = this.buffer;
    let position = 0;

    for (;;) {
      const lessThan = buffer.indexOf(LESS_THAN, position);
      if (lessThan === -1) {
        this.buffer = buffer.subarray(position);
        return;
      }

      if (lessThan > position && this.visitor.text) {
        this.visitor.text(position, lessThan, buffer);
      }

      const greaterThan = buffer.indexOf(GREATER_THAN, lessThan + 1);
      if (greaterThan === -1) {
        this.buffer = buffer.subarray(lessThan);
        return;
      }

      this.handleTag(buffer.subarray(lessThan, greaterThan + 1));
      position = greaterThan + 1;
    }
  }

  end() {
    if (this.buffer.length && this.visitor.text) {
      this.visitor.text(0, this.buffer.length, this.buffer);
    }
    this.buffer = Buffer.alloc(0);
  }
}

module.exports = { XmlStreamParser };
