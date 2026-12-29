'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import { LoadError } from '@/components/ui/load-error';
import {
  requirementsTruncationNotice,
  REQUIREMENTS_TOTAL_HEADER,
} from '@/lib/requirements/list-limit';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import {
  effectiveAreas,
  effectiveCategories,
  effectiveMaxBudget,
  visibleTagSuggestions,
} from '@/lib/contact-preferences';
import { resolveRequirementSource } from '@/lib/requirements/profiles';
import { hasRequirementText } from '@/lib/requirements/stated';
import { areasMatchSearch } from '@/lib/contacts/area-variants';
import { toast } from 'sonner';
import {
  ClipboardList,
  Search,
  Copy,
  Check,
  Share2,
  MessageSquare,
  Sparkles,
  Users,
  AlertTriangle,
  Building,
  Loader2,
  Pencil,
  Plus,
  Power,
  ShieldCheck,
  Inbox,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AnimatedCounter } from '@/components/ui/animated-counter';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Skeleton } from '@/components/dashboard/skeleton';
import { ContactPhoto } from '@/components/contacts/contact-photo';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import { ProjectsOfInterestInput } from '@/components/contacts/projects-of-interest-input';
import { SearchableContactSelect } from '@/components/ui/searchable-contact-select';
import {
  buildRequirementDigest,
  isShareable,
  requirementReference,
  type RequirementShareMode,
  type ShareableRequirement,
} from '@/lib/requirements/share';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { formatInrCompact } from '@/lib/format/currency';
import { firstLetter } from '@/lib/format/first-letter';

interface Tag {
  id: string;
  name: string;
  color?: string;
}

interface ContactNote {
  id: string;
  note_text: string;
  created_at: string;
}

interface ContactTagJoin {
  id: string;
  tag_id: string;
  tags: Tag | null;
}

interface ConversationJoin {
  id: string;
}

interface ConsolidatedContact {
  id: string;
  name: string;
  phone: string;
  email?: string;
  name_tag?: string | null;
  classification: 'Buyer' | 'Agent';
  lead_temp?: 'HOT' | 'COLD' | 'Not Responding' | 'Dead' | null;
  min_budget?: number;
  max_budget?: number;
  no_budget?: boolean;
  pref_budget_min?: number | string | null;
  requirements?: string;
  requirement_active?: boolean | null;
  areas_of_interest?: string[];
  property_interests?: string[];
  // AI-extracted fallbacks (migration 092) — merged for display via
  // src/lib/contact-preferences.ts, explicit fields always winning.
  pref_budget_max?: number | string | null;
  pref_areas?: string[] | null;
  pref_property_categories?: string[] | null;
  pref_property_types?: string[] | null;
  pref_suggested_tags?: string[] | null;
  projects_of_interest?: string[] | null;
  strict_project_match?: boolean | null;
  pref_projects?: string[] | null;
  contact_notes?: ContactNote[];
  contact_tags?: ContactTagJoin[];
  conversations?: ConversationJoin[];
  created_at: string;
}

const NO_REQUIREMENTS: ConsolidatedContact[] = [];

export default function RequirementsPage() {
  const router = useRouter();
  const { accountId, user } = useAuth();
  const queryClient = useQueryClient();
  const requirementsKey = useMemo(
    () => ['requirements-consolidated', accountId ?? null],
    [accountId]
  );
  const requirementsQuery = useQuery({
    queryKey: requirementsKey,
    enabled: Boolean(accountId),
    queryFn: async () => {
      const response = await fetch('/api/requirements');
      if (!response.ok) throw new Error('Failed to fetch requirements');
      const rows = ((await response.json()) ?? []) as ConsolidatedContact[];
      const total = Number(response.headers.get(REQUIREMENTS_TOTAL_HEADER));
      return {
        rows,
        total: Number.isFinite(total) && total > 0 ? total : rows.length,
      };
    },
  });
  const data = requirementsQuery.data?.rows ?? NO_REQUIREMENTS;
  const loading = requirementsQuery.isPending && !requirementsQuery.isError;
  const truncationNotice = requirementsTruncationNotice(
    data.length,
    requirementsQuery.data?.total ?? data.length
  );
  const setData = useCallback(
    (update: (rows: ConsolidatedContact[]) => ConsolidatedContact[]) =>
      queryClient.setQueryData<{ rows: ConsolidatedContact[]; total: number }>(
        requirementsKey,
        (prev) => (prev ? { ...prev, rows: update(prev.rows) } : prev)
      ),
    [queryClient, requirementsKey]
  );
  const refetchRequirements = requirementsQuery.refetch;
  const fetchRequirements = useCallback(() => {
    void refetchRequirements();
  }, [refetchRequirements]);

  // Filters state
  const [search, setSearch] = useState('');
  const [classificationFilter, setClassificationFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [statedOnly, setStatedOnly] = useState(false);

  // Copy status per card
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Co-broker sharing. `shareIds` drives both the single-card share
  // (one id) and the multi-select digest; masked is the default because
  // the recipient is someone outside the brokerage.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shareIds, setShareIds] = useState<string[] | null>(null);
  const [shareExcludedIds, setShareExcludedIds] = useState<string[]>([]);
  // The agent's own wording of the preview, or the AI's merged one.
  // Tied to the generated text it replaced, so changing the list, the
  // mode or the links discards it instead of sending a stale message.
  const [shareOverride, setShareOverride] = useState<{
    base: string;
    text: string;
  } | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [shareMode, setShareMode] = useState<RequirementShareMode>('masked');
  const [shareCopied, setShareCopied] = useState(false);
  // Interactive links: minted lazily per requirement+mode, cached for
  // the session. Best-effort — a failed mint shares plain text.
  const [includeLinks, setIncludeLinks] = useState(true);
  const [shareLinks, setShareLinks] = useState<Record<string, string>>({});
  const [mintingLinks, setMintingLinks] = useState(false);
  const [inAppAgentId, setInAppAgentId] = useState('');
  const [sharingInApp, setSharingInApp] = useState(false);
  const [parkingId, setParkingId] = useState<string | null>(null);

  // Add/edit requirements dialog. `editorContactId` is preset when a
  // card's pencil opened it; in add mode the user picks the client.
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorContactId, setEditorContactId] = useState<string | null>(null);
  const [editorIsAdd, setEditorIsAdd] = useState(false);
  const [reqText, setReqText] = useState('');
  const [reqProjects, setReqProjects] = useState<string[]>([]);
  const [reqProjectsText, setReqProjectsText] = useState('');
  const [reqStrictProjects, setReqStrictProjects] = useState(false);
  const [savingReq, setSavingReq] = useState(false);
  const [editorBaseline, setEditorBaseline] = useState('');

  // Stats calculation
  const stats = useMemo(() => {
    const total = data.length;
    const hot = data.filter((c) => c.lead_temp === 'HOT').length;
    const buyers = data.filter((c) => c.classification === 'Buyer').length;
    const agents = data.filter((c) => c.classification === 'Agent').length;

    return { total, hot, buyers, agents };
  }, [data]);

  const resolveForSource = useCallback(
    (contact: ConsolidatedContact) =>
      resolveRequirementSource(
        contact as Parameters<typeof resolveRequirementSource>[0]
      ),
    []
  );

  // Card row → the shape src/lib/requirements/share.ts formats. Tags
  // and the latest note are handed over but only survive in full mode.
  const toShareable = useCallback(
    (c: ConsolidatedContact): ShareableRequirement => {
      const source = resolveForSource(c);
      return {
        id: c.id,
        name: c.name,
        classification: c.classification,
        no_budget: source.no_budget,
        min_budget: source.min_budget ?? source.pref_budget_min ?? null,
        max_budget: source.max_budget ?? source.pref_budget_max ?? null,
        requirements: source.requirements,
        areas_of_interest: [
          ...(source.areas_of_interest || []),
          ...(source.pref_areas || []),
        ].filter((area) => Boolean(area)),
        projects_of_interest: [
          ...(source.projects_of_interest || []),
          ...(source.pref_projects || []),
        ].filter((project) => Boolean(project)),
        tags: (c.contact_tags ?? []).map((t) => t.tags?.name),
        latestNote: c.contact_notes?.[0]?.note_text,
        requirement_active: c.requirement_active,
      };
    },
    [resolveForSource]
  );

  const shareCandidates = useMemo(
    () => data.filter((c) => shareIds?.includes(c.id)),
    [data, shareIds]
  );
  const includedIds = useMemo(
    () => (shareIds ?? []).filter((id) => !shareExcludedIds.includes(id)),
    [shareIds, shareExcludedIds]
  );

  // Mint any missing links for the open share. The cache key carries
  // the mode because a link freezes what the public page reveals.
  useEffect(() => {
    if (!shareIds || !includeLinks) return;
    const pending = data.filter(
      (c) =>
        includedIds.includes(c.id) &&
        !shareLinks[`${c.id}:${shareMode}`] &&
        isShareable(toShareable(c))
    );
    if (pending.length === 0) return;
    let cancelled = false;
    setMintingLinks(true);
    Promise.all(
      pending.map(async (c) => {
        try {
          const res = await fetch('/api/requirement-shares', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contact_id: c.id, mode: shareMode }),
          });
          const json = await res.json().catch(() => ({}));
          const path = json?.data?.path as string | undefined;
          return path
            ? ([`${c.id}:${shareMode}`, `${window.location.origin}${path}`] as [
                string,
                string,
              ])
            : null;
        } catch {
          return null;
        }
      })
    )
      .then((entries) => {
        if (cancelled) return;
        const minted = entries.filter((e): e is [string, string] => e !== null);
        if (minted.length) {
          setShareLinks((prev) => ({ ...prev, ...Object.fromEntries(minted) }));
        }
      })
      .finally(() => {
        if (!cancelled) setMintingLinks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    shareIds,
    includedIds,
    shareMode,
    includeLinks,
    data,
    shareLinks,
    toShareable,
  ]);

  const registeredAgents = useQuery({
    queryKey: ['requirement-share-agents', accountId ?? null],
    enabled: Boolean(shareIds && accountId),
    queryFn: async () => {
      const response = await fetch('/api/requirement-account-shares/agents');
      const body = (await response.json().catch(() => ({}))) as {
        data?: { id: string; name: string | null; phone: string }[];
        error?: string;
      };
      if (!response.ok || !body.data) {
        throw new Error(body.error || 'Could not load agents');
      }
      return body.data;
    },
  });

  const shareText = useMemo(() => {
    if (!shareIds) return '';
    const rows = data
      .filter((c) => includedIds.includes(c.id))
      .map((c) => ({
        ...toShareable(c),
        responseUrl: includeLinks
          ? shareLinks[`${c.id}:${shareMode}`]
          : undefined,
      }));
    return buildRequirementDigest(rows, shareMode);
  }, [
    shareIds,
    includedIds,
    shareMode,
    data,
    includeLinks,
    shareLinks,
    toShareable,
  ]);

  const shareOutput =
    shareOverride && shareOverride.base === shareText
      ? shareOverride.text
      : shareText;
  const shareEdited = shareOutput !== shareText;

  const consolidateWithAi = async () => {
    if (consolidating || shareMode !== 'masked') return;
    const base = shareText;
    const briefs = data
      .filter((c) => includedIds.includes(c.id))
      .map((c) => {
        const r = toShareable(c);
        return {
          id: r.id,
          classification: r.classification,
          no_budget: r.no_budget,
          min_budget: r.min_budget,
          max_budget: r.max_budget,
          requirements: r.requirements,
          areas_of_interest: r.areas_of_interest,
          projects_of_interest: r.projects_of_interest,
        };
      });
    setConsolidating(true);
    try {
      const response = await fetch('/api/requirements/consolidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ briefs }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        data?: { text: string; merged: number; groups: number };
        error?: string;
      };
      if (!response.ok || !body.data) {
        throw new Error(body.error || 'Could not consolidate with AI');
      }
      if (body.data.merged === 0) {
        toast.info('No duplicates found. Nothing was merged.');
        return;
      }
      setShareOverride({ base, text: body.data.text });
      toast.success(
        `Merged ${body.data.merged} duplicate${body.data.merged === 1 ? '' : 's'} into ${body.data.groups} requirement${body.data.groups === 1 ? '' : 's'}. Check the preview before sending.`
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not consolidate with AI'
      );
    } finally {
      setConsolidating(false);
    }
  };

  // The agent's own record, always unmasked — this one stays in the
  // Engine rather than going to a co-broker.
  const handleCopy = async (c: ConsolidatedContact) => {
    await navigator.clipboard.writeText(
      buildRequirementDigest([toShareable(c)], 'full')
    );
    setCopiedId(c.id);
    toast.success('Requirements copied to clipboard');
    setTimeout(() => setCopiedId(null), 2500);
  };

  const openShare = (ids: string[]) => {
    if (ids.length === 0) return;
    setShareMode('masked');
    setShareCopied(false);
    setInAppAgentId('');
    setShareExcludedIds([]);
    setShareOverride(null);
    setShareIds(ids);
  };

  const copyShareText = async () => {
    if (!shareOutput) return;
    await navigator.clipboard.writeText(shareOutput);
    setShareCopied(true);
    toast.success('Copied — paste it wherever your brokers are');
    setTimeout(() => setShareCopied(false), 2500);
  };

  const sendShareOnWhatsApp = () => {
    if (!shareOutput) return;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(shareOutput)}`,
      '_blank'
    );
  };

  const sendShareInApp = async () => {
    if (!includedIds.length || !inAppAgentId || sharingInApp) return;
    const buyerIds = data
      .filter(
        (contact) =>
          includedIds.includes(contact.id) && contact.classification === 'Buyer'
      )
      .map((contact) => contact.id);
    if (buyerIds.length === 0) {
      toast.error('Direct account sharing is available for buyer requirements');
      return;
    }

    setSharingInApp(true);
    let delivered = 0;
    let already = 0;
    try {
      for (const contactId of buyerIds) {
        const response = await fetch('/api/requirement-account-shares', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contact_id: contactId,
            recipient_contact_id: inAppAgentId,
          }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          data?: { alreadyShared?: boolean };
          error?: string;
        };
        if (!response.ok) {
          throw new Error(body.error || 'Could not share requirement');
        }
        if (body.data?.alreadyShared) already += 1;
        else delivered += 1;
      }
      const skipped = includedIds.length - buyerIds.length;
      const skippedNote =
        skipped > 0
          ? ` ${skipped} non-buyer requirement${
              skipped === 1 ? ' was' : 's were'
            } not sent: in-app sharing covers buyer requirements only.`
          : '';
      toast.success(
        (delivered === 0
          ? 'This agent already has the selected requirement.'
          : `Shared ${delivered} requirement${
              delivered === 1 ? '' : 's'
            } in ConvoReal.`) + skippedNote
      );
      setShareIds(null);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Could not share in ConvoReal';
      const done = delivered + already;
      toast.error(
        done > 0
          ? `Shared ${done} of ${buyerIds.length} before this stopped: ${reason}. Send again to finish; the ones already shared are skipped.`
          : reason
      );
    } finally {
      setSharingInApp(false);
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // Parking is a scoped column update, the same write path the
  // requirements editor uses.
  const toggleRequirementActive = async (c: ConsolidatedContact) => {
    const next = c.requirement_active === false;
    setParkingId(c.id);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('contacts')
        .update({
          requirement_active: next,
          updated_at: new Date().toISOString(),
        })
        .eq('id', c.id)
        .select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('That contact is no longer there.');
      setData((prev) =>
        prev.map((row) =>
          row.id === c.id ? { ...row, requirement_active: next } : row
        )
      );
      if (!next) setSelectedIds((prev) => prev.filter((x) => x !== c.id));
      toast.success(
        next
          ? 'Requirement is live again — matching and sharing resumed'
          : 'Requirement parked — no more matches, alerts or shares'
      );
    } catch (err) {
      console.error('[Requirements] Park toggle failed:', err);
      toast.error("Couldn't update this requirement");
    } finally {
      setParkingId(null);
    }
  };

  const handleStartChat = async (c: ConsolidatedContact) => {
    if (!accountId) return;
    const existingId = c.conversations?.[0]?.id;

    if (existingId) {
      router.push(`/inbox?c=${existingId}`);
      return;
    }

    // Create a new conversation if none exists
    try {
      const supabase = createClient();
      const { data: newConv, error } = await supabase
        .from('conversations')
        .insert({
          account_id: accountId,
          user_id: user?.id,
          contact_id: c.id,
        })
        .select('id')
        .single();

      if (error) throw error;
      if (newConv) {
        router.push(`/inbox?c=${newConv.id}`);
      }
    } catch (err) {
      console.error('Failed to create conversation:', err);
      toast.error('Failed to start chat thread');
    }
  };

  const loadEditorFields = (c: ConsolidatedContact | null) => {
    const sourceContact = c ? resolveForSource(c) : null;
    const text = c?.requirements ?? '';
    setReqText(text);
    const projects =
      sourceContact?.projects_of_interest ?? sourceContact?.pref_projects ?? [];
    setReqProjects(projects);
    setReqProjectsText(projects.join(', ') + (projects.length > 0 ? ', ' : ''));
    const strict = !!sourceContact?.strict_project_match;
    setReqStrictProjects(strict);
    setEditorBaseline(JSON.stringify([text, projects, strict]));
  };

  const editorDirty =
    editorBaseline !==
    JSON.stringify([reqText, reqProjects, reqStrictProjects]);
  const requestEditorOpenChange = (next: boolean) => {
    if (
      !next &&
      editorDirty &&
      !savingReq &&
      !window.confirm('Discard changes?')
    )
      return;
    setEditorOpen(next);
  };

  const openEditRequirements = (c: ConsolidatedContact) => {
    setEditorContactId(c.id);
    setEditorIsAdd(false);
    loadEditorFields(c);
    setEditorOpen(true);
  };

  const openAddRequirements = () => {
    setEditorContactId(null);
    setEditorIsAdd(true);
    loadEditorFields(null);
    setEditorOpen(true);
  };

  // In add mode, picking a client pre-loads whatever they already have
  // so a stale card can't silently overwrite newer text.
  const handleEditorContactChange = (id: string | null) => {
    setEditorContactId(id);
    loadEditorFields(id ? (data.find((c) => c.id === id) ?? null) : null);
  };

  // `${contactId}:${tagName}` while a suggestion accept is in flight —
  // per-chip so only the tapped chip shows a spinner.
  const [acceptingTag, setAcceptingTag] = useState<string | null>(null);

  // Confirm an AI tag suggestion: reuse an existing account tag with
  // the same name (case-insensitive) or create one, then attach it.
  // Suggestions are never auto-attached — this tap IS the human
  // curation step, so the account's tag vocabulary stays deliberate.
  const acceptSuggestedTag = async (
    contact: ConsolidatedContact,
    name: string
  ) => {
    const key = `${contact.id}:${name}`;
    setAcceptingTag(key);
    try {
      const supabase = createClient();
      const { data: existing } = await supabase
        .from('tags')
        .select('id')
        .eq('account_id', accountId)
        .ilike('name', name)
        .limit(1)
        .maybeSingle();
      let tagId = (existing as { id: string } | null)?.id;
      if (!tagId) {
        const { data: created, error: createErr } = await supabase
          .from('tags')
          .insert({ user_id: user!.id, account_id: accountId, name })
          .select('id')
          .single();
        if (createErr) throw createErr;
        tagId = (created as { id: string }).id;
      }
      const { error: attachErr } = await supabase
        .from('contact_tags')
        .insert({ contact_id: contact.id, tag_id: tagId });
      if (attachErr) throw attachErr;
      toast.success(`Tagged as "${name}"`);
      fetchRequirements();
    } catch (err) {
      console.error('[Requirements] accept suggested tag failed:', err);
      // Tag creation is admin+ under RLS — agents can attach existing
      // tags but not mint new ones.
      toast.error(
        `Couldn't add "${name}" — creating new tags may need a manager.`
      );
    } finally {
      setAcceptingTag(null);
    }
  };

  const handleSaveRequirements = async () => {
    if (!editorContactId) {
      toast.error('Pick a client first');
      return;
    }
    setSavingReq(true);
    try {
      // Same write path the Agents tab uses — a scoped column update,
      // not the full-contact PUT (which would null unrelated fields).
      const supabase = createClient();
      const { data, error } = await supabase
        .from('contacts')
        .update({
          requirements: reqText.trim() || null,
          projects_of_interest: reqProjects,
          strict_project_match: reqProjects.length > 0 && reqStrictProjects,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editorContactId)
        .select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('That contact is no longer there.');

      // Fire-and-forget: re-extract AI matching preferences from the
      // updated text (same hook the contact form uses).
      fetch('/api/contacts/extract-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contactIds: [editorContactId] }),
      }).catch(() => {});

      toast.success('Requirements saved');
      setEditorOpen(false);
      fetchRequirements();
    } catch (err) {
      console.error('[Requirements] Save error:', err);
      toast.error('Failed to save requirements');
    } finally {
      setSavingReq(false);
    }
  };

  // Filtered Cards list
  const filteredData = useMemo(() => {
    return data.filter((c) => {
      // Search text match
      const nameMatch = c.name?.toLowerCase().includes(search.toLowerCase());
      const phoneMatch = c.phone?.includes(search);
      const source = resolveForSource(c);
      const reqMatch = source.requirements
        ?.toLowerCase()
        .includes(search.toLowerCase());
      const notesMatch = c.contact_notes?.some((n) =>
        n.note_text.toLowerCase().includes(search.toLowerCase())
      );
      const areas = [
        ...(source.areas_of_interest ?? []),
        ...(source.pref_areas ?? []),
      ];
      const areaMatch =
        search.trim().length > 0 &&
        (areas.some((a) => a.toLowerCase().includes(search.toLowerCase())) ||
          areasMatchSearch(search, areas));
      const searchMatch =
        nameMatch || phoneMatch || reqMatch || notesMatch || areaMatch;

      // Classification match
      const classMatch =
        classificationFilter === 'All' ||
        c.classification === classificationFilter;

      // Priority match
      const priorityMatch =
        priorityFilter === 'All' ||
        (priorityFilter === 'High' && c.lead_temp === 'HOT') ||
        (priorityFilter === 'Medium' &&
          c.lead_temp !== 'HOT' &&
          c.lead_temp !== 'Dead' &&
          c.lead_temp) ||
        (priorityFilter === 'Low' && (!c.lead_temp || c.lead_temp === 'Dead'));

      const statedMatch = !statedOnly || hasRequirementText(source);

      return searchMatch && classMatch && priorityMatch && statedMatch;
    });
  }, [
    data,
    search,
    classificationFilter,
    priorityFilter,
    statedOnly,
    resolveForSource,
  ]);

  const shareableFilteredIds = useMemo(
    () =>
      filteredData.filter((c) => isShareable(toShareable(c))).map((c) => c.id),
    [filteredData, toShareable]
  );

  return (
    <div className="relative flex flex-1 flex-col space-y-6 overflow-hidden p-6">
      {/* Background ambient glows */}
      <div className="bg-primary/12 pointer-events-none absolute -top-40 -right-40 h-[500px] w-[500px] rounded-full blur-[120px]" />
      <div className="pointer-events-none absolute top-1/2 -left-40 h-[450px] w-[450px] rounded-full bg-indigo-500/8 blur-[110px]" />

      {/* Header */}
      <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-3xl font-extrabold tracking-tight text-white">
            <ClipboardList className="text-primary size-8 animate-pulse" />
            Requirements Consolidation
          </h1>
          <p className="mt-1 text-sm font-medium text-slate-400">
            Assimilation of client property preferences, priorities, and budgets
            parsed from conversations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            render={<Link href="/shared-requirements" prefetch={false} />}
            className="h-9 gap-1.5 border-slate-700 text-xs font-bold text-slate-200"
          >
            <Inbox className="size-3.5" />
            Shared Requirements
          </Button>
          <Button
            variant="outline"
            onClick={() => openShare(shareableFilteredIds)}
            disabled={shareableFilteredIds.length === 0}
            title="Share every requirement shown below. You can untick any before sending."
            className="h-9 gap-1.5 border-slate-700 text-xs font-bold text-slate-200"
          >
            <Share2 className="size-3.5" />
            Share all ({shareableFilteredIds.length})
          </Button>
          <Button
            onClick={openAddRequirements}
            className="bg-primary hover:bg-primary/90 text-primary-foreground h-9 shrink-0 cursor-pointer gap-1.5 self-start px-4 text-xs font-bold md:self-auto"
          >
            <Plus className="size-3.5" />
            Add Requirement
          </Button>
        </div>
      </div>

      {/* Stats Board */}
      <div className="relative z-10 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setClassificationFilter('All');
            setPriorityFilter('All');
          }}
          className={`cursor-pointer rounded-2xl border p-5 text-left shadow backdrop-blur-sm transition-all duration-300 focus:outline-none ${
            classificationFilter === 'All' && priorityFilter === 'All'
              ? 'border-primary shadow-primary/10 ring-primary/25 bg-slate-900/70 shadow ring-1'
              : 'hover:border-primary/25 border-slate-800/80 bg-slate-900/45 hover:bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              Total Demands
            </span>
            <Sparkles className="text-primary size-4" />
          </div>
          <div className="mt-2.5 text-2xl font-black text-white">
            {loading ? (
              <Skeleton className="h-7 w-12" />
            ) : (
              <AnimatedCounter value={stats.total} />
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setClassificationFilter('All');
            setPriorityFilter('High');
          }}
          className={`cursor-pointer rounded-2xl border p-5 text-left shadow backdrop-blur-sm transition-all duration-300 focus:outline-none ${
            priorityFilter === 'High'
              ? 'border-rose-500 bg-rose-950/10 shadow ring-1 shadow-rose-500/10 ring-rose-500/25'
              : 'border-slate-800/80 bg-slate-900/45 hover:border-rose-500/30 hover:bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              High Priority
            </span>
            <span className="h-2 w-2 animate-ping rounded-full bg-rose-500" />
          </div>
          <div className="mt-2.5 text-2xl font-black text-rose-400">
            {loading ? (
              <Skeleton className="h-7 w-12" />
            ) : (
              <AnimatedCounter value={stats.hot} />
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setClassificationFilter('Buyer');
            setPriorityFilter('All');
          }}
          className={`cursor-pointer rounded-2xl border p-5 text-left shadow backdrop-blur-sm transition-all duration-300 focus:outline-none ${
            classificationFilter === 'Buyer'
              ? 'border-emerald-500 bg-emerald-950/10 shadow ring-1 shadow-emerald-500/10 ring-emerald-500/25'
              : 'border-slate-800/80 bg-slate-900/45 hover:border-emerald-500/30 hover:bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              Buyer Demands
            </span>
            <Users className="size-4 text-emerald-400" />
          </div>
          <div className="mt-2.5 text-2xl font-black text-white">
            {loading ? (
              <Skeleton className="h-7 w-12" />
            ) : (
              <AnimatedCounter value={stats.buyers} />
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setClassificationFilter('Agent');
            setPriorityFilter('All');
          }}
          className={`cursor-pointer rounded-2xl border p-5 text-left shadow backdrop-blur-sm transition-all duration-300 focus:outline-none ${
            classificationFilter === 'Agent'
              ? 'border-sky-500 bg-sky-950/10 shadow ring-1 shadow-sky-500/10 ring-sky-500/25'
              : 'border-slate-800/80 bg-slate-900/45 hover:border-sky-500/30 hover:bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              Agent Demands
            </span>
            <Building className="size-4 text-sky-400" />
          </div>
          <div className="mt-2.5 text-2xl font-black text-white">
            {loading ? (
              <Skeleton className="h-7 w-12" />
            ) : (
              <AnimatedCounter value={stats.agents} />
            )}
          </div>
        </button>
      </div>

      {/* Filter toolbar */}
      <div className="relative z-10 flex flex-col gap-4 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4.5 lg:flex-row">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-slate-500" />
          <Input
            clearable={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by client, phone, area, requirements or notes..."
            className="border-slate-850 placeholder:text-slate-550 focus:border-primary/50 h-9.5 rounded-xl bg-slate-950/40 pr-9 pl-9.5 text-white"
          />
          <ClearInputButton value={search} onClear={() => setSearch('')} />
        </div>

        <div className="flex shrink-0 flex-wrap gap-3">
          <select
            value={classificationFilter}
            onChange={(e) => setClassificationFilter(e.target.value)}
            className="border-slate-850 focus:ring-primary/20 h-9.5 cursor-pointer rounded-xl border bg-slate-950/40 px-3 text-xs font-bold text-slate-300 focus:ring-1 focus:outline-none"
          >
            <option value="All">All Types</option>
            <option value="Buyer">Buyers Only</option>
            <option value="Agent">Agents Only</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="border-slate-850 focus:ring-primary/20 h-9.5 cursor-pointer rounded-xl border bg-slate-950/40 px-3 text-xs font-bold text-slate-300 focus:ring-1 focus:outline-none"
          >
            <option value="All">All Priorities</option>
            <option value="High">🔥 High Priority (HOT)</option>
            <option value="Medium">⏳ Medium Priority</option>
            <option value="Low">💤 Low Priority</option>
          </select>

          <button
            type="button"
            aria-pressed={statedOnly}
            onClick={() => setStatedOnly((prev) => !prev)}
            title="Show only requirements stated in words, by the client or by you. Leaves out cards built from extracted preferences alone."
            className={`h-9.5 cursor-pointer rounded-xl border px-3 text-xs font-bold transition-colors ${
              statedOnly
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-slate-850 bg-slate-950/40 text-slate-300 hover:text-white'
            }`}
          >
            Stated requirements only
          </button>
        </div>
      </div>

      {selectedIds.length > 0 && (
        <div className="border-primary/30 sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-2xl border bg-slate-900/90 px-4 py-3 backdrop-blur">
          <span className="text-xs font-black text-white">
            {selectedIds.length} requirement
            {selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <Button
            onClick={() => openShare(selectedIds)}
            size="sm"
            className="bg-primary text-primary-foreground hover:bg-primary/90 h-8 rounded-xl text-xs font-bold"
          >
            <Share2 className="size-3.5" />
            Share with brokers
          </Button>
          <Button
            onClick={() => setSelectedIds([])}
            variant="ghost"
            size="sm"
            className="h-8 rounded-xl text-xs font-bold text-slate-400 hover:text-white"
          >
            <X className="size-3.5" />
            Clear
          </Button>
        </div>
      )}

      {/* Cards Grid */}
      <div className="relative z-10 min-h-0 flex-1">
        {truncationNotice && (
          <p
            role="status"
            className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            {truncationNotice}
          </p>
        )}
        {requirementsQuery.isError && !requirementsQuery.data ? (
          <LoadError
            what="requirements"
            onRetry={fetchRequirements}
            retrying={requirementsQuery.isFetching}
          />
        ) : loading ? (
          <div
            role="status"
            aria-label="Loading requirements"
            aria-busy="true"
            className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
          >
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                className="rounded-2xl border border-slate-800/80 bg-slate-900/45 p-5"
              >
                <div className="flex items-center gap-3">
                  <Skeleton className="size-9 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-32" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                </div>
                <Skeleton className="mt-5 h-3 w-full" />
                <Skeleton className="mt-2 h-3 w-5/6" />
                <Skeleton className="mt-2 h-3 w-2/3" />
                <div className="mt-5 flex gap-2">
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-5 w-20 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredData.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/25 py-20">
            <AlertTriangle className="text-slate-650 size-10" />
            <h3 className="mt-4 text-sm font-semibold text-slate-300">
              No Requirements Found
            </h3>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Try broadening your search or selection filters.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filteredData.map((c) => {
              const isHot = c.lead_temp === 'HOT';
              const isParked = c.requirement_active === false;
              const isSelected = selectedIds.includes(c.id);
              return (
                <div
                  key={c.id}
                  className={`group relative flex flex-col overflow-hidden rounded-2xl border p-5 shadow backdrop-blur-sm transition-all duration-300 ${
                    isSelected
                      ? 'border-primary ring-primary/40 bg-slate-900/70 ring-2'
                      : isHot
                        ? 'border-primary shadow-primary/10 ring-primary/25 bg-slate-900/65 ring-1'
                        : 'hover:border-primary/25 hover:shadow-primary/5 border-slate-800/80 bg-slate-900/45 hover:scale-[1.01]'
                  } ${isParked ? 'opacity-55' : ''}`}
                >
                  {/* Subtle top accent corner glow */}
                  <div className="bg-primary/5 group-hover:bg-primary/10 pointer-events-none absolute top-0 right-0 h-24 w-24 rounded-full blur-[24px] transition-all" />

                  {/* Header Row */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isParked || !isShareable(toShareable(c))}
                        onChange={() => toggleSelected(c.id)}
                        title={
                          isParked
                            ? 'Parked requirements are not matched or shared'
                            : 'Select for a co-broker share'
                        }
                        className="text-primary size-4 shrink-0 cursor-pointer rounded border-slate-700 bg-slate-800 focus:ring-0 focus:ring-offset-0 disabled:opacity-30"
                      />
                      <Avatar className="size-9 border border-slate-800">
                        <AvatarFallback className="bg-primary/10 text-primary text-xs font-black">
                          {firstLetter(c.name) || '?'}
                        </AvatarFallback>
                        <ContactPhoto contact={c} />
                      </Avatar>
                      <div>
                        <h3 className="group-hover:text-primary flex items-center gap-1.5 text-sm font-black text-white transition-colors">
                          <Link
                            href={`/contacts?contactId=${c.id}`}
                            prefetch={false}
                            title="Open contact details"
                            className="hover:underline"
                          >
                            {c.name}
                          </Link>
                          <NameTagBadge tag={c.name_tag} />
                        </h3>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {c.phone}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-bold ${
                          c.classification === 'Buyer'
                            ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                            : 'border-sky-500/20 bg-sky-500/10 text-sky-400'
                        }`}
                      >
                        {c.classification}
                      </span>
                      {isParked && (
                        <span className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] font-black text-amber-400">
                          PARKED
                        </span>
                      )}
                      {c.lead_temp && (
                        <span
                          className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[8px] font-black ${
                            isHot
                              ? 'border-rose-500/25 bg-rose-500/15 text-rose-400'
                              : c.lead_temp === 'COLD'
                                ? 'border-sky-500/20 bg-sky-500/10 text-sky-400'
                                : 'border-slate-700 bg-slate-800 text-slate-400'
                          }`}
                        >
                          {isHot && '🔥 '}
                          {c.lead_temp}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Requirements Section */}
                  <div className="mt-5 flex-1 space-y-3.5">
                    {/* Budget row — explicit field first, AI-extracted
                        fallback (✨) so "Budget within 3 cr" typed into
                        the demands statement shows here instead of
                        "Not specified". */}
                    {(() => {
                      const sourceContact = resolveForSource(c);
                      const budget = effectiveMaxBudget(sourceContact);
                      return (
                        <div className="flex items-center justify-between border-b border-slate-900/60 pb-2 text-xs">
                          <span className="text-slate-450 font-bold">
                            Estimated Budget
                          </span>
                          <span className="inline-flex items-center gap-1 font-black text-white">
                            {sourceContact.no_budget
                              ? 'No limit'
                              : budget
                                ? formatInrCompact(budget.value)
                                : 'Not specified'}
                            {!sourceContact.no_budget &&
                              budget?.source === 'ai' && (
                                <span title="Extracted by AI from the demands statement">
                                  <Sparkles className="text-primary size-3" />
                                </span>
                              )}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Requirements Text */}
                    {c.requirements ? (
                      <div className="space-y-1">
                        <span className="text-slate-550 block text-[10px] font-black tracking-widest uppercase">
                          Demands Statement
                        </span>
                        <p className="rounded-xl border border-slate-900 bg-slate-950/20 p-2.5 text-xs leading-relaxed font-medium text-slate-300">
                          {c.requirements}
                        </p>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openEditRequirements(c)}
                        className="hover:text-primary hover:border-primary/40 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-800 py-2.5 text-[11px] font-bold text-slate-500 transition-colors"
                      >
                        <Plus className="size-3" />
                        Add demands statement
                      </button>
                    )}

                    {/* Preference chips — merged explicit + AI-extracted
                        (areas, property categories). ✨ marks values that
                        came from the demands statement rather than the
                        contact form. */}
                    {(() => {
                      const sourceContact = resolveForSource(c);
                      const areas = effectiveAreas(sourceContact);
                      const cats = effectiveCategories(sourceContact);
                      if (!areas && !cats) return null;
                      const chip = (
                        label: string,
                        ai: boolean,
                        key: string
                      ) => (
                        <span
                          key={key}
                          title={
                            ai
                              ? 'Extracted by AI from the demands statement'
                              : undefined
                          }
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            ai
                              ? 'border-primary/25 bg-primary/5 text-primary/90'
                              : 'border-slate-700 bg-slate-800/60 text-slate-300'
                          }`}
                        >
                          {ai && <Sparkles className="size-2.5" />}
                          {label}
                        </span>
                      );
                      return (
                        <div className="flex flex-wrap gap-1.5">
                          {(cats?.value ?? []).map((v, i) =>
                            chip(v, cats!.source === 'ai', `cat-${i}`)
                          )}
                          {(areas?.value ?? []).map((v, i) =>
                            chip(`📍 ${v}`, areas!.source === 'ai', `area-${i}`)
                          )}
                        </div>
                      );
                    })()}

                    {/* Named-project watchlist — the buyer asked for these
                        specific projects. Tap to save one as a tag for
                        segmentation/broadcasts. Hidden once tagged. */}
                    {(() => {
                      const sourceContact = resolveForSource(c);
                      const projects = visibleTagSuggestions(
                        [
                          ...(sourceContact.projects_of_interest || []),
                          ...(sourceContact.pref_projects || []),
                        ],
                        (c.contact_tags ?? []).map((t) => t.tags?.name)
                      );
                      if (projects.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-slate-550 text-[9px] font-black tracking-widest uppercase">
                            Projects
                          </span>
                          {projects.map((name) => {
                            const busy = acceptingTag === `${c.id}:${name}`;
                            return (
                              <button
                                key={name}
                                type="button"
                                disabled={busy}
                                onClick={() => acceptSuggestedTag(c, name)}
                                title="Project the buyer named — tap to add as a tag"
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-emerald-500/40 bg-emerald-500/5 px-2 py-0.5 text-[10px] font-bold text-emerald-300/90 transition-colors hover:bg-emerald-500/15 disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="size-2.5 animate-spin" />
                                ) : (
                                  <Building className="size-2.5" />
                                )}
                                {name}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* AI tag suggestions — tap to confirm. Hidden once
                        a tag with the same name is attached. */}
                    {(() => {
                      const sugg = visibleTagSuggestions(
                        c.pref_suggested_tags,
                        (c.contact_tags ?? []).map((t) => t.tags?.name)
                      );
                      if (sugg.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-slate-550 text-[9px] font-black tracking-widest uppercase">
                            Suggested
                          </span>
                          {sugg.map((name) => {
                            const busy = acceptingTag === `${c.id}:${name}`;
                            return (
                              <button
                                key={name}
                                type="button"
                                disabled={busy}
                                onClick={() => acceptSuggestedTag(c, name)}
                                title="AI-suggested from the demands statement — tap to add as a tag"
                                className="border-primary/40 bg-primary/5 text-primary/90 hover:bg-primary/15 inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10px] font-bold transition-colors disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="size-2.5 animate-spin" />
                                ) : (
                                  <Plus className="size-2.5" />
                                )}
                                <Sparkles className="size-2.5" />
                                {name}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* Tags */}
                    {c.contact_tags && c.contact_tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {c.contact_tags.map((ct) => (
                          <span
                            key={ct.id}
                            className="inline-flex items-center rounded-lg border border-slate-900 bg-slate-950/40 px-2 py-0.5 text-[9px] font-bold text-slate-400"
                          >
                            {ct.tags?.name}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Assimilated Notes Extract */}
                    {c.contact_notes && c.contact_notes.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <span className="text-slate-550 block flex items-center gap-1.5 text-[10px] font-black tracking-widest uppercase">
                          <Sparkles className="text-primary size-3 animate-pulse" />
                          Assimilated Note
                        </span>
                        <p className="bg-primary/3 border-primary/10 rounded-xl border p-2.5 text-[11px] leading-relaxed font-medium text-slate-400 italic">
                          &quot;{c.contact_notes[0].note_text}&quot;
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Actions Drawer */}
                  <div className="mt-6 flex items-center justify-between gap-2.5 border-t border-slate-900/60 pt-4">
                    {/* Inbox redirection */}
                    <Button
                      onClick={() => handleStartChat(c)}
                      variant="ghost"
                      size="sm"
                      className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl p-2 text-xs font-bold text-slate-400 hover:bg-slate-900/30 hover:text-white"
                    >
                      <MessageSquare className="text-primary size-3.5" />
                      Chat Thread
                    </Button>

                    <div className="flex items-center gap-2">
                      {/* Edit Requirements Action */}
                      <Button
                        onClick={() => openEditRequirements(c)}
                        variant="ghost"
                        size="icon-sm"
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/20 text-slate-400 hover:bg-slate-900/30 hover:text-white"
                        title="Edit requirements"
                      >
                        <Pencil className="size-3.5" />
                      </Button>

                      {/* Copy Action */}
                      <Button
                        onClick={() => handleCopy(c)}
                        variant="ghost"
                        size="icon-sm"
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/20 text-slate-400 hover:bg-slate-900/30 hover:text-white"
                        title="Copy to clipboard"
                      >
                        {copiedId === c.id ? (
                          <Check className="size-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </Button>

                      {/* Park / unpark — parked briefs are never shared */}
                      <Button
                        onClick={() => toggleRequirementActive(c)}
                        disabled={parkingId === c.id}
                        variant="ghost"
                        size="icon-sm"
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/20 text-slate-400 hover:bg-slate-900/30 hover:text-white disabled:opacity-40"
                        title={
                          isParked
                            ? 'Reactivate — resume matching and sharing this requirement'
                            : 'Park — stop matching and sharing this requirement'
                        }
                      >
                        {parkingId === c.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Power
                            className={`size-3.5 ${isParked ? 'text-amber-400' : 'text-emerald-400'}`}
                          />
                        )}
                      </Button>

                      {/* Co-broker share */}
                      <Button
                        data-tour="share-requirement"
                        onClick={() => openShare([c.id])}
                        disabled={isParked}
                        variant="ghost"
                        size="icon-sm"
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-900 bg-slate-950/20 text-slate-400 hover:bg-slate-900/30 hover:text-white disabled:opacity-40"
                        title={
                          isParked
                            ? 'Parked — reactivate to share'
                            : 'Share with a co-broker'
                        }
                      >
                        <Share2 className="text-primary size-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Co-broker share */}
      <Dialog
        open={shareIds !== null}
        onOpenChange={(open) => !open && setShareIds(null)}
      >
        <DialogContent className="border-slate-700 bg-slate-900 text-slate-200 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">
              Share with co-brokers
              {shareIds && shareIds.length > 1
                ? ` — ${includedIds.length} of ${shareIds.length} requirements`
                : ''}
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              Masked is the default: the brief goes out under a reference code,
              with no client name, tags or internal notes.
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
            {shareCandidates.length > 1 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-slate-300">
                    Requirements in this share
                  </Label>
                  <button
                    type="button"
                    onClick={() =>
                      setShareExcludedIds(
                        includedIds.length === shareCandidates.length
                          ? shareCandidates.map((c) => c.id)
                          : []
                      )
                    }
                    className="text-primary cursor-pointer text-[11px] font-bold hover:underline"
                  >
                    {includedIds.length === shareCandidates.length
                      ? 'Clear all'
                      : 'Select all'}
                  </button>
                </div>
                <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/30 p-2">
                  {shareCandidates.map((c) => (
                    <li key={c.id}>
                      <label className="flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-800/50">
                        <input
                          type="checkbox"
                          checked={!shareExcludedIds.includes(c.id)}
                          onChange={() =>
                            setShareExcludedIds((prev) =>
                              prev.includes(c.id)
                                ? prev.filter((id) => id !== c.id)
                                : [...prev, c.id]
                            )
                          }
                          className="text-primary mt-0.5 size-3.5 shrink-0 cursor-pointer rounded border-slate-700 bg-slate-800 focus:ring-0 focus:ring-offset-0"
                        />
                        <span className="min-w-0 text-[11px] leading-relaxed">
                          <span className="font-bold text-slate-200">
                            {c.name || 'Unnamed'}
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            · {requirementReference(c.id)}
                          </span>
                          <span className="block truncate text-slate-400">
                            {toShareable(c).requirements?.trim() ||
                              'Budget and preferences only'}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex gap-2">
              {(['masked', 'full'] as RequirementShareMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setShareMode(mode)}
                  className={`flex-1 cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                    shareMode === mode
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-slate-800 bg-slate-950/30 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'masked'
                    ? '🔒 Masked (recommended)'
                    : 'Full detail'}
                </button>
              ))}
            </div>

            {shareMode === 'full' ? (
              <p className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-2.5 text-[11px] leading-relaxed text-amber-200/90">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                Full detail sends the client&apos;s name, your tags and your
                most recent note exactly as written. Only pick this for someone
                inside your brokerage.
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5 text-[11px] leading-relaxed text-emerald-200/90">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
                Name, tags and notes are withheld. The requirement text itself
                is sent as you wrote it — check the preview if it names anyone.
              </p>
            )}

            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/30 px-3 py-2.5">
              <div>
                <p className="text-xs font-bold text-slate-200">
                  Interactive response links
                </p>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Each brief gets a link where the broker can submit a matching
                  listing or reply on WhatsApp. Links expire in 7 days.
                </p>
              </div>
              <Switch
                checked={includeLinks}
                onCheckedChange={setIncludeLinks}
              />
            </div>

            <div className="border-primary/20 bg-primary/5 space-y-3 rounded-xl border p-3">
              <div>
                <p className="text-xs font-bold text-slate-100">
                  Share inside ConvoReal
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Your saved Agent contacts who are on ConvoReal. The masked
                  buyer brief is delivered to their Shared Requirements inbox.
                </p>
              </div>
              <select
                value={inAppAgentId}
                onChange={(event) => setInAppAgentId(event.target.value)}
                disabled={!registeredAgents.data?.length}
                className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs text-slate-200 disabled:opacity-50"
              >
                <option value="">
                  {registeredAgents.isPending
                    ? 'Finding agents on ConvoReal…'
                    : 'Select an agent'}
                </option>
                {(registeredAgents.data ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name || agent.phone} · {agent.phone}
                  </option>
                ))}
              </select>
              {registeredAgents.isError ? (
                <p className="text-[11px] text-amber-300">
                  Could not load your agents on ConvoReal. Close and reopen to
                  try again.
                </p>
              ) : registeredAgents.data?.length === 0 ? (
                <p className="text-[11px] text-amber-300">
                  None of your saved Agent contacts has a ConvoReal account yet.
                  Use the WhatsApp link below.
                </p>
              ) : null}
              <Button
                type="button"
                onClick={sendShareInApp}
                disabled={
                  !inAppAgentId || includedIds.length === 0 || sharingInApp
                }
                className="w-full"
              >
                {sharingInApp ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Inbox className="size-4" />
                )}
                Share in ConvoReal
              </Button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs text-slate-300">
                  Message
                  {mintingLinks && includeLinks ? (
                    <span className="ml-2 font-normal text-slate-500">
                      creating links…
                    </span>
                  ) : shareEdited ? (
                    <button
                      type="button"
                      onClick={() => setShareOverride(null)}
                      className="text-primary ml-2 cursor-pointer text-[11px] font-bold hover:underline"
                    >
                      Reset to original
                    </button>
                  ) : null}
                </Label>
                {shareMode === 'masked' && includedIds.length > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={consolidateWithAi}
                    disabled={
                      consolidating ||
                      !shareText ||
                      (includeLinks && mintingLinks)
                    }
                    title="Merge requirements that ask for the same thing into one line each. Names, tags and notes are never sent to the AI."
                    className="h-7 gap-1.5 border-slate-700 text-[11px] font-bold text-slate-200"
                  >
                    {consolidating ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="text-primary size-3.5" />
                    )}
                    Merge duplicates with AI
                  </Button>
                ) : null}
              </div>
              <Textarea
                value={shareOutput}
                onChange={(event) =>
                  setShareOverride({
                    base: shareText,
                    text: event.target.value,
                  })
                }
                className="h-56 border-slate-800 bg-slate-950/40 text-xs leading-relaxed text-slate-200"
              />
              <p className="text-[11px] leading-relaxed text-slate-500">
                You can edit this text before sending. Changing the list or the
                mode rebuilds it. A merged message carries no response links.
              </p>
            </div>
          </div>

          <DialogFooter className="border-slate-700 bg-slate-900">
            <Button
              variant="outline"
              onClick={copyShareText}
              disabled={!shareOutput || (includeLinks && mintingLinks)}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              {shareCopied ? (
                <Check className="size-4 text-emerald-400" />
              ) : (
                <Copy className="size-4" />
              )}
              Copy
            </Button>
            <Button
              onClick={sendShareOnWhatsApp}
              disabled={!shareOutput || (includeLinks && mintingLinks)}
              className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
            >
              <Share2 className="size-4" />
              Send on WhatsApp
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Requirements Dialog */}
      <Dialog open={editorOpen} onOpenChange={requestEditorOpenChange}>
        <DialogContent className="border-slate-700 bg-slate-900 text-slate-200 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">
              {editorIsAdd
                ? 'Add Requirement'
                : `Edit Requirements — ${data.find((c) => c.id === editorContactId)?.name ?? ''}`}
            </DialogTitle>
            <DialogDescription className="text-slate-400">
              The demands statement feeds search, matching, and the AI-extracted
              preference chips on this card.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {editorIsAdd && (
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-300">Client</Label>
                <SearchableContactSelect
                  contacts={data.map((c) => ({
                    id: c.id,
                    name: c.name ?? c.phone,
                    phone: c.phone,
                    name_tag: c.name_tag,
                  }))}
                  value={editorContactId}
                  onChange={handleEditorContactChange}
                  placeholder="Select the client..."
                  quickAdd={false}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="req-text" className="text-xs text-slate-300">
                Demands statement
              </Label>
              <Textarea
                id="req-text"
                value={reqText}
                onChange={(e) => setReqText(e.target.value)}
                placeholder="Budget, preferred localities, property type, size, BHK, must-haves... e.g. Wants a 30x40 site or 3 BHK flat in JP Nagar / Jayanagar, budget up to 1.5 Cr, east facing preferred."
                className="h-40 border-slate-700 bg-slate-800 text-sm leading-relaxed text-white placeholder:text-slate-500"
              />
              <p className="text-[10px] text-slate-500">
                Saving re-runs AI preference extraction, so budgets and interest
                chips update from this text automatically.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-slate-300">
                Projects of Interest
              </Label>
              <ProjectsOfInterestInput
                projectsText={reqProjectsText}
                projects={reqProjects}
                strict={reqStrictProjects}
                onChange={(text, projects) => {
                  setReqProjectsText(text);
                  setReqProjects(projects);
                }}
                onStrictChange={setReqStrictProjects}
                idPrefix="req"
              />
            </div>
          </div>

          <DialogFooter className="border-slate-700 bg-slate-900">
            <Button
              variant="outline"
              onClick={() => requestEditorOpenChange(false)}
              disabled={savingReq}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveRequirements}
              disabled={savingReq}
              className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold"
            >
              {savingReq && <Loader2 className="size-4 animate-spin" />}
              Save requirements
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
