import { ImageResponse } from 'next/og';
import { loadFlyerFonts } from '@/lib/inventory/flyer-render';

/** The band under a card when the agency has uploaded no banner. */
export async function renderNameStrip(
  agencyName: string,
  width: number,
  height: number
): Promise<Buffer> {
  const fonts = await loadFlyerFonts();
  const response = new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 64px',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily: fonts.length > 0 ? 'Inter' : undefined,
        fontSize: agencyName.length > 32 ? 44 : 60,
        fontWeight: 700,
        textAlign: 'center',
      }}
    >
      {agencyName}
    </div>,
    { width, height, ...(fonts.length > 0 ? { fonts } : {}) }
  );
  return Buffer.from(await response.arrayBuffer());
}
