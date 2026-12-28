'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { formatDistanceToNowStrict } from 'date-fns';
import { ClearableTextarea } from '@/components/ui/clearable-field';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/useCan';
import { toast } from 'sonner';
import type { Property, Contact, MessageTemplate } from '@/types';
import { storagePublicUrl } from '@/lib/storage/url';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { LoadError } from '@/components/ui/load-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import type { QuickAddedContact } from '@/lib/contacts/quick-add';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import {
  Loader2,
  Users,
  Send,
  CheckSquare,
  Square,
  ArrowLeft,
  Smartphone,
  Plus,
  UserPlus,
  Share2,
  X,
  Copy,
  Check,
  ExternalLink,
  Search,
  UserCheck,
  Lock,
  LockOpen,
  MapPin,
  FileText,
  Ban,
  FolderInput,
} from 'lucide-react';
import {
  getMatchingContacts,
  inMatchAudience,
  type MatchAudience,
  type MatchDetails,
} from '@/lib/matching';
import { attachInquiredListingTypes } from '@/lib/contacts/inquired-intent';
import { fetchListingMatchFeedback } from '@/lib/inventory/match-feedback-request';
import { partitionMatchesByFeedback } from '@/lib/match-feedback';
import {
  SHARE_UNRECORDED_NOTICE,
  fetchPersonalChatCheck,
  PERSONAL_CHAT_OPEN_ANYWAY,
  PERSONAL_CHAT_WARNING_TITLE,
  PERSONAL_SHARE_HINT,
  PERSONAL_SHARE_NOT_SENT,
  PERSONAL_SHARE_SENT,
  personalShareQuestion,
  recordPropertyShares,
} from '@/lib/inventory/share-log';
import { useShareLinkGrant } from '@/hooks/useShareLinkGrant';
import {
  DEFAULT_SHARE_RECIPIENT_COUNT,
  defaultShareRecipients,
  hasRealName,
} from '@/lib/inventory/share-recipients';
import {
  isLocationGuarded,
  localityLabel,
} from '@/lib/inventory/location-guard';
import {
  DEFAULT_SHARE_GRANT_TTL_KEY,
  SHARE_GRANT_TTL_CHOICES,
  applyShareGrant,
  type ShareGrantTtlKey,
} from '@/lib/inventory/share-grants';
import { MatchDetailChips } from '@/components/inventory/match-detail-chips';
import { ListingAudiencePicker } from '@/components/inventory/listing-audience-picker';
import { ListingBuyersPicker } from '@/components/inventory/listing-buyers-picker';
import {
  MATCH_CRITERIA,
  MATCH_CRITERION_LABELS,
  matchCriteriaParam,
  matchCriteriaSummary,
  toggleMatchCriterion,
  type MatchCriterion,
} from '@/lib/match-criteria';
import {
  audienceListingLabel,
  type AudienceListing,
} from '@/lib/inventory/listing-audience';
import { MatchTargetRow } from '@/components/matching/match-target-row';
import { lastSharedAt } from '@/lib/inventory/recent-share';
import {
  fetchInquiredProperties,
  inquiredPropertyLabel,
  type InquiredProperty,
} from '@/lib/contacts/inquired-properties';
import { normalizePhoneWithCountryCode } from '@/lib/whatsapp/phone-utils';
import {
  pickShareDialogTemplate,
  propertyShareMapUrl,
} from '@/lib/whatsapp/property-share-template';
import {
  catalogProductCaption,
  catalogProductPendingNotice,
  catalogProductRetailerId,
  catalogShareState,
  matchCatalogSendResults,
} from '@/lib/inventory/catalog-product-share';
import {
  buildPropertyShareMessage,
  buildShareTargets,
  greetingName,
  showcaseOriginForHost,
  type ShareDetailLevel,
  type ShareTone,
} from '@/lib/share-message-builder';
import {
  appendListingStatusNote,
  unavailableListingSharePrompt,
  type UnavailableShareChoice,
} from '@/lib/inventory/listing-availability';
import {
  AlertTriangle,
  MessageCircle,
  Mail,
  RotateCcw,
  User,
  Handshake,
  Megaphone,
  Image as ImageIcon,
} from 'lucide-react';
import { hasPhone } from '@/lib/contacts/reachability';
import { rankContactSearchResults } from '@/lib/contacts/contact-search-rank';
import { formatCurrency } from '@/lib/format/currency';

/** A live grant as the list endpoint returns it, with the recipient
 *  joined when the grant was minted for a named contact. */
interface ActiveGrant {
  id: string;
  token: string;
  reveal_location: boolean;
  reveal_documents: boolean;
  reveal_private_images: boolean;
  expires_at: string;
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
  contact: { id: string; name: string | null; phone: string } | null;
}

type BroadcastNoteOutcome = 'sent' | 'window_closed' | 'failed' | undefined;

const BROADCAST_NOTE_OUTCOME: Record<
  NonNullable<BroadcastNoteOutcome>,
  string
> = {
  sent: 'Availability note followed',
  window_closed: 'Availability note skipped: no reply in the last 24 hours',
  failed: 'Availability note could not be sent',
};

const SHARE_TONE_CHOICES: { value: ShareTone; label: string }[] = [
  { value: 'professional', label: 'Professional' },
  { value: 'casual', label: 'Casual' },
  { value: 'friendly', label: 'Friendly' },
];

const SHARE_DETAIL_CHOICES: {
  value: ShareDetailLevel;
  label: string;
  hint: string;
}[] = [
  { value: 'quick', label: 'Quick', hint: 'Title, price and link' },
  { value: 'standard', label: 'Standard', hint: 'Headline specs and link' },
  { value: 'complete', label: 'Complete', hint: 'Everything in the message' },
];

interface PropertyShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  property: Property | null;
  onSaved?: () => void;
  preSelectedContactId?: string;
  /** More recipients to tick on open, beside `preSelectedContactId`. */
  preSelectedContactIds?: string[];
  openListingAudience?: boolean;
  /** When provided (Meta Ads enabled), shows a "Promote as WhatsApp Ad"
   *  action that opens the Click-to-WhatsApp Meta ad wizard. */
  onPromote?: (property: Property) => void;
}

function sharedAtLabel(sharedAt: string | undefined): string | null {
  if (!sharedAt) return null;
  return `Shared ${formatDistanceToNowStrict(new Date(sharedAt), { addSuffix: true })}`;
}

export function PropertyShareDialog({
  open,
  onOpenChange,
  property,
  onSaved,
  preSelectedContactId,
  preSelectedContactIds,
  openListingAudience = false,
  onPromote,
}: PropertyShareDialogProps) {
  const preSelectedKey = [
    ...new Set([
      ...(preSelectedContactId ? [preSelectedContactId] : []),
      ...(preSelectedContactIds ?? []),
    ]),
  ].join(',');
  const supabase = createClient();
  const { user, accountId, profile } = useAuth();
  // Minting and revoking are agent+ server-side (requireRole('agent')) —
  // mirror that here so a read-only member is not offered a control that
  // can only 403.
  const canManageGrants = useCan('send-messages');

  // Dialog flow steps: 'link' | 'matches' | 'configure' | 'sending' | 'results'
  const [broadcastStep, setBroadcastStep] = useState<
    'link' | 'matches' | 'configure' | 'sending' | 'results'
  >('link');
  const [copiedLink, setCopiedLink] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Contact list and selections
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [inquiriesByContact, setInquiriesByContact] = useState<
    Map<string, InquiredProperty[]>
  >(new Map());
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  // Who the matched list offers: buyers by default, agents only for a
  // co-broker blast, or both together.
  const [matchAudience, setMatchAudience] = useState<MatchAudience>('buyers');
  // Which criteria the matched list ranks on. Unselecting one ignores it:
  // a buyer who only failed it is let in and it stops counting.
  const [matchCriteria, setMatchCriteria] = useState<MatchCriterion[]>([
    ...MATCH_CRITERIA,
  ]);

  // Template config
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] =
    useState<MessageTemplate | null>(null);
  const [selectedBroadcastImage, setSelectedBroadcastImage] =
    useState<string>('');
  const [variableMappings, setVariableMappings] = useState<
    Record<string, { type: 'field' | 'static'; value: string }>
  >({});
  const [customVariableValues, setCustomVariableValues] = useState<
    Record<string, string>
  >({});

  // Sending status
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [broadcastResults, setBroadcastResults] = useState<
    Array<{
      name: string;
      phone: string;
      status: 'sent' | 'failed';
      error?: string;
      note?: BroadcastNoteOutcome;
    }>
  >([]);

  // Fresh Contact Form state
  const [showAddFresh, setShowAddFresh] = useState(false);
  const [freshName, setFreshName] = useState('');
  const [freshPhone, setFreshPhone] = useState('');
  const [freshClassification, setFreshClassification] = useState<
    'Buyer' | 'Agent'
  >('Buyer');
  const [addingFresh, setAddingFresh] = useState(false);
  const [currency, setCurrency] = useState('INR');
  const [currencyLoadFailed, setCurrencyLoadFailed] = useState(false);
  const [showcaseSubdomain, setShowcaseSubdomain] = useState<string | null>(
    null
  );
  const [catalogId, setCatalogId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<
    'template' | 'catalog' | 'greeting'
  >('template');
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [metaCatalogSyncedAt, setMetaCatalogSyncedAt] = useState<string | null>(
    null
  );
  const [metaCatalogError, setMetaCatalogError] = useState<string | null>(null);
  const [indexingTimeLeft, setIndexingTimeLeft] = useState<number>(0);
  const [messageStyle, setMessageStyle] = useState<ShareTone>('professional');
  const [copiedMessage, setCopiedMessage] = useState(false);
  // Who the share is for: tabs on the first step. 'client' and 'agent'
  // compose an external message; 'engine' hosts the in-Engine send flows
  // (greeting / templates / catalog card).
  const [audienceTab, setAudienceTab] = useState<'client' | 'agent' | 'engine'>(
    'client'
  );
  const [detailLevel, setDetailLevel] = useState<ShareDetailLevel>('standard');
  const [offerInventoryOnboarding, setOfferInventoryOnboarding] =
    useState(false);
  // User edits to the composed message; null = follow the auto-generated
  // text. Reset whenever any composer input changes.
  const [messageDraft, setMessageDraft] = useState<string | null>(null);
  // A listing that has left the market is shared only once the agent has
  // said so, and said whether the message carries the availability note.
  const [unavailableShare, setUnavailableShare] =
    useState<UnavailableShareChoice | null>(null);
  // The broadcast composer asks again: it reaches many buyers at once,
  // and there the note can only follow the template as free text.
  const [broadcastAcknowledged, setBroadcastAcknowledged] = useState(false);
  const sharePrompt = property
    ? unavailableListingSharePrompt(property.status, property.listing_type)
    : null;
  const step =
    sharePrompt && unavailableShare === null
      ? 'confirm'
      : sharePrompt && broadcastStep === 'matches' && !broadcastAcknowledged
        ? 'confirm_broadcast'
        : broadcastStep;

  // ── Unmask this share (migration 198) ───────────────────────────
  // Off by default: the masked link is what turns a viewer into a
  // captured lead. Turning either switch on mints a share grant whose
  // token rides the link as ?g= — expiring, revocable, and scoped to
  // this one listing. Sending to a named contact re-mints it bound to
  // them, so it can be revoked for one recipient without touching the
  // others.
  const [revealLocation, setRevealLocation] = useState(false);
  const [revealDocuments, setRevealDocuments] = useState(false);
  const [revealPrivateImages, setRevealPrivateImages] = useState(false);
  const [grantTtl, setGrantTtl] = useState<ShareGrantTtlKey>(
    DEFAULT_SHARE_GRANT_TTL_KEY
  );

  // Every live grant on this listing, so an agent can see what is
  // currently unmasked — including links minted in an earlier session —
  // and pull any of them back. Bumping the version refetches.
  const [activeGrants, setActiveGrants] = useState<ActiveGrant[] | null>(null);
  const [grantsVersion, setGrantsVersion] = useState(0);
  const [grantsLoadFailed, setGrantsLoadFailed] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmRevokeId) return;
    const timer = setTimeout(() => setConfirmRevokeId(null), 5000);
    return () => clearTimeout(timer);
  }, [confirmRevokeId]);
  const bumpGrants = useCallback(() => setGrantsVersion((v) => v + 1), []);

  useEffect(() => {
    const tick = () =>
      setIndexingTimeLeft(
        catalogShareState(
          {
            meta_catalog_synced_at: metaCatalogSyncedAt,
            meta_catalog_error: metaCatalogError,
          },
          Date.now()
        ).secondsLeft
      );
    tick();
    if (!metaCatalogSyncedAt) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [metaCatalogSyncedAt, metaCatalogError]);

  useEffect(() => {
    if (open && accountId) {
      supabase
        .from('whatsapp_config')
        .select('catalog_id')
        .eq('account_id', accountId)
        .maybeSingle()
        .then(({ data }) => {
          if (data?.catalog_id) {
            setCatalogId(data.catalog_id);
          } else {
            setCatalogId(null);
          }
        });
    }
  }, [open, accountId, supabase]);

  const propertyId = property?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setUnavailableShare(null);
    setBroadcastAcknowledged(false);
  }, [open, propertyId]);

  const propertyDocumentCount = useMemo(
    () => (property?.documents ?? []).filter((d) => d?.trim()).length,
    [property?.documents]
  );

  const propertyPrivateImageCount = useMemo(
    () => (property?.private_images ?? []).filter((p) => p?.trim()).length,
    [property?.private_images]
  );

  const {
    linkGrant,
    grantBusy,
    unmasked,
    ensureLinkGrant,
    ensureContactGrant,
    forgetGrant,
  } = useShareLinkGrant({
    open,
    propertyId,
    revealLocation,
    revealDocuments,
    revealPrivateImages,
    ttl: grantTtl,
    onGrantsChanged: bumpGrants,
  });

  useEffect(() => {
    if (!open || !propertyId) return;
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/properties/${propertyId}/share-grants`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || 'Failed to load links');
        setActiveGrants(json.data as ActiveGrant[]);
        setGrantsLoadFailed(false);
      } catch (err) {
        if (cancelled) return;
        console.error('[property-share] Grant list load failed:', err);
        setActiveGrants(null);
        setGrantsLoadFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, propertyId, grantsVersion]);

  const handleRevokeGrant = async (grant: ActiveGrant) => {
    if (!propertyId) return;
    setRevokingGrantId(grant.id);
    try {
      const res = await fetch(
        `/api/properties/${propertyId}/share-grants?grant_id=${grant.id}`,
        { method: 'DELETE' }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to revoke');

      // Revoking the key this dialog is currently handing out has to
      // reset the switches too, or the composed message would keep
      // carrying a token that no longer opens anything.
      if (forgetGrant(grant)) {
        setRevealLocation(false);
        setRevealDocuments(false);
        setRevealPrivateImages(false);
      }
      toast.success('Link revoked — it now opens masked.');
      bumpGrants();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to revoke');
      console.error('[property-share] Revoke failed:', err);
    } finally {
      setRevokingGrantId(null);
    }
  };

  // Closing the dialog resets the switches; the grant itself stays live
  // for the link already sent.
  useEffect(() => {
    if (open) return;
    Promise.resolve().then(() => {
      setRevealLocation(false);
      setRevealDocuments(false);
      setRevealPrivateImages(false);
      setGrantTtl(DEFAULT_SHARE_GRANT_TTL_KEY);
    });
  }, [open]);

  // Currency Formatter
  const formattedPrice = useMemo(() => {
    if (!property) return '';
    const amount = Number(property.price);
    if (isNaN(amount) || amount <= 0) return '';
    return formatCurrency(amount, currency);
  }, [property, currency]);

  // Composed outbound message for the active tab, rebuilt from the
  // audience + tone + detail-level pickers (share-message-builder).
  const autoMessage = useMemo(() => {
    if (!property) return '';
    const origin =
      typeof window !== 'undefined'
        ? showcaseOriginForHost(
            window.location.host,
            window.location.protocol,
            showcaseSubdomain
          )
        : '';
    const onboardingSuffix =
      audienceTab === 'agent' && offerInventoryOnboarding ? '&onboard=1' : '';
    const url =
      audienceTab === 'agent'
        ? `${origin}/?property_id=${property.id}&mode=view${onboardingSuffix}`
        : `${origin}/?property_id=${property.id}`;
    const message = buildPropertyShareMessage({
      property,
      url,
      audience: audienceTab === 'agent' ? 'agent' : 'client',
      detail: detailLevel,
      tone: messageStyle,
      currency,
      agentName: profile?.full_name || undefined,
      agentPhone: profile?.phone || undefined,
    });
    const noted =
      unavailableShare === 'with_note'
        ? appendListingStatusNote(
            message,
            property.status,
            property.listing_type
          )
        : message;
    return offerInventoryOnboarding && audienceTab === 'agent'
      ? `${noted}\n\n♻️ Want to share this with your own name or agency? Open the property and tap “Request ConvoReal invite”. Once onboarded, it will be added to your inventory for review.`
      : noted;
  }, [
    property,
    audienceTab,
    detailLevel,
    messageStyle,
    currency,
    profile,
    showcaseSubdomain,
    offerInventoryOnboarding,
    unavailableShare,
  ]);

  // Any composer input change discards manual edits back to auto text.
  useEffect(() => {
    setMessageDraft(null);
  }, [
    audienceTab,
    detailLevel,
    messageStyle,
    property?.id,
    offerInventoryOnboarding,
    unavailableShare,
  ]);

  const currentMessage = messageDraft ?? autoMessage;

  const messageRef = useRef<HTMLTextAreaElement | null>(null);
  const shownMessageRef = useRef<string | null>(null);
  const [messageFlash, setMessageFlash] = useState(false);
  useEffect(() => {
    const previous = shownMessageRef.current;
    shownMessageRef.current = autoMessage;
    if (messageRef.current) messageRef.current.scrollTop = 0;
    if (previous === null || previous === autoMessage) return;
    setMessageFlash(true);
    const timer = setTimeout(() => setMessageFlash(false), 700);
    return () => clearTimeout(timer);
  }, [autoMessage]);

  // Default (cover) photo as a File, for attaching to native shares and
  // clipboard copies. Uses the listing's first photo; when the listing has
  // none (common for land/plots), falls back to a branded flyer rendered
  // from the listing so the share still carries an image instead of going
  // out text-only. Null only when both the photo and the flyer fail.
  const fetchCoverImageFile = useCallback(async (): Promise<File | null> => {
    const sanitizedTitle =
      (property?.title || 'property')
        .replace(/[^a-zA-Z0-9\s_-]/g, '')
        .trim()
        .replace(/\s+/g, '_')
        .slice(0, 50) || 'property';

    const imageUrl = storagePublicUrl(
      property?.images?.find((img) => img.trim().length > 0)
    );
    if (imageUrl) {
      try {
        const response = await fetch(imageUrl);
        const blob = await response.blob();
        return new File([blob], `${sanitizedTitle}.jpg`, {
          type: blob.type || 'image/jpeg',
        });
      } catch {
        // fall through to the generated flyer cover
      }
    }

    if (property?.id) {
      try {
        const res = await fetch(`/api/properties/${property.id}/flyer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            size: 1080,
            brand_name: profile?.full_name || '',
            brand_contact: profile?.phone || '',
          }),
        });
        if (res.ok) {
          const json = await res.json();
          const dataUrl: unknown = json?.data?.image;
          if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
            const blob = await (await fetch(dataUrl)).blob();
            return new File([blob], `${sanitizedTitle}.png`, {
              type: 'image/png',
            });
          }
        }
      } catch {
        // fall back to text-only
      }
    }
    return null;
  }, [property, profile]);

  const [copyingPhoto, setCopyingPhoto] = useState(false);

  // Get showcase URL for copying
  const showcaseUrl = useMemo(() => {
    if (!property) return '';
    return typeof window !== 'undefined'
      ? `${showcaseOriginForHost(window.location.host, window.location.protocol, showcaseSubdomain)}/?property_id=${property.id}`
      : `/?property_id=${property.id}`;
  }, [property, showcaseSubdomain]);

  // Agent showcase URL — clean listing detail page (no inquiry form, no buttons)
  const agentShowcaseUrl = useMemo(() => {
    if (!property) return '';
    const onboardingSuffix = offerInventoryOnboarding ? '&onboard=1' : '';
    return typeof window !== 'undefined'
      ? `${showcaseOriginForHost(window.location.host, window.location.protocol, showcaseSubdomain)}/?property_id=${property.id}&mode=view${onboardingSuffix}`
      : `/?property_id=${property.id}&mode=view${onboardingSuffix}`;
  }, [property, showcaseSubdomain, offerInventoryOnboarding]);

  // ── Send personally (tracked) ────────────────────────────────
  // Same property link tagged with ?v=<contactId>, so the recipient's
  // showcase activity shows up by name in Pulse instead of as an
  // Anonymous Guest (`v=` only attributes events, never filters).
  const [personalSearch, setPersonalSearch] = useState('');
  const [copiedPersonalId, setCopiedPersonalId] = useState<string | null>(null);
  const [openingChatId, setOpeningChatId] = useState<string | null>(null);
  const [chatWarning, setChatWarning] = useState<{
    contact: Contact;
    message: string;
  } | null>(null);
  // Chats opened in the agent's own WhatsApp and not answered for yet. The
  // app cannot see whether they pressed send there, so only they can say.
  const [openedChats, setOpenedChats] = useState<
    { propertyId: string; contact: Contact }[]
  >([]);
  const unansweredChats = openedChats.filter(
    (chat) => chat.propertyId === property?.id
  );
  const [inventorySharingContactId, setInventorySharingContactId] = useState<
    string | null
  >(null);
  const personalShareSectionRef = useRef<HTMLDivElement | null>(null);

  const reachableContacts = useMemo(
    () =>
      contacts.filter(
        (contact) =>
          hasPhone(contact) &&
          (audienceTab !== 'agent' || contact.classification === 'Agent')
      ),
    [contacts, audienceTab]
  );

  const personalContacts = useMemo(() => {
    const q = personalSearch.toLowerCase().trim();
    const reachable = reachableContacts;
    if (!q) return defaultShareRecipients(reachable);
    return rankContactSearchResults(
      reachable.filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').includes(q)
      ),
      q
    );
  }, [reachableContacts, personalSearch]);

  const personalizedUrl = useCallback(
    (contactId: string, contactGrantToken: string | null) => {
      if (!property) return '';
      const baseUrl = audienceTab === 'agent' ? agentShowcaseUrl : showcaseUrl;
      if (!baseUrl) return '';
      const url = new URL(
        baseUrl,
        typeof window !== 'undefined'
          ? window.location.origin
          : 'https://localhost'
      );
      url.searchParams.set('v', contactId);
      // Overwrites the share-wide grant the base URL carries, so this
      // recipient holds a key revocable on its own.
      if (contactGrantToken) url.searchParams.set('g', contactGrantToken);
      return url.toString();
    },
    [property, audienceTab, agentShowcaseUrl, showcaseUrl]
  );

  const buildPersonalMessage = useCallback(
    (contact: Contact, contactGrantToken: string | null) => {
      const baseUrl = audienceTab === 'agent' ? agentShowcaseUrl : showcaseUrl;
      const trackedUrl = personalizedUrl(contact.id, contactGrantToken);
      // Swap the plain link in the composed message for the tagged one;
      // if the user edited the link out, append the tagged link instead.
      let msg = currentMessage.includes(baseUrl)
        ? currentMessage.replaceAll(baseUrl, trackedUrl)
        : `${currentMessage}\n\n📸 Photos & full details:\n${trackedUrl}`;
      const greetName = greetingName(contact.name);
      if (greetName)
        msg = msg.replace(/^(Hi|Hey|Hello)([,!])/, `$1 ${greetName}$2`);
      return msg;
    },
    [
      audienceTab,
      agentShowcaseUrl,
      showcaseUrl,
      personalizedUrl,
      currentMessage,
    ]
  );

  const openInTab = (href: string, pending: Window | null) => {
    if (pending) pending.location.href = href;
    else window.open(href, '_blank', 'noopener');
  };

  const claimTab = (needsMint: boolean): Window | null => {
    const pending = needsMint ? window.open('', '_blank') : null;
    if (pending) pending.opener = null;
    return pending;
  };

  const unmaskFailed = (err: unknown, pending: Window | null) => {
    pending?.close();
    console.error('[property-share] Unmask failed:', err);
    toast.error(
      err instanceof Error ? err.message : 'Failed to unmask this share'
    );
  };

  const handleWhatsAppPersonal = (contact: Contact, confirmed = false) => {
    if (!property || openingChatId) return;
    const propertyId = property.id;
    // Claimed before the check: a tab opened after it is blocked as a pop-up.
    const tab = window.open('', '_blank');
    if (!tab) {
      toast.error(
        'Your browser blocked the WhatsApp tab. Allow pop-ups for this site and try again.'
      );
      return;
    }
    tab.opener = null;
    setOpeningChatId(contact.id);
    void (async () => {
      try {
        if (!confirmed) {
          const check = await fetchPersonalChatCheck(contact.id);
          if (check.refusal) {
            tab.close();
            toast.error(check.refusal);
            return;
          }
          if (check.warning) {
            tab.close();
            setChatWarning({ contact, message: check.warning });
            return;
          }
        }
        const token = await ensureContactGrant(contact.id);
        const message = buildPersonalMessage(contact, token);
        const phone = (contact.phone ?? '').replace(/\D/g, '');
        if (tab.closed) return;
        tab.location.href = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
        setOpenedChats((chats) => [
          ...chats.filter(
            (chat) =>
              chat.propertyId !== propertyId || chat.contact.id !== contact.id
          ),
          { propertyId, contact },
        ]);
      } catch (err) {
        unmaskFailed(err, tab);
      } finally {
        setOpeningChatId(null);
      }
    })();
  };

  const answerOpenedChat = (contactId: string, sent: boolean) => {
    setOpenedChats((chats) =>
      chats.filter(
        (chat) =>
          chat.propertyId !== property?.id || chat.contact.id !== contactId
      )
    );
    if (sent) captureSharesToJourney([contactId], true);
  };

  const handleCopyPersonal = async (contact: Contact) => {
    let token: string | null;
    try {
      token = await ensureContactGrant(contact.id);
    } catch (err) {
      unmaskFailed(err, null);
      return;
    }
    try {
      await navigator.clipboard.writeText(buildPersonalMessage(contact, token));
      setCopiedPersonalId(contact.id);
      toast.success(
        `Personal message for ${contact.name || contact.phone} copied!`
      );
      setTimeout(() => setCopiedPersonalId(null), 2000);
    } catch (err) {
      toast.error('Failed to copy message');
      console.error(err);
    }
  };

  const activeUrl = audienceTab === 'agent' ? agentShowcaseUrl : showcaseUrl;
  const displayUrl = applyShareGrant(
    activeUrl,
    activeUrl,
    linkGrant?.token ?? null
  );

  const shareGenerically = (
    send: (
      share: { url: string; message: string },
      pending: Window | null
    ) => void | Promise<void>,
    opensTab = false
  ) => {
    const pending = claimTab(opensTab && unmasked && !linkGrant);
    void (async () => {
      let token: string | null;
      try {
        token = await ensureLinkGrant();
      } catch (err) {
        unmaskFailed(err, pending);
        return;
      }
      try {
        await send(
          {
            url: applyShareGrant(activeUrl, activeUrl, token),
            message: applyShareGrant(currentMessage, activeUrl, token),
          },
          pending
        );
      } catch (err) {
        pending?.close();
        console.error('[property-share] Share failed:', err);
        toast.error('Failed to share');
      }
    })();
  };

  const copyShareLink = () =>
    shareGenerically(async (share) => {
      await navigator.clipboard.writeText(share.url);
      setCopiedLink(true);
      toast.success('Link copied!');
      setTimeout(() => setCopiedLink(false), 2000);
    });

  const handleInventoryShare = async (contact: Contact) => {
    if (!property) return;
    setInventorySharingContactId(contact.id);
    try {
      const response = await fetch(
        `/api/properties/${property.id}/share-to-agent-account`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contact_id: contact.id }),
        }
      );
      const json = await response.json();
      if (!response.ok)
        throw new Error(json.error || 'Failed to share inventory');
      toast.success(
        `${contact.name || contact.phone} will see this under Listings to review`
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to share inventory'
      );
    } finally {
      setInventorySharingContactId(null);
    }
  };

  // Fetch all active contacts for matching
  const fetchContacts = useCallback(async () => {
    if (!accountId) return;
    setLoadingContacts(true);
    try {
      const { data, error } = await supabase
        .from('contacts')
        .select('*, contact_notes(note_text)')
        .eq('account_id', accountId)
        .eq('status', 'active')
        .order('name');
      if (error) throw error;

      let contactsList = await attachInquiredListingTypes(
        supabase,
        accountId,
        (data || []) as unknown as Contact[]
      );

      // If a contact was pre-selected but not in the active list (e.g., pending_review),
      // fetch it separately and add it to the list
      const preSelectedIds = preSelectedKey ? preSelectedKey.split(',') : [];
      const missingIds = preSelectedIds.filter(
        (id) => !contactsList.some((c) => c.id === id)
      );
      if (missingIds.length) {
        const { data: preSelectedContacts } = await supabase
          .from('contacts')
          .select('*, contact_notes(note_text)')
          .eq('account_id', accountId)
          .in('id', missingIds);
        contactsList = [
          ...((preSelectedContacts || []) as unknown as Contact[]),
          ...contactsList,
        ];
      }

      setContacts(contactsList);
      setInquiriesByContact(
        await fetchInquiredProperties(
          supabase,
          accountId,
          contactsList.map((c) => c.id)
        )
      );

      // Refresh AI-extracted matching preferences for contacts whose
      // requirements/notes changed since the last extraction (the server
      // hash-skips unchanged ones), then re-pull so matches use fresh data.
      const stale = contactsList
        .filter(
          (c) =>
            (c.classification === 'Buyer' || c.classification === 'Agent') &&
            ((c.requirements || '').trim() ||
              (c.contact_notes || []).length > 0) &&
            (!c.pref_extracted_at ||
              (!!c.updated_at && c.updated_at > c.pref_extracted_at))
        )
        .slice(0, 25)
        .map((c) => c.id);
      if (stale.length > 0) {
        const res = await fetch('/api/contacts/extract-preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contactIds: stale }),
        });
        if (res.ok) {
          const { updated } = (await res.json()) as { updated: number };
          if (updated > 0) {
            const { data: refreshed } = await supabase
              .from('contacts')
              .select('*, contact_notes(note_text)')
              .eq('account_id', accountId)
              .eq('status', 'active')
              .order('name');
            if (refreshed) {
              const hydrated = await attachInquiredListingTypes(
                supabase,
                accountId,
                refreshed as unknown as Contact[]
              );
              const dropped = contactsList.filter(
                (c) =>
                  preSelectedIds.includes(c.id) &&
                  !hydrated.some((kept) => kept.id === c.id)
              );
              setContacts([...dropped, ...hydrated]);
            }
          }
        }
      }
    } catch (err) {
      console.error('Failed to load contacts for sharing:', err);
      toast.error('Failed to load contacts');
    } finally {
      setLoadingContacts(false);
    }
  }, [supabase, accountId, preSelectedKey]);

  // Fetch approved Meta WhatsApp message templates
  const fetchTemplates = useCallback(async () => {
    setLoadingTemplates(true);
    try {
      const { data, error } = await supabase
        .from('message_templates')
        .select('*')
        .in('status', ['APPROVED', 'Approved'])
        .order('name');
      if (error) throw error;
      const tData = data || [];
      setTemplates(tData);

      // Auto-selection: the engine's own templates, then looser name
      // matches, Utility preferred at every tier — a Marketing template
      // is silently dropped for a recipient at their per-user cap
      // (error 131049). Photo-first when the listing has one.
      if (tData.length > 0) {
        const hasPhoto = Boolean(
          property?.images?.some((img) => img && img.trim().length > 0)
        );
        setSelectedTemplate(
          pickShareDialogTemplate(tData, { hasImage: hasPhoto })
        );
      }
    } catch (err) {
      console.error('Failed to load templates for share:', err);
    } finally {
      setLoadingTemplates(false);
    }
  }, [supabase, property?.images]);

  // Reset dialog states only when open changes from false to true
  useEffect(() => {
    if (open) {
      const preSelected = preSelectedKey ? preSelectedKey.split(',') : [];
      setBroadcastStep(
        preSelected.length || openListingAudience ? 'matches' : 'link'
      );
      setSearchQuery('');
      setCopiedLink(false);
      setSelectedContactIds(preSelected);
      setMatchAudience(preSelected.length > 1 ? 'all' : 'buyers');
      setAppliedAudience(null);
      setAppliedListingBuyers(null);
      setMatchCriteria([...MATCH_CRITERIA]);
      setSelectedTemplate(null);
      setVariableMappings({});
      setCustomVariableValues({});
      setBroadcastResults([]);
      setShowAddFresh(false);
      setFreshName('');
      setFreshPhone('');
      setFreshClassification('Buyer');
      setPersonalSearch('');
      setCopiedPersonalId(null);
      setOfferInventoryOnboarding(false);
      setContacts([]); // Clear contacts so we don't show stale cached list
    }
  }, [open, openListingAudience, preSelectedKey, propertyId]);

  // Track what was last fetched to prevent duplicate/infinite fetching
  const lastFetchedRef = useRef<{
    accountId: string | null;
    propertyId: string | null;
  }>({
    accountId: null,
    propertyId: null,
  });

  // Fetch contacts and templates when open and accountId is available
  useEffect(() => {
    if (open && accountId && property) {
      const propertyId = property.id;
      if (
        lastFetchedRef.current.accountId !== accountId ||
        lastFetchedRef.current.propertyId !== propertyId
      ) {
        lastFetchedRef.current = { accountId, propertyId };
        setMetaCatalogSyncedAt(property.meta_catalog_synced_at || null);
        setMetaCatalogError(property.meta_catalog_error || null);
        fetchContacts();
        fetchTemplates();

        // Load currency + subdomain settings from showcase_settings
        supabase
          .from('showcase_settings')
          .select('currency, subdomain')
          .eq('account_id', accountId)
          .maybeSingle()
          .then(({ data, error }) => {
            setCurrencyLoadFailed(Boolean(error));
            if (error) return;
            setCurrency(data?.currency || 'INR');
            setShowcaseSubdomain(data?.subdomain || null);
          });
      }
    } else if (!open) {
      // Clear cache when closed
      lastFetchedRef.current = { accountId: null, propertyId: null };
    }
  }, [open, accountId, property, fetchContacts, fetchTemplates, supabase]);

  // The listing's "Not a fit" marks, from the cache the Matching
  // Contacts tab fills, so a contact ruled out there is not suggested
  // for a broadcast here.
  const matchFeedbackQuery = useQuery({
    queryKey: ['property-match-feedback', property?.id],
    queryFn: () => fetchListingMatchFeedback(property!.id),
    enabled: open && !!property?.id,
    staleTime: 30_000,
  });

  const sharedContactsQuery = useQuery({
    queryKey: ['property-shared-contacts', accountId, property?.id],
    enabled: open && !!accountId && !!property?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('property_shares')
        .select('contact_id, created_at, last_shared_at')
        .eq('account_id', accountId!)
        .eq('property_id', property!.id);
      if (error) throw error;
      const sharedAt = new Map<string, string>();
      for (const row of data ?? []) {
        const at = lastSharedAt(row);
        const earlier = sharedAt.get(row.contact_id);
        if (at && (!earlier || at > earlier)) sharedAt.set(row.contact_id, at);
      }
      return sharedAt;
    },
  });

  const [appliedListingBuyers, setAppliedListingBuyers] = useState<{
    ids: string[];
    offered: string[];
    listings: number;
    failed: number;
  } | null>(null);

  // Get matching contacts from list
  const matchedContacts = useMemo(() => {
    if (!property || contacts.length === 0) return [];
    // Standard matched target pool
    // Every route out of this dialog is a WhatsApp send, so an
    // email-only contact cannot be a target.
    const targetContacts = contacts.filter(
      (c) =>
        hasPhone(c) &&
        (c.classification === 'Buyer' || c.classification === 'Agent')
    );
    return partitionMatchesByFeedback(
      getMatchingContacts(property, targetContacts, undefined, matchCriteria),
      matchFeedbackQuery.data?.marks ?? [],
      targetContacts
    ).visible;
  }, [contacts, property, matchFeedbackQuery.data, matchCriteria]);

  // Combine search query and matching contacts logic
  // Exclude contacts who were already messaged in the last 14 days from
  // the matched suggestions (not from explicit search or pre-selected).
  const displayedContacts = useMemo(() => {
    const recentCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    let result: Array<{
      contact: Contact;
      score: number;
      details: MatchDetails;
      matchedFields: { budget: boolean; area: boolean; interest: boolean };
    }> = [];

    if (!searchQuery.trim()) {
      result = matchedContacts.filter(({ contact: c }) =>
        inMatchAudience(c.classification, matchAudience)
      );

      // Ensure pre-selected contacts always appear — even if they're not
      // in matchedContacts (due to classification or no-match score).
      for (const id of selectedContactIds) {
        if (!result.some((r) => r.contact.id === id)) {
          const c = contacts.find((x) => x.id === id);
          if (c) {
            const unknownDetails: MatchDetails = {
              type: 'unknown',
              location: 'unknown',
              budget: 'unknown',
              bhk: 'unknown',
              roi: 'unknown',
            };
            result.unshift({
              contact: c,
              score: 0,
              details: unknownDetails,
              matchedFields: { budget: false, area: false, interest: false },
            });
          }
        }
      }

      const offeredIds = new Set(appliedListingBuyers?.offered ?? []);
      for (const c of contacts) {
        if (
          offeredIds.has(c.id) &&
          !result.some((r) => r.contact.id === c.id)
        ) {
          result.push({
            contact: c,
            score: 0,
            details: {
              type: 'unknown',
              location: 'unknown',
              budget: 'unknown',
              bhk: 'unknown',
              roi: 'unknown',
            },
            matchedFields: { budget: false, area: false, interest: false },
          });
        }
      }

      // Exclude contacts who were already contacted in the last 14 days,
      // except for contacts that are pre-selected or explicitly searched.
      result = result.filter(({ contact: c }) => {
        if (selectedContactIds.includes(c.id) || offeredIds.has(c.id))
          return true;
        if (
          c.last_contacted_at &&
          new Date(c.last_contacted_at).getTime() > recentCutoff
        )
          return false;
        return true;
      });
    } else {
      const q = searchQuery.toLowerCase().trim();
      const filtered = contacts.filter((c) => {
        if (!hasPhone(c)) return false;
        if (!inMatchAudience(c.classification, matchAudience)) return false;
        return (
          (c.name && c.name.toLowerCase().includes(q)) ||
          (c.phone && c.phone.includes(q))
        );
      });

      result = filtered.map((c) => {
        const match = matchedContacts.find((m) => m.contact.id === c.id);
        if (match) return match;
        const unknownDetails: MatchDetails = {
          type: 'unknown',
          location: 'unknown',
          budget: 'unknown',
          bhk: 'unknown',
          roi: 'unknown',
        };
        return {
          contact: c,
          score: 0,
          details: unknownDetails,
          matchedFields: { budget: false, area: false, interest: false },
        };
      });
    }

    // Sort: Checked/selected contacts always on top.
    // Within the selected and unselected groups, preserve original sort order (match score descending).
    return [...result].sort((a, b) => {
      const aSelected = selectedContactIds.includes(a.contact.id);
      const bSelected = selectedContactIds.includes(b.contact.id);
      if (aSelected && !bSelected) return -1;
      if (!aSelected && bSelected) return 1;
      return 0;
    });
  }, [
    searchQuery,
    contacts,
    matchedContacts,
    matchAudience,
    selectedContactIds,
    appliedListingBuyers,
  ]);

  // Switching audience drops selections outside it (except the
  // pre-selected contact), so "Select All" then send never carries
  // hidden picks from the previous tab.
  function handleAudienceChange(audience: MatchAudience) {
    setMatchAudience(audience);
    if (audience === 'all') return;
    setSelectedContactIds((prev) =>
      prev.filter((id) => {
        if (preSelectedKey.split(',').includes(id)) return true;
        const c = contacts.find((x) => x.id === id);
        return !c || inMatchAudience(c.classification, audience);
      })
    );
  }

  // Union rather than replace: an audience is added to whoever the
  // agent already picked, and picking two listings' audiences in a row
  // never double-selects anyone.
  //
  // The banner outlives the toast that used to be the only feedback. A
  // bulk selection that scrolls away is the one thing that could put a
  // listing in front of the wrong 22 people, so what was added stays on
  // screen — count, source listing, and a way to undo exactly it.
  const [appliedAudience, setAppliedAudience] = useState<{
    listing: AudienceListing;
    ids: string[];
    unreachable: number;
  } | null>(null);

  const addContactsToSelection = useCallback(
    (
      ids: string[],
      applied: { listing: AudienceListing; unreachable: number }
    ) => {
      setSelectedContactIds((prev) => [...new Set([...prev, ...ids])]);
      setAppliedAudience({ ...applied, ids });
    },
    []
  );

  const addListingBuyersToSelection = useCallback(
    (ids: string[], applied: { listings: number; failed: number }) => {
      if (!matchFeedbackQuery.isSuccess) {
        if (matchFeedbackQuery.isError) void matchFeedbackQuery.refetch();
        toast.error(
          'Could not check who was marked Not a fit for this listing. Try again in a moment.'
        );
        return false;
      }
      const loaded = new Set(
        contacts.filter((c) => hasPhone(c)).map((c) => c.id)
      );
      // A buyer ruled out for this listing stays out whichever listing
      // suggests them.
      const ruledOut = new Set(
        (matchFeedbackQuery.data?.marks ?? []).map((mark) => mark.contactId)
      );
      const failedNote =
        applied.failed > 0
          ? ` ${applied.failed} listing${applied.failed === 1 ? '' : 's'} could not be loaded.`
          : '';
      const reachable = ids.filter((id) => loaded.has(id) && !ruledOut.has(id));
      const fitsListing = new Set(matchedContacts.map((m) => m.contact.id));
      if (reachable.length === 0) {
        toast.error(
          `None of those buyers can be messaged on WhatsApp.${failedNote}`
        );
        return true;
      }
      // Undo removes this batch and any earlier one still on the banner,
      // never a buyer the agent had ticked already.
      const unpicked = reachable.filter(
        (id) => !selectedContactIds.includes(id)
      );
      const fresh = unpicked.filter((id) => fitsListing.has(id));
      const offered = unpicked.filter((id) => !fitsListing.has(id));
      if (unpicked.length === 0) {
        toast.info(`Those buyers are already selected.${failedNote}`);
        return true;
      }
      setSelectedContactIds((prev) => [...new Set([...prev, ...fresh])]);
      setAppliedListingBuyers((earlier) => ({
        listings: applied.listings + (earlier?.listings ?? 0),
        failed: applied.failed + (earlier?.failed ?? 0),
        ids: [...(earlier?.ids ?? []), ...fresh],
        offered: [
          ...new Set([
            ...(earlier?.offered ?? []).filter((id) => !fresh.includes(id)),
            ...offered,
          ]),
        ],
      }));
      return true;
    },
    [contacts, matchFeedbackQuery, matchedContacts, selectedContactIds]
  );

  useEffect(() => {
    if (!appliedListingBuyers || !property || contacts.length === 0) return;
    const fits = new Set(matchedContacts.map((m) => m.contact.id));
    const lapsed = appliedListingBuyers.ids.filter((id) => !fits.has(id));
    const nowFit = appliedListingBuyers.offered.filter((id) => fits.has(id));
    if (lapsed.length === 0 && nowFit.length === 0) return;
    setSelectedContactIds((prev) => [
      ...new Set([...prev.filter((id) => !lapsed.includes(id)), ...nowFit]),
    ]);
    setAppliedListingBuyers({
      ...appliedListingBuyers,
      ids: [
        ...appliedListingBuyers.ids.filter((id) => fits.has(id)),
        ...nowFit,
      ],
      offered: [
        ...appliedListingBuyers.offered.filter((id) => !fits.has(id)),
        ...lapsed,
      ],
    });
  }, [appliedListingBuyers, contacts.length, matchedContacts, property]);

  const undoAppliedListingBuyers = useCallback(() => {
    setAppliedListingBuyers((applied) => {
      if (applied) {
        const removed = new Set(applied.ids);
        setSelectedContactIds((prev) => prev.filter((id) => !removed.has(id)));
      }
      return null;
    });
  }, []);

  const undoAppliedAudience = useCallback(() => {
    setAppliedAudience((applied) => {
      if (applied) {
        const removed = new Set(applied.ids);
        setSelectedContactIds((prev) => prev.filter((id) => !removed.has(id)));
      }
      return null;
    });
  }, []);

  // Toggle single selection
  function toggleContactSelection(id: string) {
    setSelectedContactIds((prev) =>
      prev.includes(id) ? prev.filter((cid) => cid !== id) : [...prev, id]
    );
  }

  // Toggle select-all control
  function toggleSelectAllContacts() {
    const allIds = displayedContacts.map((m) => m.contact.id);
    const allSelected = displayedContacts.every((m) =>
      selectedContactIds.includes(m.contact.id)
    );
    if (allSelected) {
      // Remove all displayed matches from selected ids
      setSelectedContactIds((prev) =>
        prev.filter((id) => !allIds.includes(id))
      );
    } else {
      // Add missing displayed matches to selected ids
      setSelectedContactIds((prev) => [...new Set([...prev, ...allIds])]);
    }
  }

  async function addQuickContact(created: QuickAddedContact) {
    const { data } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', created.id)
      .maybeSingle();
    if (!data) {
      toast.error(
        'The contact was saved, but this list could not refresh. Search for them to share.'
      );
      setPersonalSearch(created.name || created.phone || '');
      return;
    }
    setContacts((prev) => [data, ...prev.filter((c) => c.id !== data.id)]);
    setPersonalSearch(data.name || data.phone || '');
  }

  // Save fresh contact inline
  async function handleAddFreshContact(e: React.FormEvent) {
    e.preventDefault();
    if (!freshPhone.trim()) {
      toast.error('Phone number is required');
      return;
    }
    if (!user || !accountId) {
      toast.error('Auth account context missing');
      return;
    }

    setAddingFresh(true);
    try {
      const normalizedPhone = normalizePhoneWithCountryCode(freshPhone.trim());

      const newContactRecord = {
        name: freshName.trim() || null,
        phone: normalizedPhone || freshPhone.trim(),
        classification: freshClassification,
        user_id: user.id,
        account_id: accountId,
        status: 'active' as const,
      };

      const { data, error } = await supabase
        .from('contacts')
        .insert(newContactRecord)
        .select('*')
        .single();

      if (error) throw error;

      if (data) {
        toast.success(
          `Contact "${data.name || data.phone}" created successfully.`
        );
        // Append to local state list
        setContacts((prev) => [data, ...prev]);
        // Automatically select the contact
        setSelectedContactIds((prev) => [...prev, data.id]);

        // Reset form
        setFreshName('');
        setFreshPhone('');
        setShowAddFresh(false);
      }
    } catch (err) {
      console.error('Failed to create fresh contact:', err);
      const msg = err instanceof Error ? err.message : 'Unknown database error';
      toast.error(`Failed to create contact: ${msg}`);
    } finally {
      setAddingFresh(false);
    }
  }

  // Parse template body text variables
  const placeholders = useMemo(() => {
    if (!selectedTemplate) return [];
    const matches = selectedTemplate.body_text.match(/\{\{(\d+)\}\}/g);
    if (!matches) return [];
    return [...new Set(matches)].sort();
  }, [selectedTemplate]);

  const hasDedicatedMapVariable = useMemo(
    () =>
      Boolean(
        selectedTemplate?.body_text
          .split(/\\n|\r?\n/)
          .some((line) => /map/i.test(line) && /\{\{\d+\}\}/.test(line))
      ),
    [selectedTemplate]
  );

  // Synchronize broadcast image when template is selected
  useEffect(() => {
    if (property) {
      const defaultImg =
        property.images?.find((img) => img.trim().length > 0) || '';
      setSelectedBroadcastImage(defaultImg);
    }
  }, [selectedTemplate, property]);

  // Pre-fill variable mappings heuristic based on template content text clues
  useEffect(() => {
    if (selectedTemplate && placeholders.length > 0 && property) {
      const mappings: Record<
        string,
        { type: 'field' | 'static'; value: string }
      > = {};
      const customVals: Record<string, string> = {};
      const lines = selectedTemplate.body_text.split(/\\n|\r?\n/);

      placeholders.forEach((placeholder, idx) => {
        const key = placeholder.replace(/^\{\{|\}\}$/g, '');

        let guessedType: 'field' | 'static' = 'static';
        let guessedValue = 'custom';
        let resolved = false;

        const matchingLine = lines.find((line) => line.includes(placeholder));
        if (matchingLine) {
          const lowerLine = matchingLine.toLowerCase();
          if (
            lowerLine.includes('hi ') ||
            lowerLine.includes('hello ') ||
            lowerLine.includes('dear ')
          ) {
            guessedType = 'field';
            guessedValue = 'name';
            resolved = true;
          } else if (lowerLine.includes('map')) {
            guessedType = 'static';
            guessedValue = 'map';
            resolved = true;
          } else if (
            lowerLine.includes('location') ||
            lowerLine.includes('address') ||
            lowerLine.includes('📍')
          ) {
            guessedType = 'static';
            guessedValue = 'location';
            resolved = true;
          } else if (
            lowerLine.includes('price') ||
            lowerLine.includes('budget') ||
            lowerLine.includes('💰') ||
            lowerLine.includes('₹') ||
            lowerLine.includes('$')
          ) {
            guessedType = 'static';
            guessedValue = 'price';
            resolved = true;
          } else if (
            lowerLine.includes('area') ||
            lowerLine.includes('size') ||
            lowerLine.includes('built') ||
            lowerLine.includes('sq') ||
            lowerLine.includes('📐')
          ) {
            guessedType = 'static';
            guessedValue = 'area';
            resolved = true;
          } else if (
            lowerLine.includes('highlight') ||
            lowerLine.includes('feature') ||
            lowerLine.includes('amenit')
          ) {
            guessedType = 'static';
            guessedValue = 'highlights';
            resolved = true;
          } else if (
            lowerLine.includes('regards') ||
            lowerLine.includes('thanks') ||
            lowerLine.includes('agent') ||
            lowerLine.includes('sincerely')
          ) {
            guessedType = 'static';
            guessedValue = 'agent';
            resolved = true;
          }
        }

        if (!resolved) {
          const placeholderLineIdx = lines.findIndex((line) =>
            line.includes(placeholder)
          );
          if (placeholderLineIdx > 0) {
            const prevLine = lines[placeholderLineIdx - 1].toLowerCase();
            if (
              prevLine.includes('highlight') ||
              prevLine.includes('feature') ||
              prevLine.includes('amenit')
            ) {
              guessedType = 'static';
              guessedValue = 'highlights';
              resolved = true;
            } else if (
              prevLine.includes('regards') ||
              prevLine.includes('thanks') ||
              prevLine.includes('sincerely')
            ) {
              guessedType = 'static';
              guessedValue = 'agent';
              resolved = true;
            }
          }
        }

        if (!resolved) {
          if (idx === 0) {
            guessedType = 'field';
            guessedValue = 'name';
          } else if (idx === 1) {
            guessedType = 'static';
            guessedValue = 'title';
          } else if (idx === 2) {
            guessedType = 'static';
            guessedValue = 'location';
          } else if (idx === 3) {
            guessedType = 'static';
            guessedValue = 'price';
          } else if (idx === 4) {
            guessedType = 'static';
            guessedValue = 'area';
          } else {
            guessedType = 'static';
            guessedValue = 'custom';
            customVals[key] = '';
          }
        }

        mappings[key] = { type: guessedType, value: guessedValue };
        if (guessedType === 'static' && guessedValue === 'custom') {
          customVals[key] = '';
        }
      });
      setVariableMappings(mappings);
      setCustomVariableValues(customVals);
    }
  }, [selectedTemplate, placeholders, property]);

  // Auto-capture a confirmed WhatsApp share onto the Journey mind
  // map. Fire-and-forget: capture failures must never break or delay
  // the send flow the agent is watching. Rows arrive hidden — they
  // queue in /journey's "Captured" tray instead of crowding the
  // canvas — and re-shares are no-ops (idempotent upsert).
  function captureSharesToJourney(
    sentContactIds: string[],
    journeyVisible = false
  ) {
    if (!accountId || !property || sentContactIds.length === 0) return;
    // recordPropertyShares captures the journey item too — see its
    // header for why that is not left to each caller.
    recordPropertyShares({
      accountId,
      journeyVisible,
      propertyId: property.id,
      userId: user?.id,
      recipients: sentContactIds.map((contactId) => ({
        contactId,
        classification: contacts.find((c) => c.id === contactId)
          ?.classification,
      })),
    })
      .then((r) => {
        if (!r.error) return;
        console.error('Property share log failed:', r.error);
        toast.warning(SHARE_UNRECORDED_NOTICE);
      })
      .catch((err) => console.error('Property share log failed:', err));
  }

  // Execute broadcast sharing request
  async function handleSendBroadcast() {
    if (!selectedTemplate || selectedContactIds.length === 0 || !property)
      return;
    setSendingBroadcast(true);
    setBroadcastStep('sending');

    try {
      const selectedContacts = contacts.filter((c) =>
        selectedContactIds.includes(c.id)
      );
      const guarded = isLocationGuarded(property);
      const mapUrl = propertyShareMapUrl(property);
      const fullLoc = [
        guarded ? '' : property.location.trim(),
        (property.sublocality || '').trim(),
        (property.city || '').trim(),
        (property.state || '').trim(),
      ]
        .filter(Boolean)
        .join(', ');

      const recipientsPayload = selectedContacts.map((contact) => {
        const params: string[] = [];
        placeholders.forEach((placeholder) => {
          const key = placeholder.replace(/^\{\{|\}\}$/g, '');
          const mapping = variableMappings[key];

          let val = '';
          if (mapping) {
            if (mapping.type === 'field') {
              if (mapping.value === 'name') val = contact.name || 'Customer';
              else if (mapping.value === 'phone') val = contact.phone ?? '';
              else if (mapping.value === 'email') val = contact.email || '';
              else if (mapping.value === 'company') val = contact.company || '';
            } else {
              if (mapping.value === 'title') val = property.title || '';
              else if (mapping.value === 'price') val = formattedPrice || '';
              else if (mapping.value === 'location') {
                const locVal = property.sublocality || fullLoc || '';
                val =
                  mapUrl && !hasDedicatedMapVariable
                    ? `${locVal} | Google Maps: ${mapUrl}`
                    : locVal;
              } else if (mapping.value === 'map') {
                val = mapUrl || 'Available on request';
              } else if (mapping.value === 'area') {
                const isLand =
                  property.type.includes('Land') ||
                  property.type.includes('Plot');
                const areaVal = isLand
                  ? property.land_area
                  : property.area_sqft;
                const unitVal = isLand
                  ? property.land_area_unit
                  : property.area_unit;
                val = areaVal ? `${areaVal} ${unitVal}` : '';
              } else if (mapping.value === 'highlights') {
                const parsedHighlights = (
                  property.nearby_highlights || []
                ).filter(Boolean);
                if (parsedHighlights.length > 0) {
                  val = parsedHighlights.map((h) => `• ${h}`).join(' | ');
                } else {
                  const parsedFeatures = (property.features || []).filter(
                    Boolean
                  );
                  val = parsedFeatures.map((f) => `• ${f}`).join(' | ');
                }
              } else if (mapping.value === 'agent') {
                val = profile?.full_name || '';
              } else if (mapping.value === 'custom') {
                val = customVariableValues[key] || '';
              }
            }
          }
          if (!val || !val.trim()) {
            val = '-';
          }
          params.push(val);
        });

        // If the template has an image header, dynamically supply the selected broadcast header image (falling back to first listing image)
        const propertyImage =
          selectedBroadcastImage ||
          property.images
            ?.map((img) => img.trim())
            .find((img) => img.length > 0);
        const hasImageHeader = selectedTemplate.header_type === 'image';

        // Auto-resolve dynamic URL buttons if the template uses dynamic buttons
        const buttonParams: Record<number, string> = {};
        if (selectedTemplate.buttons?.length) {
          selectedTemplate.buttons.forEach((btn, idx) => {
            if (btn.type === 'URL' && btn.url.includes('{{1}}')) {
              const code = property?.property_code || property?.id || '';
              // v=<contactId> attributes the recipient's showcase opens
              // by name in Pulse (never filters the catalog).
              if (btn.url.includes('?property_id=')) {
                buttonParams[idx] = `${code}&v=${contact.id}`;
              } else {
                buttonParams[idx] = `?property_id=${code}&v=${contact.id}`;
              }
            }
          });
        }

        const messageParams: {
          headerMediaUrl?: string;
          headerText?: string;
          buttonParams?: Record<number, string>;
        } = {};
        if (hasImageHeader && propertyImage) {
          messageParams.headerMediaUrl = storagePublicUrl(propertyImage);
        }

        const hasTextHeaderVar =
          selectedTemplate.header_type === 'text' &&
          selectedTemplate.header_content &&
          /\{\{\d+\}\}/.test(selectedTemplate.header_content);

        if (hasTextHeaderVar) {
          let headerTextVal = property.project?.trim() || property.title.trim();
          if (headerTextVal.length > 60) {
            headerTextVal = headerTextVal.substring(0, 57) + '...';
          }
          messageParams.headerText = headerTextVal;
        }

        if (Object.keys(buttonParams).length > 0) {
          messageParams.buttonParams = buttonParams;
        }

        return {
          phone: contact.phone,
          contact_id: contact.id,
          params,
          ...(Object.keys(messageParams).length > 0 ? { messageParams } : {}),
        };
      });

      const response = await fetch('/api/whatsapp/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipients: recipientsPayload,
          template_name: selectedTemplate.name,
          template_language: selectedTemplate.language || 'en_US',
          property_id: property.id,
          availability_note: unavailableShare === 'with_note',
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Broadcast request failed');
      }

      const resData = await response.json();

      const resultsMap = selectedContacts.map((c) => {
        const matchResult = resData.results?.find(
          (r: {
            phone: string;
            status?: 'sent' | 'failed' | null;
            error?: string | null;
            note?: BroadcastNoteOutcome;
          }) =>
            c.phone !== null &&
            (r.phone === c.phone ||
              r.phone.includes(c.phone) ||
              c.phone.includes(r.phone))
        );
        return {
          name: c.name || 'Unknown',
          phone: c.phone ?? '',
          status: (matchResult?.status || 'failed') as 'sent' | 'failed',
          error:
            matchResult?.error ||
            (matchResult?.status === 'failed' ? 'Delivery failure' : undefined),
          note: matchResult?.note,
        };
      });

      captureSharesToJourney(
        selectedContacts
          .filter((_, i) => resultsMap[i].status === 'sent')
          .map((c) => c.id)
      );

      setBroadcastResults(resultsMap);
      setBroadcastStep('results');
      toast.success(`Dispatched WhatsApp messages successfully.`);
      if (onSaved) onSaved();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to send broadcast');
      setBroadcastStep('configure');
    } finally {
      setSendingBroadcast(false);
    }
  }

  // Execute catalog product sharing request
  async function handleSendCatalogBroadcast() {
    if (!catalogId || selectedContactIds.length === 0 || !property) return;
    if (currencyLoadFailed) {
      toast.error(
        'Could not load your price currency. Reopen this dialog and try again.'
      );
      return;
    }
    setSendingBroadcast(true);
    setBroadcastStep('sending');

    try {
      const selectedContacts = contacts.filter((c) =>
        selectedContactIds.includes(c.id)
      );
      const recipientsPayload = selectedContacts.map((contact) => ({
        phone: contact.phone,
        contact_id: contact.id,
      }));

      const response = await fetch('/api/whatsapp/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipients: recipientsPayload,
          broadcast_type: 'product',
          product_catalog_id: catalogId,
          product_retailer_id: catalogProductRetailerId(property),
          content_text: catalogProductCaption(property, currency),
          property_id: property.id,
          availability_note: unavailableShare === 'with_note',
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Catalog sending failed');
      }

      const resData = await response.json();

      const noteFor = (phone: string | null): BroadcastNoteOutcome =>
        (
          resData.results as
            { phone: string; note?: BroadcastNoteOutcome }[] | undefined
        )?.find((r) => phone !== null && r.phone === phone)?.note;
      const resultsMap = matchCatalogSendResults(
        selectedContacts,
        resData.results
      ).map(({ contact, sent, error }) => ({
        name: contact.name || 'Unknown',
        phone: contact.phone ?? '',
        status: (sent ? 'sent' : 'failed') as 'sent' | 'failed',
        error,
        note: sent ? noteFor(contact.phone) : undefined,
      }));

      captureSharesToJourney(
        selectedContacts
          .filter((_, i) => resultsMap[i].status === 'sent')
          .map((c) => c.id)
      );

      const pendingNotice = catalogProductPendingNotice(
        catalogProductRetailerId(property)
      );
      if (resultsMap.some((r) => r.error === pendingNotice)) {
        // The route restarted the indexing window; count it down here too
        // instead of offering the card again at once.
        setMetaCatalogSyncedAt(new Date().toISOString());
        toast.warning(pendingNotice);
        if (resultsMap.every((r) => r.error === pendingNotice)) {
          setBroadcastStep('matches');
          return;
        }
      }

      setBroadcastResults(resultsMap);
      setBroadcastStep('results');
      toast.success(
        `Dispatched WhatsApp catalog product messages successfully.`
      );
      if (onSaved) onSaved();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to send catalog product messages');
      setBroadcastStep('matches');
    } finally {
      setSendingBroadcast(false);
    }
  }

  // Execute interactive greeting sharing request
  async function handleSendGreetingBroadcast() {
    if (selectedContactIds.length === 0 || !property) return;
    setSendingBroadcast(true);
    setBroadcastStep('sending');

    try {
      const selectedContacts = contacts.filter((c) =>
        selectedContactIds.includes(c.id)
      );
      const recipientsPayload = selectedContacts.map((contact) => ({
        phone: contact.phone,
        contact_id: contact.id,
      }));

      const response = await fetch('/api/whatsapp/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipients: recipientsPayload,
          broadcast_type: 'greeting',
          property_id: property.id,
          availability_note: unavailableShare === 'with_note',
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Greeting broadcast failed');
      }

      const resData = await response.json();

      const resultsMap = selectedContacts.map((c) => {
        const matchResult = resData.results?.find(
          (r: {
            phone: string;
            status?: 'sent' | 'failed' | null;
            error?: string | null;
            note?: BroadcastNoteOutcome;
          }) =>
            c.phone !== null &&
            (r.phone === c.phone ||
              r.phone.includes(c.phone) ||
              c.phone.includes(r.phone))
        );
        return {
          name: c.name || 'Unknown',
          phone: c.phone ?? '',
          status: (matchResult?.status || 'failed') as 'sent' | 'failed',
          error:
            matchResult?.error ||
            (matchResult?.status === 'failed' ? 'Delivery failure' : undefined),
          note: matchResult?.note,
        };
      });

      captureSharesToJourney(
        selectedContacts
          .filter((_, i) => resultsMap[i].status === 'sent')
          .map((c) => c.id)
      );

      setBroadcastResults(resultsMap);
      setBroadcastStep('results');
      toast.success(`Dispatched interactive greeting messages successfully.`);
      if (onSaved) onSaved();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      toast.error(errorMessage || 'Failed to send greeting messages');
      setBroadcastStep('matches');
    } finally {
      setSendingBroadcast(false);
    }
  }

  if (!property) return null;

  const listingName =
    (property.title || 'this listing').trim().replace(/[.\s]+$/, '') ||
    'this listing';

  const unavailableChoiceRow = (engine: boolean) =>
    sharePrompt && unavailableShare ? (
      <div
        data-testid="share-unavailable-choice"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
      >
        <span className="flex items-center gap-1.5 text-amber-300">
          <AlertTriangle className="size-3.5 shrink-0" />
          {`${sharePrompt.label} · availability note ${
            unavailableShare !== 'with_note'
              ? 'left out'
              : engine
                ? 'follows the template inside the 24-hour window'
                : 'included'
          }`}
        </span>
        <button
          type="button"
          onClick={() =>
            setUnavailableShare((prev) =>
              prev === 'with_note' ? 'without_note' : 'with_note'
            )
          }
          className="font-semibold text-amber-200 hover:text-white"
        >
          {unavailableShare === 'with_note'
            ? 'Leave the note out'
            : 'Include the note'}
        </button>
      </div>
    ) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-slate-700 bg-slate-900 text-slate-200 sm:max-w-4xl">
        <DialogHeader className="mb-2 border-b border-slate-800 pb-3">
          <DialogTitle className="flex items-center gap-2 text-lg font-black tracking-tight text-white">
            <Share2 className="text-primary size-5" />
            Share Property Details
          </DialogTitle>
          <DialogDescription className="truncate text-xs text-slate-400">
            {broadcastStep === 'link'
              ? listingName
              : shareMode === 'greeting'
                ? `Greeting buttons for ${listingName}`
                : shareMode === 'catalog'
                  ? `Catalog product card for ${listingName}`
                  : `Approved template for ${listingName}`}
          </DialogDescription>
        </DialogHeader>

        {step === 'confirm' && sharePrompt && (
          <div
            data-testid="share-unavailable-gate"
            className="space-y-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">
                  {sharePrompt.title}
                </h3>
                <p className="text-xs text-slate-300">{sharePrompt.message}</p>
              </div>
            </div>
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-xs font-semibold text-slate-400">
                The availability note, if you include it
              </p>
              <p className="text-xs text-slate-200">{sharePrompt.note}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="hover:bg-slate-850 h-9 border-slate-800 text-xs text-slate-300"
              >
                Don’t share
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setUnavailableShare('without_note')}
                className="hover:bg-slate-850 h-9 border-slate-800 text-xs text-slate-300"
              >
                Share without the note
              </Button>
              <Button
                type="button"
                onClick={() => setUnavailableShare('with_note')}
                className="h-9 text-xs"
              >
                Share with the note
              </Button>
            </div>
          </div>
        )}

        {step === 'confirm_broadcast' && sharePrompt && (
          <div
            data-testid="broadcast-unavailable-gate"
            className="space-y-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">
                  {`Broadcast a listing that is ${sharePrompt.label.toLowerCase()}?`}
                </h3>
                <p className="text-xs text-slate-300">{sharePrompt.message}</p>
                <p className="text-xs text-slate-400">
                  {shareMode === 'greeting'
                    ? 'The greeting itself cannot carry the note; the full details sent after the buyer taps “Sure, please send” always do.'
                    : 'An approved template or catalog card cannot carry the note. With the note, it follows as a second message for every buyer who has written in the last 24 hours; the others get the template alone and the results say so.'}
                </p>
              </div>
            </div>
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-xs font-semibold text-slate-400">
                The availability note
              </p>
              <p className="text-xs text-slate-200">{sharePrompt.note}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setBroadcastStep('link')}
                className="hover:bg-slate-850 h-9 border-slate-800 text-xs text-slate-300"
              >
                Don’t broadcast
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setUnavailableShare('without_note');
                  setBroadcastAcknowledged(true);
                }}
                className="hover:bg-slate-850 h-9 border-slate-800 text-xs text-slate-300"
              >
                Broadcast without the note
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setUnavailableShare('with_note');
                  setBroadcastAcknowledged(true);
                }}
                className="h-9 text-xs"
              >
                Broadcast with the note
              </Button>
            </div>
          </div>
        )}

        {/* STEP 0: compose & share externally, or hand off to Engine flows */}
        {step === 'link' && (
          <div className="flex min-h-0 flex-1 flex-col space-y-4">
            {unavailableChoiceRow(audienceTab === 'engine')}
            {/* Audience tabs — the first decision is WHO this goes to */}
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1">
              {(
                [
                  {
                    key: 'client',
                    label: 'To Client',
                    desc: 'Showcase page with inquiry form',
                    icon: User,
                  },
                  {
                    key: 'agent',
                    label: 'To Co-Broker',
                    desc: 'Clean page, no inquiry forms',
                    icon: Handshake,
                  },
                  {
                    key: 'engine',
                    label: 'Send from Engine',
                    desc: 'Templates · greeting · catalog',
                    icon: Megaphone,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setAudienceTab(tab.key)}
                  className={`flex flex-col items-center gap-0.5 rounded-lg px-2 py-2 transition-all ${
                    audienceTab === tab.key
                      ? 'bg-primary/15 text-primary border-primary/40 border'
                      : 'border border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <tab.icon className="size-4" />
                  <span className="text-xs font-bold">{tab.label}</span>
                  <span className="hidden text-xs text-slate-500 sm:block">
                    {tab.desc}
                  </span>
                </button>
              ))}
            </div>

            {audienceTab !== 'engine' && (
              <div className="border-slate-850 space-y-4 rounded-xl border bg-slate-950/20 p-4">
                <p className="text-xs text-slate-400">
                  {audienceTab === 'agent'
                    ? 'Message for fellow agents — the link opens a clean detail page (full specs, photos, map — no inquiry forms), so they can present it to their clients independently.'
                    : 'Message for a buyer/client — the link opens your public showcase page with photos, map, and an inquiry form.'}
                </p>

                {/* Tone and detail */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    {audienceTab === 'client' && (
                      <div
                        role="radiogroup"
                        aria-label="Tone"
                        className="flex items-center gap-1.5"
                      >
                        <span className="text-xs font-semibold text-slate-300">
                          Tone
                        </span>
                        {SHARE_TONE_CHOICES.map((style) => (
                          <button
                            key={style.value}
                            type="button"
                            role="radio"
                            aria-checked={messageStyle === style.value}
                            onClick={() => setMessageStyle(style.value)}
                            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
                              messageStyle === style.value
                                ? 'bg-primary/10 border-primary/50 text-primary'
                                : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                            }`}
                          >
                            {style.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <div
                      role="radiogroup"
                      aria-label="Detail"
                      className="flex items-center gap-1.5"
                    >
                      <span className="text-xs font-semibold text-slate-300">
                        Detail
                      </span>
                      {SHARE_DETAIL_CHOICES.map((lvl) => (
                        <button
                          key={lvl.value}
                          type="button"
                          role="radio"
                          aria-checked={detailLevel === lvl.value}
                          title={lvl.hint}
                          onClick={() => setDetailLevel(lvl.value)}
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
                            detailLevel === lvl.value
                              ? 'bg-primary/10 border-primary/50 text-primary'
                              : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    {
                      SHARE_DETAIL_CHOICES.find((l) => l.value === detailLevel)
                        ?.hint
                    }
                  </p>
                </div>

                {audienceTab === 'agent' && (
                  <button
                    type="button"
                    onClick={() =>
                      setOfferInventoryOnboarding((value) => !value)
                    }
                    className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                      offerInventoryOnboarding
                        ? 'border-primary/50 bg-primary/10'
                        : 'border-slate-700 bg-slate-800/40 hover:border-slate-600'
                    }`}
                  >
                    {offerInventoryOnboarding ? (
                      <CheckSquare className="text-primary mt-0.5 size-4 shrink-0" />
                    ) : (
                      <Square className="mt-0.5 size-4 shrink-0 text-slate-500" />
                    )}
                    <span>
                      <span className="block text-xs font-bold text-slate-200">
                        Let them add and re-share this listing
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                        Adds a “Request ConvoReal invite” option. After
                        onboarding with the same WhatsApp number, this property
                        enters their Pending Review inventory with your source
                        attribution.
                      </span>
                    </span>
                  </button>
                )}

                {/* Editable message */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-300">
                      Message — tap to edit
                    </Label>
                    {messageDraft !== null ? (
                      <button
                        type="button"
                        onClick={() => setMessageDraft(null)}
                        className="flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300"
                      >
                        <RotateCcw className="size-3" />
                        Reset edits
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500">
                        Auto-generated from the listing
                      </span>
                    )}
                  </div>
                  <ClearableTextarea
                    ref={messageRef}
                    value={currentMessage}
                    onChange={(e) => setMessageDraft(e.target.value)}
                    rows={detailLevel === 'complete' ? 12 : 7}
                    className={`focus:ring-primary/50 focus:border-primary/50 w-full resize-y rounded-lg border bg-slate-800/50 px-3 py-2.5 text-xs text-slate-200 transition-colors duration-500 placeholder:text-slate-500 focus:ring-2 focus:outline-none ${
                      messageFlash
                        ? 'border-primary/70 bg-primary/10'
                        : 'border-slate-700'
                    }`}
                  />
                </div>

                {/* Unmask this share */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                  <div className="flex items-center gap-1.5">
                    <Lock className="size-3.5 text-amber-500" />
                    <Label className="text-xs font-semibold text-slate-300">
                      Unmask this share
                    </Label>
                    {grantBusy && (
                      <Loader2 className="size-3 animate-spin text-slate-500" />
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-500">
                    Off by default — the masked link is what turns a viewer into
                    a captured lead. Switch any on and this link opens unmasked,
                    with no request to approve. It expires on its own and you
                    can revoke it at any time.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[
                      {
                        key: 'location' as const,
                        icon: MapPin,
                        label: 'Exact location & map pin',
                        on: revealLocation,
                        toggle: () => setRevealLocation((v) => !v),
                        disabledHint: null,
                      },
                      {
                        key: 'documents' as const,
                        icon: FileText,
                        label:
                          propertyDocumentCount > 0
                            ? `Documents (${propertyDocumentCount})`
                            : 'Documents',
                        on: revealDocuments,
                        toggle: () => setRevealDocuments((v) => !v),
                        disabledHint:
                          propertyDocumentCount === 0 ? 'None uploaded' : null,
                      },
                      {
                        key: 'privateImages' as const,
                        icon: ImageIcon,
                        label:
                          propertyPrivateImageCount > 0
                            ? `Guarded photos (${propertyPrivateImageCount})`
                            : 'Guarded photos',
                        on: revealPrivateImages,
                        toggle: () => setRevealPrivateImages((v) => !v),
                        disabledHint:
                          propertyPrivateImageCount === 0
                            ? 'None marked'
                            : null,
                      },
                    ]
                      .filter((sw) => !sw.disabledHint)
                      .map((sw) => (
                        <button
                          key={sw.key}
                          type="button"
                          disabled={grantBusy || !canManageGrants}
                          onClick={sw.toggle}
                          className={`flex items-center gap-2 rounded-lg border p-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                            sw.on
                              ? 'border-primary/50 bg-primary/10 text-primary'
                              : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                          }`}
                        >
                          {sw.on ? (
                            <CheckSquare className="size-4 shrink-0" />
                          ) : (
                            <Square className="size-4 shrink-0" />
                          )}
                          <sw.icon className="size-3.5 shrink-0" />
                          <span className="truncate text-xs font-semibold">
                            {sw.label}
                          </span>
                        </button>
                      ))}
                  </div>
                  {(propertyDocumentCount === 0 ||
                    propertyPrivateImageCount === 0) && (
                    <p className="text-xs text-slate-500">
                      {propertyDocumentCount === 0 &&
                      propertyPrivateImageCount === 0
                        ? 'No documents or guarded photos on this listing yet.'
                        : propertyDocumentCount === 0
                          ? 'No documents on this listing yet.'
                          : 'No guarded photos on this listing yet.'}{' '}
                      <Link
                        href={`/inventory?propertyId=${property.id}`}
                        onClick={() => onOpenChange(false)}
                        className="text-primary font-semibold hover:underline"
                      >
                        Open the listing to add them
                      </Link>
                    </p>
                  )}
                  {/* Expiry — changing it after a key exists revokes that
                      key; the next copy or send mints a fresh one. */}
                  <div className="flex items-center gap-2 pt-0.5">
                    <span className="shrink-0 text-xs font-semibold text-slate-400">
                      Expires after
                    </span>
                    <div className="flex gap-1">
                      {SHARE_GRANT_TTL_CHOICES.map((choice) => (
                        <button
                          key={choice.key}
                          type="button"
                          disabled={grantBusy || !canManageGrants}
                          onClick={() => setGrantTtl(choice.key)}
                          className={`rounded-md border px-2 py-1 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                            grantTtl === choice.key
                              ? 'border-primary/50 bg-primary/10 text-primary'
                              : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                          }`}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {linkGrant ? (
                    <p className="text-xs font-medium text-emerald-400">
                      This link is unmasked. Sending it to a contact below gives
                      them their own key, revocable on its own.
                    </p>
                  ) : unmasked ? (
                    <p className="text-xs font-medium text-amber-400">
                      Nothing is unmasked yet. The key is created the first time
                      you copy, preview or send this link, so switching an
                      option back off leaves nothing to revoke.
                    </p>
                  ) : null}

                  {/* Live keys on this listing — including any minted in an
                      earlier session, so nothing stays unmasked unnoticed. */}
                  {grantsLoadFailed && (
                    <LoadError
                      what="the active unmasked links on this listing"
                      onRetry={bumpGrants}
                    />
                  )}
                  {activeGrants && activeGrants.length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
                      <p className="text-xs font-bold tracking-wider text-slate-400 uppercase">
                        Active unmasked links ({activeGrants.length})
                      </p>
                      {activeGrants.map((g) => {
                        const reveals = [
                          g.reveal_location && 'location',
                          g.reveal_documents && 'documents',
                          g.reveal_private_images && 'photos',
                        ].filter(Boolean) as string[];
                        const isCurrent = linkGrant?.id === g.id;
                        return (
                          <div
                            key={g.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="flex items-center gap-1.5 truncate text-xs font-bold text-white">
                                <span className="truncate">
                                  {g.contact
                                    ? g.contact.name || g.contact.phone
                                    : 'Generic link'}
                                </span>
                                {isCurrent && (
                                  <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-xs font-bold text-emerald-400">
                                    THIS SHARE
                                  </span>
                                )}
                              </p>
                              <p className="truncate text-xs font-medium text-slate-500">
                                {reveals.join(' · ')} · expires{' '}
                                {formatDistanceToNowStrict(
                                  new Date(g.expires_at),
                                  {
                                    addSuffix: true,
                                  }
                                )}
                                {g.view_count > 0
                                  ? ` · ${g.view_count} open${g.view_count > 1 ? 's' : ''}`
                                  : ' · not opened yet'}
                              </p>
                            </div>
                            {confirmRevokeId === g.id ? (
                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirmRevokeId(null)}
                                  className="h-7 px-2 text-xs text-slate-400 hover:text-white"
                                >
                                  Keep
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={revokingGrantId !== null}
                                  onClick={() => {
                                    setConfirmRevokeId(null);
                                    void handleRevokeGrant(g);
                                  }}
                                  className="h-7 bg-rose-600 px-2 text-xs font-bold text-white hover:bg-rose-500"
                                >
                                  <Ban className="size-3" />
                                  Revoke now
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  revokingGrantId !== null || !canManageGrants
                                }
                                onClick={() => setConfirmRevokeId(g.id)}
                                className="h-7 shrink-0 border-rose-900/60 px-2 text-xs font-bold text-rose-400 hover:bg-rose-950/40 hover:text-rose-300"
                              >
                                {revokingGrantId === g.id ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Ban className="size-3" />
                                )}
                                Revoke
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Direct share targets */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-semibold text-slate-300">
                      More ways to send
                    </Label>
                    <span className="flex items-center gap-1 text-xs text-slate-500">
                      <ImageIcon className="size-3" />
                      Cover photo attaches on mobile; on desktop the link
                      preview shows it — or use Copy Photo.
                    </span>
                  </div>
                  {(() => {
                    const targetsFor = (share: {
                      url: string;
                      message: string;
                    }) =>
                      buildShareTargets(
                        share.message,
                        share.url,
                        property.title || 'Property Details'
                      );
                    return (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          onClick={() =>
                            shareGenerically(
                              (share, pending) =>
                                openInTab(targetsFor(share).telegram, pending),
                              true
                            )
                          }
                          className="flex h-9 items-center gap-1.5 bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700"
                        >
                          <Send className="size-3.5" />
                          Telegram
                        </Button>
                        <Button
                          onClick={() =>
                            shareGenerically((share) => {
                              window.location.href = targetsFor(share).email;
                            })
                          }
                          variant="outline"
                          className="flex h-9 items-center gap-1.5 border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                        >
                          <Mail className="size-3.5" />
                          Email
                        </Button>
                        <Button
                          onClick={() =>
                            shareGenerically((share) => {
                              window.location.href = targetsFor(share).sms;
                            })
                          }
                          variant="outline"
                          className="flex h-9 items-center gap-1.5 border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                        >
                          <Smartphone className="size-3.5" />
                          SMS
                        </Button>
                        <Button
                          disabled={copyingPhoto}
                          onClick={async () => {
                            // Clipboard images must be PNG in Chromium — convert
                            // the (usually JPEG) cover photo via canvas first.
                            // Photoless listings fall back to a branded flyer.
                            setCopyingPhoto(true);
                            try {
                              const file = await fetchCoverImageFile();
                              if (!file) {
                                toast.error(
                                  'Could not prepare a photo for this listing.'
                                );
                                return;
                              }
                              const bitmap = await createImageBitmap(file);
                              const canvas = document.createElement('canvas');
                              canvas.width = bitmap.width;
                              canvas.height = bitmap.height;
                              canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
                              const pngBlob = await new Promise<Blob>(
                                (resolve, reject) =>
                                  canvas.toBlob(
                                    (b) =>
                                      b
                                        ? resolve(b)
                                        : reject(new Error('convert failed')),
                                    'image/png'
                                  )
                              );
                              await navigator.clipboard.write([
                                new ClipboardItem({ 'image/png': pngBlob }),
                              ]);
                              toast.success(
                                'Photo copied — paste it into the chat with Ctrl/Cmd+V.'
                              );
                            } catch {
                              toast.error(
                                'Could not copy the photo — your browser may not support image clipboard.'
                              );
                            } finally {
                              setCopyingPhoto(false);
                            }
                          }}
                          variant="outline"
                          className="flex h-9 items-center gap-1.5 border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                        >
                          {copyingPhoto ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <ImageIcon className="size-3.5" />
                          )}
                          Copy Photo
                        </Button>
                        {preSelectedContactId && (
                          <Button
                            onClick={async () => {
                              const contact = contacts.find(
                                (row) => row.id === preSelectedContactId
                              );
                              if (!contact) return;
                              let token: string | null;
                              try {
                                token = await ensureContactGrant(contact.id);
                              } catch (err) {
                                unmaskFailed(err, null);
                                return;
                              }
                              const trackedMessage = buildPersonalMessage(
                                contact,
                                token
                              );
                              const shareData: ShareData = {
                                title: property.title || 'Property Details',
                                text: trackedMessage,
                              };
                              // Attach the cover photo when the platform supports file sharing.
                              const file = await fetchCoverImageFile();
                              if (
                                file &&
                                typeof navigator !== 'undefined' &&
                                'canShare' in navigator &&
                                navigator.canShare({ files: [file] })
                              ) {
                                shareData.files = [file];
                              }
                              if (
                                typeof navigator !== 'undefined' &&
                                navigator.share
                              ) {
                                try {
                                  await navigator.share(shareData);
                                } catch (err) {
                                  if ((err as Error).name !== 'AbortError') {
                                    if (shareData.files) {
                                      try {
                                        await navigator.share({
                                          title: shareData.title,
                                          text: shareData.text,
                                        });
                                      } catch (fallbackErr) {
                                        if (
                                          (fallbackErr as Error).name !==
                                          'AbortError'
                                        ) {
                                          toast.error('Failed to share');
                                        }
                                      }
                                    } else {
                                      toast.error('Failed to share');
                                    }
                                  }
                                }
                              } else {
                                await navigator.clipboard.writeText(
                                  trackedMessage
                                );
                                toast.success(
                                  'Copied! Your browser does not support native sharing.'
                                );
                              }
                            }}
                            variant="outline"
                            className="flex h-9 items-center gap-1.5 border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                          >
                            <Share2 className="size-3.5" />
                            More apps…
                          </Button>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {!property.is_published && audienceTab === 'client' && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-400">
                    <span className="text-xs">⚠️</span>
                    <div>
                      <span className="block font-bold">
                        Listing is Private / Unpublished
                      </span>
                      To allow public visitors to view this showcase page, make
                      sure the property is set to <strong>Published</strong> on
                      the inventory page.
                    </div>
                  </div>
                )}

                {/* Send personally — per-contact tracked links */}
                <div
                  ref={personalShareSectionRef}
                  className="space-y-2.5 border-t border-slate-800 pt-3"
                >
                  <Label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                    <UserCheck className="text-primary size-3.5" />
                    Send personally (tracked)
                  </Label>
                  <p className="text-xs font-medium text-slate-500">
                    {audienceTab === 'agent' ? (
                      <>
                        Registered ConvoReal agents can receive the listing
                        directly in their review queue. Approval adds it to
                        their inventory with your source attribution intact.
                      </>
                    ) : (
                      <>
                        Each contact gets this same message with their own link,
                        so every open, photo swipe, and map click shows up{' '}
                        <strong className="text-slate-400">by name</strong> in
                        Showcase Pulse — no more Anonymous Guests.
                      </>
                    )}
                  </p>

                  <div className="relative">
                    <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      placeholder="Search contacts by name or phone..."
                      value={personalSearch}
                      onChange={(e) => setPersonalSearch(e.target.value)}
                      className="focus:ring-primary h-9 w-full rounded-lg border border-slate-800 bg-slate-900 pr-7 pl-8 text-xs text-white placeholder:text-slate-500 focus:ring-1 focus:outline-none"
                    />
                    {personalSearch && (
                      <button
                        type="button"
                        onClick={() => setPersonalSearch('')}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </div>

                  {audienceTab !== 'agent' && (
                    <QuickAddContact
                      query={personalSearch}
                      onCreated={(created) => void addQuickContact(created)}
                    />
                  )}

                  {loadingContacts && contacts.length === 0 ? (
                    <div className="space-y-2">
                      {[1, 2, 3].map((i) => (
                        <div
                          key={i}
                          className="h-10 animate-pulse rounded-lg bg-slate-900"
                        />
                      ))}
                    </div>
                  ) : personalContacts.length === 0 ? (
                    <p className="py-3 text-center text-xs font-medium text-slate-500">
                      {contacts.length === 0
                        ? 'No active contacts yet'
                        : 'No matching contacts found'}
                    </p>
                  ) : (
                    <div className="max-h-56 scrollbar-thin scrollbar-thumb-slate-800 space-y-1.5 overflow-y-auto pr-0.5">
                      {!personalSearch.trim() && (
                        <p className="text-xs font-semibold text-slate-400">
                          Recently contacted
                        </p>
                      )}
                      {personalContacts.slice(0, 50).map((contact) => (
                        <div
                          key={contact.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <span className="flex items-center gap-1.5 truncate text-xs font-bold text-white">
                              <span className="truncate">
                                {hasRealName(contact)
                                  ? contact.name
                                  : contact.phone}
                              </span>
                              <NameTagBadge tag={contact.name_tag} />
                            </span>
                            {hasRealName(contact) && (
                              <span className="block truncate text-xs font-medium text-slate-500">
                                📞 {contact.phone}
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {audienceTab === 'agent' &&
                              contact.classification === 'Agent' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={inventorySharingContactId !== null}
                                  onClick={() =>
                                    void handleInventoryShare(contact)
                                  }
                                  title="Add to this agent's ConvoReal review queue"
                                  className="border-primary/40 bg-primary/10 hover:bg-primary/20 text-primary flex h-7 items-center gap-1 px-2.5 text-xs"
                                >
                                  {inventorySharingContactId === contact.id ? (
                                    <Loader2 className="size-3 animate-spin" />
                                  ) : (
                                    <FolderInput className="size-3" />
                                  )}
                                  Inventory
                                </Button>
                              )}
                            <Button
                              size="sm"
                              disabled={openingChatId !== null}
                              onClick={() => handleWhatsAppPersonal(contact)}
                              className="flex h-7 items-center gap-1 bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-500"
                            >
                              {openingChatId === contact.id ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Smartphone className="size-3" />
                              )}
                              WhatsApp
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleCopyPersonal(contact)}
                              title="Copy the personalised message + tracked link"
                              className="text-slate-350 flex h-7 items-center gap-1 border-slate-800 px-2 text-xs hover:bg-slate-800"
                            >
                              {copiedPersonalId === contact.id ? (
                                <Check className="size-3 text-emerald-400" />
                              ) : (
                                <Copy className="size-3" />
                              )}
                            </Button>
                          </div>
                        </div>
                      ))}
                      {!personalSearch.trim() &&
                        reachableContacts.length >
                          DEFAULT_SHARE_RECIPIENT_COUNT && (
                          <p className="pt-1 text-center text-xs font-medium text-slate-500">
                            Search to find any of your{' '}
                            {reachableContacts.length} contacts
                          </p>
                        )}
                      {personalContacts.length > 50 && (
                        <p className="pt-1 text-center text-xs font-medium text-slate-500">
                          Showing the first 50. Refine the search to find
                          others.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {audienceTab === 'engine' && (
              <>
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-white uppercase">
                    👋 Send Interactive Greeting First
                  </h3>
                  <p className="text-xs text-slate-400">
                    Sends a welcome greeting with quick reply buttons first. If
                    the contact clicks{' '}
                    <strong className="text-primary font-semibold">
                      &quot;Sure, please send&quot;
                    </strong>
                    , the Engine will automatically share the full property
                    details.
                  </p>
                  <div className="flex justify-end">
                    <Button
                      onClick={() => {
                        setShareMode('greeting');
                        setBroadcastStep('matches');
                      }}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground flex h-9 cursor-pointer items-center gap-1.5 text-xs font-semibold"
                    >
                      <Share2 className="size-3.5" />
                      Select Contacts & Send Greeting
                    </Button>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-white uppercase">
                    💬 Share via WhatsApp Templates
                  </h3>
                  <p className="text-xs text-slate-400">
                    Want to send structured, approved WhatsApp messages to
                    matching leads and contacts? Proceed to our WhatsApp
                    template sharing flow.
                  </p>
                  <div className="flex justify-end">
                    <Button
                      onClick={() => {
                        setShareMode('template');
                        setBroadcastStep('matches');
                      }}
                      className="flex h-9 cursor-pointer items-center gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Users className="size-3.5" />
                      Select Contacts & Share on WhatsApp
                    </Button>
                  </div>
                </div>

                {catalogId && (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-white uppercase">
                        🛍️ Share as WhatsApp Product Card
                      </h3>
                      <div className="flex items-center gap-2">
                        <span className="text-xs">
                          {metaCatalogSyncedAt && !metaCatalogError ? (
                            indexingTimeLeft > 0 ? (
                              <span className="font-medium text-amber-400">
                                ● Indexing in Progress
                              </span>
                            ) : (
                              <span className="font-medium text-emerald-400">
                                ● Synced to Catalog
                              </span>
                            )
                          ) : metaCatalogError ? (
                            <span
                              className="font-medium text-red-400"
                              title={metaCatalogError}
                            >
                              ● Sync Failed
                            </span>
                          ) : (
                            <span className="font-medium text-amber-400">
                              ● Not Synced
                            </span>
                          )}
                        </span>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={async () => {
                            if (syncingCatalog) return;
                            setSyncingCatalog(true);
                            try {
                              const res = await fetch(
                                `/api/properties/${property.id}/sync-catalog`,
                                {
                                  method: 'POST',
                                }
                              );
                              const data = await res.json();
                              if (!res.ok) {
                                throw new Error(
                                  data.error || 'Failed to sync to catalog'
                                );
                              }
                              toast.success(
                                'Successfully synced property details to Meta Catalog.'
                              );
                              setMetaCatalogSyncedAt(
                                data.synced_at || new Date().toISOString()
                              );
                              setMetaCatalogError(null);
                              if (onSaved) onSaved();
                            } catch (err: unknown) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Sync failed';
                              toast.error(msg);
                              setMetaCatalogError(msg);
                              setMetaCatalogSyncedAt(null);
                            } finally {
                              setSyncingCatalog(false);
                            }
                          }}
                          disabled={syncingCatalog}
                          className="hover:bg-slate-850 h-7 border-slate-800 px-2.5 text-xs"
                        >
                          {syncingCatalog ? (
                            <>
                              <Loader2 className="mr-1 size-3 animate-spin" />
                              Syncing
                            </>
                          ) : (
                            'Sync Now'
                          )}
                        </Button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-400">
                      Send this property as an interactive catalog product card
                      directly inside WhatsApp chat. This provides a direct
                      shopping experience with inline image, details, and price.
                    </p>

                    {currencyLoadFailed && (
                      <div className="rounded-lg border border-red-500/25 bg-red-500/10 p-2.5 text-[11px] text-red-400">
                        Could not load your price currency, so the product card
                        can&apos;t be sent. Reopen this dialog to try again.
                      </div>
                    )}

                    {indexingTimeLeft > 0 && (
                      <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-2.5 text-xs text-amber-400">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-amber-400" />
                        <div>
                          Meta Catalog is indexing the product. Ready to share
                          in{' '}
                          <strong className="font-mono">
                            {indexingTimeLeft}s
                          </strong>
                          .
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <Button
                        onClick={() => {
                          setShareMode('catalog');
                          setBroadcastStep('matches');
                        }}
                        disabled={
                          !metaCatalogSyncedAt ||
                          !!metaCatalogError ||
                          indexingTimeLeft > 0 ||
                          syncingCatalog ||
                          currencyLoadFailed
                        }
                        className="bg-primary hover:bg-primary/90 text-primary-foreground flex h-9 cursor-pointer items-center gap-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Smartphone className="size-3.5" />
                        {indexingTimeLeft > 0
                          ? `Indexing (${indexingTimeLeft}s)`
                          : 'Select Contacts & Send Product Card'}
                      </Button>
                    </div>
                  </div>
                )}

                {onPromote && (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-white uppercase">
                      <Megaphone className="size-3.5" />
                      Promote as a WhatsApp ad
                    </h3>
                    <p className="text-xs text-slate-400">
                      Run a paid Click-to-WhatsApp Meta ad for this listing.
                      Each click opens a WhatsApp chat with you.
                    </p>
                    <div className="flex justify-end">
                      <Button
                        onClick={() => {
                          onOpenChange(false);
                          onPromote(property);
                        }}
                        className="flex h-9 items-center gap-1.5 bg-gradient-to-r from-fuchsia-600 to-violet-600 px-4 text-xs font-semibold text-white hover:from-fuchsia-700 hover:to-violet-700"
                      >
                        <Megaphone className="size-3.5" />
                        Set up the ad
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}

            {audienceTab === 'engine' ? (
              <div className="flex justify-end border-t border-slate-800 pt-3.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  className="hover:bg-slate-850 h-9 border-slate-800 text-xs text-slate-300"
                >
                  Close
                </Button>
              </div>
            ) : (
              <div
                data-testid="share-send-bar"
                className="sticky bottom-0 z-10 -mx-4 space-y-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3 backdrop-blur"
              >
                {unansweredChats.length > 0 && (
                  <div
                    role="group"
                    aria-label="Chats opened in your WhatsApp"
                    className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5"
                  >
                    <div className="max-h-32 space-y-2 overflow-y-auto">
                      {unansweredChats.map(({ contact }) => (
                        <div
                          key={contact.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <p className="min-w-0 flex-1 text-xs font-bold text-white">
                            {personalShareQuestion(
                              hasRealName(contact)
                                ? (contact.name ?? '')
                                : (contact.phone ?? 'them')
                            )}
                          </p>
                          <div className="flex shrink-0 gap-1.5">
                            <Button
                              size="sm"
                              onClick={() => answerOpenedChat(contact.id, true)}
                              className="h-7 bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-500"
                            >
                              {PERSONAL_SHARE_SENT}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                answerOpenedChat(contact.id, false)
                              }
                              className="h-7 border-slate-700 px-2.5 text-xs text-slate-300 hover:bg-slate-800"
                            >
                              {PERSONAL_SHARE_NOT_SENT}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400">
                      {PERSONAL_SHARE_HINT}
                    </p>
                  </div>
                )}
                {(grantBusy || unmasked) && (
                  <p
                    className={`flex items-center gap-1.5 text-xs font-medium ${
                      linkGrant ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {grantBusy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : linkGrant ? (
                      <LockOpen className="size-3.5" />
                    ) : (
                      <Lock className="size-3.5" />
                    )}
                    {grantBusy
                      ? 'Creating the unmasked key…'
                      : linkGrant
                        ? 'Unmasked key is live for this link.'
                        : 'Unmasked on first copy, preview or send. Nothing is live yet.'}
                  </p>
                )}
                <div className="flex gap-2">
                  <Input
                    readOnly
                    aria-label="Share link"
                    value={displayUrl}
                    onCopy={(event) => {
                      if (!unmasked || linkGrant) return;
                      event.preventDefault();
                      copyShareLink();
                    }}
                    className="h-9 flex-1 border-slate-700 bg-slate-800/50 font-mono text-xs text-slate-300 select-all"
                  />
                  <Button
                    disabled={grantBusy}
                    onClick={copyShareLink}
                    variant="outline"
                    className="flex h-9 shrink-0 items-center gap-1.5 border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    {copiedLink ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    Link
                  </Button>
                  <Button
                    disabled={grantBusy}
                    onClick={() =>
                      shareGenerically(
                        (share, pending) => openInTab(share.url, pending),
                        true
                      )
                    }
                    variant="outline"
                    className="flex h-9 shrink-0 items-center gap-1.5 border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <ExternalLink className="size-3.5" />
                    Preview
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={openingChatId !== null}
                    onClick={() => {
                      const preselected = contacts.find(
                        (contact) => contact.id === preSelectedContactId
                      );
                      if (preselected) {
                        handleWhatsAppPersonal(preselected);
                        return;
                      }
                      personalShareSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                      toast.info(
                        'Choose the recipient below so their Showcase link is tracked.'
                      );
                    }}
                    className="flex h-9 items-center gap-1.5 bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="size-3.5" />
                    WhatsApp
                  </Button>
                  <Button
                    disabled={grantBusy}
                    onClick={() =>
                      shareGenerically(async (share) => {
                        await navigator.clipboard.writeText(share.message);
                        setCopiedMessage(true);
                        toast.success(
                          'Message + link copied! Paste it in any app.'
                        );
                        setTimeout(() => setCopiedMessage(false), 2000);
                      })
                    }
                    variant="outline"
                    className="flex h-9 items-center gap-1.5 border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                  >
                    {copiedMessage ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    {copiedMessage ? 'Copied!' : 'Copy Message'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onOpenChange(false)}
                    className="hover:bg-slate-850 ml-auto h-9 border-slate-800 text-xs text-slate-300"
                  >
                    Close
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 1: Audience & Matches */}
        {step === 'matches' && (
          <div className="animate-fade-in flex min-h-0 flex-1 flex-col space-y-4">
            {unavailableChoiceRow(true)}
            {/* Search Input */}
            <div className="relative">
              <Input
                clearable={false}
                placeholder="Search contacts by name or phone number..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 border-slate-800 bg-slate-900 pr-8 pl-9 text-xs text-slate-200 placeholder:text-slate-500"
              />
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {/* One click: everyone who engaged with another listing.
              Matching answers who fits this property; this answers who
              already asked about a comparable one. */}
            <ListingAudiencePicker
              accountId={accountId}
              loadedContacts={contacts}
              initialOpen={openListingAudience}
              onSelect={addContactsToSelection}
            />

            {appliedAudience && (
              <div className="border-primary/30 bg-primary/10 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5">
                <UserCheck className="text-primary mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white">
                    {appliedAudience.ids.length} contact
                    {appliedAudience.ids.length === 1 ? '' : 's'} from{' '}
                    {audienceListingLabel(appliedAudience.listing)} selected
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Everyone who enquired about or viewed that listing is ticked
                    below.
                    {appliedAudience.unreachable > 0 &&
                      ` ${appliedAudience.unreachable} skipped — no WhatsApp number.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={undoAppliedAudience}
                  className="text-primary hover:text-primary/80 shrink-0 cursor-pointer text-xs font-bold"
                >
                  Undo
                </button>
              </div>
            )}

            {property && (
              <ListingBuyersPicker
                accountId={accountId}
                excludePropertyId={property.id}
                criteria={matchCriteriaParam(matchCriteria)}
                onSelect={addListingBuyersToSelection}
              />
            )}

            {appliedListingBuyers && (
              <div className="border-primary/30 bg-primary/10 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5">
                <UserCheck className="text-primary mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white">
                    {appliedListingBuyers.ids.length > 0
                      ? `${appliedListingBuyers.ids.length} buyer${appliedListingBuyers.ids.length === 1 ? '' : 's'} from ${appliedListingBuyers.listings} other listing${appliedListingBuyers.listings === 1 ? '' : 's'} selected`
                      : `None of the buyers from ${appliedListingBuyers.listings} other listing${appliedListingBuyers.listings === 1 ? '' : 's'} match this listing`}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Only buyers who match this listing are ticked, scored
                    against it.
                    {appliedListingBuyers.offered.length > 0 &&
                      ` ${appliedListingBuyers.offered.length} who don't match it are listed below, unticked.`}
                    {appliedListingBuyers.failed > 0 &&
                      ` ${appliedListingBuyers.failed} listing${appliedListingBuyers.failed === 1 ? '' : 's'} could not be loaded.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={undoAppliedListingBuyers}
                  className="text-primary hover:text-primary/80 shrink-0 cursor-pointer text-xs font-bold"
                >
                  Undo
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-400">
                Match on
              </span>
              {MATCH_CRITERIA.map((criterion) => {
                const active = matchCriteria.includes(criterion);
                return (
                  <button
                    key={criterion}
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    onClick={() =>
                      setMatchCriteria((prev) =>
                        toggleMatchCriterion(prev, criterion)
                      )
                    }
                    className={`flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-all ${
                      active
                        ? 'border-primary bg-primary/15 text-primary font-bold'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    {active && <Check className="size-3" />}
                    {MATCH_CRITERION_LABELS[criterion]}
                  </button>
                );
              })}
              {matchCriteriaSummary(matchCriteria) && (
                <span className="text-xs text-slate-500">
                  {matchCriteriaSummary(matchCriteria)}
                </span>
              )}
            </div>

            {/* Action Bar / Matching Status */}
            <div className="border-slate-850 flex flex-col justify-between gap-3 rounded-xl border bg-slate-950/20 p-3.5 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
                  <span>
                    {searchQuery.trim()
                      ? `Found ${displayedContacts.length} search result${displayedContacts.length === 1 ? '' : 's'}`
                      : displayedContacts.length === 0
                        ? '0 matching contacts found'
                        : `Found ${displayedContacts.length} matching contact${displayedContacts.length === 1 ? '' : 's'}`}
                  </span>
                  {loadingContacts && (
                    <span className="flex items-center gap-1 font-normal text-slate-500">
                      <Loader2 className="text-primary size-3 animate-spin" />
                      updating...
                    </span>
                  )}
                </div>
                <div className="inline-flex items-center rounded border border-slate-800 bg-slate-900 p-0.5">
                  {(
                    [
                      { key: 'buyers', label: 'Buyers' },
                      { key: 'agents', label: 'Agents' },
                      { key: 'all', label: 'All' },
                    ] as const
                  ).map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleAudienceChange(key)}
                      className={`cursor-pointer rounded px-2 py-0.5 text-xs transition-all ${
                        matchAudience === key
                          ? 'bg-primary/15 text-primary font-bold'
                          : 'text-slate-450 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3">
                {displayedContacts.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAllContacts}
                    className="text-primary hover:text-primary/80 flex cursor-pointer items-center gap-1 text-xs font-bold"
                  >
                    {displayedContacts.every((m) =>
                      selectedContactIds.includes(m.contact.id)
                    ) ? (
                      <>
                        <CheckSquare className="size-3.5" /> Deselect All
                      </>
                    ) : (
                      <>
                        <Square className="size-3.5" /> Select All (
                        {displayedContacts.length})
                      </>
                    )}
                  </button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setShowAddFresh(!showAddFresh)}
                  className="hover:bg-slate-850 flex h-7 items-center gap-1 rounded border-slate-800 px-2.5 text-xs text-slate-300"
                >
                  {showAddFresh ? (
                    <X className="size-3" />
                  ) : (
                    <UserPlus className="text-primary size-3" />
                  )}
                  {showAddFresh ? 'Cancel' : 'Add Fresh Contact'}
                </Button>
              </div>
            </div>

            {/* Collapsible Add Fresh Contact Form */}
            {showAddFresh && (
              <form
                onSubmit={handleAddFreshContact}
                className="animation-fade-in space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/30 p-4"
              >
                <h4 className="flex items-center gap-1 text-xs font-bold tracking-wider text-white uppercase">
                  <UserPlus className="text-primary size-3.5" /> Add New Contact
                  Details
                </h4>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="space-y-1">
                    <Label
                      htmlFor="fresh-name"
                      className="text-xs font-semibold text-slate-400"
                    >
                      Full Name
                    </Label>
                    <Input
                      id="fresh-name"
                      placeholder="e.g. John Doe"
                      value={freshName}
                      onChange={(e) => setFreshName(e.target.value)}
                      className="placeholder:text-slate-650 h-8.5 border-slate-800 bg-slate-900 text-xs text-slate-200"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor="fresh-phone"
                      className="text-xs font-semibold text-slate-400"
                    >
                      Phone Number *
                    </Label>
                    <Input
                      id="fresh-phone"
                      placeholder="e.g. 9876543210"
                      value={freshPhone}
                      onChange={(e) => setFreshPhone(e.target.value)}
                      required
                      className="placeholder:text-slate-650 h-8.5 border-slate-800 bg-slate-900 text-xs text-slate-200"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor="fresh-classification"
                      className="text-xs font-semibold text-slate-400"
                    >
                      Classification
                    </Label>
                    <select
                      id="fresh-classification"
                      value={freshClassification}
                      onChange={(e) =>
                        setFreshClassification(
                          e.target.value as 'Buyer' | 'Agent'
                        )
                      }
                      className="focus:ring-primary flex h-8.5 w-full rounded-md border border-slate-800 bg-slate-900 px-3 text-xs font-medium text-slate-200 focus:ring-2 focus:outline-none"
                    >
                      <option value="Buyer">Buyer (Lead)</option>
                      <option value="Agent">Agent (Collaborator)</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end pt-1">
                  <Button
                    type="submit"
                    disabled={addingFresh}
                    className="bg-primary hover:bg-primary/95 text-primary-foreground h-8 px-4 text-xs font-semibold"
                  >
                    {addingFresh ? (
                      <>
                        <Loader2 className="mr-1.5 size-3 animate-spin" />{' '}
                        Saving...
                      </>
                    ) : (
                      <>
                        <Plus className="mr-1 size-3" /> Save & Select Contact
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {/* Matching Contacts List */}
            <div className="max-h-[350px] space-y-2.5 overflow-y-auto pr-1">
              {loadingContacts &&
              contacts.length === 0 &&
              !searchQuery.trim() ? (
                <div className="flex items-center justify-center py-16 text-sm text-slate-500">
                  <Loader2 className="text-primary mr-2 size-6 animate-spin" />
                  Scanning database & applying matching logic...
                </div>
              ) : displayedContacts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 py-16 text-center">
                  <Users className="mx-auto mb-2 size-8 text-slate-600" />
                  {searchQuery.trim() ? (
                    <>
                      <p className="text-sm font-semibold text-slate-400">
                        No contacts match &ldquo;{searchQuery.trim()}&rdquo;
                      </p>
                      <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
                        Try a different name or phone number
                        {matchAudience !== 'all'
                          ? ', switch the audience to "All" above,'
                          : ''}{' '}
                        or add a fresh contact inline to share.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-slate-400">
                        No matching profiles found
                      </p>
                      <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
                        This inventory listing doesn&apos;t align with any
                        client&apos;s budget or location preferences. Search by
                        name or phone to find a specific contact, or add a fresh
                        contact inline to share.
                      </p>
                    </>
                  )}
                </div>
              ) : (
                displayedContacts.map(({ contact: c, score, details }) => (
                  <MatchTargetRow
                    key={c.id}
                    name={c.name || 'Unnamed'}
                    detail={c.phone}
                    inquiries={(inquiriesByContact.get(c.id) ?? []).map(
                      inquiredPropertyLabel
                    )}
                    scoreLabel={score > 0 ? `${score}% Match` : 'Not a match'}
                    tone={
                      score >= 70 ? 'strong' : score >= 30 ? 'fair' : 'weak'
                    }
                    badges={
                      <>
                        <NameTagBadge tag={c.name_tag} />
                        <span
                          className={`py-0.2 inline-flex shrink-0 items-center rounded px-1.5 text-xs font-bold ${
                            c.classification === 'Buyer'
                              ? 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                              : 'border border-sky-500/20 bg-sky-500/10 text-sky-400'
                          }`}
                        >
                          {c.classification}
                        </span>
                      </>
                    }
                    chips={
                      score > 0 ? <MatchDetailChips details={details} /> : null
                    }
                    selected={selectedContactIds.includes(c.id)}
                    onToggle={() => toggleContactSelection(c.id)}
                    sharedLabel={sharedAtLabel(
                      sharedContactsQuery.data?.get(c.id)
                    )}
                  />
                ))
              )}
            </div>

            {/* Bottom Actions */}
            <div className="mt-auto flex items-center justify-between gap-3 border-t border-slate-800 pt-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setBroadcastStep('link')}
                className="hover:bg-slate-850 flex h-9 shrink-0 items-center gap-1 border-slate-800 text-xs text-slate-300"
              >
                <ArrowLeft className="size-3.5" /> Back
              </Button>

              <div className="flex items-center gap-2">
                {shareMode === 'greeting' ? (
                  <Button
                    type="button"
                    disabled={
                      selectedContactIds.length === 0 || sendingBroadcast
                    }
                    onClick={handleSendGreetingBroadcast}
                    className="flex h-9 items-center gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    {sendingBroadcast ? (
                      <>
                        <Loader2 className="mr-1 size-3.5 animate-spin" />{' '}
                        Sending...
                      </>
                    ) : (
                      <>
                        <Send className="size-3.5" />
                        Send Greeting Message ({selectedContactIds.length})
                      </>
                    )}
                  </Button>
                ) : shareMode === 'catalog' ? (
                  <Button
                    type="button"
                    disabled={
                      selectedContactIds.length === 0 ||
                      sendingBroadcast ||
                      indexingTimeLeft > 0 ||
                      currencyLoadFailed
                    }
                    onClick={handleSendCatalogBroadcast}
                    className="flex h-9 items-center gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    {sendingBroadcast ? (
                      <>
                        <Loader2 className="mr-1 size-3.5 animate-spin" />{' '}
                        Sending...
                      </>
                    ) : (
                      <>
                        <Send className="size-3.5" />
                        {indexingTimeLeft > 0
                          ? `Indexing (${indexingTimeLeft}s)`
                          : `Send Product Card (${selectedContactIds.length})`}
                      </>
                    )}
                  </Button>
                ) : (
                  <>
                    {selectedTemplate && (
                      <span
                        className="mr-1.5 hidden max-w-[200px] truncate text-xs text-slate-400 italic md:inline"
                        title={`Template: ${selectedTemplate.name}`}
                      >
                        Template: {selectedTemplate.name}
                      </span>
                    )}

                    <Button
                      type="button"
                      disabled={
                        selectedContactIds.length === 0 || !selectedTemplate
                      }
                      variant="outline"
                      onClick={() => setBroadcastStep('configure')}
                      className="flex h-9 items-center gap-1 border-slate-800 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Configure & Review
                    </Button>

                    <Button
                      type="button"
                      disabled={
                        selectedContactIds.length === 0 ||
                        !selectedTemplate ||
                        sendingBroadcast
                      }
                      onClick={handleSendBroadcast}
                      className="flex h-9 items-center gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      {sendingBroadcast ? (
                        <>
                          <Loader2 className="mr-1 size-3.5 animate-spin" />{' '}
                          Sending...
                        </>
                      ) : (
                        <>
                          <Send className="size-3.5" />
                          Send Directly ({selectedContactIds.length})
                        </>
                      )}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Configure Broadcast Message */}
        {step === 'configure' && (
          <div className="space-y-4">
            {unavailableChoiceRow(true)}
            <div className="mb-2 flex items-center gap-2 border-b border-slate-800 pb-2.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setBroadcastStep('matches')}
                className="h-8 w-8 p-0 text-slate-400 hover:text-white"
              >
                <ArrowLeft className="size-4" />
              </Button>
              <div className="text-sm font-semibold text-white">
                Configure Broadcast Parameters
              </div>
            </div>

            {/* Template select */}
            <div className="space-y-1.5">
              <Label
                htmlFor="broadcast-template"
                className="text-xs text-slate-300"
              >
                WhatsApp Message Template
              </Label>
              {loadingTemplates ? (
                <div className="flex items-center gap-1.5 py-1 text-xs text-slate-500">
                  <Loader2 className="text-primary size-3.5 animate-spin" />{' '}
                  Loading template structures...
                </div>
              ) : (
                <select
                  id="broadcast-template"
                  value={selectedTemplate?.id || ''}
                  onChange={(e) => {
                    const t = templates.find(
                      (tpl) => tpl.id === e.target.value
                    );
                    setSelectedTemplate(t || null);
                  }}
                  className="focus:ring-primary flex h-9.5 w-full rounded-md border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-white focus:ring-2 focus:outline-none"
                >
                  <option value="">Select template type...</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.language || 'en_US'})
                      {t.category && t.category !== 'Utility'
                        ? ` — ${t.category}`
                        : ''}
                    </option>
                  ))}
                </select>
              )}
              {selectedTemplate &&
                selectedTemplate.category &&
                selectedTemplate.category !== 'Utility' && (
                  <p className="text-xs text-amber-400">
                    {selectedTemplate.category} templates are capped per
                    recipient — WhatsApp drops the send with error 131049 for
                    anyone at their limit. A Utility template reaches everyone.
                  </p>
                )}
            </div>

            {/* Header image selector */}
            {selectedTemplate?.header_type === 'image' && (
              <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/20 p-3">
                <Label className="mb-1 block text-xs font-semibold tracking-wider text-slate-400 uppercase">
                  Select Broadcast Header Image
                </Label>
                <div className="flex max-w-full items-center gap-2 overflow-x-auto py-1">
                  {property.images
                    ?.filter((img) => img.trim().length > 0)
                    .map((imgUrl, idx) => (
                      <div
                        key={idx}
                        onClick={() => setSelectedBroadcastImage(imgUrl)}
                        className={`relative size-14 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2 transition-all ${
                          selectedBroadcastImage === imgUrl
                            ? 'border-primary ring-primary/20 scale-95 ring-2'
                            : 'border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          key={imgUrl}
                          src={storagePublicUrl(imgUrl)}
                          alt={`Option ${idx + 1}`}
                          className="h-full w-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                        />
                        {idx === 0 && (
                          <span className="absolute inset-x-0 bottom-0 bg-slate-900/80 text-center text-xs font-bold text-amber-400">
                            Default
                          </span>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            )}

            {selectedTemplate && (
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-800 bg-slate-950/15 p-4 md:grid-cols-2">
                {/* Variable Mappings */}
                <div className="space-y-3">
                  <h5 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
                    Dynamic Variable Parameters
                  </h5>
                  <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
                    {placeholders.map((placeholder) => {
                      const key = placeholder.replace(/^\{\{|\}\}$/g, '');
                      const mapping = variableMappings[key] || {
                        type: 'static',
                        value: 'custom',
                      };
                      return (
                        <div
                          key={key}
                          className="space-y-1.5 rounded-lg border border-slate-800/40 bg-slate-900/40 p-2.5"
                        >
                          <Label className="flex items-center justify-between text-xs font-bold text-slate-300">
                            <span>Variable {placeholder}</span>
                          </Label>
                          <div className="flex gap-2">
                            <select
                              value={
                                mapping.type === 'field'
                                  ? mapping.value
                                  : `static-${mapping.value}`
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                setVariableMappings((prev) => {
                                  const copy = { ...prev };
                                  if (val.startsWith('static-')) {
                                    copy[key] = {
                                      type: 'static',
                                      value: val.replace('static-', ''),
                                    };
                                  } else {
                                    copy[key] = { type: 'field', value: val };
                                  }
                                  return copy;
                                });
                              }}
                              className="h-8 flex-1 rounded border border-slate-700 bg-slate-800 px-2 text-xs text-white"
                            >
                              <optgroup label="Contact Fields">
                                <option value="name">Contact Name</option>
                                <option value="phone">Contact Phone</option>
                                <option value="email">Contact Email</option>
                                <option value="company">Contact Company</option>
                              </optgroup>
                              <optgroup label="Property Fields">
                                <option value="static-title">
                                  Property Title
                                </option>
                                <option value="static-price">
                                  Price (Formatted)
                                </option>
                                <option value="static-location">
                                  Location / Area
                                </option>
                                <option value="static-map">
                                  Google Maps Link
                                </option>
                                <option value="static-area">
                                  Property Area / Size
                                </option>
                                <option value="static-highlights">
                                  Highlights / Amenities
                                </option>
                                <option value="static-agent">Agent Name</option>
                              </optgroup>
                              <optgroup label="Custom Static Value">
                                <option value="static-custom">
                                  Custom Text...
                                </option>
                              </optgroup>
                            </select>
                          </div>
                          {mapping.type === 'static' &&
                            mapping.value === 'custom' && (
                              <Input
                                value={customVariableValues[key] || ''}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setCustomVariableValues((prev) => ({
                                    ...prev,
                                    [key]: v,
                                  }));
                                }}
                                placeholder="Enter text..."
                                className="placeholder:text-slate-650 mt-1 h-8 border-slate-700 bg-slate-800 text-xs text-white"
                              />
                            )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Smartphone Preview Box */}
                <div className="flex h-full flex-col space-y-2">
                  <h5 className="flex items-center gap-1 text-xs font-bold tracking-wider text-slate-400 uppercase">
                    <Smartphone className="text-primary size-3.5" /> Live
                    Template Preview
                  </h5>

                  <div className="border-slate-850 relative flex min-h-[220px] flex-1 flex-col justify-between rounded-xl border bg-slate-950 p-4 font-sans text-xs">
                    <div className="text-slate-350 leading-relaxed whitespace-pre-wrap">
                      {(() => {
                        let body = selectedTemplate.body_text.replace(
                          /\\n/g,
                          '\n'
                        );
                        placeholders.forEach((placeholder) => {
                          const key = placeholder.replace(/^\{\{|\}\}$/g, '');
                          const mapping = variableMappings[key];
                          let val = placeholder;
                          if (mapping) {
                            if (mapping.type === 'field') {
                              if (mapping.value === 'name')
                                val = `[Recipient Name]`;
                              else if (mapping.value === 'phone')
                                val = `[Recipient Phone]`;
                              else if (mapping.value === 'email')
                                val = `[Recipient Email]`;
                              else if (mapping.value === 'company')
                                val = `[Recipient Company]`;
                            } else {
                              if (mapping.value === 'title')
                                val = property.title || `[Title]`;
                              else if (mapping.value === 'price')
                                val = formattedPrice || `[Price]`;
                              else if (mapping.value === 'location') {
                                const guarded = isLocationGuarded(property);
                                const mapUrl = propertyShareMapUrl(property);
                                const locVal =
                                  property.sublocality ||
                                  (guarded
                                    ? localityLabel(property)
                                    : property.location) ||
                                  `[Location]`;
                                val =
                                  mapUrl && !hasDedicatedMapVariable
                                    ? `${locVal} | Google Maps: ${mapUrl}`
                                    : locVal;
                              } else if (mapping.value === 'map') {
                                val =
                                  propertyShareMapUrl(property) ||
                                  'Available on request';
                              } else if (mapping.value === 'area') {
                                const isLand =
                                  property.type.includes('Land') ||
                                  property.type.includes('Plot');
                                const areaVal = isLand
                                  ? property.land_area
                                  : property.area_sqft;
                                const unitVal = isLand
                                  ? property.land_area_unit
                                  : property.area_unit;
                                val = areaVal
                                  ? `${areaVal} ${unitVal}`
                                  : `[Area]`;
                              } else if (mapping.value === 'highlights') {
                                const parsedHighlights = (
                                  property.nearby_highlights || []
                                ).filter(Boolean);
                                if (parsedHighlights.length > 0) {
                                  val = parsedHighlights
                                    .map((h) => `• ${h}`)
                                    .join(' | ');
                                } else {
                                  const parsedFeatures = (
                                    property.features || []
                                  ).filter(Boolean);
                                  val =
                                    parsedFeatures.length > 0
                                      ? parsedFeatures
                                          .map((f) => `• ${f}`)
                                          .join(' | ')
                                      : `[Highlights]`;
                                }
                              } else if (mapping.value === 'agent') {
                                val = profile?.full_name || `[Agent Name]`;
                              } else if (mapping.value === 'custom') {
                                val = customVariableValues[key] || `[Custom]`;
                              }
                            }
                          }
                          body = body.replace(placeholder, val);
                        });
                        return body;
                      })()}
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-2 text-xs text-slate-600">
                      <span>Live view placeholders.</span>
                      <span className="font-semibold">
                        {selectedTemplate.language || 'en_US'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Configure controls */}
            <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setBroadcastStep('matches')}
                className="hover:bg-slate-850 h-9 border-slate-800 text-xs"
              >
                Back to List
              </Button>
              <Button
                type="button"
                disabled={sendingBroadcast || !selectedTemplate}
                onClick={handleSendBroadcast}
                className="bg-primary hover:bg-primary/95 text-primary-foreground flex h-9 items-center gap-1.5 text-xs font-semibold"
              >
                {sendingBroadcast ? (
                  <>
                    <Loader2 className="mr-1 size-3.5 animate-spin" />{' '}
                    Sending...
                  </>
                ) : (
                  <>
                    <Send className="size-3.5" />
                    Share Property ({selectedContactIds.length})
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Sending State */}
        {step === 'sending' && (
          <div className="flex flex-col items-center justify-center space-y-4 py-16">
            <Loader2 className="text-primary size-10 animate-spin" />
            <div className="text-center">
              <h4 className="text-sm font-semibold text-white">
                Sending WhatsApp Broadcast
              </h4>
              <p className="mt-1 text-xs text-slate-500">
                Dispatching template packets to {selectedContactIds.length}{' '}
                recipients. Do not exit the modal.
              </p>
            </div>
          </div>
        )}

        {/* STEP 4: Results Log View */}
        {step === 'results' && (
          <div className="space-y-4">
            <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-3">
              <h4 className="text-sm font-semibold text-white">
                Broadcast Transmission Log
              </h4>
              <Badge className="text-emerald-450 border border-emerald-500/20 bg-emerald-500/10 text-xs font-semibold">
                Completed
              </Badge>
            </div>

            <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
              {broadcastResults.map((res, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900 p-3"
                >
                  <div>
                    <div className="text-xs font-bold text-white">
                      {res.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {res.phone}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {res.status === 'sent' ? (
                      <div className="flex flex-col items-end">
                        <Badge className="border border-green-500/20 bg-green-500/10 text-xs font-bold text-green-400">
                          Success
                        </Badge>
                        {res.note && (
                          <span
                            className={`mt-0.5 text-xs ${
                              res.note === 'sent'
                                ? 'text-slate-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {BROADCAST_NOTE_OUTCOME[res.note]}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col items-end">
                        <Badge className="border border-red-500/20 bg-red-500/10 text-xs font-bold text-red-400">
                          Failed
                        </Badge>
                        {res.error && (
                          <span className="text-red-450 mt-0.5 text-xs">
                            {res.error}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-slate-850 flex justify-end border-t pt-3.5">
              <Button
                type="button"
                onClick={() => {
                  setBroadcastStep('matches');
                  setSelectedContactIds([]);
                  onOpenChange(false);
                }}
                className="bg-primary hover:bg-primary/95 text-primary-foreground h-9 px-5 text-xs font-semibold"
              >
                Done
              </Button>
            </div>
          </div>
        )}
        <Dialog
          open={chatWarning !== null}
          onOpenChange={(next) => {
            if (!next) setChatWarning(null);
          }}
        >
          <DialogContent className="border-slate-800 bg-slate-900 text-white sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{PERSONAL_CHAT_WARNING_TITLE}</DialogTitle>
              <DialogDescription className="text-slate-400">
                {chatWarning?.message}
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setChatWarning(null)}
                className="border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => {
                  if (!chatWarning) return;
                  setChatWarning(null);
                  handleWhatsAppPersonal(chatWarning.contact, true);
                }}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
              >
                {PERSONAL_CHAT_OPEN_ANYWAY}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
