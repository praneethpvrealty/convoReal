# Keeping ConvoReal's own invoices after a workspace is deleted

**Status: draft design, 1 January 2027. Nothing here is built, and no migration,
bucket or backup exists for it. This is not legal or tax advice, and nobody
qualified has approved it.**

This note covers the invoices ConvoReal will issue for what workspaces pay it. It
does not cover the invoices a brokerage sends its own clients. Those stay as they
are and are deleted with the workspace.

It goes with the draft in
[#1673](https://github.com/praneethpvrealty/convoReal/pull/1673), which keeps one
basic row per payment after a deletion. Code was read at `2e496f1e` on `main` and
`8208b0d9` on #1673.

## Where the decisions stand

| Point                                                                                                    | Status                                                                        |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ConvoReal's invoices belong to the workspace, and need a kept copy                                       | Decided, as recorded in #1673's note                                          |
| Each invoice is copied to the archive on the day it is issued                                            | Decided on 1 January 2027                                                     |
| The first archive copy goes in Supabase, which the app already uses                                      | The owner's preference                                                        |
| The everyday copy goes after six months                                                                  | Decided on 1 January 2027, over three months                                  |
| The archive copy is kept for 72 months from the annual-return due date, longer for proceedings or a hold | The owner's decision on 1 January 2027. An accountant still has to confirm it |

## What exists today

**ConvoReal issues no invoice of its own.** `/api/billing/invoices` lists up to 24
Razorpay invoices for the workspace's current subscription. It shows nothing for
credit packs, marketplace items or Stripe payments.

**`generated-invoices` is not the place to start from.** It holds PDFs of the
invoices brokerages send their own clients, and not all of those:

- A PDF is stored only when an invoice is sent by WhatsApp
  (`src/app/api/invoices/[id]/send/route.ts`).
- Sending again overwrites it, because `storeInvoicePdf` uploads with `upsert`.
- Everywhere else the PDF is rebuilt from the database row, so the file is not the
  record.

**Deleting a workspace removes all of this:**

| Record                                                                     | After deletion                                                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `billing_payments`, `payment_refunds`, `razorpay_orders`                   | Deleted with the workspace. #1673 would keep a basic row of each payment and refund         |
| `billing_details` (billing name, address, State, GSTIN)                    | Deleted. #1673 does not copy it                                                             |
| `invoices`, `invoice_events`, `invoice_settings`                           | Deleted                                                                                     |
| Files in every bucket in `ACCOUNT_BUCKETS`, including `generated-invoices` | Deleted by `/api/cron/storage-deletions`, which retries until the folder is empty (ACC-024) |
| `account_lifecycle_log`                                                    | Kept                                                                                        |

`billing_details` holds only the latest version. An invoice therefore has to carry
its own copy of the customer's details from the day it was issued.

## The design

Two parts that do different jobs:

- **A locked database record** is the index. It knows which invoices exist, how long
  each is kept and what is on hold. It is saved with the invoice, so it cannot be
  missed.
- **A private PDF with a backup outside Supabase** is the evidence. It survives the
  loss of the whole Supabase project.

### On the day an invoice is issued

1. **At the moment of issue**, one database transaction assigns the number, saves the
   invoice and saves the archive record. All of it is saved, or none of it. The
   archive record holds everything printed on the invoice and has no foreign key to
   `accounts`, so deleting the workspace cannot remove it.
2. **Within minutes**, a job makes the PDF from the archive record and uploads it to
   a private archive bucket, without overwriting. It saves the file's SHA-256 on the
   record. It retries until it succeeds, as `storage_deletion_jobs` does.
3. **The same day**, the PDF and its record, as a small JSON file, go to the backup
   outside Supabase. The job reads them back and compares the fingerprint.
4. **A daily check** tells the platform admins about any invoice still missing either
   copy.

Step 1 is what makes the decision safe. If the workspace is deleted a second later,
the archive record is still there and steps 2 and 3 carry on from it.

Credit notes, refund vouchers and cancellations follow the same steps, each linked
to the invoice it changes.

### What the archive record holds

- The document type, number, date and financial year.
- The seller's and customer's details as printed.
- The lines, taxable value, tax rate, each tax amount, total, currency and place of
  supply.
- The gateway and its payment ID, which is how it matches a row in #1673.
- The workspace ID, as a plain value.
- The PDF's path, SHA-256, and when each copy was confirmed.
- The due date of that year's annual return, which the erase date is worked out from.

### Gaps to close

**A payment with no invoice yet.** If a workspace is deleted between paying and being
invoiced, there is nothing to copy.

- The invoice should be issued as soon as the payment is saved in `billing_payments`.
- #1673's row stays as the fallback. For payments made before invoices exist, it is
  all ConvoReal would keep.
- The daily check also lists payments that have no invoice.

**Missing billing details.** BIL-013 asks for them before a payment starts, but
renewals never ask. A plan started earlier can renew with none saved. The owner has
to be asked before the renewal, or there has to be an agreed way to invoice without
them.

**Numbers must not be reused.** `issue_invoice` takes the highest number still in one
workspace and adds one. ConvoReal needs its own series across all customers, with a
counter that deletions do not touch. [Rule 46](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html)
asks for a consecutive number of up to 16 characters, unique within a financial year.

**The archive bucket must escape the deletion job.** It must not be in
`ACCOUNT_BUCKETS`, and its paths should use the financial year and invoice number, not
the workspace's folder. The coverage test in `stored-file-deletion.test.ts` fails for
any new bucket that is on neither list, so it needs adding to `platformOwned` there.

**#1673 keeps the total but not the tax.**
[#1811](https://github.com/praneethpvrealty/convoReal/pull/1811), also a draft, would
save the GST on new rupee credit packs. Once invoices exist, the invoice carries the
tax.

## The two stores compared

|                  | Locked table, as in #1673                                                                        | Private Supabase copy and an outside backup                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Completeness** | Payments and refunds only. No invoice number, customer, tax or place of supply                   | Whole invoices, if credit notes and refund vouchers are copied too                                                                                                                                      |
| **Access**       | The app can read payment rows but not change or delete them. A database administrator still can  | The app's server key can delete any Supabase file, so the real lock has to be on the outside copy                                                                                                       |
| **Recovery**     | Supabase Pro keeps [daily backups for 7 days](https://supabase.com/docs/guides/platform/backups) | Those backups leave stored files out. [Deleting the project](https://supabase.com/docs/guides/platform/delete-project) removes the files and the backups                                                |
| **Cost**         | Almost nothing                                                                                   | 100 GB included, then [$0.0213 per GB a month](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size). The real cost is setup and restore tests                                      |
| **Legal holds**  | Built in, for that table only                                                                    | Supabase [has no object lock](https://supabase.com/docs/guides/storage/s3/compatibility). [Amazon S3 has one](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html), with legal holds |

At an assumed 100 KB each, 10,000 invoices take 1 GB.

Supabase also has object versioning, which can undo an overwrite or a delete. It is in
[public alpha](https://supabase.com/docs/guides/storage/buckets/object-versioning), and
the server key can still delete a version for good. It is a convenience, not a lock.

## The everyday copy goes after six months

The owner chose six months over three. It applies only to the everyday copy, the one
the workspace sees. The archive copy is still made on the day of issue and is not
affected.

- This note counts the six months from the day the invoice is issued, which the owner
  has still to confirm.
- If the workspace is deleted sooner, the everyday copy goes with it.
- At six months it is removed only if the archive copy and the outside copy are both
  confirmed and their fingerprints match. If either is missing, it stays and the daily
  check reports it.
- After that the invoice is opened from the archive. Customers cannot do that
  themselves, so they need a way to ask for it.

Supabase has one storage price and no cheaper tier to move files to, so this saves
almost nothing. It keeps less customer data in everyday use.

A credit note can be declared until
[30 November after the financial year, or the annual return if that is earlier](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter7/section34_v1.00.html).
That is usually more than six months after the invoice, so an archived invoice has to
stay findable and linkable.

Six months is not a legal period. The time an invoice has to be kept does not run from
the day it is archived or the day the workspace is deleted.

## How long the archive copy is kept

**The owner's decision: 72 months from the due date of the annual return for the
invoice's year, and longer where proceedings or a hold require it.** An accountant has
to confirm this before anything is erased.

[Section 36](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section36_v1.00.html)
asks a registered person to keep accounts and records until 72 months after the due
date of the annual return for that year. Someone in an appeal, revision, other
proceedings or an investigation keeps them for one year after it is finally settled,
if that is later.

| Financial year | Annual return usually due | 72 months end    | #1673 keeps its row until |
| -------------- | ------------------------- | ---------------- | ------------------------- |
| 2026-27        | 31 December 2027          | 31 December 2033 | 31 March 2034             |
| 2027-28        | 31 December 2028          | 31 December 2034 | 31 March 2035             |

- Due dates have been extended before. The record stores the real due date for its
  year, and the erase date follows it. With no due date recorded there is no erase date,
  and the invoice stays.
- Proceedings are covered by a hold, which stays until one year after they are finally
  settled. If the 72 months end later than that, they still apply.
- #1673 works its date out from the payment, so an extension of more than three months
  would outlast it. That year would need a hold.
- On the usual dates the archive copy could go three months before #1673's row, which
  this note does not change.
- Other rules may ask for longer, and then the longer period applies. #1673's
  `docs/deleted-workspace-payment-retention.md` compares them.
- **Nothing is erased until an accountant confirms the period.** The archive starts with
  a hold over everything, as #1673 does, and the end of the 72 months does not lift it.

**Invoices are not complete books.**
[Section 35](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section35_v1.00.html)
and [rule 56](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter7/rule56_v1.00.html)
also cover purchases, input tax credit, tax paid and advances. The app records none of
those, and this design does not change that.

## Legal holds

- One hold covers the payment row, the archive record, the PDF and the outside copy.
- A hold can name a workspace, a range of dates, or everything. It ends by setting an
  end date, never by deleting it.
- On S3, a legal hold has no end date and stays until someone with that permission
  removes it. A file locked in compliance mode cannot be deleted early by anyone, and
  its period can be lengthened but not shortened.
- So the outside copy should start on a legal hold, not a fixed period. A wrong period
  in compliance mode could not be undone.

## Backup and restore test

[Rule 57](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter7/rule57_v1.00.html)
asks for a proper electronic backup that can be restored in a reasonable time, and for
records to be produced on demand.

The outside copy is independent only if it is in a different account, with its own
sign-in, and the app can add files but not delete them.

A restore test passes when, using only the outside copy:

1. A sample of invoices from each financial year opens, and each fingerprint matches.
2. The list of numbers has no gap that is not explained.
3. The records can be loaded into an empty database and found by number, customer and
   date.
4. The time it took is written down.

## Privacy

- The archive holds the customer's name, address and GSTIN as printed. Nothing else
  from the workspace is added.
- `/privacy` says billing details "are deleted with the workspace". That has to change
  before the first invoice is archived, and so do the screens that describe a deletion.
- Opening an archived invoice is for the platform admins only, and each opening is
  logged.
- Once an accountant has confirmed the period, it has ended and no hold applies, the
  record, the PDF and every outside version are erased together.

## Still undecided

**For the owner**

- Whether the six months run from the day of issue, as this note assumes.
- How a customer asks for an invoice older than six months.
- Where the outside copy lives, and who can open it.
- How often a restore is tested, and who does it.

**For an accountant or lawyer**

- The open questions about registration and returns in #1673's note. No invoice can be
  issued properly until they are answered.
- Whether an invoice, a receipt voucher or both are due when a plan or credit pack is
  paid in advance.
- Whether 72 months from the annual-return due date is right for the archive copy.
- The annual-return due dates that apply, and how to count for a year with no annual
  return.
- Whether the income-tax rules ask for a longer period, or a daily backup in India.
- What signature the invoices and the kept electronic records need (rules 46 and 56).
- How to invoice customers outside India, and customers with no billing details.
- Whether any proceedings are open that already need a hold.
- The wording for `/privacy`.

## Order of work, if approved

1. Get the accountant's answers that decide the invoice itself.
2. Build the archive record, the archive bucket and its copy job.
3. Build the outside copy and its check, and pass the first restore test with made-up
   invoices.
4. Change `/privacy` and the deletion screens.
5. Issue ConvoReal's first invoice, with its own number series.
6. Remove everyday copies once they are six months old and both other copies are
   confirmed.
7. Erase archive copies only after an accountant confirms the period, the 72 months are
   over and no hold applies.

Steps 2 to 4 come before step 5. An invoice issued before the archive record exists
would be lost if its workspace were deleted.
