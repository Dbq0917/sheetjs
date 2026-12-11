'use strict';

function decodeXmlText(input) {
  return String(input).replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g,
    (match, hexadecimal, decimal, named) => {
      if (hexadecimal !== undefined) return String.fromCodePoint(parseInt(hexadecimal, 16));
      if (decimal !== undefined) return String.fromCodePoint(Number(decimal));
      if (named === "amp") return "&";
      if (named === "lt") return "<";
      if (named === "gt") return ">";
      if (named === "quot") return "\"";
      if (named === "apos") return "'";
      return match;
    }
  );
}

function parseAttributes(text) {
  const attributes = {};
  const pattern = /([A-Za-z_:][\w:.\-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    attributes[match[1]] = match[2] === undefined ? (match[3] === undefined ? "" : match[3]) : match[2];
  }
  return attributes;
}

function indexOfNameEnd(buffer, start) {
  let index = start;
  while (index < buffer.length) {
    const byte = buffer[index];
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x2f || byte === 0x3e) break;
    index += 1;
  }
  return index;
}

function findTagEnd(buffer, start) {
  return buffer.indexOf(0x3e, start);
}

function walkXml(buffer, visitor) {
  let position = 0;
  while (position < buffer.length) {
    const lessThan = buffer.indexOf(0x3c, position);
    if (lessThan === -1) break;
    if (lessThan > position && visitor.text) visitor.text(position, lessThan, buffer);
    if (lessThan + 1 >= buffer.length) break;

    const following = buffer[lessThan + 1];
    if (following === 0x21 || following === 0x3f) {
      const tagEnd = findTagEnd(buffer, lessThan + 2);
      if (tagEnd === -1) break;
      position = tagEnd + 1;
      continue;
    }

    const closing = following === 0x2f;
    const nameStart = closing ? lessThan + 2 : lessThan + 1;
    const nameEnd = indexOfNameEnd(buffer, nameStart);
    const name = buffer.toString("latin1", nameStart, nameEnd);
    const tagEnd = findTagEnd(buffer, nameEnd);
    if (tagEnd === -1) break;

    const selfClosing = buffer[tagEnd - 1] === 0x2f;
    const attributeEnd = selfClosing ? tagEnd - 1 : tagEnd;
    const attributes = parseAttributes(buffer.toString("latin1", nameEnd, attributeEnd));

    if (closing) {
      if (visitor.close) visitor.close(name, attributes);
    } else {
      if (visitor.open) visitor.open(name, attributes, { selfClosing });
      if (selfClosing && visitor.close) visitor.close(name, attributes);
    }
    position = tagEnd + 1;
  }
}

module.exports = {
  decodeXmlText,
  parseAttributes,
  walkXml,
};
