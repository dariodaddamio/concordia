const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date: Date): number {
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

const UTF8_NAMES = 0x0800;

function header(size: number, fields: ReadonlyArray<readonly [16 | 32, number]>) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const [bits, value] of fields) {
    if (bits === 16) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    offset += bits / 8;
  }
  return bytes;
}

/**
 * A ZIP archive without compression. Part of the main bundle on purpose: a library loaded on
 * demand comes from the server, and this archive is for when there is none.
 */
export function storedZip(
  files: ReadonlyArray<{ readonly name: string; readonly data: Uint8Array<ArrayBuffer> }>,
  date: Date,
): Blob {
  const modified = dosTime(date);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const encodedName = new TextEncoder().encode(name);
    const shared = [
      [16, 20],
      [16, UTF8_NAMES],
      [16, 0],
      [32, modified],
      [32, crc32(data)],
      [32, data.length],
      [32, data.length],
      [16, encodedName.length],
      [16, 0],
    ] as const;
    parts.push(header(30, [[32, 0x04034b50], ...shared]), encodedName, data);
    directory.push(
      header(46, [
        [32, 0x02014b50],
        [16, 20],
        ...shared,
        [16, 0],
        [16, 0],
        [16, 0],
        [32, 0],
        [32, offset],
      ]),
      encodedName,
    );
    offset += 30 + encodedName.length + data.length;
  }
  const directorySize = directory.reduce((total, part) => total + part.length, 0);
  const end = header(22, [
    [32, 0x06054b50],
    [16, 0],
    [16, 0],
    [16, files.length],
    [16, files.length],
    [32, directorySize],
    [32, offset],
    [16, 0],
  ]);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}
