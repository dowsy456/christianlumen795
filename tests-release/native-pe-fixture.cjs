'use strict';
// Minimal AMD64 PE carrying the same VERSIONINFO fields as the portable launcher.
function nativePE(version, { product = 'Chat App', company = 'Chat App', description = 'Chat App', comments = '64-bit Chat App portable launcher', fileVersion = version, productVersion = version } = {}) {
  const align = n => (n + 3) & ~3;
  function block(key, value = Buffer.alloc(0), children = [], text = true) {
    const keyBytes = Buffer.from(key + '\0', 'utf16le'), valueOffset = align(6 + keyBytes.length), childOffset = align(valueOffset + value.length);
    const size = childOffset + children.reduce((sum, child) => sum + align(child.length), 0), buffer = Buffer.alloc(size);
    buffer.writeUInt16LE(size, 0); buffer.writeUInt16LE(text ? value.length / 2 : value.length, 2); buffer.writeUInt16LE(text ? 1 : 0, 4);
    keyBytes.copy(buffer, 6); value.copy(buffer, valueOffset); let offset = childOffset;
    for (const child of children) { child.copy(buffer, offset); offset += align(child.length); }
    return buffer;
  }
  const fields = { ProductName: product, CompanyName: company, FileDescription: description, ProductVersion: version + '.0', FileVersion: fileVersion + '.0', Comments: comments };
  const strings = Object.entries(fields).map(([key, value]) => block(key, Buffer.from(value + '\0', 'utf16le')));
  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xfeef04bd);
  for (const [start, number] of [[8, fileVersion], [16, productVersion]]) {
    const [major, minor, patch] = number.split('.').map(Number);
    fixed.writeUInt16LE(minor, start); fixed.writeUInt16LE(major, start + 2); fixed.writeUInt16LE(patch, start + 6);
  }
  const versionBlock = block('VS_VERSION_INFO', fixed, [block('StringFileInfo', Buffer.alloc(0), [block('040904b0', Buffer.alloc(0), strings)])], false);
  const resource = Buffer.alloc(88 + versionBlock.length);
  for (const offset of [0, 24, 48]) resource.writeUInt16LE(1, offset + 14);
  resource.writeUInt32LE(16, 16); resource.writeUInt32LE(0x80000018, 20);
  resource.writeUInt32LE(1, 40); resource.writeUInt32LE(0x80000030, 44);
  resource.writeUInt32LE(1033, 64); resource.writeUInt32LE(72, 68);
  resource.writeUInt32LE(0x1000 + 88, 72); resource.writeUInt32LE(versionBlock.length, 76); versionBlock.copy(resource, 88);
  const image = Buffer.alloc(512 + resource.length); image.writeUInt16LE(0x5a4d, 0); image.writeUInt32LE(128, 60);
  image.writeUInt32LE(0x4550, 128); image.writeUInt16LE(0x8664, 132); image.writeUInt16LE(1, 134); image.writeUInt16LE(240, 148);
  image.writeUInt16LE(0x20b, 152); image.writeUInt32LE(16, 260); image.writeUInt32LE(0x1000, 280); image.writeUInt32LE(resource.length, 284);
  Buffer.from('.rsrc').copy(image, 392); image.writeUInt32LE(resource.length, 400); image.writeUInt32LE(0x1000, 404); image.writeUInt32LE(resource.length, 408); image.writeUInt32LE(512, 412);
  resource.copy(image, 512); return image;
}
module.exports = { nativePE };
