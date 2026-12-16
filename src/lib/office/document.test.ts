import { deflateRawSync } from 'zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { extractOfficeImageAssets, isOfficeDocument } from './document';
import { readZipEntries } from './zip';

function zip(files: Record<string, Buffer | string>, stored = false): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const data = stored ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

async function photo(seed: number): Promise<Buffer> {
  const pixels = Buffer.alloc(400 * 300 * 3);
  let state = seed;
  for (let i = 0; i < pixels.length; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    pixels[i] = state & 0xff;
  }
  return sharp(pixels, { raw: { width: 400, height: 300, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function brandMark(): Promise<Buffer> {
  const pixels = Buffer.alloc(800 * 600 * 3, 255);
  let state = 11;
  for (let y = 150; y < 450; y++) {
    for (let x = 250; x < 550; x++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      const i = (y * 800 + x) * 3;
      pixels[i] = 200 + (state & 0x3f);
      pixels[i + 1] = 100 + ((state >> 6) & 0x7f);
      pixels[i + 2] = (state >> 13) & 0x3f;
    }
  }
  return sharp(pixels, { raw: { width: 800, height: 600, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function plan(): Promise<Buffer> {
  const pixels = Buffer.alloc(600 * 400 * 3, 255);
  let state = 7;
  for (let i = 0; i < pixels.length; i += 3) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    if (state % 5 === 0) pixels.fill(state & 0x3f, i, i + 3);
  }
  return sharp(pixels, { raw: { width: 600, height: 400, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toBuffer();
}

function rels(...targets: [string, string][]): string {
  return `<Relationships>${targets
    .map(
      ([target, kind], i) =>
        `<Relationship Target="${target}" Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}"/>`
    )
    .join('')}</Relationships>`;
}

async function deck(): Promise<Buffer> {
  const logo = await sharp({
    create: { width: 60, height: 60, channels: 3, background: '#cc8800' },
  })
    .png()
    .toBuffer();
  return zip({
    'ppt/presentation.xml':
      '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="259" r:id="rId4"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId2"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rels(
      ['slides/slide1.xml', 'slide'],
      ['slides/slide2.xml', 'slide'],
      ['slides/slide3.xml', 'slide'],
      ['slides/slide4.xml', 'slide']
    ),
    'ppt/slides/slide1.xml':
      '<p:sld><p:cSld><a:blip r:embed="rId4"/><a:blip r:embed="rId2"/><a:blip r:embed="rId3"/></p:cSld></p:sld>',
    'ppt/slides/slide2.xml':
      '<p:sld><p:cSld><a:blip r:embed="rId2"/><a:blip r:embed="rId1"/></p:cSld></p:sld>',
    'ppt/slides/slide3.xml':
      '<p:sld><p:cSld><a:blip r:embed="rId1"/></p:cSld></p:sld>',
    'ppt/slides/slide4.xml':
      '<p:sld show="0"><p:cSld><a:blip r:embed="rId1"/></p:cSld></p:sld>',
    'ppt/slides/_rels/slide1.xml.rels': rels(
      ['../slideLayouts/slideLayout1.xml', 'slideLayout'],
      ['../media/logo.png', 'image'],
      ['../media/lobby.jpg', 'image'],
      ['../media/brand.jpg', 'image']
    ),
    'ppt/slides/_rels/slide2.xml.rels': rels(
      ['../media/plan.png', 'image'],
      ['../media/lobby.jpg', 'image']
    ),
    'ppt/slides/_rels/slide3.xml.rels': rels(['../media/office.jpeg', 'image']),
    'ppt/slides/_rels/slide4.xml.rels': rels(['../media/hidden.jpg', 'image']),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([
      '../media/watermark.jpg',
      'image',
    ]),
    'ppt/media/logo.png': logo,
    'ppt/media/brand.jpg': await brandMark(),
    'ppt/media/lobby.jpg': await photo(1),
    'ppt/media/office.jpeg': await photo(2),
    'ppt/media/plan.png': await plan(),
    'ppt/media/hidden.jpg': await photo(3),
    'ppt/media/watermark.jpg': await photo(4),
  });
}

describe('isOfficeDocument', () => {
  it('[PRP-089] recognises a deck or Word file by mime type or file name', () => {
    expect(
      isOfficeDocument(
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        null
      )
    ).toBe(true);
    expect(isOfficeDocument('application/octet-stream', 'Brochure.PPTX')).toBe(
      true
    );
    expect(isOfficeDocument('application/octet-stream', 'terms.docx')).toBe(
      true
    );
    expect(isOfficeDocument('application/pdf', 'brochure.pdf')).toBe(false);
    expect(isOfficeDocument(undefined, undefined)).toBe(false);
  });
});

describe('extractOfficeImageAssets', () => {
  it('[PRP-089] returns a deck’s pictures in slide order, each once, numbered by slide with hidden slides counted', async () => {
    const assets = await extractOfficeImageAssets(await deck());
    expect(assets.map((a) => a.page)).toEqual([1, 3, 4]);
    expect(assets.map((a) => [a.width, a.height])).toEqual([
      [400, 300],
      [400, 300],
      [600, 400],
    ]);
    for (const asset of assets) {
      expect(asset.buffer[0]).toBe(0xff);
      expect(asset.buffer[1]).toBe(0xd8);
    }
  });

  it('[PRP-089] holds a line drawing back as a plan and a photograph as a photo', async () => {
    const assets = await extractOfficeImageAssets(await deck());
    expect(assets.map((a) => a.isLineArt)).toEqual([false, false, true]);
  });

  it('[PRP-089] reads a Word file’s pictures in document order and survives a file that is not a document', async () => {
    const word = zip({
      'word/document.xml':
        '<w:document><a:blip r:embed="rId2"/><a:blip r:embed="rId3"/><a:blip r:embed="rId1"/></w:document>',
      'word/_rels/document.xml.rels': rels(
        ['media/image10.png', 'image'],
        ['media/image2.jpeg', 'image'],
        ['media/image3.emf', 'image']
      ),
      'word/media/image10.png': await plan(),
      'word/media/image2.jpeg': await photo(5),
      'word/media/image3.emf': Buffer.alloc(40000),
      'word/media/unused.jpeg': await photo(6),
    });
    const assets = await extractOfficeImageAssets(word);
    expect(assets.map((a) => a.isLineArt)).toEqual([false, true]);
    expect(assets.map((a) => a.page)).toEqual([1, 1]);
    expect(await extractOfficeImageAssets(Buffer.from('not a zip'))).toEqual(
      []
    );
    expect(await extractOfficeImageAssets(Buffer.alloc(0))).toEqual([]);
  });
});

function wordWith(order: string[], files: Record<string, Buffer>): Buffer {
  const names = Object.keys(files);
  return zip({
    'word/document.xml': `<w:document>${order
      .map((name) => `<a:blip r:embed="rId${names.indexOf(name) + 1}"/>`)
      .join('')}</w:document>`,
    'word/_rels/document.xml.rels': rels(
      ...names.map((name): [string, string] => [`media/${name}`, 'image'])
    ),
    ...Object.fromEntries(
      names.map((name) => [`word/media/${name}`, files[name]])
    ),
  });
}

describe('logo filtering', () => {
  it('[PRP-089] leaves out a mostly flat picture that opens the file or repeats in it', async () => {
    const mark = await brandMark();
    expect(mark.length).toBeGreaterThan(20000);
    const files = { 'mark.jpeg': mark, 'photo.jpeg': await photo(8) };

    const opening = await extractOfficeImageAssets(
      wordWith(['mark.jpeg', 'photo.jpeg'], files)
    );
    expect(opening.map((a) => a.width)).toEqual([400]);

    const repeated = await extractOfficeImageAssets(
      wordWith(['photo.jpeg', 'mark.jpeg', 'mark.jpeg'], files)
    );
    expect(repeated.map((a) => a.width)).toEqual([400]);
  });

  it('[PRP-089] keeps a coloured drawing on a white sheet that appears once, later in the file', async () => {
    const files = {
      'photo.jpeg': await photo(8),
      'sheet.jpeg': await brandMark(),
    };
    const assets = await extractOfficeImageAssets(
      wordWith(['photo.jpeg', 'sheet.jpeg'], files)
    );
    expect(assets.map((a) => a.width)).toEqual([400, 800]);
  });
});

describe('readZipEntries', () => {
  it('reads stored and deflated entries', () => {
    for (const stored of [true, false]) {
      const [entry] = readZipEntries(zip({ 'a.txt': 'hello' }, stored), 1024);
      expect(entry.name).toBe('a.txt');
      expect(entry.read()?.toString()).toBe('hello');
    }
  });

  it('refuses an entry that inflates past the cap', () => {
    const [entry] = readZipEntries(
      zip({ 'big.bin': Buffer.alloc(100000) }),
      1000
    );
    expect(entry.read()).toBeNull();
    const lying = zip({ 'big.bin': Buffer.alloc(100000) });
    lying.writeUInt32LE(10, lying.length - 22 - 46 - 7 + 24);
    expect(readZipEntries(lying, 1000)[0].read()).toBeNull();
  });
});
