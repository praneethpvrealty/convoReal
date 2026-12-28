import type { Metadata } from 'next';
import Link from 'next/link';
import { Shield, ArrowLeft, Trash2 } from 'lucide-react';
import { PublicEmailLink } from '@/components/landing/public-email-link';
import { BRANDING } from '@/config/branding';

export const metadata: Metadata = {
  title: `Privacy Policy — ${BRANDING.name}`,
  description: `Privacy policy and user data deletion instructions for ${BRANDING.name}.`,
};

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-950 px-4 py-12 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-3xl">
        {/* Header */}
        <div className="mb-8 flex items-center justify-between border-b border-slate-800 pb-6">
          <div className="flex items-center gap-3">
            <Shield className="text-primary size-8" />
            <h1 className="text-2xl font-black tracking-tight text-white">
              {BRANDING.name}
            </h1>
          </div>
          <Link
            href="/"
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-400 transition-all hover:text-white"
          >
            <ArrowLeft className="size-3.5" />
            Back to Showcase
          </Link>
        </div>

        {/* Card Block */}
        <div className="space-y-6 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-xl backdrop-blur-xl sm:p-8">
          <div className="space-y-2 border-b border-slate-800/50 pb-4">
            <h2 className="text-xl font-bold text-white">Privacy Policy</h2>
            <p className="text-xs text-slate-400">
              Last updated: December 28, 2026
            </p>
          </div>

          <div className="space-y-6 text-sm leading-relaxed text-slate-300">
            <section className="space-y-2">
              <h3 className="text-base font-bold text-white">
                1. Introduction
              </h3>
              <p>
                Welcome to {BRANDING.name} (accessible at {BRANDING.websiteUrl}
                ). We are committed to protecting your personal information and
                your right to privacy. If you have any questions or concerns
                about our policy or our practices with regards to your personal
                information, please contact us.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-bold text-white">
                2. Information We Collect
              </h3>
              <p>
                We collect personal information that you voluntarily provide to
                us when you express interest in obtaining information about us
                or our products, when you participate in activities on the
                website (such as submitting property inquiries, request forms,
                or contacting agents via WhatsApp) or otherwise when you contact
                us.
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>Name and contact details (email address, phone number).</li>
                <li>
                  Real estate preferences (budget, locations of interest,
                  property types).
                </li>
                <li>
                  WhatsApp communications metadata (when interacting with our
                  messaging bots).
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-bold text-white">
                3. How We Use Your Information
              </h3>
              <p>
                We use personal information collected via our website for a
                variety of business purposes, including:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>Facilitating account creation and logon processes.</li>
                <li>
                  Delivering matching property listings and updates via
                  WhatsApp.
                </li>
                <li>Responding to user inquiries and offering support.</li>
                <li>
                  Enhancing the user experience on our showcase application.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-bold text-white">
                4. Share of Information
              </h3>
              <p>
                We do not sell, rent, or trade your personal information with
                third parties. We only share information with your consent, to
                comply with laws, to provide you with services (such as
                forwarding your inquiries to matched agents), to protect your
                rights, or to fulfill business obligations.
              </p>
              <p>
                Our sign-up page may use the Meta Pixel to measure how our
                advertising performs. It tells Meta that the page was opened and
                when a sign-up is completed, using Meta&apos;s cookies. We do
                not pass your name, email address, phone number or password to
                it.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-bold text-white">
                5. Anonymized Market Data &amp; Your Choices
              </h3>
              <p>
                Business accounts (real-estate agencies) may{' '}
                <strong className="text-slate-200">optionally opt in</strong> to
                contribute anonymized market statistics — such as median asking
                prices, listing counts, and time-on-market per locality and
                month — to aggregated market benchmarks. This is governed by the
                following commitments, consistent with the Digital Personal Data
                Protection Act, 2023:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  <strong className="text-slate-300">Opt-in only:</strong> data
                  sharing is off by default and enabled solely by the account
                  owner from Settings → Other.
                </li>
                <li>
                  <strong className="text-slate-300">
                    Purpose limitation:
                  </strong>{' '}
                  contributed data is used only to compute aggregated market
                  statistics, never for advertising profiles or lead resale.
                </li>
                <li>
                  <strong className="text-slate-300">
                    Anonymization &amp; aggregation:
                  </strong>{' '}
                  only statistical rollups are produced; a statistic is
                  published only when it is backed by at least five distinct
                  businesses, so no individual account or listing is
                  identifiable.
                </li>
                <li>
                  <strong className="text-slate-300">No personal data:</strong>{' '}
                  names, phone numbers, conversations, contacts, and individual
                  listings are never part of shared data. Personal information
                  is never sold in identifiable form.
                </li>
                <li>
                  <strong className="text-slate-300">Withdrawal:</strong>{' '}
                  consent can be withdrawn at any time from the same setting;
                  the account&apos;s data is excluded from the very next
                  aggregation run.
                </li>
              </ul>
            </section>

            <section id="mobile-app" className="space-y-2">
              <h3 className="text-base font-bold text-white">
                6. The {BRANDING.name} Mobile App
              </h3>
              <p>
                The Android and iOS apps are for real-estate teams and the
                owners and buyers they work with. Each device permission is
                asked for only when you use the feature that needs it, and you
                can refuse or revoke it in your phone&apos;s settings:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  <strong className="text-slate-300">Contacts:</strong> only the
                  contacts you pick are uploaded to your workspace as leads,
                  with their name, number and photo. Only your team sees the
                  photo, and it is deleted with the contact. Your address book
                  is never read in the background or uploaded whole.
                </li>
                <li>
                  <strong className="text-slate-300">Location:</strong> used
                  while the app is open to show listings near you. It is not
                  tracked in the background.
                </li>
                <li>
                  <strong className="text-slate-300">Microphone:</strong> used
                  only while you hold the record button, to send a voice note or
                  schedule an appointment by voice.
                </li>
                <li>
                  <strong className="text-slate-300">Camera and photos:</strong>{' '}
                  only the photos you take or choose are uploaded, to your
                  property listings, contacts and conversations.
                </li>
                <li>
                  <strong className="text-slate-300">Notifications:</strong> a
                  device token is stored so we can alert you to new messages,
                  appointments and matches.
                </li>
                <li>
                  <strong className="text-slate-300">Diagnostics:</strong> crash
                  reports and performance data are sent to our error-monitoring
                  provider to fix bugs. They are not used for advertising.
                </li>
              </ul>
              <p>
                All data is encrypted in transit. The app shows no ads and
                shares no data with advertising networks.
              </p>
            </section>

            {/* Crucial Data Deletion Section for Meta App Review */}
            <section
              id="data-deletion"
              className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
            >
              <div className="text-primary flex items-center gap-2">
                <Trash2 className="size-5" />
                <h3 className="text-base font-black text-white">
                  Data Deletion Instructions
                </h3>
              </div>
              <p className="text-slate-300">
                According to Meta&apos;s developer policies, we provide a clean
                path for users to request the deletion of their personal data
                stored within our application.
              </p>
              <p className="text-slate-300">
                <strong className="text-slate-200">In the app:</strong> open
                More (or Settings in the owner portal) and tap Delete my
                account. Your login is deleted at once, unless you delete from
                the owner portal and also use that login for a workspace or as a
                buyer. What else is deleted depends on your account:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  if you own a workspace, the records of its contacts,
                  properties, conversations and deals are deleted with you. Your
                  teammates keep their logins and each start again in an empty
                  workspace;
                </li>
                <li>
                  if you are a member of someone else&apos;s workspace, the
                  workspace and its data stay with that organisation;
                </li>
                <li>
                  in either case, if you also use the owner or buyer portal with
                  that login, your portal account is deleted too;
                </li>
                <li>
                  in the owner portal, your links to agencies are deleted. The
                  contact and property records each agency holds stay with that
                  agency.
                </li>
              </ul>
              <p id="files-that-stay" className="text-slate-300">
                <strong className="text-slate-200">Files that stay:</strong>{' '}
                deleting a login or a workspace does not delete every file.
                Deleting a workspace removes the photos of its contacts. These
                files stay in our storage, with no set erasure date:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  listing and project photos, videos, flyers, floor plans and
                  documents;
                </li>
                <li>
                  files uploaded to send in chats, message templates and
                  automated flows, plus greeting cards, announcements and voice
                  reminders;
                </li>
                <li>profile pictures, and workspace logos and branding;</li>
                <li>
                  call recordings, deal documents, invoices and signature
                  images.
                </li>
              </ul>
              <p className="text-slate-300">
                Anyone who has the link to a file in the first three groups can
                still open it after the deletion, except listing photos that
                were marked private. Those photos and the files in the last
                group have no public link.
              </p>
              <p id="invitations" className="text-slate-300">
                <strong className="text-slate-200">Invitations:</strong> when a
                workspace is deleted, we keep the {BRANDING.name} beta
                invitations it sent and the one it was created from. An
                invitation can hold the invited person&apos;s name or a label,
                phone number and email address, with its code, status and dates.
                It is no longer linked to the deleted workspace, and it has no
                set erasure date.
              </p>
              <p id="payment-records" className="text-slate-300">
                <strong className="text-slate-200">Payment records:</strong> if
                a workspace paid {BRANDING.name}, we keep a short record of each
                payment after the workspace is deleted, whoever deleted it, for
                our tax and accounting records and to handle refunds and payment
                disputes. It holds:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  the date of the payment and, where we stored them, its amount
                  and currency;
                </li>
                <li>
                  what was bought: the plan, credit pack or marketplace item;
                </li>
                <li>
                  the payment provider, with its payment and order or
                  subscription reference numbers;
                </li>
                <li>
                  the workspace&apos;s internal ID and the date it was deleted.
                </li>
              </ul>
              <p className="text-slate-300">
                The payment record itself does not hold your name, business
                name, email address, phone number or card details, or anything
                from your contacts, properties, conversations or deals. It is
                not anonymous, though. The reference numbers can be matched to
                the records Razorpay and Stripe keep under their own privacy
                policies, and the internal ID can be matched to any entry for
                the same workspace in the administrator log below.
              </p>
              <p id="payment-record-period" className="text-slate-300">
                We currently plan to erase each payment record eight years after
                the end of the financial year (April to March) in which the
                payment was made. This period is provisional. It is our own
                working figure, not a confirmed legal requirement, and it may
                change once we have taken professional advice. We will update
                this page if it does.
              </p>
              <p id="subscriptions-being-cancelled" className="text-slate-300">
                <strong className="text-slate-200">
                  Subscriptions being cancelled:
                </strong>{' '}
                if a workspace ever started a {BRANDING.name} subscription
                through Razorpay, even one that was never paid for, we make sure
                it is cancelled once the workspace is deleted, whoever deleted
                it, so that it cannot charge you again. Until Razorpay confirms
                that it has ended, we keep the Razorpay subscription ID, the
                workspace&apos;s internal ID, the date the plan was due to end
                if you had already cancelled it, and when and how often we
                tried, with any error. This entry holds no name or contact
                details, but the subscription ID can be matched to
                Razorpay&apos;s own records. We erase it as soon as Razorpay
                confirms, and check at least once a day until then. If the
                subscription was paid for, its ID can also stay in the payment
                records above.
              </p>
              <p id="administrator-log" className="text-slate-300">
                <strong className="text-slate-200">Administrator log:</strong>{' '}
                this is separate from the payment records and does not depend on
                whether the workspace paid us. When our team archives,
                reactivates or deletes a workspace, for example after an email
                request, we log the action, its date, the administrator who took
                it, and the workspace&apos;s name and internal ID. When our team
                deletes a workspace, the log also holds the user ID, role and
                email address of every member. When you delete your workspace
                yourself in the app, we add one entry: that you deleted it, its
                name and internal ID, your user ID, how many members it had, and
                the date. That entry holds no email address, so a workspace
                named after one is logged without its name. Any earlier entries
                stay too. The log is kept after the workspace is deleted and has
                no set erasure date; the provisional period above does not apply
                to it.
              </p>
              <p className="text-slate-300">
                <strong className="text-slate-200">Without the app:</strong> if
                you want to delete your account, your activities, or request
                data erasure for your contact details, phone numbers, or
                metadata, you can do so at any time by following these steps:
              </p>
              <ol className="list-inside list-decimal space-y-1.5 pl-2 text-slate-400">
                <li>
                  Send an email request to{' '}
                  <PublicEmailLink
                    email={BRANDING.supportEmail}
                    subject="Delete my account"
                    className="text-primary underline"
                  />
                  .
                </li>
                <li>
                  Clearly specify your registered phone number and/or name.
                </li>
                <li>
                  Our team will process the deletion within 48 hours and send
                  you a confirmation email.
                </li>
              </ol>
              <p className="text-slate-300">
                If our team deletes a whole workspace, its members&apos; logins
                are deleted too, except a login that is also used for the owner
                or buyer portal or for another workspace. The files,
                invitations, payment records, subscriptions being cancelled and
                administrator log entries described above are kept in that case
                as well.
              </p>
            </section>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-8 text-center text-xs text-slate-500">
          &copy; {new Date().getFullYear()} {BRANDING.name}. All rights
          reserved.
        </div>
      </div>
    </div>
  );
}
