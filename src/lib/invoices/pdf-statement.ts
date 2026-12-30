import { formatInvoiceDate } from './financial-year';
import { chargedLines, invoiceDiscount, printedBasis } from './line-items';
import type { RenderInvoiceOptions } from './pdf';
import { textWidth, wrapText, type PdfFont } from './pdf-fonts';
import { formatIndianDigits } from './pdf-text';
import {
  A4_HEIGHT,
  A4_WIDTH,
  PdfPage,
  type PdfColor,
  type TextOptions,
} from './pdf-writer';
import type { Invoice } from './types';

const MARGIN = 38;
const RIGHT = A4_WIDTH - MARGIN;
const WIDTH = RIGHT - MARGIN;
const PAD = 8;
const HALF = MARGIN + WIDTH / 2;
const COL_RIGHT_BLOCK = MARGIN + WIDTH * 0.6;
const COL_PARTICULARS = MARGIN + 74;
const COL_AMOUNT = RIGHT - 112;
const SIGNATURE_HEIGHT = 48;

const NAVY: PdfColor = [0.14, 0.23, 0.33];
const MUTED: PdfColor = [0.39, 0.45, 0.53];
const RULE: PdfColor = [0.8, 0.84, 0.89];
const BAND: PdfColor = [0.91, 0.94, 0.98];
const INK: PdfColor = [0.12, 0.16, 0.22];
const WHITE: PdfColor = [1, 1, 1];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function longDate(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? formatInvoiceDate(value)
    : `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function percent(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

export function drawStatement(
  page: PdfPage,
  invoice: Invoice,
  options: RenderInvoiceOptions
): [number, number, number, number] {
  const issuer = invoice.issuer ?? { legal_name: '', address_lines: [] };
  const billTo = invoice.bill_to ?? { name: '', address_lines: [] };
  const lines = chargedLines(invoice.line_items ?? []);
  const discount = invoiceDiscount(invoice.line_items);
  const basis = printedBasis(lines[0], invoice.share_percent);
  const money = (value: number) =>
    invoice.currency && invoice.currency !== 'INR'
      ? `${invoice.currency} ${formatIndianDigits(value)}`
      : `Rs. ${formatIndianDigits(value)}`;

  let cursor = MARGIN;
  const at = () => A4_HEIGHT - cursor;
  const down = (amount: number) => {
    cursor += amount;
  };
  const write = (value: string, x: number, style: TextOptions = {}) =>
    page.text(value, x, at(), { size: 9.5, color: INK, ...style });
  const rule = () => page.line(MARGIN, at(), RIGHT, at(), 0.8, RULE);
  const paragraph = (
    value: string,
    x: number,
    width: number,
    step: number,
    style: TextOptions & { font?: PdfFont; size: number }
  ) => {
    for (const line of wrapText(
      value,
      style.font ?? 'regular',
      style.size,
      width
    )) {
      down(step);
      write(line, x, style);
    }
  };

  down(12);
  write('BROKERAGE COMMISSION INVOICE', MARGIN, {
    font: 'bold',
    size: 16,
    color: NAVY,
  });
  down(20);
  write(`Invoice No.: ${invoice.invoice_number ?? 'DRAFT'}`, MARGIN, {
    size: 10,
    color: MUTED,
  });
  down(15);
  rule();

  down(6);
  paragraph(issuer.legal_name ?? '', MARGIN, WIDTH, 17, {
    font: 'bold',
    size: 14,
  });
  for (const line of issuer.address_lines ?? []) {
    paragraph(line, MARGIN, WIDTH, 15, { size: 9.5 });
  }
  down(23);
  write(`Invoice date: ${longDate(invoice.invoice_date)}`, COL_RIGHT_BLOCK);
  const identity = [
    issuer.gstin ? `GSTIN: ${issuer.gstin}` : '',
    issuer.pan ? `PAN: ${issuer.pan}` : '',
  ].filter(Boolean);
  identity.forEach((line, index) => {
    if (index) down(15);
    write(line, MARGIN);
  });
  if (issuer.rera_number) {
    if (identity.length) down(16);
    write(`RERA No.: ${issuer.rera_number}`, MARGIN, { size: 8.5 });
  }
  down(17);
  rule();

  down(21);
  write('BILL TO', MARGIN, { font: 'bold', size: 8.5, color: MUTED });
  down(3);
  paragraph(billTo.name ?? '', MARGIN, WIDTH, 16, { font: 'bold', size: 11.5 });
  for (const line of billTo.address_lines ?? []) {
    paragraph(line, MARGIN, WIDTH, 15, { size: 9.5 });
  }
  const placeCode = invoice.place_of_supply_code;
  const place = invoice.place_of_supply
    ? `Place of supply: ${invoice.place_of_supply}${placeCode ? ` (${placeCode})` : ''}`
    : '';
  const customer = [
    billTo.pan ? `Customer PAN: ${billTo.pan}` : '',
    billTo.gstin ? `Customer GSTIN: ${billTo.gstin}` : '',
    billTo.po_number
      ? `Customer PO: ${billTo.po_number}${billTo.po_date ? ` dated ${billTo.po_date}` : ''}`
      : '',
  ].filter(Boolean);
  if (place || customer.length) {
    down(20);
    if (place) write(place, COL_RIGHT_BLOCK);
    customer.forEach((line, index) => {
      if (index) down(15);
      write(line, MARGIN);
    });
  }

  if (basis) {
    down(27);
    write('Brokerage base:', MARGIN, { font: 'bold', size: 10 });
    write(money(basis.deal_value), RIGHT, {
      font: 'bold',
      size: 11,
      align: 'right',
      color: NAVY,
    });
  }

  down(18);
  const headerHeight = 24;
  page.fillRect(MARGIN, at() - headerHeight, WIDTH, headerHeight, NAVY);
  down(15.5);
  const header: TextOptions = { font: 'bold', size: 9, color: WHITE };
  write('SAC', MARGIN + PAD, header);
  write('PARTICULARS', COL_PARTICULARS, header);
  write(invoice.currency || 'INR', RIGHT - PAD, { ...header, align: 'right' });
  down(headerHeight - 15.5);

  lines.forEach((item, index) => {
    down(21);
    write(item.sac ?? '', MARGIN + PAD);
    write(formatIndianDigits(item.taxable_value), RIGHT - PAD, {
      align: 'right',
    });
    const particulars = [...(item.particulars ?? [])];
    if (index === 0 && basis) {
      const share =
        invoice.share_percent < 100
          ? `, ${percent(invoice.share_percent)}% share`
          : '';
      particulars.push(
        `Commission at ${percent(basis.brokerage)}% of ${money(basis.deal_value)}${share}`
      );
    }
    particulars
      .flatMap((line, row) =>
        wrapText(
          line,
          row ? 'regular' : 'bold',
          row ? 9 : 9.5,
          COL_AMOUNT - COL_PARTICULARS
        ).map((text) => ({ text, bold: row === 0 }))
      )
      .forEach(({ text, bold }, row) => {
        if (row) down(15);
        write(text, COL_PARTICULARS, bold ? { font: 'bold' } : { size: 9 });
      });
    down(14);
    rule();
  });

  const total = (label: string, amount: string) => {
    down(19);
    write(label, HALF);
    write(amount, RIGHT - PAD, { align: 'right' });
  };
  if (discount > 0) {
    total('Less: agreed discount', `(${formatIndianDigits(discount)})`);
    down(7);
    page.line(HALF, at(), RIGHT, at(), 0.8, RULE);
  }
  total('Taxable brokerage', formatIndianDigits(invoice.taxable_total));

  const rate = invoice.gst_rate ?? 0;
  if (invoice.gst_mode === 'nil') {
    total('GST', 'NIL');
  } else {
    if (invoice.gst_mode === 'intra') {
      total(`CGST @ ${percent(rate / 2)}%`, formatIndianDigits(invoice.cgst));
      total(`SGST @ ${percent(rate / 2)}%`, formatIndianDigits(invoice.sgst));
    } else {
      total(`IGST @ ${percent(rate)}%`, formatIndianDigits(invoice.igst));
    }
    total(
      `Total GST @ ${percent(rate)}%`,
      formatIndianDigits(invoice.cgst + invoice.sgst + invoice.igst)
    );
  }

  down(12);
  const bandHeight = 28;
  page.fillRect(
    HALF - PAD,
    at() - bandHeight,
    RIGHT - HALF + PAD,
    bandHeight,
    BAND
  );
  down(18);
  const grand: TextOptions = { font: 'bold', size: 11.5, color: NAVY };
  write('GRAND TOTAL', HALF, grand);
  write(formatIndianDigits(invoice.grand_total), RIGHT - PAD, {
    ...grand,
    align: 'right',
  });
  down(bandHeight - 18);

  if (invoice.amount_in_words) {
    down(9);
    paragraph(
      `Amount in words: ${invoice.amount_in_words.replace(/\.$/, '')}.`,
      MARGIN,
      WIDTH,
      13,
      { size: 9.5 }
    );
  }
  const remarks = [
    invoice.gst_mode === 'nil' ? issuer.gst_note : null,
    invoice.notes,
  ].filter((line): line is string => !!line);
  for (const remark of remarks) {
    down(4);
    paragraph(remark, MARGIN, WIDTH, 11, { size: 8, color: MUTED });
  }
  down(16);
  rule();

  down(20);
  const top = at();
  const signatureX = MARGIN + WIDTH * 0.6;
  const signatureWidth = RIGHT - signatureX;
  const bank = [
    issuer.bank_account_name ? `Account name: ${issuer.bank_account_name}` : '',
    [
      issuer.bank_name,
      issuer.bank_account_number
        ? `Account No.: ${issuer.bank_account_number}`
        : '',
    ]
      .filter(Boolean)
      .join(' | '),
    issuer.bank_ifsc ? `IFSC: ${issuer.bank_ifsc}` : '',
  ].filter(Boolean);
  if (bank.length) {
    write('BANK DETAILS', MARGIN, { font: 'bold', size: 8.5, color: MUTED });
    down(2);
    for (const line of bank) {
      paragraph(line, MARGIN, signatureX - MARGIN - 16, 15.5, { size: 9.5 });
    }
  }
  const bankEnd = cursor;

  cursor = A4_HEIGHT - top;
  const forFirm = wrapText(
    `For ${issuer.legal_name ?? ''}`,
    'bold',
    9.5,
    signatureWidth
  );
  forFirm.forEach((line, index) => {
    if (index) down(12);
    write(line, signatureX, { font: 'bold' });
  });
  down(5);
  const boxTop = at();
  if (options.signatureImage) {
    const { width, height } = options.signatureImage;
    const scale = Math.min(120 / width, (SIGNATURE_HEIGHT - 6) / height, 1);
    page.image(
      signatureX,
      boxTop - height * scale - 3,
      width * scale,
      height * scale
    );
  }
  down(SIGNATURE_HEIGHT);
  const signature = invoice.signature;
  const signatory: Array<[string, TextOptions]> = [
    [signature?.signatory_name ?? '', { font: 'bold' }],
    [signature?.signatory_designation ?? '', { size: 8.5 }],
    [issuer.signatory_label || 'Authorised Signatory', {}],
    [
      signature?.mode === 'image' && invoice.signed_at
        ? `Electronically signed on ${formatInvoiceDate(invoice.signed_at)}`
        : '',
      { size: 7, color: MUTED },
    ],
  ];
  for (const [text, style] of signatory) {
    if (!text) continue;
    down(14);
    write(text, signatureX, style);
  }

  cursor = Math.max(cursor, bankEnd);
  down(16);
  rule();
  if (!signature || signature.mode === 'none') {
    const notice = 'This is a computer-generated invoice.';
    down(12);
    write(notice, RIGHT - textWidth(notice, 'regular', 7), {
      size: 7,
      color: MUTED,
    });
  }

  return [signatureX, boxTop - SIGNATURE_HEIGHT, RIGHT, boxTop];
}
