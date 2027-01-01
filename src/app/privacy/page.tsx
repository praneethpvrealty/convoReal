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
              Last updated: December 30, 2026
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
                <li>
                  If you create invoices, we store the details you enter for
                  each customer, which can include their name, address, email
                  address, phone number, GSTIN and PAN.
                </li>
                <li>
                  If you upload your agency&apos;s GST registration certificate,
                  we store the file with your invoice settings, along with the
                  firm name, address, GSTIN and PAN read from it.
                </li>
                <li>
                  If you own a workspace, we store the billing details you enter
                  for paying us: a billing name, address, State or country, and
                  a GSTIN if you give one. Each GST invoice we issue you keeps a
                  copy of them. All of this is deleted with the workspace.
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
                  <strong className="text-slate-300">Location:</strong> read
                  once each time you tap Near me, to show listings around you,
                  and not tracked in the background. Current Android versions
                  ask only for your approximate location.
                </li>
                <li>
                  <strong className="text-slate-300">Microphone:</strong> used
                  to send a voice note, schedule an appointment by voice or
                  speak to the Helper. It records after you start a recording.
                  The live Helper also starts listening when you open it, and
                  stops when you finish speaking or say nothing for a few
                  seconds.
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

            <section id="search-and-ai" className="space-y-2">
              <h3 className="text-base font-bold text-white">
                7. Search, the Helper and AI Features
              </h3>
              <p>
                This applies to our website and the mobile app. Google handles
                some of it for us:
              </p>
              <ul className="list-inside list-disc space-y-1 pl-2 text-slate-400">
                <li>
                  <strong className="text-slate-300">
                    Searches in your workspace:
                  </strong>{' '}
                  what you type to search your contacts and properties is used
                  to find the results. We do not keep a history of these
                  searches.
                </li>
                <li>
                  <strong className="text-slate-300">
                    Visits to an agency&apos;s public listing pages:
                  </strong>{' '}
                  we save what visitors search for and which listings they open,
                  shortlist or ask about, and show it to that agency. If you
                  open a link the agency sent to you personally, this is linked
                  to your contact record there, including earlier visits from
                  the same device.
                </li>
                <li>
                  <strong className="text-slate-300">Places and maps:</strong>{' '}
                  when you search for a place or address, Google receives the
                  text you type and the place you pick. Maps are drawn by Google
                  Maps, so Google also receives the area you view, including the
                  area around you if you open the map from Near me.
                </li>
                <li>
                  <strong className="text-slate-300">Near me:</strong> your
                  position is sent to our servers to find listings around it. We
                  do not save it in our database, but it is part of the web
                  address requested, as search text is, so it can appear in our
                  hosting providers&apos; technical logs.
                </li>
                <li>
                  <strong className="text-slate-300">
                    Questions to the Helper:
                  </strong>{' '}
                  most questions are answered by Google&apos;s Gemini AI, which
                  receives your question, the recent conversation and the
                  records needed to answer it. We save some questions: ones
                  asking for something we do not offer, and general questions
                  with their answers, which are reused for other users who ask
                  the same thing. A question containing an email address or a
                  long number is not reused.
                </li>
                <li>
                  <strong className="text-slate-300">
                    Speaking to the Helper:
                  </strong>{' '}
                  Google Gemini turns your recording into text. To recognise
                  names, it also receives names of recent contacts, projects and
                  listings in your workspace. We do not keep the recording. We
                  save the text of what you said, and its English translation,
                  with your user ID.
                </li>
                <li>
                  <strong className="text-slate-300">Other AI features:</strong>{' '}
                  AI replies, conversation reviews and tools that read listings,
                  contacts, appointments and documents also send Google Gemini
                  the messages, text, images or recordings they work on. This
                  can include messages people send to a business that uses{' '}
                  {BRANDING.name}.
                </li>
              </ul>
              <p id="helper-usage">
                We also record when you use the Helper, such as each answer,
                guided tour or support request, with your user ID, to see how it
                is used.
              </p>
              <p id="helper-results">
                We save the last 5 results the live Helper showed you, with what
                you asked, so you can open them again. Only you can see them in
                the app. A result can hold names, message text and the amounts
                of an invoice you asked for. We delete each one after 30 days,
                or when you press Clear history, and all of them if your login
                or the workspace is deleted.
              </p>
              <p id="ai-request-log">
                We keep a log of AI requests to measure their cost and check and
                improve the answers. An entry can hold up to the first 500
                characters of the text sent and of the reply, which can include
                names, phone numbers and messages. It does not record which
                workspace or user made the request. We delete each entry after
                30 days.
              </p>
              <p id="ai-records-kept">
                Saved Helper transcripts, Helper usage records, requests for
                something we do not offer and visits to listing pages are
                deleted with the workspace. If only your login is deleted, the
                transcripts and usage records stay with the workspace without
                your user ID. Reusable questions and the AI request log are not
                linked to a workspace, so they stay after it is deleted: the log
                until its 30 days are up, the questions with no set erasure date
                yet. The other records have no set erasure date either while the
                workspace exists.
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
                <strong className="text-slate-200">
                  In the app or on our website:
                </strong>{' '}
                open More in the app, or Settings on our website (Settings in
                the owner portal on both), and choose Delete my account. Your
                login is deleted at once, unless you delete from the owner
                portal and also use that login for a workspace or as a buyer. If
                you own a workspace, every contact, property, conversation and
                deal in it is deleted with you; teammates keep their own logins.
                We keep one log entry saying the workspace was deleted: its name
                and internal ID, your user ID, how many members it had, and the
                date.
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
                confirms, and check at least once a day until then.
              </p>
              <p id="payments-to-us" className="text-slate-300">
                <strong className="text-slate-200">Payments to us:</strong> for
                each payment a workspace makes to {BRANDING.name}, we keep what
                it was for, the amount, the currency, the date, and the payment,
                order, subscription and invoice IDs that Razorpay or Stripe gave
                it. This record holds no card or bank details and is deleted
                with the workspace. Razorpay and Stripe keep their own records.
              </p>
              <p id="refunds-after-deletion" className="text-slate-300">
                <strong className="text-slate-200">
                  Refunds after a deletion:
                </strong>{' '}
                our record of a refund to a workspace is deleted with the
                workspace. If Razorpay or Stripe reports a refund after that, we
                keep a record of it: which of the two made it, its refund,
                payment and order IDs, the amounts, the date and whether it went
                through. This record holds no name or contact details and does
                not say which workspace paid, but the IDs can be matched to
                Razorpay&apos;s or Stripe&apos;s own records.
              </p>
              <p className="text-slate-300">
                <strong className="text-slate-200">In the buyer portal:</strong>{' '}
                open Settings on our website and choose Delete my account. Your
                portal account and shortlist are deleted at once, and so is your
                login, unless you also use it for a workspace or the owner
                portal. The contact record each agency holds about you stays
                with that agency.
              </p>
              <p className="text-slate-300">
                <strong className="text-slate-200">By email:</strong> if you
                want to delete your account, your activities, or request data
                erasure for your contact details, phone numbers, or metadata,
                you can do so at any time by following these steps:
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
