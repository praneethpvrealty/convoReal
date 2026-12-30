# How long to keep payment records of deleted workspaces

**Status: research for a draft, checked on 30 December 2026. This is not legal
or tax advice, and nobody qualified has approved it.** It supports BIL-011 and
the migration `20261230093000_deleted_workspace_payments.sql`, which has not
been applied.

When a workspace is deleted, ConvoReal keeps one row per payment it received
and per Razorpay refund it recorded. This note compares the draft's erase date
with the Indian rules that may apply, and lists what is still undecided.

## The draft rule

- A row can be erased after 31 March, eight years after the end of the
  financial year (April to March, Indian time) of the payment. A payment made
  on 1 December 2026 is kept through 31 March 2035.
- A refund counts from the financial year of the refund.
- The date the workspace was deleted makes no difference.
- A hold keeps matching rows for longer.

It is not "eight years from deletion", and no single law sets it for every
business. It is the longest of the ordinary periods below, chosen because the
legal form of the business that sells ConvoReal is not recorded in this
repository.

## Rules compared

How each text was read matters: **read** means the official file was opened;
**excerpt** means a search engine's extract of the official page, because the
site refused automated downloads or its certificate could not be verified.

| Rule                                                                                                                                              | What it says                                                                                                                                                                                                                              | Applies to                                                                                                                                                                                                                     | For a payment on 1 Dec 2026                                                                                                                                                                    | Read    |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| [Companies Act 2013, s.128(5)](https://www.incometaxindia.gov.in/w/section-128-81)                                                                | Books for not less than eight financial years immediately preceding a financial year, with the relevant vouchers. Under the proviso the Central Government may direct a longer period where an investigation is ordered under Chapter XIV | Companies only                                                                                                                                                                                                                 | Through 31 Mar 2035                                                                                                                                                                            | Excerpt |
| [CGST Act 2017, s.36](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section36_v1.00.html) | 72 months from the due date of the annual return for the year. For records in an appeal, revision, proceeding or Chapter XIX investigation: one year after final disposal, if that is later                                               | Persons registered under GST                                                                                                                                                                                                   | Through 31 Dec 2033, if the return stays due on 31 Dec 2027 ([rule 80](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter8/rule80_v1.00.html)) | Excerpt |
| [Income-tax Rules 2026, r.46(9)–(10)](https://wm.incometaxindia.gov.in/web/guest/w/rule-46-5), G.S.R. 198(E) of 20 Mar 2026, in force 1 Apr 2026  | Seven tax years from the end of the relevant tax year for the books the rule specifies. If an assessment is reopened, until it is completed                                                                                               | The books in sub-rules (1), (4) and (6). The [department's FAQ](https://www.incometaxindia.gov.in/documents/d/guest/general-faqs) says no specific books are prescribed for a business, so it may not cover ConvoReal directly | Through 31 Mar 2034                                                                                                                                                                            | Excerpt |
| [LLP Rules 2009, r.24(3)](https://www.mca.gov.in/Ministry/pdf/LLPRulesasnotified.pdf), G.S.R. 229(E) of 1 Apr 2009                                | Eight years from the date the books are made                                                                                                                                                                                              | LLPs only                                                                                                                                                                                                                      | About 1 Dec 2034                                                                                                                                                                               | Excerpt |

Years before 1 April 2026 fall under the Income-tax Act 1961. Secondary sources
give six years from the end of the assessment year (old rule 6F), which is
shorter than the draft. The savings provision of the 2025 Act was not checked.

### Privacy rules, which pull the other way

These were **read** in the official Gazette files.

- [DPDP Act 2023](https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf),
  s.8(7) and s.12(3): personal data must be erased when its purpose is over or
  on request, unless keeping it is necessary for compliance with a law in force
  (s.12(3) also allows the specified purpose). A period longer than the law
  that applies needs its own reason.
- [DPDP Rules 2025](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf),
  G.S.R. 846(E) of 13 Nov 2025, r.8(3): personal data, traffic data and logs of
  processing are kept for **at least one year** from the processing, for the
  Seventh Schedule purposes, then erased unless another law requires longer.
  The rule's own example keeps order and payment details for a year "even if X
  deletes her account".
- Neither is in force yet. [G.S.R. 843(E)](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf)
  starts ss.7–10 and 11–17 eighteen months after publication, and rule 1(4)
  does the same for rule 8. That is about 13 May 2027: the notification is dated
  13 November 2025, but the file was signed on 14 November. Secondary trackers
  report a proposal to shorten the period and no notified change.

## Does the date calculation match?

- **Company.** Yes. In 2034–35 the eight preceding years are 2026–27 to 2033–34,
  so 2026–27 is needed until 31 March 2035.
- **GST.** The draft is about 15 months longer in the ordinary case. An
  extension of the return's due date eats into that margin; beyond it, a hold is
  needed.
- **LLP and income tax.** The draft is longer.
- **First year of a new company.** s.2(41) lets a company incorporated on or
  after 1 January close its first year on 31 March of the _following_ year. A
  payment between January and March of that year would be dated one year too
  early. Only relevant if this applies to the seller.
- **A different year-end** allowed by the Tribunal is not supported.

## Holds

The draft used to erase by date alone, which none of the longer periods above
allow for. It now has `deleted_workspace_payment_holds`:

- A hold can cover one workspace, a range of payment dates, or everything. A
  field left blank matches everything, so a mistake keeps too much.
- It covers rows copied after the hold was made.
- With no `keep_until` it has no end. For GST, set `keep_until` to one year after
  final disposal. The normal date still applies if it is later.
- Only `erase_expired_deleted_workspace_payments()` can erase a payment row. The
  service role cannot, and it cannot delete or reword a hold.

Nothing places a hold automatically, and there is no screen for it. Someone has
to add the row when a notice arrives. A hold covers only this table. It does
not stop a live workspace being deleted or preserve anything else in it.

## Are the kept fields enough to prove a sale?

**No.** They show that a payment happened and where to look it up. They are a
cross-reference, not an invoice or a set of books. [CGST rule 46](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html)
(excerpt) lists what a registered seller's tax invoice needs:

| Needed on a tax invoice                       | In the kept row                   |
| --------------------------------------------- | --------------------------------- |
| Seller's name, address, GSTIN                 | No                                |
| Serial number and date                        | Payment date only                 |
| Customer's name, address, GSTIN if registered | No, on purpose                    |
| HSN/SAC code and description                  | Plan, pack or item name only      |
| Taxable value, tax rate and tax amount        | Total only, and sometimes missing |
| Place of supply                               | No                                |

Adding customer details here would put back the personal data the deletion
removes, and still would not make it an invoice. The safer place is the seller's
own accounts, kept outside a customer's workspace. Nothing in the code shows
that ConvoReal issues its own invoice for a sale: `/api/billing/invoices` only
lists Razorpay's.

### The site says GST is added

The pricing page and billing screen say "+ 18% GST". That suggests a
GST-registered seller, in which case s.36 and the invoice rules above apply. But
no tax amount is calculated or stored for any sale: top-ups and marketplace items
are charged at the listed price, and what a subscription charges is set in
Razorpay, outside this repository. Whether GST is really charged, on what and
under which GSTIN has to be answered from Razorpay and the seller's accounts.

### Missing amounts

`amount_minor` is empty for Stripe top-ups, marketplace purchases and some
subscription events, because the app never stored them. The draft leaves them
empty; today's price list may not be what was charged. Refunds made in Stripe
are not recorded at all. To fix this for future sales the payment webhooks must
save the amount and currency. That changes live billing code and belongs in its
own PR.

### Relying on Razorpay and Stripe

Each row depends on the provider still having the matching payment. How long
they keep it, and whether access survives closing the account, was not checked.
The seller's duty to keep books is its own, so it should regularly export
payments, refunds, fees and invoices.

## Related records

- **A brokerage's own records.** Its invoices, client payments and deal
  documents are deleted with the workspace. If the brokerage must keep them, that
  duty is the brokerage's, and may arise under the same Acts or under real estate
  rules (RERA s.10 requires agents to keep books; the period under state rules
  was not verified). ConvoReal does not keep a copy. The delete prompt and
  privacy page now tell owners to save them first. There is no one-step export.
- **Administrator log** (`account_lifecycle_log`). It has no erasure date. It can
  hold the workspace's name, and every member's email when a platform admin
  deletes. No accounting rule above asks for that. Once rule 8 applies, an open
  period will be hard to justify. A period and a trimmed version should be
  decided before May 2027.
- **Late refunds.** A refund Razorpay reports after the deletion stays in
  `payment_refunds` without a workspace or erasure date. It should follow the
  same rule as the rows here.
- **Stored files.** New deletions queue the files for deletion (ACC-024). Files
  left by earlier deletions are not queued by any code found here. They are not
  sales records, so nothing above supports keeping them. Removing them needs its
  own reviewed list first.
- **Deleting at once.** From May 2027, rule 8(3)'s one-year minimum may conflict
  with deleting a workspace immediately. Its scope is disputed in commentary.

## Decisions needed

1. What sells ConvoReal: a company, an LLP or an individual? If it is not a
   company or LLP, the eight-year basis falls away and a shorter period may fit.
2. Is the seller registered for GST, and since when? Is the advertised 18%
   actually charged and invoiced? Registration generally
   starts above ₹20 lakh turnover (CGST Act s.22, excerpt).
3. Where are the sales invoices and books kept, for how long, and do they cover
   Stripe and marketplace sales?
4. If a company, when was it incorporated, and is its year-end 31 March?
5. Is any audit, appeal, notice or claim open now? It needs a hold before the
   first erasure.
6. How long should the administrator log be kept, and does it need emails?

Until 1 to 3 are answered, the period stays provisional and the privacy page
says so.
