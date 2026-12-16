import { inflateRawSync } from 'zlib';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
const MAX_ENTRIES = 5000;

export interface ZipEntry {
  name: string;
  size: number;
  read(): Buffer | null;
}

export function readZipEntries(
  buffer: Buffer,
  maxEntryBytes: number
): ZipEntry[] {
  const floor = Math.max(0, buffer.length - 65557);
  let end = -1;
  for (let i = buffer.length - 22; i >= floor; i--) {
    if (buffer.readUInt32LE(i) === END_OF_CENTRAL_DIRECTORY) {
      end = i;
      break;
    }
  }
  if (end === -1) return [];

  const count = Math.min(buffer.readUInt16LE(end + 10), MAX_ENTRIES);
  let pos = buffer.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];

  for (let i = 0; i < count; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== CENTRAL_ENTRY)
      break;
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const size = buffer.readUInt32LE(pos + 24);
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLength);
    pos += 46 + nameLength + extraLength + commentLength;

    entries.push({
      name,
      size,
      read() {
        if (size > maxEntryBytes || (method !== 0 && method !== 8)) return null;
        if (
          localOffset + 30 > buffer.length ||
          buffer.readUInt32LE(localOffset) !== LOCAL_ENTRY
        )
          return null;
        const start =
          localOffset +
          30 +
          buffer.readUInt16LE(localOffset + 26) +
          buffer.readUInt16LE(localOffset + 28);
        if (start + compressedSize > buffer.length) return null;
        const data = buffer.subarray(start, start + compressedSize);
        if (method === 0) return data;
        try {
          return inflateRawSync(data, { maxOutputLength: maxEntryBytes });
        } catch {
          return null;
        }
      },
    });
  }
  return entries;
}
