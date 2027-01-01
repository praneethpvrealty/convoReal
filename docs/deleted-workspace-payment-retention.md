# How long to keep payment records of deleted workspaces

**Status: research for a draft. The rules were checked on 30 December 2026, and
what ConvoReal stores on 1 January 2027. This is not legal or tax advice, and
nobody qualified has approved it.** It supports BIL-011 and the migration
`20270101100000_deleted_workspace_payments.sql`, which has not been applied.

When a workspace is deleted, ConvoReal keeps one row per payment it received
and per refund it recorded. This note compares the draft's erase date
with the Indian rules that may apply, and lists what is still undecided.

## The draft rule

- A row can be erased after 31 March, seven years after the end of the
  financial year (April to March, Indian time) of the payment. A payment made
  on 1 December 2026 is kept through 31 March 2034.
- A refund counts from the financial year of the refund.
- The date the workspace was deleted makes no difference.
- A hold keeps matching rows for longer.
- **Nothing is erased yet.** The migration adds a hold over every row, and it stays
  until someone ends it. See [ending the first hold](#ending-the-first-hold).

The owner said on 30 December 2026 that ConvoReal is sold by an **individual or
proprietor**. An earlier version kept rows for eight years, which came from the
company and LLP rules. Those do not apply to an individual, so the period is now
seven years: the longest ordinary period left in the table below.

It is a provisional working choice, not a duty shown to apply. Being a
proprietor does not by itself bring the seller under rule 46, and the GST rule
applies only to a registered person. The facts that decide both are
[not all known yet](#facts-not-known).

If a company or LLP takes the business over, the period has to be set again
before it makes its first sale.

## Where a kept payment comes from

Since 1 January 2027 every payment is saved in `billing_payments` with what
Razorpay or Stripe reported (BIL-012). Nothing fills in earlier payments.

- A payment in `billing_payments` is copied from there. That table does not say
  which plan, pack or item was bought, so the name comes from the older tables and
  stays empty when they do not say.
- A payment made before that, or missing from `billing_payments`, is copied from
  the older tables, as far as they recorded it.
- A payment found in both gives one row. They are matched on the payment, order or
  subscription ID. An old plan event that names no payment is matched on its
  subscription or amount, within two days.
- A refund is copied from `payment_refunds`, which holds both Razorpay's and
  Stripe's.
- Razorpay's invoice ID is not copied, because the payment ID leads to it at
  Razorpay.
- A payment being saved at the moment of deletion is kept, or is refused because
  the workspace is gone. It is never saved and then lost.

Tests on a throwaway Postgres with made-up rows cover each of these. No production
row was read.

## Rules compared

How each text was read matters: **read** means the official file was opened;
**excerpt** means a search engine's extract of the official page, because the
site refused automated downloads or its certificate could not be verified.

| Rule                                                                                                                                              | What it says                                                                                                                                                                                                                              | Applies to                                                                                                   | For a payment on 1 Dec 2026                                                                                                                                                                    | Read                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [Companies Act 2013, s.128(5)](https://www.incometaxindia.gov.in/w/section-128-81)                                                                | Books for not less than eight financial years immediately preceding a financial year, with the relevant vouchers. Under the proviso the Central Government may direct a longer period where an investigation is ordered under Chapter XIV | Companies only                                                                                               | Through 31 Mar 2035                                                                                                                                                                            | Excerpt                                                                  |
| [CGST Act 2017, s.36](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section36_v1.00.html) | 72 months from the due date of the annual return for the year. For records in an appeal, revision, proceeding or Chapter XIX investigation: one year after final disposal, if that is later                                               | Persons registered under GST                                                                                 | Through 31 Dec 2033, if the return stays due on 31 Dec 2027 ([rule 80](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter8/rule80_v1.00.html)) | Excerpt                                                                  |
| [Income-tax Rules 2026, r.46(9)–(10)](https://wm.incometaxindia.gov.in/web/guest/w/rule-46-5), G.S.R. 198(E) of 20 Mar 2026, in force 1 Apr 2026  | Seven tax years from the end of the relevant tax year for the books in sub-rules (1), (4) and (6). If an assessment is reopened, until it is completed                                                                                    | For a business, r.46(1), which depends on the conditions in s.62(1)(b) of the Income-tax Act 2025. See below | Through 31 Mar 2034, if it applies                                                                                                                                                             | r.46(9) and its link to s.62(1)(b): read by the owner. The rest: excerpt |
| [LLP Rules 2009, r.24(3)](https://www.mca.gov.in/Ministry/pdf/LLPRulesasnotified.pdf), G.S.R. 229(E) of 1 Apr 2009                                | Eight years from the date the books are made                                                                                                                                                                                              | LLPs only                                                                                                    | About 1 Dec 2034                                                                                                                                                                               | Excerpt                                                                  |

### When rule 46 applies to a proprietor

The owner checked the department's copy of the notified Rules (pages 37–38) and
the Act as amended by the Finance Act 2026 (pages 112–113) on 30 December 2026:

- Rule 46(9) covers only the books specified in rule 46(1), (4) and (6).
- Rule 46(1) depends on the conditions in section 62(1)(b). For an individual,
  [section 62](https://www.incometaxindia.gov.in/w/section-62-134) (excerpt) puts
  them at business income above ₹2.5 lakh, or turnover above ₹25 lakh. Which
  years count, and how a presumptive-tax scheme changes this, were not checked.
- The kept payment row is not one of those books and cannot stand in for them. If
  the rule applies, the seller's real books must be kept for the period whatever
  this table does.

Years before 1 April 2026 fall under the Income-tax Act 1961. Secondary sources
give six years from the end of the assessment year (old rule 6F), which
ends on the same day as the draft. The savings provision of the 2025 Act was not checked.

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

- **Income tax, if rule 46 applies.** It matches seven tax years for payments from 1 April 2026. For
  2025-26 it ends on 31 March 2033, the same day as six years from the end of the
  assessment year under the old rule.
- **Reopened assessments.** A notice can come up to six years and three months
  after the tax year in the larger cases ([Income-tax Act 2025, s.282](https://wm.incometaxindia.gov.in/web/guest/w/section-282-75),
  excerpt), which is inside the seven years. The case itself can run past them, so
  it needs a hold.
- **GST.** Not guaranteed. See the next section.
- **Company or LLP.** The draft would be a year too short for a company, and
  could be up to a year too short for an LLP.

### GST: when seven years is too short

Section 36 counts 72 months from the **due date of the annual return**, which can
be extended. Seven years from the year end covers that only while the due date is
no later than 31 March, one year after the year ends: three months of slack after
the normal 31 December. Past extensions, from a
[GST Council flyer](https://www.gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/gst-annual-return.pdf)
(excerpt), show it can fail:

| Year                          | Return finally due | Section 36 until | Seven years from year end | Enough?                       |
| ----------------------------- | ------------------ | ---------------- | ------------------------- | ----------------------------- |
| 2017-18                       | 5 to 7 Feb 2020    | Feb 2026         | 31 Mar 2025               | **No, about 10 months short** |
| 2018-19                       | 31 Dec 2020        | 31 Dec 2026      | 31 Mar 2026               | **No, 9 months short**        |
| 2019-20                       | 31 Mar 2021        | 31 Mar 2027      | 31 Mar 2027               | Just                          |
| 2020-21                       | 28 Feb 2022        | 28 Feb 2028      | 31 Mar 2028               | Yes                           |
| No extension, such as 2026-27 | 31 Dec 2027        | 31 Dec 2033      | 31 Mar 2034               | Yes                           |

These years are examples; the registration dates from 2023. The due dates for
2022-23 onwards still have to be checked.

- **Small sellers.** Up to ₹2 crore turnover, Notification 15/2025-Central Tax
  (excerpt) exempts the annual return from 2024-25, with similar relief earlier.
  The texts found do not say what date s.36 then counts from. Turnover here means
  everything under the PAN, not ConvoReal alone.
- **Proceedings.** For records that are the subject of an appeal, revision, other
  proceeding or Chapter XIX investigation, one year after final disposal if that
  is later. Only a hold can cover this.
- **Refunds.** A refund row counts from the year of the refund, and its payment
  from the year of the payment, so the payment may go first. Whether a credit note
  keeps the original sale's records alive for longer was not settled.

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

### Ending the first hold

The migration's own hold covers every row and has no end. Nothing is lost by
waiting: even a payment made in 2025-26 would not reach its date before 31 March 2033. It is not meant to last for ever, because the privacy rules above will not
support keeping rows without a reason once they apply. Before ending it:

1. Settle the [facts not known](#facts-not-known), with a qualified adviser.
2. List the real annual-return due date for every year that has rows. For a year
   due later than 31 March after its normal date, add a hold with `paid_from` and
   `paid_to` set to that year, and `keep_until` set to 72 months after the due
   date.
3. Add a hold for each open proceeding.
4. Decide on each kind of record: subscriptions, credit packs, marketplace items
   and refunds. A hold cannot pick out a kind, so if they need different periods
   the date rule itself has to change first.
5. Then set `keep_until` on the first hold to a past date, and change the privacy
   page. Running the migration again does not bring the hold back.

### A hold added while records are being erased

The first version could lose a row. The erase read the holds once, at its start,
so a hold being saved at that moment was missed: the row was erased and the hold
then protected nothing. The erase now locks the holds table before reading it.
Tested on 30 December 2026 with two sessions at once, made-up rows and a
throwaway Postgres 16. The first case is now an automated test:

| What happens together                                       | Before     | Now                                                        |
| ----------------------------------------------------------- | ---------- | ---------------------------------------------------------- |
| A hold is being saved when the erase starts                 | Row lost   | Erase waits, row kept                                      |
| An ended hold is being extended when the erase starts       | Row lost   | Erase waits, row kept                                      |
| The hold is abandoned instead                               | Row erased | Erase waits, then erases                                   |
| The erase starts first                                      | Row erased | Hold waits; the row is still erased                        |
| The hold stays unsaved for over five seconds                | Row lost   | Erase fails, nothing erased, next run is the following day |
| The erase runs on an old view of the data (repeatable read) | Allowed    | Refused, nothing erased                                    |

So a hold saved, or already being saved, before the erase takes its lock protects
its rows. One made later cannot bring them back. After adding a hold, check that
the rows it is meant to cover are still there, and add holds as soon as a notice
arrives, not near the 31 March date. A failed erase only shows in the cron's log.

Nothing else places a hold automatically, and there is no screen for it. Someone has
to add the row when a notice arrives. A hold covers only this table. It does
not stop a live workspace being deleted or preserve anything else in it.

## Are the kept fields enough to prove a sale?

**No.** They show that a payment happened and where to look it up. They are a
cross-reference, not an invoice or a set of books. [CGST rule 46](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html)
(excerpt) lists what a registered seller's tax invoice needs:

| Needed on a tax invoice                       | In the kept row                                 |
| --------------------------------------------- | ----------------------------------------------- |
| Seller's name, address, GSTIN                 | No                                              |
| Serial number and date                        | Payment date only                               |
| Customer's name, address, GSTIN if registered | No, on purpose                                  |
| HSN/SAC code and description                  | Plan, pack or item name only                    |
| Taxable value, tax rate and tax amount        | Total only, and missing for some older payments |
| Place of supply                               | No                                              |

Adding customer details here would put back the personal data the deletion
removes, and still would not make it an invoice. Nothing in the code shows that
ConvoReal issues its own invoice for a sale: `/api/billing/invoices` only lists
Razorpay's.

The owner has since decided that ConvoReal's own invoices should be part of the
workspace, not kept outside it. They do not exist yet and this draft does not add
them. When they are built, an issued invoice will need its own kept copy, with the
customer's details as printed on it, or deleting the workspace would delete it.
That copy should use the same holds and its own line on the privacy page.

### Required books that ConvoReal does not hold

A registered person keeps the accounts in [section 35(1)](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter8/section35_v1.00.html)
and [rule 56](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter7/rule56_v1.00.html)
(both excerpts). Compared with what this repository stores about ConvoReal's own
sales:

| Required                                                                           | In ConvoReal                                                                                                           | Gap                                                                                 |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Tax invoices, with a register of them                                              | None issued by the app. `/api/billing/invoices` lists Razorpay's, for subscriptions only                               | Find or issue them outside the app. Whether Razorpay's meet rule 46 was not checked |
| Outward supplies                                                                   | Payments received. From 1 January 2027 with the amount and currency the gateway reported; some earlier ones without    | Partial                                                                             |
| Customer names and addresses                                                       | The workspace's name and its owner's contact details, gone when it is deleted. No billing name or address is asked for | Missing; see below                                                                  |
| Customer's GSTIN, for business buyers                                              | Never asked for on a ConvoReal purchase                                                                                | Missing                                                                             |
| Output tax payable and paid                                                        | Nothing stored                                                                                                         | Missing                                                                             |
| Credit notes and refund vouchers                                                   | Refund amounts and references only, for Razorpay and Stripe                                                            | Missing                                                                             |
| Advances received and adjusted (annual plans, credit packs)                        | Not tracked as advances                                                                                                | Needs an adviser's view                                                             |
| Purchases, reverse charge and input tax credit (such as hosting, AI and Meta fees) | Not in the app                                                                                                         | Must be in the seller's books                                                       |

**Deleting a workspace removes the link to the customer.** The kept row and the
notes sent to Razorpay with a subscription carry the workspace ID, not the
customer's name, address or GSTIN. A workspace can enter its firm's name, address
and GSTIN for the invoices it issues itself, but that is not tied to what it
bought from ConvoReal and is deleted too. If no proper invoice exists elsewhere,
the customer behind a sale may be impossible to show afterwards. That is already
so on the live site, with or without this draft. The remedy is an invoice for
every sale, which survives the deletion as described above, not more personal data
here.

### The existing GST registration

The owner said on 30 December 2026 that ConvoReal has the same proprietor, PAN
and State as an active GST registration dating from 2023. That was not checked
against the GST portal or a certificate. It matters because
[section 25](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter6/section25_v1.00.html)
(excerpt) gives a person one registration per State by default, with separate ones
for other places of business only if they apply. So:

- Section 36 very probably applies to ConvoReal's sales from the registration
  date. This draft treats it as if it does.
- ConvoReal's sales would normally belong in that registration's invoices and
  returns. Whether they are there is **not known**, and is the first thing to
  check with an adviser.
- The site says "+ 18% GST", but no tax is calculated or stored for any sale.
  Top-ups and marketplace items are charged at the listed price, and what a
  subscription charges is set in Razorpay, outside this repository.

### Missing amounts, names and dates

`amount_minor` is empty for Stripe top-ups, marketplace purchases and some plan
payments made before 1 January 2027, because the app did not store them then. They
stay empty; today's price list may not be what was charged. Since that date it is
empty only if the gateway reported no amount.

- **Currency of older plan payments.** It was never stored. Where the amount was,
  the row says INR, because plans are priced in rupees.
- **Date.** It is the gateway's payment date. Where there is none, and for every
  payment copied from the older tables, it is when the app recorded the payment,
  which is normally the same day but can fall on the other side of 31 March.
- **Stripe checkouts that never completed.** The app adds credits when a checkout
  finishes, even if the money is still on its way. If it never arrives, the older
  tables still show a purchase, and it is kept as a payment with no amount.
  praneethpvrealty/convoReal#1774, also a draft, would add the credits only once
  the money is there.
- **Refunds before the app recorded them.** Razorpay refunds are recorded since
  late December 2026 and Stripe's since 1 January 2027. Earlier ones, and any the
  webhook did not receive, are missing here.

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
- **Late refunds.** A refund Razorpay or Stripe reports after the deletion stays in
  `payment_refunds` without a workspace or erasure date. It should follow the
  same rule as the rows here.
- **Late payments.** A payment first reported after the deletion is not saved at
  all. The webhook logs its ID, so that it can be refunded by hand.
- **Stored files.** New deletions queue the files for deletion (ACC-024). Files
  left by earlier deletions are not queued by any code found here. They are not
  sales records, so nothing above supports keeping them. Removing them needs its
  own reviewed list first.
- **Deleting at once.** From May 2027, rule 8(3)'s one-year minimum may conflict
  with deleting a workspace immediately. Its scope is disputed in commentary.

## Facts not known

The owner has answered the first two lines. Nothing in the repository settles the
rest.

| Fact                                                                                        | Known?                                                                                              | What it decides                                                                      |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Who sells ConvoReal                                                                         | Individual or proprietor, said by the owner                                                         | Company and LLP rules do not apply                                                   |
| GST registration                                                                            | Said by the owner: same proprietor, PAN and State as an active registration from 2023. Not verified | s.36 is treated as applying                                                          |
| Whether ConvoReal is covered in that registration's returns, and from when                  | Unknown                                                                                             | Whether past sales were reported                                                     |
| Whether 18% is really charged, and invoices issued for every sale                           | Unknown                                                                                             | Whether past sales need correcting with an adviser                                   |
| The annual-return due date for each year, or whether the return is exempt                   | Unknown                                                                                             | When the 72 months end                                                               |
| Business income and turnover for each year                                                  | Unknown                                                                                             | Whether s.62(1)(b), and so rule 46, applies; whether the GST annual return is exempt |
| Where the sales invoices and books are, and whether they cover Stripe and marketplace sales | Unknown                                                                                             | Whether anything other than these rows records the sales                             |
| Any open audit, appeal, reassessment, notice or claim                                       | Unknown                                                                                             | Whether a hold is needed before the first erasure                                    |

One choice is also open: how long to keep the administrator log, and whether it
needs emails.

The period stays provisional, and the privacy page says so, until these are
answered and someone qualified has confirmed it.
