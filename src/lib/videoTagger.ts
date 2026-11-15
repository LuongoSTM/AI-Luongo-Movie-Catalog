// Pure TypeScript streaming binary metadata writer for MP4/M4V/MOV (ISOBMFF) and MKV/WebM (EBML/Matroska).
// Reads only container headers / moov / EBML metadata blocks without loading multi-GB video streams into memory.

export interface EmbeddedActor {
  name: string;
  role?: string;
}

export interface VideoMetadataPayload {
  title: string;
  type: 'Movies' | 'TV Shows' | string;
  releaseDate?: string;
  genre?: string;
  director?: string;
  screenwriters?: string;
  tagline?: string;
  description?: string;
  comments?: string;
  contentRating?: string;
  episodeName?: string;
  actors?: EmbeddedActor[];
  posterBytes?: Uint8Array | null;
}

export interface TagWriteResult {
  mode: 'direct' | 'blob';
  blob?: Blob;
  format: 'mp4' | 'mkv';
}

const MP4_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.3gp', '.3g2'];
const MKV_EXTENSIONS = ['.mkv', '.webm'];

export function getSupportedEmbedFormat(fileName: string): 'mp4' | 'mkv' | null {
  const lower = fileName.toLowerCase();
  if (MP4_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'mp4';
  if (MKV_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'mkv';
  return null;
}

const textEncoder = new TextEncoder();

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function uint32BE(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, false);
  return b;
}

function uint64BE(val: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, val, false);
  return b;
}

function asciiBytes(str: string): Uint8Array {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    b[i] = str.charCodeAt(i) & 0xff;
  }
  return b;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    s += String.fromCharCode(bytes[start + i]);
  }
  return s;
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function escapePlistXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================================================
// MP4 / M4V / MOV (ISOBMFF) TAG WRITER
// ============================================================================

interface TopBox {
  type: string;
  start: number;
  size: number;
  headerSize: number;
}

function makeMp4Box(type: string, payload: Uint8Array): Uint8Array {
  const totalSize = 8 + payload.length;
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, totalSize, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i) & 0xff;
  out.set(payload, 8);
  return out;
}

function makeMp4BoxFromParts(type: string, parts: Uint8Array[]): Uint8Array {
  return makeMp4Box(type, concatBytes(parts));
}

function makeItunesDataBox(typeIndicator: number, payload: Uint8Array): Uint8Array {
  const header = new Uint8Array(8);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, typeIndicator, false); // version(1)=0 + type(3)
  dv.setUint32(4, 0, false); // locale=0
  return makeMp4BoxFromParts('data', [header, payload]);
}

function makeItunesTextItem(atomType: string, value: string): Uint8Array | null {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;
  const dataBox = makeItunesDataBox(1, textEncoder.encode(trimmed));
  return makeMp4Box(atomType, dataBox);
}

function makeItunesIntItem(atomType: string, value: number): Uint8Array {
  const dataBox = makeItunesDataBox(21, new Uint8Array([value & 0xff]));
  return makeMp4Box(atomType, dataBox);
}

function makeItunesFreeformItem(mean: string, name: string, value: string): Uint8Array | null {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;
  const meanBox = makeMp4BoxFromParts('mean', [new Uint8Array(4), textEncoder.encode(mean)]);
  const nameBox = makeMp4BoxFromParts('name', [new Uint8Array(4), textEncoder.encode(name)]);
  const dataBox = makeItunesDataBox(1, textEncoder.encode(trimmed));
  return makeMp4BoxFromParts('----', [meanBox, nameBox, dataBox]);
}

function buildITunMoviPlist(meta: VideoMetadataPayload): string | null {
  const actors = (meta.actors || []).filter((a) => a.name && a.name.trim());
  const directors = (meta.director || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const writers = (meta.screenwriters || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (actors.length === 0 && directors.length === 0 && writers.length === 0) {
    return null;
  }

  const dictEntries: string[] = [];

  if (actors.length > 0) {
    const items = actors
      .map(
        (a) =>
          `\t\t<dict>\n\t\t\t<key>name</key>\n\t\t\t<string>${escapePlistXml(a.name.trim())}</string>\n\t\t</dict>`
      )
      .join('\n');
    dictEntries.push(`\t<key>cast</key>\n\t<array>\n${items}\n\t</array>`);
  }

  if (directors.length > 0) {
    const items = directors
      .map(
        (d) =>
          `\t\t<dict>\n\t\t\t<key>name</key>\n\t\t\t<string>${escapePlistXml(d)}</string>\n\t\t</dict>`
      )
      .join('\n');
    dictEntries.push(`\t<key>directors</key>\n\t<array>\n${items}\n\t</array>`);
  }

  if (writers.length > 0) {
    const items = writers
      .map(
        (w) =>
          `\t\t<dict>\n\t\t\t<key>name</key>\n\t\t\t<string>${escapePlistXml(w)}</string>\n\t\t</dict>`
      )
      .join('\n');
    dictEntries.push(`\t<key>screenwriters</key>\n\t<array>\n${items}\n\t</array>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${dictEntries.join('\n')}\n</dict>\n</plist>`;
}

function buildMp4Udta(existingUdtaPayload: Uint8Array | null, meta: VideoMetadataPayload): Uint8Array {
  const preservedUdtaChildren: Uint8Array[] = [];

  if (existingUdtaPayload) {
    let pos = 0;
    while (pos + 8 <= existingUdtaPayload.length) {
      const dv = new DataView(
        existingUdtaPayload.buffer,
        existingUdtaPayload.byteOffset + pos,
        existingUdtaPayload.length - pos
      );
      let size = dv.getUint32(0, false);
      const type = readAscii(existingUdtaPayload, pos + 4, 4);
      if (size === 0) size = existingUdtaPayload.length - pos;
      if (size < 8 || pos + size > existingUdtaPayload.length) break;

      if (type !== 'meta') {
        preservedUdtaChildren.push(existingUdtaPayload.subarray(pos, pos + size));
      }
      pos += size;
    }
  }

  // Standard Apple 'mdir' hdlr box inside meta
  const hdlrPayload = new Uint8Array(25);
  hdlrPayload.set(asciiBytes('mdir'), 8);
  hdlrPayload.set(asciiBytes('appl'), 12);
  const hdlrBox = makeMp4Box('hdlr', hdlrPayload);

  const ilstItems: Uint8Array[] = [];
  const pushIf = (box: Uint8Array | null) => {
    if (box) ilstItems.push(box);
  };

  pushIf(makeItunesTextItem('\xA9nam', meta.title));
  pushIf(makeItunesTextItem('\xA9day', meta.releaseDate || ''));
  pushIf(makeItunesTextItem('\xA9gen', meta.genre || ''));
  pushIf(makeItunesTextItem('\xA9ART', meta.director || ''));
  pushIf(makeItunesTextItem('\xA9dir', meta.director || ''));
  pushIf(makeItunesTextItem('\xA9wrt', meta.screenwriters || ''));

  const shortDesc =
    (meta.tagline || '').trim() ||
    (meta.description || '').trim().slice(0, 240);
  pushIf(makeItunesTextItem('desc', shortDesc));
  pushIf(makeItunesTextItem('ldes', meta.description || ''));

  const castSummary = (meta.actors || [])
    .filter((a) => a.name && a.name.trim())
    .map((a) => (a.role ? `${a.name.trim()} (${a.role.trim()})` : a.name.trim()))
    .join(', ');
  const combinedComment = [
    (meta.comments || '').trim(),
    castSummary ? `Cast: ${castSummary}` : ''
  ]
    .filter(Boolean)
    .join('\n');
  pushIf(makeItunesTextItem('\xA9cmt', combinedComment));

  // Media Type: 9 = Movie, 10 = TV Show
  ilstItems.push(makeItunesIntItem('stik', meta.type === 'TV Shows' ? 10 : 9));

  if (meta.type === 'TV Shows' && meta.episodeName) {
    pushIf(makeItunesTextItem('tvsh', meta.title));
    pushIf(makeItunesTextItem('tven', meta.episodeName));
  }

  if (meta.contentRating && meta.contentRating !== 'No Rating') {
    pushIf(makeItunesFreeformItem('com.apple.iTunes', 'RATING', meta.contentRating));
  }

  const plist = buildITunMoviPlist(meta);
  if (plist) {
    pushIf(makeItunesFreeformItem('com.apple.iTunes', 'iTunMOVI', plist));
  }

  if (meta.posterBytes && meta.posterBytes.length > 0) {
    const typeCode = isPngBytes(meta.posterBytes) ? 14 : 13;
    const covrData = makeItunesDataBox(typeCode, meta.posterBytes);
    ilstItems.push(makeMp4Box('covr', covrData));
  }

  const ilstBox = makeMp4BoxFromParts('ilst', ilstItems);
  // meta is a FullBox: 4 zero bytes before children
  const metaBox = makeMp4BoxFromParts('meta', [new Uint8Array(4), hdlrBox, ilstBox]);

  return makeMp4BoxFromParts('udta', [...preservedUdtaChildren, metaBox]);
}

function shiftMp4ChunkOffsetsInPlace(
  boxBytes: Uint8Array,
  thresholdOffset: number,
  delta: number
): void {
  const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf']);

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos + 8 <= end) {
      const dv = new DataView(boxBytes.buffer, boxBytes.byteOffset + pos, end - pos);
      let size = dv.getUint32(0, false);
      const type = readAscii(boxBytes, pos + 4, 4);
      let headerSize = 8;

      if (size === 1) {
        if (pos + 16 > end) break;
        size = Number(dv.getBigUint64(8, false));
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }

      if (size < headerSize || pos + size > end) break;

      if (type === 'stco') {
        if (size >= 16) {
          const entryCount = dv.getUint32(12, false);
          for (let i = 0; i < entryCount; i++) {
            const offPos = 16 + i * 4;
            if (offPos + 4 > size) break;
            const oldVal = dv.getUint32(offPos, false);
            if (oldVal >= thresholdOffset) {
              const newVal = oldVal + delta;
              if (newVal < 0 || newVal > 0xffffffff) {
                throw new Error('Offset supera il limite a 32-bit stco.');
              }
              dv.setUint32(offPos, newVal, false);
            }
          }
        }
      } else if (type === 'co64') {
        if (size >= 16) {
          const entryCount = dv.getUint32(12, false);
          const thresholdBig = BigInt(thresholdOffset);
          const deltaBig = BigInt(delta);
          for (let i = 0; i < entryCount; i++) {
            const offPos = 16 + i * 8;
            if (offPos + 8 > size) break;
            const oldVal = dv.getBigUint64(offPos, false);
            if (oldVal >= thresholdBig) {
              dv.setBigUint64(offPos, oldVal + deltaBig, false);
            }
          }
        }
      } else if (CONTAINER_BOXES.has(type)) {
        walk(pos + headerSize, pos + size);
      }

      pos += size;
    }
  };

  walk(0, boxBytes.length);
}

async function scanMp4TopBoxes(file: File): Promise<TopBox[]> {
  const boxes: TopBox[] = [];
  let offset = 0;
  while (offset + 8 <= file.size) {
    const headerBuf = new Uint8Array(
      await file.slice(offset, Math.min(offset + 16, file.size)).arrayBuffer()
    );
    const dv = new DataView(headerBuf.buffer);
    const size32 = dv.getUint32(0, false);
    const type = readAscii(headerBuf, 4, 4);
    let size = size32;
    let headerSize = 8;

    if (size32 === 1) {
      if (headerBuf.length < 16) break;
      size = Number(dv.getBigUint64(8, false));
      headerSize = 16;
    } else if (size32 === 0) {
      size = file.size - offset;
    }

    if (size < headerSize || offset + size > file.size) {
      throw new Error(`Struttura MP4 non valida vicino al byte ${offset} (atom '${type}').`);
    }

    boxes.push({ type, start: offset, size, headerSize });
    offset += size;
  }
  return boxes;
}

async function writeStreamChunks(
  writable: any,
  file: File,
  start: number,
  end: number
): Promise<void> {
  const CHUNK_SIZE = 8 * 1024 * 1024;
  let pos = start;
  while (pos < end) {
    const next = Math.min(pos + CHUNK_SIZE, end);
    const chunk = file.slice(pos, next);
    await writable.write(chunk);
    pos = next;
  }
}

async function writeMp4Metadata(
  file: File,
  fileHandle: any | null,
  meta: VideoMetadataPayload
): Promise<TagWriteResult> {
  const topBoxes = await scanMp4TopBoxes(file);
  const moovIdx = topBoxes.findIndex((b) => b.type === 'moov');
  if (moovIdx === -1) {
    throw new Error("Impossibile trovare l'atomo 'moov' nel file MP4.");
  }

  const moovBox = topBoxes[moovIdx];
  const moovBytes = new Uint8Array(
    await file.slice(moovBox.start, moovBox.start + moovBox.size).arrayBuffer()
  );

  // Parse moov children, extracting any existing udta
  const moovChildren: Uint8Array[] = [];
  let existingUdtaPayload: Uint8Array | null = null;
  let pos = moovBox.headerSize;

  while (pos + 8 <= moovBytes.length) {
    const dv = new DataView(moovBytes.buffer, moovBytes.byteOffset + pos, moovBytes.length - pos);
    let childSize = dv.getUint32(0, false);
    const childType = readAscii(moovBytes, pos + 4, 4);
    let childHeader = 8;

    if (childSize === 1) {
      childSize = Number(dv.getBigUint64(8, false));
      childHeader = 16;
    } else if (childSize === 0) {
      childSize = moovBytes.length - pos;
    }

    if (childSize < childHeader || pos + childSize > moovBytes.length) break;

    if (childType === 'udta') {
      existingUdtaPayload = moovBytes.subarray(pos + childHeader, pos + childSize);
    } else {
      moovChildren.push(moovBytes.subarray(pos, pos + childSize));
    }
    pos += childSize;
  }

  const newUdta = buildMp4Udta(existingUdtaPayload, meta);
  let newMoov = makeMp4BoxFromParts('moov', [...moovChildren, newUdta]);

  // Absorb contiguous 'free' or 'skip' boxes immediately after moov to avoid moving mdat when possible
  let regionEnd = moovBox.start + moovBox.size;
  for (let i = moovIdx + 1; i < topBoxes.length; i++) {
    const b = topBoxes[i];
    if (b.type === 'free' || b.type === 'skip') {
      regionEnd = b.start + b.size;
    } else {
      break;
    }
  }

  const hasDataAfterRegion = topBoxes.some(
    (b) => b.start >= regionEnd && b.type !== 'free' && b.type !== 'skip'
  );

  let finalRegion = newMoov;
  let delta = 0;

  if (!hasDataAfterRegion) {
    // moov is at the end of the file (nothing after it except optional free atoms) -> offsets stay identical!
    regionEnd = file.size;
    delta = 0;
  } else {
    const availableSpace = regionEnd - moovBox.start;
    const diff = availableSpace - newMoov.length;
    if (diff === 0 || diff >= 8) {
      // Fits in-place with a 'free' pad -> mdat does not move at all!
      if (diff >= 8) {
        const freeBox = makeMp4Box('free', new Uint8Array(diff - 8));
        finalRegion = concatBytes([newMoov, freeBox]);
      }
      delta = 0;
    } else {
      // Need to expand before mdat -> shift all chunk offsets in stco/co64 by delta
      delta = newMoov.length - availableSpace;
      shiftMp4ChunkOffsetsInPlace(newMoov, regionEnd, delta);
      finalRegion = newMoov;
    }
  }

  if (fileHandle) {
    if (delta === 0) {
      // Ultra-fast in-place surgical write without touching mdat!
      const writable = await fileHandle.createWritable({ keepExistingData: true });
      await writable.write({
        type: 'write',
        position: moovBox.start,
        data: finalRegion
      });
      if (!hasDataAfterRegion && moovBox.start + finalRegion.length < file.size) {
        await writable.truncate(moovBox.start + finalRegion.length);
      }
      await writable.close();
      return { mode: 'direct', format: 'mp4' };
    } else {
      // Safe atomic swap via FileSystemWritableFileStream (streams mdat in 8MB chunks)
      const writable = await fileHandle.createWritable();
      if (moovBox.start > 0) {
        await writeStreamChunks(writable, file, 0, moovBox.start);
      }
      await writable.write(finalRegion);
      if (regionEnd < file.size) {
        await writeStreamChunks(writable, file, regionEnd, file.size);
      }
      await writable.close();
      return { mode: 'direct', format: 'mp4' };
    }
  } else {
    // Fallback mode: zero-copy Blob assembly using File.slice
    const parts: BlobPart[] = [];
    if (moovBox.start > 0) parts.push(file.slice(0, moovBox.start));
    parts.push(finalRegion.slice().buffer);
    if (regionEnd < file.size) parts.push(file.slice(regionEnd, file.size));
    const blob = new Blob(parts, { type: file.type || 'video/mp4' });
    return { mode: 'blob', blob, format: 'mp4' };
  }
}

// ============================================================================
// MKV / WEBM (MATROSKA / EBML) TAG WRITER
// ============================================================================

function encodeEbmlVintSize(size: number, fixedLen?: number): Uint8Array {
  let len = fixedLen || 1;
  if (!fixedLen) {
    while (len < 8) {
      const maxVal = Math.pow(2, 7 * len) - 2;
      if (size <= maxVal) break;
      len++;
    }
  }
  const out = new Uint8Array(len);
  let remaining = BigInt(size);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function makeEbmlElement(idBytes: number[], payload: Uint8Array): Uint8Array {
  const id = new Uint8Array(idBytes);
  const size = encodeEbmlVintSize(payload.length);
  return concatBytes([id, size, payload]);
}

function makeEbmlText(idBytes: number[], value: string): Uint8Array {
  return makeEbmlElement(idBytes, textEncoder.encode(value));
}

function makeEbmlUint(idBytes: number[], value: number): Uint8Array {
  if (value === 0) return makeEbmlElement(idBytes, new Uint8Array([0]));
  const bytes: number[] = [];
  let v = value;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return makeEbmlElement(idBytes, new Uint8Array(bytes));
}

function makeSimpleTag(name: string, value: string): Uint8Array | null {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;
  // SimpleTag (0x67C8): TagName (0x45A3) + TagString (0x4487) + TagDefault (0x4484 = 1)
  return makeEbmlElement(
    [0x67, 0xc8],
    concatBytes([
      makeEbmlText([0x45, 0xa3], name),
      makeEbmlText([0x44, 0x87], trimmed),
      makeEbmlUint([0x44, 0x84], 1)
    ])
  );
}

function buildMkvTags(meta: VideoMetadataPayload): Uint8Array {
  const simpleTags: Uint8Array[] = [];
  const pushTag = (name: string, value: string) => {
    const t = makeSimpleTag(name, value);
    if (t) simpleTags.push(t);
  };

  pushTag('TITLE', meta.title);
  if (meta.releaseDate) pushTag('DATE_RELEASED', meta.releaseDate);
  if (meta.genre) pushTag('GENRE', meta.genre);
  if (meta.director) pushTag('DIRECTOR', meta.director);
  if (meta.screenwriters) pushTag('WRITTEN_BY', meta.screenwriters);
  if (meta.tagline) pushTag('SUMMARY', meta.tagline);
  if (meta.description) pushTag('DESCRIPTION', meta.description);
  if (meta.comments) pushTag('COMMENT', meta.comments);
  if (meta.contentRating && meta.contentRating !== 'No Rating') {
    pushTag('CONTENT_TYPE', meta.contentRating);
  }
  const actorList = (meta.actors || [])
    .filter((a) => a.name && a.name.trim())
    .map((a) => (a.role && a.role.trim() ? `${a.name.trim()} (${a.role.trim()})` : a.name.trim()));
  if (actorList.length > 0) {
    pushTag('ACTOR', actorList.join(', '));
  }

  // Targets (0x63C0): TargetTypeValue (0x68CA) = 50 (MOVIE)
  const targets = makeEbmlElement([0x63, 0xc0], makeEbmlUint([0x68, 0xca], 50));
  // Tag (0x7373)
  const tag = makeEbmlElement([0x73, 0x73], concatBytes([targets, ...simpleTags]));
  // Tags (0x1254C367)
  return makeEbmlElement([0x12, 0x54, 0xc3, 0x67], tag);
}

function buildMkvAttachments(posterBytes: Uint8Array): Uint8Array {
  const isPng = isPngBytes(posterBytes);
  const fileName = isPng ? 'cover.png' : 'cover.jpg';
  const mimeType = isPng ? 'image/png' : 'image/jpeg';
  // AttachedFile (0x61A7): FileName (0x466E), FileMimeType (0x4660), FileData (0x465C), FileUID (0x46AE)
  const attachedFile = makeEbmlElement(
    [0x61, 0xa7],
    concatBytes([
      makeEbmlText([0x46, 0x6e], fileName),
      makeEbmlText([0x46, 0x60], mimeType),
      makeEbmlElement([0x46, 0x5c], posterBytes),
      makeEbmlUint([0x46, 0xae], 1001)
    ])
  );
  // Attachments (0x1941A469)
  return makeEbmlElement([0x19, 0x41, 0xa4, 0x69], attachedFile);
}

function readEbmlVint(bytes: Uint8Array, offset: number, isId: boolean): { value: number; length: number; isUnknown: boolean } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > bytes.length) return null;

  let val = isId ? BigInt(first) : BigInt(first & ~mask);
  let allOnes = !isId && (first & ~mask) === mask - 1;

  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    val = (val << 8n) | BigInt(b);
    if (b !== 0xff) allOnes = false;
  }

  return {
    value: Number(val),
    length,
    isUnknown: !isId && allOnes
  };
}

function makeVoidElement(totalLength: number): Uint8Array {
  if (totalLength < 2) {
    throw new Error('Spazio insufficiente per elemento EBML Void.');
  }
  // Void ID is 0xEC (1 byte). Try smallest size VINT length that matches totalLength
  for (let sLen = 1; sLen <= 8; sLen++) {
    const payloadLen = totalLength - 1 - sLen;
    if (payloadLen >= 0) {
      const maxVal = Math.pow(2, 7 * sLen) - 2;
      if (payloadLen <= maxVal) {
        const out = new Uint8Array(totalLength);
        out[0] = 0xec;
        out.set(encodeEbmlVintSize(payloadLen, sLen), 1);
        return out;
      }
    }
  }
  throw new Error('Impossibile creare elemento EBML Void.');
}

function makeSeekEntry(targetIdBytes: number[], positionInSegment: number): Uint8Array {
  // SeekID (0x53AB), SeekPosition (0x53AC)
  const seekIdEl = makeEbmlElement([0x53, 0xab], new Uint8Array(targetIdBytes));
  const posBytes: number[] = [];
  let p = positionInSegment;
  if (p === 0) {
    posBytes.push(0);
  } else {
    while (p > 0) {
      posBytes.unshift(p & 0xff);
      p = Math.floor(p / 256);
    }
  }
  const seekPosEl = makeEbmlElement([0x53, 0xac], new Uint8Array(posBytes));
  return makeEbmlElement([0x4d, 0xbb], concatBytes([seekIdEl, seekPosEl]));
}

function buildSeekHead(entries: { idBytes: number[]; positionInSegment: number }[]): Uint8Array {
  const seekElements = entries.map((e) => makeSeekEntry(e.idBytes, e.positionInSegment));
  return makeEbmlElement([0x11, 0x4d, 0x9b, 0x74], concatBytes(seekElements));
}

function idNumberToBytes(id: number): number[] {
  const bytes: number[] = [];
  let v = id;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return bytes;
}

async function writeMkvMetadata(
  file: File,
  fileHandle: any | null,
  meta: VideoMetadataPayload
): Promise<TagWriteResult> {
  // Read initial EBML header + Segment header
  const headBuf = new Uint8Array(
    await file.slice(0, Math.min(128, file.size)).arrayBuffer()
  );

  const ebmlId = readEbmlVint(headBuf, 0, true);
  if (!ebmlId || ebmlId.value !== 0x1a45dfa3) {
    throw new Error('Header EBML non valido per file Matroska/WebM.');
  }
  const ebmlSize = readEbmlVint(headBuf, ebmlId.length, false);
  if (!ebmlSize) throw new Error('Dimensione EBML non valida.');

  const segOffset = ebmlId.length + ebmlSize.length + ebmlSize.value;
  const segBuf = new Uint8Array(
    await file.slice(segOffset, Math.min(segOffset + 32, file.size)).arrayBuffer()
  );
  const segId = readEbmlVint(segBuf, 0, true);
  if (!segId || segId.value !== 0x18538067) {
    throw new Error('Elemento Segment non trovato nel file MKV/WebM.');
  }
  const segSizePos = segOffset + segId.length;
  const segSizeInfo = readEbmlVint(segBuf, segId.length, false);
  if (!segSizeInfo) throw new Error('Dimensione Segment non valida.');

  const segPayloadStart = segSizePos + segSizeInfo.length;
  const segEnd = segSizeInfo.isUnknown
    ? file.size
    : Math.min(file.size, segPayloadStart + segSizeInfo.value);

  // Scan top-level elements inside Segment (without loading Cluster payloads!)
  interface MkvElementInfo {
    id: number;
    start: number;
    size: number;
  }
  const elements: MkvElementInfo[] = [];
  let pos = segPayloadStart;
  while (pos + 2 < segEnd) {
    const hdr = new Uint8Array(
      await file.slice(pos, Math.min(pos + 16, segEnd)).arrayBuffer()
    );
    const idInfo = readEbmlVint(hdr, 0, true);
    if (!idInfo) break;
    const szInfo = readEbmlVint(hdr, idInfo.length, false);
    if (!szInfo || szInfo.isUnknown) break;

    const totalLen = idInfo.length + szInfo.length + szInfo.value;
    if (totalLen < 2 || pos + totalLen > segEnd) break;

    elements.push({ id: idInfo.value, start: pos, size: totalLen });
    pos += totalLen;
  }

  const tagsEl = buildMkvTags(meta);
  const attachEl =
    meta.posterBytes && meta.posterBytes.length > 0 && !file.name.toLowerCase().endsWith('.webm')
      ? buildMkvAttachments(meta.posterBytes)
      : null;

  // Identify trailing Tags/Attachments/SeekHead/Void elements at the very end so we can replace cleanly without bloat
  let appendPos = segEnd;
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (
      el.start + el.size === appendPos &&
      (el.id === 0x1254c367 || el.id === 0x1941a469 || el.id === 0x114d9b74 || el.id === 0xec)
    ) {
      appendPos = el.start;
    } else {
      break;
    }
  }

  const tagsPosInSegment = appendPos - segPayloadStart;
  const attachPosInSegment = tagsPosInSegment + tagsEl.length;

  // Any older Tags or Attachments earlier in the file (before Clusters) are zeroed out in-place as Void
  // so Cluster byte offsets NEVER shift!
  const patches: { position: number; data: Uint8Array }[] = [];
  for (const el of elements) {
    if (el.start < appendPos && (el.id === 0x1254c367 || el.id === 0x1941a469)) {
      patches.push({
        position: el.start,
        data: makeVoidElement(el.size)
      });
    }
  }

  // Build Seek entries for important remaining elements + new Tags/Attachments
  const seekEntries: { idBytes: number[]; positionInSegment: number }[] = [];
  const seenIds = new Set<number>();
  for (const el of elements) {
    if (el.start >= appendPos) continue;
    if (
      el.id === 0x1549a966 || // Info
      el.id === 0x1654ae6b || // Tracks
      el.id === 0x1c53bb6b || // Cues
      el.id === 0x1043a770    // Chapters
    ) {
      if (!seenIds.has(el.id)) {
        seenIds.add(el.id);
        seekEntries.push({
          idBytes: idNumberToBytes(el.id),
          positionInSegment: el.start - segPayloadStart
        });
      }
    }
  }
  seekEntries.push({ idBytes: [0x12, 0x54, 0xc3, 0x67], positionInSegment: tagsPosInSegment });
  if (attachEl) {
    seekEntries.push({ idBytes: [0x19, 0x41, 0xa4, 0x69], positionInSegment: attachPosInSegment });
  }

  let trailingSeekHead: Uint8Array | null = null;
  const firstSeekHeadIdx = elements.findIndex((e) => e.id === 0x114d9b74 && e.start < appendPos);

  if (firstSeekHeadIdx !== -1) {
    const shEl = elements[firstSeekHeadIdx];
    let regionEnd = shEl.start + shEl.size;
    // Absorb any contiguous Void element right after SeekHead
    for (let i = firstSeekHeadIdx + 1; i < elements.length; i++) {
      if (elements[i].start === regionEnd && elements[i].id === 0xec) {
        regionEnd += elements[i].size;
      } else {
        break;
      }
    }
    const availableLen = regionEnd - shEl.start;
    const fullSeekHead = buildSeekHead(seekEntries);

    if (fullSeekHead.length === availableLen || fullSeekHead.length + 2 <= availableLen) {
      const rem = availableLen - fullSeekHead.length;
      const padded = rem >= 2 ? concatBytes([fullSeekHead, makeVoidElement(rem)]) : fullSeekHead;
      patches.push({ position: shEl.start, data: padded });
    } else {
      // Chain: primary SeekHead points to secondary SeekHead at the end of Segment
      const secondaryPosInSegment =
        tagsPosInSegment + tagsEl.length + (attachEl ? attachEl.length : 0);
      const compactEntries: { idBytes: number[]; positionInSegment: number }[] = [
        { idBytes: [0x11, 0x4d, 0x9b, 0x74], positionInSegment: secondaryPosInSegment }
      ];
      // Include Info and Tracks if they fit
      const chainSeekHead = buildSeekHead(compactEntries);
      if (chainSeekHead.length === availableLen || chainSeekHead.length + 2 <= availableLen) {
        const rem = availableLen - chainSeekHead.length;
        const padded = rem >= 2 ? concatBytes([chainSeekHead, makeVoidElement(rem)]) : chainSeekHead;
        patches.push({ position: shEl.start, data: padded });
        trailingSeekHead = fullSeekHead;
      }
    }
  } else {
    trailingSeekHead = buildSeekHead(seekEntries);
  }

  const appendedParts: Uint8Array[] = [tagsEl];
  if (attachEl) appendedParts.push(attachEl);
  if (trailingSeekHead) appendedParts.push(trailingSeekHead);
  const appendedBlock = concatBytes(appendedParts);

  const newFileEnd = appendPos + appendedBlock.length;
  const newSegPayloadSize = newFileEnd - segPayloadStart;

  let segSizePatch: Uint8Array | null = null;
  if (!segSizeInfo.isUnknown) {
    const maxFits = Math.pow(2, 7 * segSizeInfo.length) - 2;
    if (newSegPayloadSize <= maxFits) {
      segSizePatch = encodeEbmlVintSize(newSegPayloadSize, segSizeInfo.length);
    }
  }

  if (fileHandle) {
    const writable = await fileHandle.createWritable({ keepExistingData: true });
    for (const patch of patches) {
      await writable.write({ type: 'write', position: patch.position, data: patch.data });
    }
    if (segSizePatch) {
      await writable.write({ type: 'write', position: segSizePos, data: segSizePatch });
    }
    await writable.write({ type: 'write', position: appendPos, data: appendedBlock });
    if (newFileEnd < file.size) {
      await writable.truncate(newFileEnd);
    }
    await writable.close();
    return { mode: 'direct', format: 'mkv' };
  } else {
    // Fallback mode: assemble zero-copy Blob with patches
    const allPatches: { pos: number; end: number; data: Uint8Array }[] = [];
    if (segSizePatch) {
      allPatches.push({ pos: segSizePos, end: segSizePos + segSizePatch.length, data: segSizePatch });
    }
    for (const vp of patches) {
      allPatches.push({ pos: vp.position, end: vp.position + vp.data.length, data: vp.data });
    }
    allPatches.sort((a, b) => a.pos - b.pos);

    const parts: BlobPart[] = [];
    let cursor = 0;
    for (const p of allPatches) {
      if (p.pos > cursor) parts.push(file.slice(cursor, p.pos));
      parts.push(p.data.slice().buffer);
      cursor = p.end;
    }
    if (appendPos > cursor) parts.push(file.slice(cursor, appendPos));
    parts.push(appendedBlock.slice().buffer);

    const blob = new Blob(parts, { type: file.type || 'video/x-matroska' });
    return { mode: 'blob', blob, format: 'mkv' };
  }
}

export async function embedMetadataIntoVideoFile(
  file: File,
  fileHandle: any | null,
  metadata: VideoMetadataPayload
): Promise<TagWriteResult> {
  const format = getSupportedEmbedFormat(file.name);
  if (!format) {
    throw new Error(
      `Il formato di "${file.name}" non supporta la scrittura diretta dei tag nel container. Usa .mp4, .m4v, .mov, .mkv o .webm (oppure salva i file .nfo + .jpg).`
    );
  }

  if (format === 'mp4') {
    return writeMp4Metadata(file, fileHandle, metadata);
  }
  return writeMkvMetadata(file, fileHandle, metadata);
}
