import { Ionicons } from '@expo/vector-icons';
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import * as Sharing from 'expo-sharing';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import {
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { InvoiceEditorSheet } from '@/components/invoice-editor-sheet';
import { InlineLoadError } from '@/components/load-error';
import { LostReasonSheet } from '@/components/lost-reason-sheet';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import {
  ClearableTextInput,
  ChoiceChip,
  EmptyState,
  FilterChip,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { apiBase, authHeaders } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import {
  DEAL_SAVED_QUERY_KEYS,
  BUNDLE_MAX_DEALS,
  bundleBlocker,
  bundleCandidateLabel,
  bundleCandidates,
  canDeleteDocument,
  categoryLabel,
  defaultBundleName,
  extractionEntries,
  financialsPatch,
  isReadable,
  nextDocumentStatuses,
  sameBuyerIds,
  DEAL_DOCUMENT_CATEGORIES,
  DEAL_DOCUMENT_STATUS_LABELS,
  DEAL_EVENT_LABELS,
  DEAL_MILESTONE_STATUS_LABELS,
  DEAL_SHARE_TTL_CHOICES,
  DEAL_UPDATE_VISIBILITIES,
  DEAL_VISIBILITY_LABELS,
  DEAL_WORKSPACE_TABS,
  INVOICE_STATUS_LABELS,
  SHARE_ACCESS_LABELS,
  STAKEHOLDER_ROLE_LABELS,
  STAKEHOLDER_SIDE_LABELS,
  TDS_STATUS_LABELS,
  UPDATE_CHANNELS,
  UPDATE_CHANNEL_LABELS,
  UPDATE_STAGE_LABELS,
  defaultSideForRole,
  formatStakeholderPhone,
  isEligibleRecipient,
  linkState,
  recipientStage,
  shareLinkMessage,
  snapshotItemAllowed,
  timelineActorLabel,
  timelineSourceLabel,
  trancheReceived,
  trancheStatus,
  TRANCHE_LABEL_SUGGESTIONS,
  TRANCHE_STATUS_LABELS,
  DEAL_POSITIONS,
  DEAL_POSITION_LABELS,
  PAYOUT_SIDE_LABELS,
  PAYOUT_STATUS_LABELS,
  payoutFromPercent,
  payoutPaid,
  payoutStatus,
  type DealCoBrokerPayoutRow,
  type PayoutSide,
  type BundleCandidate,
  type DealPaymentTrancheRow,
  type DealDocumentCategory,
  type DealDocumentRow,
  type DealDocumentStatus,
  type DealEventRow,
  type DealFinancialsRow,
  type DealMilestoneRow,
  type DealMilestoneStatus,
  type DealShareAccessEvent,
  type DealShareLinkRow,
  type DealShareTtlKey,
  type DealSide,
  type DealStakeholderRow,
  type DealTaskRow,
  type DealUpdateRecipientRow,
  type DealUpdateRow,
  type DealUpdateVisibility,
  type DealVisibility,
  type DealWorkspaceTab,
  type InvoiceRow,
  type StakeholderRole,
  type TdsStatus,
  type UpdateChannel,
} from '@/lib/deal-workspace';
import {
  addCustomMilestone,
  addDealNoteWithVisibility,
  addDealStakeholder,
  addDealTask,
  addDealTranche,
  addCoBrokerPayout,
  addStandardMilestones,
  createDealGroup,
  createDealShareLink,
  createInvoice,
  deleteDealDocument,
  deleteDealTranche,
  deleteCoBrokerPayout,
  extractDocument,
  fetchDealDocumentUrl,
  fetchDealDocuments,
  fetchDealEvents,
  fetchDealFinancials,
  fetchDealGroup,
  fetchDealMilestones,
  fetchDealShareAccess,
  fetchDealStakeholders,
  fetchDealTasks,
  fetchDealTranches,
  fetchDealCoBroking,
  setDealPosition,
  fetchDealUpdates,
  fetchInvoices,
  moveDealStage,
  invoiceAction,
  markUpdateRecipientSent,
  previewDealUpdate,
  publishDealUpdate,
  removeDealStakeholder,
  revokeDealShareLink,
  type UpdatePreviewRecipient,
  setDealDocumentVisibility,
  setDealMilestoneVisibility,
  setDealTaskCompleted,
  updateDealDocument,
  updateDealFinancials,
  updateDealMilestone,
  updateDealTranche,
  updateCoBrokerPayout,
  uploadDealDocument,
} from '@/lib/deal-workspace-api';
import { friendlyError } from '@/lib/errors';
import {
  auditDate,
  auditDateTime,
  dateOnlyLabel,
  formatInr,
  priceInWords,
} from '@/lib/format';
import { recordedLostReason, type LostReasonInput } from '@/lib/lost-reasons';
import {
  dealStatusForStage,
  isLostStage,
  needsBrokerageCapture,
  stageTypeOf,
} from '@/lib/stage-semantics';
import { supabase } from '@/lib/supabase';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme, fonts } from '@/lib/theme';
import type { PipelineStage } from '@/lib/types';
import {
  applyMilestonePatch,
  withMilestoneRow,
} from '@shared/lib/deals/milestones';
import {
  MONEY_MILESTONES,
  earlierOpenMilestones,
  groupMilestonesByPhase,
  isMoneyMilestone,
  milestonesBehindStage,
  moneyMissingForMilestones,
  suggestedNextStage,
} from '@shared/lib/deals/closing-phases';
import { CLOSING_RECORD_LABEL } from '@shared/lib/deals/routes';
import {
  dealBrokerageShare,
  formatDealAmount,
} from '@shared/lib/pipelines/deal-money';

/** `friendlyError` takes the message text, and a rejected fetch can throw
 *  anything — so narrow it once here rather than at every call site. */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface DealHead {
  id: string;
  title: string;
  contact_id: string | null;
  property_id: string | null;
  pipeline_id: string;
  stage_id: string;
  value: number | null;
  currency: string | null;
  brokerage_type: 'percentage' | 'fixed' | null;
  brokerage_value: number | null;
  brokerage_amount: number | null;
  co_broker_payout_total: number | null;
  deal_group_id: string | null;
  status: 'open' | 'won' | 'lost' | null;
  lost_reason: string | null;
  lost_note: string | null;
  stage: { name: string } | { name: string }[] | null;
  contact:
    | { name: string | null; second_name: string | null }
    | { name: string | null; second_name: string | null }[]
    | null;
  group: { id: string; name: string } | { id: string; name: string }[] | null;
}

function brokeragePreview(
  dealValue: number | null,
  type: 'percentage' | 'fixed',
  raw: string
): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return type === 'fixed' ? value : ((dealValue ?? 0) * value) / 100;
}

function eventByline(ev: DealEventRow): string {
  return [timelineActorLabel(ev), timelineSourceLabel(ev)]
    .filter(Boolean)
    .map((part) => ` · ${part}`)
    .join('');
}

function one<T>(v: T | T[] | null | undefined): T | null {
  if (v === null || v === undefined) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export default function DealWorkspaceScreen() {
  const {
    id,
    tab: openTab,
    invoice: openInvoiceId,
  } = useLocalSearchParams<{ id: string; tab?: string; invoice?: string }>();
  const dealId = typeof id === 'string' ? id : '';
  const { colors } = useTheme();
  const profile = useAuthStore((s) => s.profile);
  const canEdit = Boolean(
    profile && profile.account_role !== 'viewer' && !profile.is_read_only
  );
  const [tab, setTab] = useState<DealWorkspaceTab>(
    () =>
      DEAL_WORKSPACE_TABS.find((item) => item.id === openTab)?.id ?? 'overview'
  );
  const [moneyDraft, setMoneyDraft] = useState<Record<string, string> | null>(
    null
  );
  const [pickingStage, setPickingStage] = useState(false);
  const [movingStage, setMovingStage] = useState(false);
  const [lostPrompt, setLostPrompt] = useState<PipelineStage | null>(null);
  const [brokeragePrompt, setBrokeragePrompt] = useState<PipelineStage | null>(
    null
  );
  const [brokerageType, setBrokerageType] = useState<'percentage' | 'fixed'>(
    'percentage'
  );
  const [brokerageValue, setBrokerageValue] = useState('');
  const [bundleOpen, setBundleOpen] = useState(false);
  const queryClient = useQueryClient();
  const headDialog = useAppDialog();

  const { data: head } = useQuery({
    queryKey: ['deal-head', dealId],
    enabled: Boolean(dealId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('deals')
        .select(
          'id, title, contact_id, property_id, pipeline_id, stage_id, value, currency, brokerage_type, brokerage_value, brokerage_amount, co_broker_payout_total, deal_group_id, status, lost_reason, lost_note, ' +
            'stage:pipeline_stages(name), contact:contacts(name, second_name), group:deal_groups(id, name)'
        )
        .eq('id', dealId)
        .maybeSingle();
      if (error) throw error;
      return (data as DealHead | null) ?? null;
    },
  });

  const pipelineId = head?.pipeline_id ?? null;
  const { data: stages } = useQuery({
    queryKey: ['pipeline-stages', pipelineId],
    enabled: Boolean(pipelineId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pipeline_stages')
        .select('*')
        .eq('pipeline_id', pipelineId!)
        .order('position');
      if (error) throw error;
      return (data ?? []) as PipelineStage[];
    },
  });

  function pickStage(stage: PipelineStage) {
    setPickingStage(false);
    if (!head || stage.id === head.stage_id) return;
    if (needsBrokerageCapture(head, stage)) {
      setBrokerageType('percentage');
      setBrokerageValue('');
      setBrokeragePrompt(stage);
      return;
    }
    if (isLostStage(stage)) {
      const recorded = recordedLostReason(head);
      if (recorded) {
        void moveToStage(stage, undefined, recorded);
        return;
      }
      setLostPrompt(stage);
      return;
    }
    void moveToStage(stage);
  }

  async function moveToStage(
    stage: PipelineStage,
    brokerage?: {
      brokerage_type: 'percentage' | 'fixed';
      brokerage_value: number;
    },
    lost?: LostReasonInput
  ) {
    if (!head) return;
    setBrokeragePrompt(null);
    setLostPrompt(null);
    setMovingStage(true);
    try {
      await moveDealStage(dealId, {
        status: dealStatusForStage(stage),
        target_stage_id: stage.id,
        property_id: head.property_id,
        current_stage_name: stage.name,
        ...brokerage,
        ...lost,
      });
      haptic.success();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['deal-head', dealId] }),
        ...DEAL_SAVED_QUERY_KEYS.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey })
        ),
      ]);
    } catch (err) {
      haptic.warn();
      headDialog.show({
        title: 'Could not move the deal',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setMovingStage(false);
    }
  }

  const stageName = head ? (one(head.stage)?.name ?? '—') : null;
  const currentStage =
    (stages ?? []).find((s) => s.id === head?.stage_id) ?? null;
  const { data: headMilestones = [] } = useQuery({
    queryKey: ['deal-milestones', dealId],
    queryFn: () => fetchDealMilestones(dealId),
    enabled: Boolean(dealId),
  });
  const behindStage = milestonesBehindStage(headMilestones, currentStage);
  const headGroup = head ? one(head.group) : null;
  const headContact = head ? one(head.contact) : null;
  const headContactName =
    [headContact?.name, headContact?.second_name].filter(Boolean).join(' ') ||
    null;

  return (
    <>
      <Stack.Screen
        options={{
          title: head?.title ?? CLOSING_RECORD_LABEL,
          headerRight: () => (
            <Pressable
              onPress={() =>
                router.push(`/(app)/guidance-value?dealId=${dealId}`)
              }
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Guidance value"
            >
              <Ionicons name="scale-outline" size={22} color={colors.primary} />
            </Pressable>
          ),
        }}
      />
      <AppDialog {...headDialog.dialogProps} />
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        {head ? (
          canEdit && stages?.length ? (
            <Pressable
              onPress={() => setPickingStage(true)}
              disabled={movingStage}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Move this deal from ${stageName} to another stage`}
              style={styles.stageRow}
            >
              <Text style={[styles.stageLine, { color: colors.textMuted }]}>
                {stageName}
              </Text>
              <Ionicons
                name={movingStage ? 'hourglass-outline' : 'swap-horizontal'}
                size={14}
                color={colors.primary}
              />
              <Text style={[styles.stageMove, { color: colors.primary }]}>
                {movingStage ? 'Moving…' : 'Move stage'}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.stageLine, { color: colors.textMuted }]}>
              {stageName}
            </Text>
          )
        ) : null}
        {behindStage.length > 0 ? (
          <Pressable
            onPress={() => setTab('milestones')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`${behindStage.length} milestones behind the stage. Open Milestones`}
            style={styles.bundleRow}
          >
            <Ionicons name="warning-outline" size={14} color={colors.warning} />
            <Text style={[styles.bundleLine, { color: colors.warning }]}>
              {behindStage.length === 1
                ? '1 milestone behind stage'
                : `${behindStage.length} milestones behind stage`}
            </Text>
          </Pressable>
        ) : null}
        {head && (headGroup || canEdit) ? (
          <Pressable
            onPress={() => setBundleOpen(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={
              headGroup
                ? `Open the bundle ${headGroup.name}`
                : 'Bundle this deal with linked purchases'
            }
            style={styles.bundleRow}
          >
            <Ionicons name="layers-outline" size={14} color={colors.primary} />
            <Text style={[styles.bundleLine, { color: colors.primary }]}>
              {headGroup ? headGroup.name : 'Bundle'}
            </Text>
          </Pressable>
        ) : null}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabStrip}
          contentContainerStyle={styles.tabs}
        >
          {DEAL_WORKSPACE_TABS.map((item) => (
            <FilterChip
              key={item.id}
              label={item.label}
              active={tab === item.id}
              onPress={() => setTab(item.id)}
            />
          ))}
        </ScrollView>
        {tab === 'overview' && (
          <OverviewTab
            dealId={dealId}
            head={head ?? null}
            stage={currentStage}
            canEdit={canEdit}
            onOpenTab={setTab}
          />
        )}
        {tab === 'money' && (
          <FinancialsTab
            dealId={dealId}
            canEdit={canEdit}
            draft={moneyDraft}
            onDraftChange={setMoneyDraft}
          />
        )}
        {tab === 'timeline' && (
          <TimelineTab dealId={dealId} canEdit={canEdit} />
        )}
        {tab === 'milestones' && (
          <MilestonesTab
            dealId={dealId}
            canEdit={canEdit}
            stage={currentStage}
            stages={stages ?? []}
            onMoveStage={pickStage}
            onOpenTab={setTab}
            contactId={head?.contact_id ?? null}
            propertyId={head?.property_id ?? null}
          />
        )}
        {tab === 'tasks' && (
          <TasksTab
            dealId={dealId}
            canEdit={canEdit}
            contactId={head?.contact_id ?? null}
            propertyId={head?.property_id ?? null}
          />
        )}
        {tab === 'documents' && (
          <DocumentsTab dealId={dealId} canEdit={canEdit} />
        )}
        {tab === 'stakeholders' && (
          <StakeholdersTab
            dealId={dealId}
            dealTitle={head?.title ?? 'this'}
            canEdit={canEdit}
          />
        )}
        {tab === 'updates' && <UpdatesTab dealId={dealId} canEdit={canEdit} />}
        {tab === 'invoices' && (
          <InvoicesTab dealId={dealId} openInvoiceId={openInvoiceId} />
        )}
      </View>
      {head ? (
        <BundleSheet
          visible={bundleOpen}
          onClose={() => setBundleOpen(false)}
          deal={{
            id: head.id,
            contact_id: head.contact_id,
            contact_name: headContactName,
            group: headGroup,
          }}
        />
      ) : null}
      <BottomSheet
        visible={pickingStage}
        onClose={() => setPickingStage(false)}
      >
        <Text style={[styles.sheetTitle, { color: colors.text }]}>
          Move to…
        </Text>
        <ScrollView keyboardShouldPersistTaps="handled" style={sheetScrollArea}>
          {(stages ?? [])
            .filter((s) => s.id !== head?.stage_id)
            .map((s) => (
              <Pressable
                key={s.id}
                style={[styles.stageOption, { borderTopColor: colors.border }]}
                onPress={() => pickStage(s)}
                accessibilityRole="button"
                accessibilityLabel={`Move to ${s.name}`}
              >
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: s.color || colors.primary,
                  }}
                />
                <Text style={[styles.stageOptionLabel, { color: colors.text }]}>
                  {s.name}
                </Text>
              </Pressable>
            ))}
        </ScrollView>
      </BottomSheet>
      <LostReasonSheet
        dealTitle={lostPrompt ? (head?.title ?? 'This deal') : null}
        onClose={() => setLostPrompt(null)}
        onConfirm={(lost) =>
          lostPrompt && void moveToStage(lostPrompt, undefined, lost)
        }
      />
      <BottomSheet
        visible={brokeragePrompt !== null}
        onClose={() => setBrokeragePrompt(null)}
      >
        <Text style={[styles.sheetTitle, { color: colors.text }]}>
          Enter brokerage details
        </Text>
        <View style={styles.brokerageForm}>
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            Moving to {brokeragePrompt?.name} starts the closing stretch. Record
            the brokerage rate or amount first, as the pipeline board does.
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <ChoiceChip
              label="Percentage (%)"
              selected={brokerageType === 'percentage'}
              onPress={() => setBrokerageType('percentage')}
            />
            <ChoiceChip
              label="Fixed amount"
              selected={brokerageType === 'fixed'}
              onPress={() => setBrokerageType('fixed')}
            />
          </View>
          <TextField
            label={
              brokerageType === 'percentage'
                ? 'Brokerage (%)'
                : 'Brokerage amount'
            }
            value={brokerageValue}
            onChangeText={setBrokerageValue}
            keyboardType="decimal-pad"
            placeholder={brokerageType === 'percentage' ? '2' : '0'}
          />
          {brokeragePreview(
            head?.value ?? null,
            brokerageType,
            brokerageValue
          ) > 0 ? (
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: fonts.bold,
                color: colors.primary,
              }}
            >
              Calculated brokerage:{' '}
              {formatDealAmount(
                brokeragePreview(
                  head?.value ?? null,
                  brokerageType,
                  brokerageValue
                ),
                head?.currency ?? 'INR'
              )}
            </Text>
          ) : null}
          <PrimaryButton
            label="Save and move"
            disabled={
              !(Number(brokerageValue) > 0) ||
              !Number.isFinite(Number(brokerageValue))
            }
            onPress={() =>
              brokeragePrompt &&
              void moveToStage(brokeragePrompt, {
                brokerage_type: brokerageType,
                brokerage_value: Number(brokerageValue),
              })
            }
          />
        </View>
      </BottomSheet>
    </>
  );
}

interface BundleCandidateRow {
  id: string;
  title: string;
  contact_id: string | null;
  deal_group_id: string | null;
  contact:
    | { name: string | null; second_name: string | null }
    | { name: string | null; second_name: string | null }[]
    | null;
  property:
    | { title: string | null; unit_no: string | null }
    | { title: string | null; unit_no: string | null }[]
    | null;
  stage: { name: string } | { name: string }[] | null;
}

function BundleSheet({
  visible,
  onClose,
  deal,
}: {
  visible: boolean;
  onClose: () => void;
  deal: {
    id: string;
    contact_id: string | null;
    contact_name: string | null;
    group: { id: string; name: string } | null;
  };
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data: candidateRows, isLoading } = useQuery({
    queryKey: ['deal-bundle-candidates', deal.id],
    enabled: visible && !deal.group,
    queryFn: async (): Promise<BundleCandidate[]> => {
      const open = () =>
        supabase
          .from('deals')
          .select(
            'id, title, contact_id, deal_group_id, ' +
              'contact:contacts(name, second_name), ' +
              'property:properties(title, unit_no), ' +
              'stage:pipeline_stages(name)'
          )
          .is('deal_group_id', null)
          .not('status', 'in', '("won","lost")')
          .order('updated_at', { ascending: false });
      const [sameBuyer, recent] = await Promise.all([
        deal.contact_id
          ? open().eq('contact_id', deal.contact_id)
          : Promise.resolve({ data: [], error: null }),
        open().limit(100),
      ]);
      if (sameBuyer.error) throw sameBuyer.error;
      if (recent.error) throw recent.error;
      const seen = new Set<string>();
      const data = [
        ...((sameBuyer.data ?? []) as unknown as BundleCandidateRow[]),
        ...((recent.data ?? []) as unknown as BundleCandidateRow[]),
      ].filter((row) => !seen.has(row.id) && seen.add(row.id));
      const rows = data.map((row) => {
        const contact = one(row.contact);
        const property = one(row.property);
        return {
          id: row.id,
          title: row.title,
          contact_id: row.contact_id,
          deal_group_id: row.deal_group_id,
          contact_name:
            [contact?.name, contact?.second_name].filter(Boolean).join(' ') ||
            null,
          property_title: property?.title ?? null,
          property_unit_no: property?.unit_no ?? null,
          stage_name: one(row.stage)?.name ?? null,
        };
      });
      return bundleCandidates(rows, deal);
    },
  });

  const {
    data: bundle,
    isLoading: bundleLoading,
    isError: bundleFailed,
    refetch: refetchBundle,
  } = useQuery({
    queryKey: ['deal-bundle', deal.group?.id],
    enabled: visible && Boolean(deal.group),
    queryFn: () => fetchDealGroup(deal.group!.id),
  });

  const candidates = candidateRows ?? [];
  if (visible && !deal.group && candidateRows && seededFor !== deal.id) {
    setSeededFor(deal.id);
    setName(defaultBundleName(deal.contact_name));
    setSelected(sameBuyerIds(candidateRows, deal));
  }

  const blocker = bundleBlocker(name, selected.length + 1);

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function create() {
    if (blocker) return;
    setSaving(true);
    try {
      await createDealGroup({
        name: name.trim(),
        deal_ids: [deal.id, ...selected],
      });
      haptic.success();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['deal-head', deal.id] }),
        queryClient.invalidateQueries({ queryKey: ['deal-events', deal.id] }),
        queryClient.invalidateQueries({ queryKey: ['transaction-index'] }),
        queryClient.invalidateQueries({
          queryKey: ['deal-bundle-candidates'],
        }),
      ]);
      onClose();
    } catch (err) {
      haptic.warn();
      dialog.show({
        title: 'Could not create the bundle',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AppDialog {...dialog.dialogProps} />
      <BottomSheet visible={visible} onClose={onClose}>
        {deal.group ? (
          <>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              {deal.group.name}
            </Text>
            {bundleFailed || (!bundleLoading && !bundle) ? (
              <View style={styles.brokerageForm}>
                <Text style={{ fontSize: 13, color: colors.textMuted }}>
                  The bundle could not be loaded.
                </Text>
                <PrimaryButton
                  label="Try again"
                  onPress={() => void refetchBundle()}
                />
              </View>
            ) : bundleLoading || !bundle ? (
              <Loading />
            ) : (
              <ScrollView
                keyboardShouldPersistTaps="handled"
                style={sheetScrollArea}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    color: colors.textMuted,
                    paddingHorizontal: spacing.lg,
                    paddingBottom: spacing.sm,
                  }}
                >
                  {bundle.progress.done}/{bundle.progress.total} milestones
                  across {bundle.deals.length} deals
                </Text>
                {bundle.deals.map((member) => {
                  const contact = one(member.contact);
                  const property = one(member.property);
                  const who = [contact?.name, contact?.second_name]
                    .filter(Boolean)
                    .join(' ');
                  const label = bundleCandidateLabel({
                    title: member.title,
                    property_title: property?.title ?? null,
                    property_unit_no: property?.unit_no ?? null,
                  });
                  const current = member.id === deal.id;
                  return (
                    <Pressable
                      key={member.id}
                      disabled={current}
                      onPress={() => {
                        onClose();
                        router.push(`/(app)/deal/${member.id}`);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${label}`}
                      style={[
                        styles.stageOption,
                        { borderTopColor: colors.border },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text
                          style={[
                            styles.stageOptionLabel,
                            { color: colors.text },
                          ]}
                        >
                          {who ? `${who} — ${label}` : label}
                          {current ? ' · this deal' : ''}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.textMuted }}>
                          {[
                            one(member.stage)?.name,
                            `${member.progress.done}/${member.progress.total} milestones`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                      <Text
                        style={{
                          fontSize: 13,
                          fontFamily: fonts.semibold,
                          color: colors.text,
                        }}
                      >
                        {member.value
                          ? formatDealAmount(
                              member.value,
                              member.currency ?? 'INR'
                            )
                          : '—'}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </>
        ) : (
          <>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              Bundle linked deals
            </Text>
            <View style={styles.brokerageForm}>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                One buyer closing several properties together. Each deal keeps
                its own seller, milestones, papers and terms; the bundle shows
                their combined progress.
              </Text>
              <TextField
                label="Bundle name"
                value={name}
                onChangeText={setName}
              />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={sheetScrollArea}
            >
              {isLoading ? (
                <Loading />
              ) : candidates.length === 0 ? (
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textMuted,
                    paddingHorizontal: spacing.lg,
                  }}
                >
                  No other open deal is free to bundle.
                </Text>
              ) : (
                candidates.map((c) => {
                  const checked = selected.includes(c.id);
                  const full =
                    !checked && selected.length + 1 >= BUNDLE_MAX_DEALS;
                  return (
                    <Pressable
                      key={c.id}
                      disabled={full}
                      onPress={() => toggle(c.id)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      accessibilityLabel={bundleCandidateLabel(c)}
                      style={[
                        styles.stageOption,
                        {
                          borderTopColor: colors.border,
                          opacity: full ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name={checked ? 'checkbox' : 'square-outline'}
                        size={20}
                        color={checked ? colors.primary : colors.textMuted}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text
                          style={[
                            styles.stageOptionLabel,
                            { color: colors.text },
                          ]}
                        >
                          {bundleCandidateLabel(c)}
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.textMuted }}>
                          {[c.contact_name, c.stage_name]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                      {deal.contact_id && c.contact_id === deal.contact_id ? (
                        <Text style={{ fontSize: 11, color: colors.textMuted }}>
                          Same buyer
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
            <View style={styles.brokerageForm}>
              {blocker ? (
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  {blocker}
                </Text>
              ) : null}
              <PrimaryButton
                label={saving ? 'Creating…' : 'Create bundle'}
                disabled={Boolean(blocker) || saving}
                onPress={() => void create()}
              />
            </View>
          </>
        )}
      </BottomSheet>
    </>
  );
}

function AmountInWords({ value }: { value: string | null | undefined }) {
  const { colors } = useTheme();
  const words = value ? priceInWords(value) : '';
  if (!words) return null;
  return (
    <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
      Equivalent to: {words}
    </Text>
  );
}

function OverviewSection({
  title,
  openLabel,
  onOpen,
  children,
}: {
  title: string;
  openLabel: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.sectionHeader}>
        <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
          {title}
        </Text>
        <Pressable
          onPress={onOpen}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Open ${openLabel}`}
        >
          <Text style={[styles.actionLabel, { color: colors.primary }]}>
            Open
          </Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}

function OverviewFigure({
  label,
  value,
  hint,
  strong,
}: {
  label: string;
  value: string;
  hint?: string | null;
  strong?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.figureRow}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
          {label}
        </Text>
        {hint ? (
          <Text style={[styles.cardMeta, { color: colors.textFaint }]}>
            {hint}
          </Text>
        ) : null}
      </View>
      <Text
        style={{
          fontFamily: strong ? fonts.bold : fonts.semibold,
          fontSize: 13.5,
          color: colors.text,
        }}
      >
        {value}
      </Text>
    </View>
  );
}

function OverviewTab({
  dealId,
  head,
  stage,
  canEdit,
  onOpenTab,
}: {
  dealId: string;
  head: DealHead | null;
  stage: PipelineStage | null;
  canEdit: boolean;
  onOpenTab: (tab: DealWorkspaceTab) => void;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const { busy, lock, release } = useBusyIds();
  const enabled = Boolean(dealId);

  const milestonesQuery = useQuery({
    queryKey: ['deal-milestones', dealId],
    queryFn: () => fetchDealMilestones(dealId),
    enabled,
  });
  const tasksQuery = useQuery({
    queryKey: ['deal-tasks', dealId],
    queryFn: () => fetchDealTasks(dealId),
    enabled,
  });
  const eventsQuery = useQuery({
    queryKey: ['deal-events', dealId],
    queryFn: () => fetchDealEvents(dealId),
    enabled,
  });
  const stakeholdersQuery = useQuery({
    queryKey: ['deal-stakeholders', dealId],
    queryFn: () => fetchDealStakeholders(dealId),
    enabled,
  });
  const financialsQuery = useQuery({
    queryKey: ['deal-financials', dealId],
    queryFn: () => fetchDealFinancials(dealId),
    enabled,
  });
  const tranchesQuery = useQuery({
    queryKey: ['deal-tranches', dealId],
    queryFn: () => fetchDealTranches(dealId),
    enabled,
  });
  const invoicesQuery = useQuery({
    queryKey: ['deal-invoices', dealId],
    queryFn: () => fetchInvoices(dealId),
    enabled,
  });

  async function run(
    key: string,
    action: () => Promise<unknown>,
    queryKeys: readonly (readonly unknown[])[]
  ) {
    lock(key);
    try {
      await action();
      await Promise.all(
        queryKeys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      );
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      release(key);
    }
  }

  const label = (id: DealWorkspaceTab) =>
    DEAL_WORKSPACE_TABS.find((t) => t.id === id)?.label ?? id;

  const milestones = milestonesQuery.data ?? [];
  const milestonesDone = milestones.filter(
    (m) => m.status === 'completed' || m.status === 'skipped'
  ).length;
  const nextMilestone = milestones.find(
    (m) => m.status === 'pending' || m.status === 'in_progress'
  );

  const openTasks = (tasksQuery.data ?? []).filter((t) => !t.completed);
  const latest = eventsQuery.data?.[0] ?? null;

  const stakeholders = stakeholdersQuery.data ?? [];
  const sides = (Object.keys(STAKEHOLDER_SIDE_LABELS) as DealSide[])
    .map((side) => ({
      side,
      people: stakeholders.filter((s) => s.side === side),
    }))
    .filter((group) => group.people.length > 0);

  const financials = financialsQuery.data ?? null;
  const {
    brokerage,
    rateHint,
    payouts: coBrokerPayouts,
    share: yourShare,
  } = dealBrokerageShare(head ?? {});
  const collected = Number(financials?.brokerage_received_amount ?? 0);
  const tokenSafe = financials?.token_source === 'token_safe';
  const tokenAmount = tokenSafe
    ? (financials?.token.amount ?? null)
    : (financials?.token_amount ?? null);
  const tokenReceived = tokenSafe
    ? (financials?.token.received_at ?? null)
    : (financials?.token_received_at ?? null);
  const tranches = tranchesQuery.data?.summary ?? null;
  const currency = head?.currency ?? 'INR';
  const money = (amount: number | null | undefined) =>
    formatDealAmount(amount, currency);
  const behind = milestonesBehindStage(milestones, stage);
  const moneyMissing = moneyMissingForMilestones(milestones, financials).filter(
    (m) => !(m.template_key === 'token_paid' && tokenSafe)
  );
  const stageType = stage ? stageTypeOf(stage) : null;
  const needsInvoice =
    (stageType === 'won' || stageType === 'brokerage_pending') &&
    invoicesQuery.isSuccess &&
    !invoicesQuery.data.some((invoice) => invoice.status !== 'cancelled') &&
    brokerage > 0;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
    >
      <OverviewSection
        title="Next up"
        openLabel={label('milestones')}
        onOpen={() => onOpenTab('milestones')}
      >
        {milestonesQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : milestones.length === 0 ? (
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            No closing checklist yet
          </Text>
        ) : (
          <>
            <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
              {milestonesDone} / {milestones.length} done
            </Text>
            {behind.length > 0 ? (
              <WarningRow
                text={`${behind.length === 1 ? '1 milestone is' : `${behind.length} milestones are`} behind the stage: ${behind.map((m) => m.title).join(', ')}`}
                onPress={() => onOpenTab('milestones')}
              />
            ) : null}
            {nextMilestone ? (
              <View style={styles.row}>
                <Pressable
                  disabled={!canEdit || busy.has(nextMilestone.id)}
                  onPress={() =>
                    void tickMilestone(
                      queryClient,
                      dealId,
                      nextMilestone.id,
                      'completed',
                      {
                        lock,
                        release,
                        onError: (err) =>
                          dialog.show({
                            title: 'That did not work',
                            message: friendlyError(errorText(err)),
                          }),
                      }
                    )
                  }
                  hitSlop={10}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: false, disabled: !canEdit }}
                  accessibilityLabel={`Mark ${nextMilestone.title} completed`}
                >
                  <Ionicons
                    name="ellipse-outline"
                    size={22}
                    color={colors.textMuted}
                  />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, color: colors.text }}>
                    {nextMilestone.title}
                  </Text>
                  {nextMilestone.target_date ? (
                    <Text
                      style={[styles.cardMeta, { color: colors.textMuted }]}
                    >
                      Due {auditDate(nextMilestone.target_date)}
                    </Text>
                  ) : canEdit ? (
                    <Pressable
                      onPress={() => onOpenTab('milestones')}
                      accessibilityRole="button"
                    >
                      <Text
                        style={[styles.cardMeta, { color: colors.textMuted }]}
                      >
                        No due date — set one so it reaches Today and the
                        calendar
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : (
              <Text style={[styles.cardMeta, { color: colors.success }]}>
                Every milestone is done
              </Text>
            )}
          </>
        )}
      </OverviewSection>

      <OverviewSection
        title="Open tasks"
        openLabel={label('tasks')}
        onOpen={() => onOpenTab('tasks')}
      >
        {tasksQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : openTasks.length === 0 ? (
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            Nothing to do on this deal
          </Text>
        ) : (
          <>
            {openTasks.slice(0, 3).map((task) => (
              <View key={task.id} style={styles.row}>
                <Pressable
                  disabled={!canEdit || busy.has(task.id)}
                  onPress={() =>
                    void run(
                      task.id,
                      () => setDealTaskCompleted(task.id, true),
                      [['deal-tasks', dealId]]
                    )
                  }
                  hitSlop={10}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: false, disabled: !canEdit }}
                  accessibilityLabel={`Mark ${task.title} done`}
                >
                  <Ionicons
                    name="ellipse-outline"
                    size={22}
                    color={colors.textMuted}
                  />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, color: colors.text }}>
                    {task.title}
                  </Text>
                  {task.due_date ? (
                    <Text
                      style={[styles.cardMeta, { color: colors.textMuted }]}
                    >
                      Due {auditDate(task.due_date)}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
            {openTasks.length > 3 ? (
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                and {openTasks.length - 3} more
              </Text>
            ) : null}
          </>
        )}
      </OverviewSection>

      <OverviewSection
        title="Latest on the timeline"
        openLabel={label('timeline')}
        onOpen={() => onOpenTab('timeline')}
      >
        {eventsQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : latest ? (
          <>
            <Text style={{ fontSize: 14, color: colors.text }}>
              {latest.event_type === 'note_added' &&
              typeof latest.metadata?.note === 'string'
                ? latest.metadata.note
                : latest.title}
            </Text>
            <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
              {DEAL_EVENT_LABELS[latest.event_type] ?? latest.event_type}
              {eventByline(latest)} · {auditDateTime(latest.created_at)}
            </Text>
          </>
        ) : (
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            Nothing recorded yet
          </Text>
        )}
      </OverviewSection>

      <OverviewSection
        title="People"
        openLabel={label('stakeholders')}
        onOpen={() => onOpenTab('stakeholders')}
      >
        {stakeholdersQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : sides.length === 0 ? (
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            Nobody on this deal yet
          </Text>
        ) : (
          sides.map((group) => (
            <View key={group.side} style={{ gap: spacing.xs }}>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                {STAKEHOLDER_SIDE_LABELS[group.side]}
              </Text>
              <View style={styles.peopleRow}>
                {group.people.map((person) => (
                  <View
                    key={person.id}
                    style={[
                      styles.personChip,
                      {
                        backgroundColor: colors.glass,
                        borderColor: colors.glassBorder,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 12.5, color: colors.text }}>
                      {person.name} · {STAKEHOLDER_ROLE_LABELS[person.role]}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ))
        )}
      </OverviewSection>

      <OverviewSection
        title="Money"
        openLabel={label('money')}
        onOpen={() => onOpenTab('money')}
      >
        <OverviewFigure label="Deal value" value={money(head?.value)} />
        <OverviewFigure
          label="Brokerage"
          value={money(brokerage)}
          hint={rateHint}
        />
        {yourShare !== null ? (
          <OverviewFigure
            label="Your share"
            value={money(yourShare)}
            hint={`After ${money(coBrokerPayouts)} to co-brokers`}
          />
        ) : null}
        {financialsQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <OverviewFigure
              label="Brokerage collected"
              value={money(collected)}
            />
            <OverviewFigure
              label="Brokerage outstanding"
              value={money(Math.max(0, brokerage - collected))}
              strong
            />
            <OverviewFigure
              label="Token"
              value={
                tokenAmount != null
                  ? money(tokenAmount)
                  : tokenSafe && financials?.token.status
                    ? `Escrow ${financials.token.status}`
                    : 'Not yet'
              }
              hint={
                tokenReceived
                  ? `Received ${dateOnlyLabel(tokenReceived)}${tokenSafe ? ' · Token Safe' : ''}`
                  : tokenSafe
                    ? 'Token Safe'
                    : null
              }
            />
          </>
        )}
        {tranchesQuery.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <OverviewFigure
            label="Payment schedule"
            value={
              tranches && tranches.count > 0
                ? `${money(tranches.received)} received`
                : 'No tranches yet'
            }
            hint={
              tranches && tranches.count > 0
                ? `${money(tranches.outstanding)} outstanding`
                : null
            }
          />
        )}
        {moneyMissing.map((m) =>
          isMoneyMilestone(m.template_key) ? (
            <WarningRow
              key={m.id}
              text={`${m.title} is ticked, but no ${MONEY_MILESTONES[m.template_key].amountLabel.toLowerCase()} is recorded in Money.`}
              onPress={() => onOpenTab('money')}
            />
          ) : null
        )}
        {needsInvoice ? (
          <WarningRow
            text={`No brokerage invoice yet for ${money(brokerage)}. Tap to raise one.`}
            onPress={() => onOpenTab('invoices')}
            tone="muted"
          />
        ) : null}
      </OverviewSection>
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function WarningRow({
  text,
  onPress,
  tone = 'warning',
}: {
  text: string;
  onPress?: () => void;
  tone?: 'warning' | 'muted';
}) {
  const { colors } = useTheme();
  const color = tone === 'warning' ? colors.warning : colors.textMuted;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={text}
      style={[
        styles.warningRow,
        {
          borderColor: color,
          backgroundColor:
            tone === 'warning' ? colors.warningSoft : colors.surface,
        },
      ]}
    >
      <Ionicons
        name={tone === 'warning' ? 'warning-outline' : 'document-text-outline'}
        size={15}
        color={color}
      />
      <Text style={[styles.warningRowText, { color: colors.text }]}>
        {text}
      </Text>
    </Pressable>
  );
}

const FINANCIAL_FIELDS: {
  key: keyof Omit<DealFinancialsRow, 'token_source' | 'token' | 'tds_status'>;
  label: string;
  kind: 'money' | 'date' | 'text' | 'multiline';
  token?: boolean;
}[] = [
  { key: 'agreed_consideration', label: 'Agreed consideration', kind: 'money' },
  { key: 'registered_consideration', label: 'Registered value', kind: 'money' },
  { key: 'other_component', label: 'Other component', kind: 'money' },
  {
    key: 'brokerage_received_amount',
    label: 'Brokerage received',
    kind: 'money',
  },
  { key: 'token_amount', label: 'Token amount', kind: 'money', token: true },
  {
    key: 'token_received_at',
    label: 'Token received on (YYYY-MM-DD)',
    kind: 'date',
    token: true,
  },
  {
    key: 'token_instrument_ref',
    label: 'Token instrument / UTR',
    kind: 'text',
    token: true,
  },
  { key: 'tds_amount', label: 'TDS amount', kind: 'money' },
  {
    key: 'payment_instrument_refs',
    label: 'Payment instrument references',
    kind: 'multiline',
  },
];

function toDraft(f: DealFinancialsRow): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of FINANCIAL_FIELDS) {
    const v = f[field.key];
    out[field.key] = v === null || v === undefined ? '' : String(v);
  }
  out.tds_status = f.tds_status ?? '';
  return out;
}

type MoneyDraft = Record<string, string> | null;

function FinancialsTab({
  dealId,
  canEdit,
  draft,
  onDraftChange,
}: {
  dealId: string;
  canEdit: boolean;
  draft: MoneyDraft;
  onDraftChange: Dispatch<SetStateAction<MoneyDraft>>;
}) {
  const { data, isError, refetch } = useQuery({
    queryKey: ['deal-financials', dealId],
    queryFn: () => fetchDealFinancials(dealId),
    enabled: Boolean(dealId),
  });

  if (!data) {
    return isError ? (
      <View style={styles.list}>
        <InlineLoadError
          label="Couldn’t load the money details"
          onRetry={() => void refetch()}
        />
      </View>
    ) : (
      <Loading />
    );
  }

  return (
    <FinancialsForm
      dealId={dealId}
      canEdit={canEdit}
      data={data}
      storedDraft={draft}
      onDraftChange={onDraftChange}
    />
  );
}

function FinancialsForm({
  dealId,
  canEdit,
  data,
  storedDraft,
  onDraftChange,
}: {
  dealId: string;
  canEdit: boolean;
  data: DealFinancialsRow;
  storedDraft: MoneyDraft;
  onDraftChange: Dispatch<SetStateAction<MoneyDraft>>;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const draft = { ...toDraft(data), ...storedDraft };
  const setDraft = (
    update: (current: Record<string, string>) => Record<string, string>
  ) =>
    onDraftChange((edited) => {
      const base = { ...toDraft(data), ...edited };
      const next = update(base);
      const touched: Record<string, string> = { ...edited };
      for (const key of Object.keys(next)) {
        if (next[key] !== base[key]) touched[key] = next[key];
      }
      return touched;
    });
  const [saving, setSaving] = useState(false);

  const tokenSafe = data.token_source === 'token_safe';
  const dirty =
    Object.keys(financialsPatch(toDraft(data), draft, data.token_source))
      .length > 0;

  async function save() {
    const patch = financialsPatch(toDraft(data), draft, data.token_source);
    if (Object.keys(patch).length === 0) return;
    setSaving(true);
    try {
      const next = await updateDealFinancials(dealId, patch);
      queryClient.setQueryData(['deal-financials', dealId], next);
      onDraftChange(null);
      await queryClient.invalidateQueries({
        queryKey: ['deal-events', dealId],
      });
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Could not save',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        Internal record-keeping. Nothing here is shared outside your account.
      </Text>
      {tokenSafe ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Token — recorded in Token Safe
          </Text>
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            {data.token.amount != null
              ? `${formatInr(data.token.amount)} · ${data.token.received_at ?? ''}`
              : data.token.status
                ? `Escrow ${data.token.status}`
                : 'Not yet'}
            {data.token.reference ? ` · ${data.token.reference}` : ''}
          </Text>
        </View>
      ) : null}
      {FINANCIAL_FIELDS.filter((f) => !(tokenSafe && f.token)).map((field) => (
        <View key={field.key}>
          <TextField
            label={field.label}
            value={draft[field.key] ?? ''}
            editable={canEdit}
            multiline={field.kind === 'multiline'}
            keyboardType={field.kind === 'money' ? 'decimal-pad' : 'default'}
            onChangeText={(text) =>
              setDraft((d) => ({ ...d, [field.key]: text }))
            }
          />
          {field.kind === 'money' ? (
            <AmountInWords value={draft[field.key]} />
          ) : null}
        </View>
      ))}
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>TDS</Text>
      <View style={styles.chipRow}>
        {(Object.keys(TDS_STATUS_LABELS) as TdsStatus[]).map((status) => (
          <ChoiceChip
            key={status}
            label={TDS_STATUS_LABELS[status]}
            selected={draft.tds_status === status}
            onPress={() =>
              canEdit &&
              setDraft((d) => ({
                ...d,
                tds_status: d.tds_status === status ? '' : status,
              }))
            }
          />
        ))}
      </View>
      {canEdit ? (
        <PrimaryButton
          label={dirty ? 'Save financials' : 'No changes'}
          onPress={() => void save()}
          busy={saving}
          disabled={!dirty}
        />
      ) : null}
      <TranchesSection dealId={dealId} canEdit={canEdit} />
      <CoBrokingSection dealId={dealId} canEdit={canEdit} />
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function localDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function TranchesSection({
  dealId,
  canEdit,
}: {
  dealId: string;
  canEdit: boolean;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [receiptFor, setReceiptFor] = useState<DealPaymentTrancheRow | null>(
    null
  );
  const [receivedAt, setReceivedAt] = useState('');
  const [receivedAmount, setReceivedAmount] = useState('');
  const [instrument, setInstrument] = useState('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['deal-tranches', dealId],
    queryFn: () => fetchDealTranches(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deal-tranches', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['focus'] }),
    ]);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    try {
      await action();
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  function openReceipt(t: DealPaymentTrancheRow) {
    setReceiptFor(t);
    setReceivedAt(t.received_at ?? localDateKey());
    setReceivedAmount(
      t.received_amount != null ? String(t.received_amount) : ''
    );
    setInstrument(t.instrument_ref ?? '');
  }

  function confirmRemove(t: DealPaymentTrancheRow) {
    dialog.show({
      title: `Remove "${t.label}"?`,
      message: 'Only a tranche with nothing received can be removed.',
      actions: [
        {
          label: 'Remove',
          onPress: () => {
            dialog.close();
            void run(t.id, () => deleteDealTranche(dealId, t.id));
          },
        },
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  const today = localDateKey();

  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        Payment schedule
      </Text>
      {isLoading ? (
        <Loading />
      ) : isError || !data ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            The payment schedule could not be loaded.
          </Text>
          <PrimaryButton label="Try again" onPress={() => void refetch()} />
        </View>
      ) : (
        <>
          {data.summary.count > 0 ? (
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              Scheduled {formatInr(data.summary.scheduled)} · Received{' '}
              {formatInr(data.summary.received)} · Outstanding{' '}
              <Text style={{ fontFamily: fonts.bold, color: colors.text }}>
                {formatInr(data.summary.outstanding)}
              </Text>
            </Text>
          ) : (
            <Text style={{ fontSize: 13, color: colors.textMuted }}>
              No tranches yet. Add the token, the agreement and registration
              payments, and record each one as it comes in.
            </Text>
          )}
          {data.tranches.map((t) => {
            const status = trancheStatus(t, today);
            const received = trancheReceived(t);
            const tint =
              status === 'received'
                ? colors.success
                : status === 'overdue'
                  ? colors.danger
                  : status === 'due' || status === 'partial'
                    ? colors.warning
                    : colors.textMuted;
            return (
              <Pressable
                key={t.id}
                disabled={!canEdit || busy === t.id}
                onPress={() => openReceipt(t)}
                onLongPress={() =>
                  canEdit &&
                  !t.received_at &&
                  !(t.received_amount ?? 0) &&
                  confirmRemove(t)
                }
                accessibilityRole="button"
                accessibilityLabel={`${t.label}, ${TRANCHE_STATUS_LABELS[status]}`}
                style={[
                  styles.card,
                  styles.row,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={
                    status === 'received' ? 'checkmark-circle' : 'cash-outline'
                  }
                  size={22}
                  color={tint}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: colors.text }]}>
                    {t.label} · {formatInr(t.amount)}
                  </Text>
                  <Text style={[styles.cardMeta, { color: tint }]}>
                    {TRANCHE_STATUS_LABELS[status]}
                    {t.due_date ? ` · due ${t.due_date}` : ''}
                    {t.received_at
                      ? ` · received ${t.received_at}${
                          received < t.amount ? ` (${formatInr(received)})` : ''
                        }`
                      : ''}
                    {t.instrument_ref ? ` · ${t.instrument_ref}` : ''}
                  </Text>
                </View>
              </Pressable>
            );
          })}
          {canEdit && receiptFor ? (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  gap: spacing.sm,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Receipt for {receiptFor.label} · {formatInr(receiptFor.amount)}
              </Text>
              <TextField
                label="Received on (YYYY-MM-DD)"
                value={receivedAt}
                onChangeText={setReceivedAt}
              />
              <TextField
                label="Amount received (blank = full)"
                value={receivedAmount}
                onChangeText={setReceivedAmount}
                keyboardType="decimal-pad"
              />
              <AmountInWords value={receivedAmount} />
              <TextField
                label="Instrument / UTR"
                value={instrument}
                onChangeText={setInstrument}
              />
              <PrimaryButton
                label="Save receipt"
                busy={busy === receiptFor.id}
                onPress={() =>
                  void run(receiptFor.id, async () => {
                    await updateDealTranche(dealId, receiptFor.id, {
                      received_at: receivedAt || null,
                      received_amount:
                        receivedAmount === '' ? null : receivedAmount,
                      instrument_ref: instrument || null,
                    });
                    setReceiptFor(null);
                  })
                }
              />
              <Pressable
                onPress={() => setReceiptFor(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel receipt"
              >
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textMuted,
                    textAlign: 'center',
                  }}
                >
                  Cancel
                </Text>
              </Pressable>
            </View>
          ) : null}
          {canEdit ? (
            <>
              <View style={styles.chipRow}>
                {TRANCHE_LABEL_SUGGESTIONS.map((s) => (
                  <ChoiceChip
                    key={s}
                    label={s}
                    selected={label === s}
                    onPress={() => setLabel(s)}
                  />
                ))}
              </View>
              <TextField
                label="Tranche"
                placeholder="Token, On agreement, On registration…"
                value={label}
                onChangeText={setLabel}
              />
              <TextField
                label="Amount"
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
              />
              <AmountInWords value={amount} />
              <TextField
                label="Due on (YYYY-MM-DD)"
                value={dueDate}
                onChangeText={setDueDate}
              />
              <PrimaryButton
                label="Add tranche"
                busy={busy === 'add'}
                disabled={!label.trim() || !amount}
                onPress={() =>
                  void run('add', async () => {
                    await addDealTranche(dealId, {
                      label: label.trim(),
                      amount,
                      due_date: dueDate || null,
                    });
                    setLabel('');
                    setAmount('');
                    setDueDate('');
                  })
                }
              />
            </>
          ) : null}
        </>
      )}
      <AppDialog {...dialog.dialogProps} />
    </View>
  );
}

function CoBrokingSection({
  dealId,
  canEdit,
}: {
  dealId: string;
  canEdit: boolean;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [payee, setPayee] = useState<string | null>(null);
  const [payeeName, setPayeeName] = useState('');
  const [side, setSide] = useState<PayoutSide | null>(null);
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [paidFor, setPaidFor] = useState<DealCoBrokerPayoutRow | null>(null);
  const [paidAt, setPaidAt] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [instrument, setInstrument] = useState('');
  const [editName, setEditName] = useState('');
  const [editSide, setEditSide] = useState<PayoutSide | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editStakeholder, setEditStakeholder] = useState<string | null>(null);
  const [editPercent, setEditPercent] = useState('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['deal-co-broking', dealId],
    queryFn: () => fetchDealCoBroking(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deal-co-broking', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-head', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deals'] }),
    ]);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    try {
      await action();
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  function pickPayee(id: string | null) {
    setPayee(id);
    const broker = data?.brokers.find((b) => b.id === id);
    setPayeeName(broker?.name ?? '');
    if (broker && (broker.side === 'buyer' || broker.side === 'seller')) {
      setSide(broker.side);
    }
  }

  function changePercent(value: string) {
    setPercent(value);
    const computed = payoutFromPercent(data?.deal_value, value);
    if (computed > 0) setAmount(String(computed));
  }

  function openPaid(p: DealCoBrokerPayoutRow) {
    setPaidFor(p);
    setEditName(p.payee_name);
    setEditSide(p.side);
    setEditAmount(String(p.amount));
    setEditStakeholder(p.stakeholder_id);
    setEditPercent(p.share_percent != null ? String(p.share_percent) : '');
    setPaidAt(p.paid_at ?? '');
    setPaidAmount(p.paid_amount != null ? String(p.paid_amount) : '');
    setInstrument(p.instrument_ref ?? '');
  }

  function confirmRemove(p: DealCoBrokerPayoutRow) {
    dialog.show({
      title: `Remove the payout to ${p.payee_name}?`,
      message: 'Only a payout with nothing paid can be removed.',
      actions: [
        {
          label: 'Remove',
          onPress: () => {
            dialog.close();
            void run(p.id, () => deleteCoBrokerPayout(dealId, p.id));
          },
        },
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  const name = payeeName.trim();

  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        Co-broking
      </Text>
      {isLoading ? (
        <Loading />
      ) : isError || !data ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            Co-broking could not be loaded.
          </Text>
          <PrimaryButton label="Try again" onPress={() => void refetch()} />
        </View>
      ) : (
        <>
          <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
            Your position on this deal
          </Text>
          <View style={styles.chipRow}>
            {DEAL_POSITIONS.map((p) => (
              <FilterChip
                key={p}
                label={DEAL_POSITION_LABELS[p].split(' — ')[0]}
                active={data.position === p}
                onPress={() =>
                  canEdit &&
                  void run('position', () =>
                    setDealPosition(dealId, data.position === p ? null : p)
                  )
                }
              />
            ))}
          </View>
          {data.position ? (
            <Text style={{ fontSize: 12, color: colors.textMuted }}>
              {DEAL_POSITION_LABELS[data.position]}
            </Text>
          ) : null}
          {data.payouts.length > 0 ? (
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              {data.summary.collected !== null
                ? `Collected ${formatInr(data.summary.collected)} · `
                : ''}
              Co-brokers {formatInr(data.summary.payouts)} · Paid out{' '}
              {formatInr(data.summary.paid_out)} · Still to pay{' '}
              {formatInr(data.summary.to_pay)}
              {data.summary.net !== null ? (
                <>
                  {' · Your share '}
                  <Text style={{ fontFamily: fonts.bold, color: colors.text }}>
                    {formatInr(data.summary.net)}
                  </Text>
                </>
              ) : null}
            </Text>
          ) : (
            <Text style={{ fontSize: 13, color: colors.textMuted }}>
              No co-brokers. If you collect the commission and pay the
              buyer&apos;s or seller&apos;s agent a share, add each one here.
              Your totals then count only your share.
            </Text>
          )}
          {data.payouts.map((p) => {
            const status = payoutStatus(p);
            const paid = payoutPaid(p);
            const tint =
              status === 'paid'
                ? colors.success
                : status === 'partial'
                  ? colors.warning
                  : colors.textMuted;
            return (
              <Pressable
                key={p.id}
                disabled={!canEdit || busy === p.id}
                onPress={() => openPaid(p)}
                onLongPress={() =>
                  canEdit &&
                  !p.paid_at &&
                  !(p.paid_amount ?? 0) &&
                  confirmRemove(p)
                }
                accessibilityRole="button"
                accessibilityLabel={`${p.payee_name}, ${PAYOUT_STATUS_LABELS[status]}`}
                style={[
                  styles.card,
                  styles.row,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={
                    status === 'paid' ? 'checkmark-circle' : 'people-outline'
                  }
                  size={22}
                  color={tint}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: colors.text }]}>
                    {p.payee_name} · {formatInr(p.amount)}
                  </Text>
                  <Text style={[styles.cardMeta, { color: tint }]}>
                    {PAYOUT_STATUS_LABELS[status]}
                    {p.side ? ` · ${PAYOUT_SIDE_LABELS[p.side]}` : ''}
                    {p.share_percent != null
                      ? ` · ${p.share_percent}% of the deal`
                      : ''}
                    {p.paid_at
                      ? ` · paid ${p.paid_at}${
                          paid < p.amount ? ` (${formatInr(paid)})` : ''
                        }`
                      : ''}
                    {p.instrument_ref ? ` · ${p.instrument_ref}` : ''}
                  </Text>
                </View>
              </Pressable>
            );
          })}
          {canEdit && paidFor ? (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  gap: spacing.sm,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Payout to {paidFor.payee_name}
              </Text>
              {data.brokers.length > 0 || paidFor.stakeholder_id ? (
                <View style={styles.chipRow}>
                  <ChoiceChip
                    label="Not linked"
                    selected={editStakeholder === null}
                    onPress={() => setEditStakeholder(null)}
                  />
                  {paidFor.stakeholder_id &&
                  !data.brokers.some((b) => b.id === paidFor.stakeholder_id) ? (
                    <ChoiceChip
                      label={`${paidFor.payee_name} (no longer a broker)`}
                      selected={editStakeholder === paidFor.stakeholder_id}
                      onPress={() => setEditStakeholder(paidFor.stakeholder_id)}
                    />
                  ) : null}
                  {data.brokers.map((b) => (
                    <ChoiceChip
                      key={b.id}
                      label={b.name}
                      selected={editStakeholder === b.id}
                      onPress={() => {
                        if (editStakeholder === b.id) {
                          setEditStakeholder(null);
                          return;
                        }
                        setEditStakeholder(b.id);
                        setEditName(b.name);
                        if (b.side === 'buyer' || b.side === 'seller') {
                          setEditSide(b.side);
                        }
                      }}
                    />
                  ))}
                </View>
              ) : null}
              <TextField
                label="Broker"
                value={editName}
                onChangeText={setEditName}
              />
              <View style={styles.chipRow}>
                {(['buyer', 'seller'] as const).map((s) => (
                  <ChoiceChip
                    key={s}
                    label={PAYOUT_SIDE_LABELS[s]}
                    selected={editSide === s}
                    onPress={() => setEditSide(editSide === s ? null : s)}
                  />
                ))}
              </View>
              <TextField
                label="% of deal value (optional)"
                value={editPercent}
                onChangeText={(v) => {
                  setEditPercent(v);
                  const computed = payoutFromPercent(data.deal_value, v);
                  if (computed > 0) setEditAmount(String(computed));
                }}
                keyboardType="decimal-pad"
              />
              <TextField
                label="Payout amount"
                value={editAmount}
                onChangeText={setEditAmount}
                keyboardType="decimal-pad"
              />
              <AmountInWords value={editAmount} />
              <TextField
                label="Paid on (YYYY-MM-DD, blank = not yet)"
                value={paidAt}
                onChangeText={setPaidAt}
              />
              {!paidAt ? (
                <FilterChip
                  label="Paid today"
                  active={false}
                  onPress={() => {
                    setPaidAt(localDateKey());
                    setPaidAmount('');
                  }}
                />
              ) : null}
              <TextField
                label="Amount paid (blank = full)"
                value={paidAmount}
                onChangeText={setPaidAmount}
                keyboardType="decimal-pad"
              />
              <AmountInWords value={paidAmount} />
              <TextField
                label="Instrument / UTR"
                value={instrument}
                onChangeText={setInstrument}
              />
              <PrimaryButton
                label="Save payout"
                busy={busy === paidFor.id}
                disabled={!editName.trim() || !editAmount}
                onPress={() =>
                  void run(paidFor.id, async () => {
                    await updateCoBrokerPayout(dealId, paidFor.id, {
                      payee_name: editName,
                      side: editSide,
                      amount: editAmount,
                      share_percent: editPercent === '' ? null : editPercent,
                      ...(editStakeholder !== paidFor.stakeholder_id
                        ? { stakeholder_id: editStakeholder }
                        : {}),
                      paid_at: paidAt || null,
                      paid_amount: paidAmount === '' ? null : paidAmount,
                      instrument_ref: instrument || null,
                    });
                    setPaidFor(null);
                  })
                }
              />
              <Pressable
                onPress={() => setPaidFor(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel payout edit"
              >
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textMuted,
                    textAlign: 'center',
                  }}
                >
                  Cancel
                </Text>
              </Pressable>
            </View>
          ) : null}
          {canEdit ? (
            <>
              {data.brokers.length > 0 ? (
                <View style={styles.chipRow}>
                  {data.brokers.map((b) => (
                    <ChoiceChip
                      key={b.id}
                      label={b.name}
                      selected={payee === b.id}
                      onPress={() => pickPayee(payee === b.id ? null : b.id)}
                    />
                  ))}
                </View>
              ) : (
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  Add the other agents under Stakeholders with the role Broker,
                  and they appear here to pick.
                </Text>
              )}
              <TextField
                label="Pay to"
                placeholder="Broker or firm name"
                value={payeeName}
                onChangeText={(v) => {
                  setPayee(null);
                  setPayeeName(v);
                }}
              />
              <View style={styles.chipRow}>
                {(['buyer', 'seller'] as const).map((s) => (
                  <ChoiceChip
                    key={s}
                    label={PAYOUT_SIDE_LABELS[s]}
                    selected={side === s}
                    onPress={() => setSide(side === s ? null : s)}
                  />
                ))}
              </View>
              <TextField
                label="% of deal value (optional)"
                placeholder="0.5"
                value={percent}
                onChangeText={changePercent}
                keyboardType="decimal-pad"
              />
              <TextField
                label="Amount"
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
              />
              <AmountInWords value={amount} />
              <PrimaryButton
                label="Add co-broker payout"
                busy={busy === 'add'}
                disabled={!name || !amount}
                onPress={() =>
                  void run('add', async () => {
                    await addCoBrokerPayout(dealId, {
                      payee_name: name,
                      stakeholder_id: payee,
                      side,
                      share_percent: percent || null,
                      amount,
                    });
                    setPayee(null);
                    setPayeeName('');
                    setSide(null);
                    setPercent('');
                    setAmount('');
                  })
                }
              />
            </>
          ) : null}
        </>
      )}
      <AppDialog {...dialog.dialogProps} />
    </View>
  );
}

function TimelineTab({
  dealId,
  canEdit,
}: {
  dealId: string;
  canEdit: boolean;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [note, setNote] = useState('');
  const [visibility, setVisibility] = useState<DealVisibility>('internal');
  const [saving, setSaving] = useState(false);
  const [composerOpen, setComposerOpen] = useState<boolean | null>(null);

  const {
    data: events = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-events', dealId],
    queryFn: () => fetchDealEvents(dealId),
    enabled: Boolean(dealId),
  });

  async function add() {
    const text = note.trim();
    if (!text) return;
    setSaving(true);
    try {
      await addDealNoteWithVisibility(dealId, text, visibility);
      setNote('');
      setComposerOpen(false);
      await queryClient.invalidateQueries({
        queryKey: ['deal-events', dealId],
      });
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Could not add',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="the timeline" onRetry={() => void refetch()} />;
  }

  const showComposer = composerOpen ?? events.length === 0;

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        Every change, in order. Entries cannot be edited or removed.
      </Text>
      {canEdit && showComposer ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <TextField
            placeholder="Add an internal note…"
            value={note}
            multiline
            autoFocus={composerOpen === true}
            onChangeText={setNote}
          />
          <VisibilityChips value={visibility} onChange={setVisibility} />
          <PrimaryButton
            label="Add note"
            onPress={() => void add()}
            busy={saving}
            disabled={!note.trim()}
          />
          <View style={styles.actions}>
            <ActionButton
              label="Cancel"
              icon="close-outline"
              onPress={() => setComposerOpen(false)}
            />
          </View>
        </View>
      ) : canEdit ? (
        <View style={styles.actions}>
          <ActionButton
            label="Add a note"
            icon="create-outline"
            onPress={() => setComposerOpen(true)}
          />
        </View>
      ) : null}
      {events.length === 0 ? (
        <EmptyState
          icon="time-outline"
          title="Nothing recorded yet"
          subtitle=""
        />
      ) : (
        events.map((ev) => {
          const noteText =
            ev.event_type === 'note_added' &&
            typeof ev.metadata?.note === 'string'
              ? ev.metadata.note
              : null;
          return (
            <View
              key={ev.id}
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {noteText ?? ev.title}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                {DEAL_EVENT_LABELS[ev.event_type] ?? ev.event_type}
                {eventByline(ev)} · {auditDateTime(ev.created_at)}
              </Text>
            </View>
          );
        })
      )}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function useBusyIds() {
  const ids = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const lock = (id: string) => {
    ids.current.add(id);
    setBusy(new Set(ids.current));
  };
  const release = (id: string) => {
    ids.current.delete(id);
    const remaining: ReadonlySet<string> = new Set(ids.current);
    setBusy(remaining);
    return remaining;
  };
  return { busy, lock, release };
}

async function tickMilestone(
  queryClient: QueryClient,
  dealId: string,
  milestoneId: string,
  status: DealMilestoneStatus,
  handlers: {
    lock: (id: string) => void;
    release: (id: string) => ReadonlySet<string>;
    onError: (err: unknown) => void;
  }
) {
  const key = ['deal-milestones', dealId];
  handlers.lock(milestoneId);
  await queryClient.cancelQueries({ queryKey: key });
  const previousRow = queryClient
    .getQueryData<DealMilestoneRow[]>(key)
    ?.find((row) => row.id === milestoneId);
  queryClient.setQueryData<DealMilestoneRow[]>(
    key,
    (rows) => rows && applyMilestonePatch(rows, milestoneId, { status })
  );
  try {
    await updateDealMilestone(dealId, milestoneId, { status });
    void haptic.success();
  } catch (err) {
    if (previousRow) {
      queryClient.setQueryData<DealMilestoneRow[]>(
        key,
        (rows) => rows && withMilestoneRow(rows, previousRow)
      );
    }
    handlers.onError(err);
  } finally {
    const remaining = handlers.release(milestoneId);
    const stillSaving = queryClient
      .getQueryData<DealMilestoneRow[]>(key)
      ?.some((row) => remaining.has(row.id));
    if (!stillSaving) {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
      ]);
    }
  }
}

function MilestonesTab({
  dealId,
  canEdit,
  stage,
  stages,
  onMoveStage,
  onOpenTab,
  contactId,
  propertyId,
}: {
  dealId: string;
  canEdit: boolean;
  stage: PipelineStage | null;
  stages: PipelineStage[];
  onMoveStage: (stage: PipelineStage) => void;
  onOpenTab: (tab: DealWorkspaceTab) => void;
  contactId: string | null;
  propertyId: string | null;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const { busy, lock, release } = useBusyIds();
  const [title, setTitle] = useState('');

  const {
    data: milestones = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-milestones', dealId],
    queryFn: () => fetchDealMilestones(dealId),
    enabled: Boolean(dealId),
  });
  const behind = milestonesBehindStage(milestones, stage);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deal-milestones', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
    ]);

  async function run(key: string, action: () => Promise<unknown>) {
    lock(key);
    try {
      await action();
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      release(key);
    }
  }

  function chooseVisibility(m: DealMilestoneRow) {
    dialog.show({
      title: `Who can see "${m.title}"?`,
      message: 'Stakeholder links show only what their side may see.',
      actions: [
        ...(Object.keys(DEAL_VISIBILITY_LABELS) as DealVisibility[]).map(
          (v) => ({
            label: `${v === m.visibility ? '✓ ' : ''}${DEAL_VISIBILITY_LABELS[v]}`,
            onPress: () => {
              dialog.close();
              void run(m.id, () => setDealMilestoneVisibility(dealId, m.id, v));
            },
          })
        ),
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  const showError = (err: unknown) =>
    dialog.show({
      title: 'That did not work',
      message: friendlyError(errorText(err)),
    });

  async function nudgeMoney(rows: DealMilestoneRow[]) {
    const money = rows.filter((row) => isMoneyMilestone(row.template_key));
    if (money.length === 0) return;
    const financials = await queryClient
      .fetchQuery({
        queryKey: ['deal-financials', dealId],
        queryFn: () => fetchDealFinancials(dealId),
      })
      .catch(() => null);
    if (!financials) return;
    const m = money.find(
      (row) =>
        isMoneyMilestone(row.template_key) &&
        financials[MONEY_MILESTONES[row.template_key].amountField] == null &&
        !(
          row.template_key === 'token_paid' &&
          financials.token_source === 'token_safe'
        )
    );
    if (!m || !isMoneyMilestone(m.template_key)) return;
    const spec = MONEY_MILESTONES[m.template_key];
    dialog.show({
      title: 'Record it in Money',
      message: `${m.title} is done. Add the ${spec.amountLabel.toLowerCase()} in Money so the figures agree.`,
      actions: [
        {
          label: 'Open Money',
          onPress: () => {
            dialog.close();
            onOpenTab('money');
          },
        },
        { label: 'Later', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  async function complete(m: DealMilestoneRow, earlier: DealMilestoneRow[]) {
    dialog.close();
    const done: DealMilestoneRow[] = [];
    for (const row of [...earlier, m]) {
      let ok = true;
      await tickMilestone(queryClient, dealId, row.id, 'completed', {
        lock,
        release,
        onError: (err) => {
          ok = false;
          showError(err);
        },
      });
      if (ok) done.push(row);
    }
    await nudgeMoney(done.includes(m) ? [m, ...done] : done);
  }

  function toggle(m: DealMilestoneRow) {
    if (m.status === 'completed') {
      void tickMilestone(queryClient, dealId, m.id, 'pending', {
        lock,
        release,
        onError: showError,
      });
      return;
    }
    const earlier = earlierOpenMilestones(milestones, m).filter(
      (row) => !busy.has(row.id)
    );
    if (earlier.length === 0) {
      void complete(m, []);
      return;
    }
    dialog.show({
      title: 'Earlier milestones are still open',
      message: `${m.title} comes after: ${earlier.map((row) => row.title).join(', ')}.`,
      actions: [
        {
          label: 'Complete them too',
          onPress: () => void complete(m, earlier),
        },
        { label: 'Only this one', onPress: () => void complete(m, []) },
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  async function settleBehind(status: 'completed' | 'skipped') {
    const done: DealMilestoneRow[] = [];
    for (const row of behind) {
      let ok = true;
      await tickMilestone(queryClient, dealId, row.id, status, {
        lock,
        release,
        onError: (err) => {
          ok = false;
          showError(err);
        },
      });
      if (ok) done.push(row);
    }
    if (status === 'completed') await nudgeMoney(done);
  }

  function chooseStatus(m: DealMilestoneRow) {
    dialog.show({
      title: m.title,
      message: 'Ticking a milestone never moves the stage by itself.',
      actions: [
        ...(m.status === 'pending' || m.status === 'in_progress'
          ? [
              {
                label: 'Make a task',
                onPress: () => {
                  dialog.close();
                  void run(`task-${m.id}`, () =>
                    addDealTask(dealId, {
                      title: m.title,
                      priority: 'medium',
                      dueDate: m.target_date
                        ? new Date(`${m.target_date}T09:00:00`).toISOString()
                        : null,
                      contactId,
                      propertyId,
                    }).then(() =>
                      queryClient.invalidateQueries({
                        queryKey: ['deal-tasks', dealId],
                      })
                    )
                  );
                },
              },
            ]
          : []),
        {
          label: `Visibility: ${DEAL_VISIBILITY_LABELS[m.visibility ?? 'internal']}`,
          onPress: () => {
            dialog.close();
            chooseVisibility(m);
          },
        },
        ...(Object.keys(DEAL_MILESTONE_STATUS_LABELS) as DealMilestoneStatus[])
          .filter((s) => s !== m.status)
          .map((s) => ({
            label: DEAL_MILESTONE_STATUS_LABELS[s],
            onPress: () => {
              dialog.close();
              void tickMilestone(queryClient, dealId, m.id, s, {
                lock,
                release,
                onError: (err) =>
                  dialog.show({
                    title: 'That did not work',
                    message: friendlyError(errorText(err)),
                  }),
              });
            },
          })),
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="milestones" onRetry={() => void refetch()} />;
  }

  const done = milestones.filter(
    (m) => m.status === 'completed' || m.status === 'skipped'
  ).length;
  const nextStage = suggestedNextStage(stages, stage, milestones);
  const groups = groupMilestonesByPhase(milestones);
  const settling = behind.some((m) => busy.has(m.id));

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      {milestones.length === 0 ? (
        <>
          <EmptyState
            icon="checkmark-done-outline"
            title="No milestones yet"
            subtitle="Token, legal, agreement, registration, handover — the standard closing checklist."
          />
          {canEdit ? (
            <PrimaryButton
              label="Add the standard checklist"
              busy={busy.has('standard')}
              onPress={() =>
                void run('standard', () => addStandardMilestones(dealId))
              }
            />
          ) : null}
        </>
      ) : (
        <>
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            {done} / {milestones.length} done
          </Text>
          {behind.length > 0 && stage ? (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.warningSoft,
                  borderColor: colors.warning,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {behind.length === 1
                  ? '1 milestone is behind the stage'
                  : `${behind.length} milestones are behind the stage`}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                The deal is on {stage.name}, but{' '}
                {behind.map((m) => m.title).join(', ')}{' '}
                {behind.length === 1 ? 'is' : 'are'} still open.
              </Text>
              {canEdit ? (
                <View style={[styles.row, { marginTop: spacing.sm }]}>
                  <ActionButton
                    label="Mark them done"
                    icon="checkmark-done-outline"
                    busy={settling}
                    onPress={() => void settleBehind('completed')}
                  />
                  <ActionButton
                    label="Skip them"
                    icon="play-skip-forward-outline"
                    busy={settling}
                    onPress={() => void settleBehind('skipped')}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
          {nextStage && canEdit ? (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.success,
                },
              ]}
            >
              <Text style={[styles.cardMeta, { color: colors.text }]}>
                Everything for this stage is done. Move the deal to{' '}
                {nextStage.name}?
              </Text>
              <View style={[styles.row, { marginTop: spacing.sm }]}>
                <ActionButton
                  label="Move stage"
                  icon="arrow-forward"
                  onPress={() => onMoveStage(nextStage)}
                />
              </View>
            </View>
          ) : null}
          {groups.map((group) => (
            <View key={group.label} style={{ gap: spacing.sm }}>
              <Text
                style={[styles.phaseHeading, { color: colors.textMuted }]}
                accessibilityRole="header"
              >
                {group.label.toUpperCase()} · {group.done}/{group.items.length}
              </Text>
              {group.items.map((m) => {
                const isDone =
                  m.status === 'completed' || m.status === 'skipped';
                const checked = m.status === 'completed';
                const meta = [
                  m.target_date ? `Due ${auditDate(m.target_date)}` : null,
                  m.completed_at ? `Done ${auditDate(m.completed_at)}` : null,
                  m.status === 'in_progress' || m.status === 'skipped'
                    ? DEAL_MILESTONE_STATUS_LABELS[m.status]
                    : null,
                  m.visibility && m.visibility !== 'internal'
                    ? DEAL_VISIBILITY_LABELS[m.visibility]
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.card,
                      styles.row,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        opacity: isDone ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Pressable
                      disabled={!canEdit || busy.has(m.id)}
                      onPress={() => toggle(m)}
                      hitSlop={10}
                      accessibilityRole="checkbox"
                      accessibilityState={{
                        checked,
                        disabled: !canEdit || busy.has(m.id),
                      }}
                      accessibilityLabel={
                        checked
                          ? `Reopen ${m.title}`
                          : `Mark ${m.title} completed`
                      }
                    >
                      <Ionicons
                        name={
                          checked
                            ? 'checkmark-circle'
                            : m.status === 'skipped'
                              ? 'remove-circle-outline'
                              : 'ellipse-outline'
                        }
                        size={24}
                        color={checked ? colors.success : colors.textMuted}
                      />
                    </Pressable>
                    <Pressable
                      style={{ flex: 1 }}
                      disabled={!canEdit || busy.has(m.id)}
                      onPress={() => chooseStatus(m)}
                      accessibilityRole="button"
                      accessibilityLabel={`More options for ${m.title}`}
                    >
                      <Text
                        style={[
                          styles.cardTitle,
                          {
                            color: colors.text,
                            textDecorationLine: checked
                              ? 'line-through'
                              : 'none',
                          },
                        ]}
                      >
                        {m.title}
                      </Text>
                      {meta ? (
                        <Text
                          style={[styles.cardMeta, { color: colors.textMuted }]}
                        >
                          {meta}
                        </Text>
                      ) : null}
                      {behind.some((b) => b.id === m.id) ? (
                        <Text
                          style={[styles.cardMeta, { color: colors.warning }]}
                        >
                          Behind the stage
                        </Text>
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
          {canEdit ? (
            <>
              <TextField
                placeholder="Custom milestone…"
                value={title}
                onChangeText={setTitle}
              />
              <PrimaryButton
                label="Add milestone"
                busy={busy.has('custom')}
                disabled={!title.trim()}
                onPress={() =>
                  void run('custom', async () => {
                    await addCustomMilestone(dealId, title.trim(), null);
                    setTitle('');
                  })
                }
              />
            </>
          ) : null}
        </>
      )}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function TasksTab({
  dealId,
  canEdit,
  contactId,
  propertyId,
}: {
  dealId: string;
  canEdit: boolean;
  contactId: string | null;
  propertyId: string | null;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<DealTaskRow['priority']>('medium');
  const [busy, setBusy] = useState<string | null>(null);
  const titleInput = useRef<TextInputInstance>(null);

  const {
    data: tasks = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-tasks', dealId],
    queryFn: () => fetchDealTasks(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['deal-tasks', dealId] });

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    try {
      await action();
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="tasks" onRetry={() => void refetch()} />;
  }

  const ordered = [
    ...tasks.filter((t) => !t.completed),
    ...tasks.filter((t) => t.completed),
  ];

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      {canEdit ? (
        <>
          <TextField
            ref={titleInput}
            placeholder="What needs doing?"
            value={title}
            onChangeText={setTitle}
          />
          <View style={styles.chipRow}>
            {(['low', 'medium', 'high'] as const).map((p) => (
              <ChoiceChip
                key={p}
                label={p}
                selected={priority === p}
                onPress={() => setPriority(p)}
              />
            ))}
          </View>
          <PrimaryButton
            label="Add task"
            busy={busy === 'new'}
            disabled={!title.trim()}
            onPress={() =>
              void run('new', async () => {
                await addDealTask(dealId, {
                  title: title.trim(),
                  priority,
                  dueDate: null,
                  contactId,
                  propertyId,
                });
                setTitle('');
              })
            }
          />
        </>
      ) : null}
      {ordered.length === 0 ? (
        <EmptyState
          icon="list-outline"
          title="Nothing to do on this deal"
          subtitle="Tasks you add here also show in Calendar and Today."
          action={
            canEdit ? (
              <PrimaryButton
                label="Add a task"
                icon="add"
                onPress={() => titleInput.current?.focus()}
              />
            ) : undefined
          }
        />
      ) : (
        ordered.map((task) => (
          <Pressable
            key={task.id}
            disabled={!canEdit || busy === task.id}
            onPress={() =>
              void run(task.id, () =>
                setDealTaskCompleted(task.id, !task.completed)
              )
            }
            style={[
              styles.card,
              styles.row,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                opacity: task.completed ? 0.6 : 1,
              },
            ]}
          >
            <Ionicons
              name={task.completed ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={task.completed ? colors.success : colors.textMuted}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.cardTitle,
                  {
                    color: colors.text,
                    textDecorationLine: task.completed
                      ? 'line-through'
                      : 'none',
                  },
                ]}
              >
                {task.title}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                {task.priority} priority
                {task.due_date ? ` · due ${auditDate(task.due_date)}` : ''}
              </Text>
            </View>
          </Pressable>
        ))
      )}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function InvoicesTab({
  dealId,
  openInvoiceId,
}: {
  dealId: string;
  openInvoiceId?: string;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(
    openInvoiceId ?? null
  );

  const {
    data: invoices = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-invoices', dealId],
    queryFn: () => fetchInvoices(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['deal-invoices', dealId] });

  async function create() {
    setBusy('new');
    try {
      const draft = await createInvoice(dealId);
      await refresh();
      void haptic.success();
      // Straight into the editor: an agent has to be able to correct
      // the prefill before issuing makes it immutable.
      setEditingId(draft.id);
    } catch (err) {
      dialog.show({
        title: 'Could not create',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function act(
    invoice: InvoiceRow,
    action: 'issue' | 'cancel' | 'mark-paid' | 'send',
    body: Record<string, unknown>,
    successTitle: string
  ) {
    setBusy(invoice.id);
    try {
      await invoiceAction(invoice.id, action, body);
      await refresh();
      void haptic.success();
      dialog.show({ title: successTitle, message: '' });
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  /**
   * Download the PDF through the authed route and hand it to the share
   * sheet. The bucket is private, so there is no URL a viewer could open
   * directly — the bearer token has to travel with the request.
   */
  async function sharePdf(invoice: InvoiceRow) {
    setBusy(invoice.id);
    try {
      const file = await File.downloadFileAsync(
        `${apiBase()}/api/invoices/${invoice.id}/pdf?download=1`,
        new File(Paths.cache, `invoice-${invoice.id}.pdf`),
        { headers: await authHeaders(), idempotent: true }
      );
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf' });
      }
    } catch (err) {
      dialog.show({
        title: 'Could not open',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return <Loading />;
  }
  if (isLoadingError) {
    return <TabLoadError what="invoices" onRetry={() => void refetch()} />;
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
    >
      <Pressable
        onPress={create}
        disabled={busy === 'new'}
        style={[styles.primaryButton, { backgroundColor: colors.primary }]}
      >
        {busy === 'new' ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Ionicons name="add" size={18} color="#fff" />
        )}
        <Text style={styles.primaryButtonText}>New invoice</Text>
      </Pressable>

      {invoices.length === 0 ? (
        <EmptyState
          icon="receipt-outline"
          title="No invoices yet"
          subtitle="A new invoice fills itself in from this deal's value, brokerage rate and property."
        />
      ) : (
        invoices.map((invoice) => (
          <View
            key={invoice.id}
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.cardHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>
                  {invoice.invoice_number ?? 'Draft'}
                </Text>
                <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                  {INVOICE_STATUS_LABELS[invoice.status]} · {invoice.side} ·{' '}
                  {invoice.share_percent}%
                </Text>
                <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                  {invoice.bill_to?.name ?? 'No customer name'} ·{' '}
                  {auditDate(invoice.invoice_date)}
                </Text>
              </View>
              <Text style={[styles.amount, { color: colors.text }]}>
                {formatInr(invoice.grand_total)}
              </Text>
            </View>

            <View style={styles.actions}>
              {invoice.status === 'draft' && (
                <>
                  <ActionButton
                    label="Review"
                    icon="create-outline"
                    busy={false}
                    onPress={() => setEditingId(invoice.id)}
                  />
                  <ActionButton
                    label="Issue"
                    icon="checkmark-circle-outline"
                    busy={busy === invoice.id}
                    onPress={() =>
                      act(invoice, 'issue', {}, 'Issued and numbered')
                    }
                  />
                </>
              )}
              {invoice.status !== 'draft' && (
                <ActionButton
                  label="PDF"
                  icon="document-outline"
                  busy={busy === invoice.id}
                  onPress={() => sharePdf(invoice)}
                />
              )}
              {(invoice.status === 'issued' || invoice.status === 'sent') && (
                <>
                  <ActionButton
                    label="WhatsApp"
                    icon="logo-whatsapp"
                    busy={busy === invoice.id}
                    onPress={() =>
                      act(invoice, 'send', { channel: 'whatsapp' }, 'Sent')
                    }
                  />
                  <ActionButton
                    label="Mark paid"
                    icon="wallet-outline"
                    busy={busy === invoice.id}
                    onPress={() => act(invoice, 'mark-paid', {}, 'Marked paid')}
                  />
                </>
              )}
              {invoice.status !== 'draft' && invoice.status !== 'cancelled' && (
                <ActionButton
                  label="Cancel"
                  icon="ban-outline"
                  busy={busy === invoice.id}
                  onPress={() =>
                    dialog.show({
                      title: `Cancel ${invoice.invoice_number}?`,
                      message:
                        'The number stays in your series so the books have no gap.',
                      actions: [
                        {
                          label: 'Keep it',
                          onPress: dialog.close,
                          variant: 'muted',
                        },
                        {
                          label: 'Cancel invoice',
                          variant: 'destructive',
                          onPress: () => {
                            dialog.close();
                            void act(
                              invoice,
                              'cancel',
                              {},
                              'Invoice cancelled'
                            );
                          },
                        },
                      ],
                    })
                  }
                />
              )}
            </View>
          </View>
        ))
      )}
      <InvoiceEditorSheet
        invoiceId={editingId}
        visible={invoices.some(
          ({ id, status }) => id === editingId && status === 'draft'
        )}
        onClose={() => setEditingId(null)}
        onSaved={refresh}
      />
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function DocumentsTab({
  dealId,
  canEdit,
}: {
  dealId: string;
  canEdit: boolean;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [category, setCategory] = useState<DealDocumentCategory>('identity');
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [expiryFor, setExpiryFor] = useState<string | null>(null);
  const [expiryText, setExpiryText] = useState('');

  const {
    data: documents = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-documents', dealId],
    queryFn: () => fetchDealDocuments(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deal-documents', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
    ]);

  async function patch(
    doc: DealDocumentRow,
    body: {
      status?: DealDocumentStatus;
      expires_at?: string | null;
      superseded_by?: string;
    }
  ) {
    setBusy(doc.id);
    try {
      await updateDealDocument(dealId, doc.id, body);
      await refresh();
      setExpiryFor(null);
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Could not update',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  function chooseStatus(doc: DealDocumentRow) {
    const options = nextDocumentStatuses(doc.status);
    if (options.length === 0) return;
    dialog.show({
      title: doc.title,
      message: 'Status only moves forward.',
      actions: [
        ...options.map((status) => ({
          label: DEAL_DOCUMENT_STATUS_LABELS[status],
          onPress: () => {
            dialog.close();
            void patch(doc, { status });
          },
        })),
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  function chooseDocVisibility(doc: DealDocumentRow) {
    dialog.show({
      title: `Who can open "${doc.title}"?`,
      message:
        'Photos carry the viewer\u2019s name as a watermark when opened through a link.',
      actions: [
        ...(Object.keys(DEAL_VISIBILITY_LABELS) as DealVisibility[]).map(
          (v) => ({
            label: `${v === doc.visibility ? '✓ ' : ''}${DEAL_VISIBILITY_LABELS[v]}`,
            onPress: () => {
              dialog.close();
              setBusy(doc.id);
              void setDealDocumentVisibility(dealId, doc.id, v)
                .then(refresh)
                .catch((err) =>
                  dialog.show({
                    title: 'Could not update',
                    message: friendlyError(errorText(err)),
                  })
                )
                .finally(() => setBusy(null));
            },
          })
        ),
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  function chooseReplacement(doc: DealDocumentRow) {
    const candidates = documents.filter(
      (d) => d.id !== doc.id && !d.superseded_by
    );
    if (candidates.length === 0) {
      dialog.show({ title: 'Upload the newer version first', message: '' });
      return;
    }
    dialog.show({
      title: `Supersede "${doc.title}"`,
      message:
        'Pick the document that replaces it. This one stays in the folder, marked.',
      actions: [
        ...candidates.map((d) => ({
          label: d.title,
          onPress: () => {
            dialog.close();
            void patch(doc, { superseded_by: d.id });
          },
        })),
        { label: 'Cancel', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  async function pickAndUpload() {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/*'],
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return;

    const asset = picked.assets[0];
    setBusy('upload');
    try {
      await uploadDealDocument(
        dealId,
        {
          uri: asset.uri,
          name: asset.name || 'document',
          mimeType: asset.mimeType || 'application/octet-stream',
        },
        category
      );
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Upload failed',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function openDocument(doc: DealDocumentRow) {
    setBusy(`open:${doc.id}`);
    try {
      await Linking.openURL(await fetchDealDocumentUrl(dealId, doc.id));
    } catch (err) {
      dialog.show({
        title: 'Could not open it',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function read(doc: DealDocumentRow) {
    setBusy(doc.id);
    try {
      await extractDocument(dealId, doc.id);
      await refresh();
      setExpanded(doc.id);
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Could not read',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function remove(doc: DealDocumentRow) {
    setBusy(doc.id);
    try {
      await deleteDealDocument(dealId, doc.id);
      await refresh();
    } catch (err) {
      dialog.show({
        title: 'Could not delete',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="documents" onRetry={() => void refetch()} />;
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {DEAL_DOCUMENT_CATEGORIES.map((option) => (
          <ChoiceChip
            key={option.value}
            label={option.label}
            selected={category === option.value}
            onPress={() => setCategory(option.value)}
          />
        ))}
      </ScrollView>

      {canEdit && documents.length > 0 && (
        <Pressable
          onPress={pickAndUpload}
          disabled={busy === 'upload'}
          style={[styles.primaryButton, { backgroundColor: colors.primary }]}
        >
          {busy === 'upload' ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
          )}
          <Text style={styles.primaryButtonText}>Upload document</Text>
        </Pressable>
      )}

      {documents.length === 0 ? (
        <EmptyState
          icon="folder-open-outline"
          title="Nothing filed against this deal yet"
          subtitle="Upload Aadhaar, PAN, agreement drafts or old deeds. Every view goes through a signed link that expires."
          action={
            canEdit ? (
              <PrimaryButton
                label="Upload a document"
                icon="cloud-upload-outline"
                busy={busy === 'upload'}
                onPress={() => void pickAndUpload()}
              />
            ) : undefined
          }
        />
      ) : (
        documents.map((doc) => {
          const entries = extractionEntries(doc.extracted);
          return (
            <View
              key={doc.id}
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {doc.title}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                {categoryLabel(doc.category)}
                {doc.size_bytes
                  ? ` · ${Math.max(1, Math.round(doc.size_bytes / 1024))} KB`
                  : ''}
              </Text>
              {(doc.status || doc.superseded_by || doc.expires_at) && (
                <Text
                  style={[
                    styles.cardMeta,
                    {
                      color: doc.superseded_by
                        ? colors.warning
                        : colors.textMuted,
                    },
                  ]}
                >
                  {doc.status
                    ? DEAL_DOCUMENT_STATUS_LABELS[doc.status]
                    : 'Unlabelled'}
                  {doc.superseded_by ? ' · Superseded' : ''}
                  {doc.expires_at ? ` · Expires ${doc.expires_at}` : ''}
                </Text>
              )}

              <View style={styles.actions}>
                <ActionButton
                  label="Open"
                  icon="open-outline"
                  busy={busy === `open:${doc.id}`}
                  onPress={() => openDocument(doc)}
                />
                {canEdit &&
                  !doc.superseded_by &&
                  nextDocumentStatuses(doc.status).length > 0 && (
                    <ActionButton
                      label="Status"
                      icon="flag-outline"
                      busy={busy === doc.id}
                      onPress={() => chooseStatus(doc)}
                    />
                  )}
                {canEdit && !doc.superseded_by && (
                  <ActionButton
                    label="Visibility"
                    icon="eye-outline"
                    busy={busy === doc.id}
                    onPress={() => chooseDocVisibility(doc)}
                  />
                )}
                {canEdit && !doc.superseded_by && (
                  <ActionButton
                    label="Expiry"
                    icon="calendar-outline"
                    busy={busy === doc.id}
                    onPress={() => {
                      setExpiryFor(expiryFor === doc.id ? null : doc.id);
                      setExpiryText(doc.expires_at ?? '');
                    }}
                  />
                )}
                {canEdit && !doc.superseded_by && documents.length > 1 && (
                  <ActionButton
                    label="Supersede"
                    icon="swap-horizontal-outline"
                    busy={busy === doc.id}
                    onPress={() => chooseReplacement(doc)}
                  />
                )}
                {canEdit && isReadable(doc.mime_type) && (
                  <ActionButton
                    label={doc.extracted ? 'Read again' : 'Read with AI'}
                    icon="sparkles-outline"
                    busy={busy === doc.id}
                    onPress={() => read(doc)}
                  />
                )}
                {entries.length > 0 && (
                  <ActionButton
                    label={expanded === doc.id ? 'Hide' : 'Show read-out'}
                    icon="list-outline"
                    busy={false}
                    onPress={() =>
                      setExpanded(expanded === doc.id ? null : doc.id)
                    }
                  />
                )}
                {canEdit && canDeleteDocument(doc) && (
                  <ActionButton
                    label="Delete"
                    icon="trash-outline"
                    busy={busy === doc.id}
                    onPress={() =>
                      dialog.show({
                        title: `Delete "${doc.title}"?`,
                        message: 'This cannot be undone.',
                        actions: [
                          {
                            label: 'Keep',
                            onPress: dialog.close,
                            variant: 'muted',
                          },
                          {
                            label: 'Delete',
                            variant: 'destructive',
                            onPress: () => {
                              dialog.close();
                              void remove(doc);
                            },
                          },
                        ],
                      })
                    }
                  />
                )}
              </View>

              {expiryFor === doc.id && (
                <View style={styles.extraction}>
                  <ClearableTextInput
                    value={expiryText}
                    onChangeText={setExpiryText}
                    placeholder="YYYY-MM-DD (blank to clear)"
                    placeholderTextColor={colors.textFaint}
                    style={[
                      styles.expiryInput,
                      { color: colors.text, borderColor: colors.border },
                    ]}
                  />
                  <PrimaryButton
                    label="Save expiry"
                    busy={busy === doc.id}
                    onPress={() =>
                      void patch(doc, { expires_at: expiryText.trim() || null })
                    }
                  />
                </View>
              )}

              {doc.extraction_status === 'failed' && (
                <Text style={[styles.cardMeta, { color: colors.danger }]}>
                  Could not read this one. Try again, or check your credit
                  history to see whether credits were returned.
                </Text>
              )}

              {expanded === doc.id && entries.length > 0 && (
                <View style={styles.extraction}>
                  <Text style={[styles.warning, { color: colors.warning }]}>
                    Check every value against the document before using it.
                  </Text>
                  {entries.map((entry) => (
                    <View key={entry.key} style={styles.extractionRow}>
                      <Text
                        style={[
                          styles.extractionLabel,
                          { color: colors.textMuted },
                        ]}
                      >
                        {entry.label}
                      </Text>
                      <Text
                        style={[styles.extractionValue, { color: colors.text }]}
                      >
                        {entry.value}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })
      )}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function VisibilityChips({
  value,
  onChange,
}: {
  value: DealVisibility;
  onChange: (v: DealVisibility) => void;
}) {
  return (
    <View style={styles.chipRow}>
      {(Object.keys(DEAL_VISIBILITY_LABELS) as DealVisibility[]).map((v) => (
        <ChoiceChip
          key={v}
          label={DEAL_VISIBILITY_LABELS[v]}
          selected={value === v}
          onPress={() => onChange(v)}
        />
      ))}
    </View>
  );
}

function StakeholdersTab({
  dealId,
  dealTitle,
  canEdit,
}: {
  dealId: string;
  dealTitle: string;
  canEdit: boolean;
}) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StakeholderRole>('buyer');
  const [side, setSide] = useState<DealSide>('buyer');
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [ttl, setTtl] = useState<DealShareTtlKey>('7d');
  const [otp, setOtp] = useState(false);
  const [formOpen, setFormOpen] = useState<boolean | null>(null);

  const {
    data: stakeholders = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-stakeholders', dealId],
    queryFn: () => fetchDealStakeholders(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['deal-stakeholders', dealId],
      }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
    ]);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    try {
      await action();
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'That did not work',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function showAccessLog(link: DealShareLinkRow) {
    setBusy(`log:${link.id}`);
    try {
      const rows = await fetchDealShareAccess(dealId, link.id);
      dialog.show({
        title: `Link ${link.token_prefix}…`,
        message:
          rows.length === 0
            ? 'No opens yet.'
            : rows
                .map(
                  (row) =>
                    `${auditDateTime(row.created_at)} · ${
                      SHARE_ACCESS_LABELS[row.event as DealShareAccessEvent] ??
                      row.event
                    }`
                )
                .join('\n'),
      });
    } catch (err) {
      dialog.show({
        title: 'Could not load the access log',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  const showForm = canEdit && (formOpen ?? stakeholders.length === 0);

  function resetForm() {
    setName('');
    setRole('buyer');
    setSide('buyer');
    setPhone('');
    setEmail('');
  }

  const addForm = (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <TextField label="Name" value={name} onChangeText={setName} />
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>Role</Text>
      <View style={styles.chipRow}>
        {(Object.keys(STAKEHOLDER_ROLE_LABELS) as StakeholderRole[]).map(
          (r) => (
            <ChoiceChip
              key={r}
              label={STAKEHOLDER_ROLE_LABELS[r]}
              selected={role === r}
              onPress={() => {
                setRole(r);
                setSide(defaultSideForRole(r));
              }}
            />
          )
        )}
      </View>
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>Side</Text>
      <View style={styles.chipRow}>
        {(Object.keys(STAKEHOLDER_SIDE_LABELS) as DealSide[]).map((sd) => (
          <ChoiceChip
            key={sd}
            label={STAKEHOLDER_SIDE_LABELS[sd]}
            selected={side === sd}
            onPress={() => setSide(sd)}
          />
        ))}
      </View>
      <TextField
        label="WhatsApp number"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />
      <TextField
        label="Email (needed for a code-protected link)"
        keyboardType="email-address"
        autoCapitalize="none"
        value={email}
        onChangeText={setEmail}
      />
      <PrimaryButton
        label="Save stakeholder"
        busy={busy === 'new'}
        disabled={!name.trim()}
        onPress={() =>
          void run('new', async () => {
            await addDealStakeholder(dealId, {
              name: name.trim(),
              role,
              side,
              phone: phone.trim() || null,
              email: email.trim() || null,
            });
            resetForm();
            setFormOpen(false);
          })
        }
      />
      <View style={styles.actions}>
        <ActionButton
          label="Cancel"
          icon="close-outline"
          onPress={() => {
            resetForm();
            setFormOpen(false);
          }}
        />
      </View>
    </View>
  );

  async function mintAndShare(s: DealStakeholderRow) {
    setBusy(`link:${s.id}`);
    try {
      const link = await createDealShareLink(dealId, {
        stakeholderId: s.id,
        ttl,
        otpRequired: otp,
      });
      await refresh();
      setLinkFor(null);
      void haptic.success();
      const message = shareLinkMessage(s.name, dealTitle, link.url);
      dialog.show({
        title: 'Link created',
        message: 'Copy it now — it will not be shown again.',
        actions: [
          {
            label: 'Copy link',
            onPress: async () => {
              dialog.close();
              await Clipboard.setStringAsync(link.url);
            },
          },
          {
            label: 'Share…',
            onPress: async () => {
              dialog.close();
              await Share.share({ message });
            },
          },
          { label: 'Done', variant: 'muted' as const, onPress: dialog.close },
        ],
      });
    } catch (err) {
      dialog.show({
        title: 'Could not create the link',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="stakeholders" onRetry={() => void refetch()} />;
  }

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        Everyone on this transaction, by side. A buyer- or seller-side person
        can be given a private link that shows only what their side may see.
        Nobody gets a login.
      </Text>

      {stakeholders.length === 0 && !showForm ? (
        <EmptyState
          icon="people-outline"
          title="No stakeholders yet"
          subtitle=""
          action={
            canEdit ? (
              <PrimaryButton
                label="Add stakeholder"
                icon="person-add-outline"
                onPress={() => setFormOpen(true)}
              />
            ) : undefined
          }
        />
      ) : (
        stakeholders.map((s) => (
          <View
            key={s.id}
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {s.name}
            </Text>
            <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
              {STAKEHOLDER_ROLE_LABELS[s.role]} ·{' '}
              {STAKEHOLDER_SIDE_LABELS[s.side]}
              {formatStakeholderPhone(s.phone)
                ? ` · ${formatStakeholderPhone(s.phone)}`
                : ''}
              {s.email ? ` · ${s.email}` : ''}
            </Text>
            <View style={styles.actions}>
              {canEdit && s.side !== 'internal' ? (
                <ActionButton
                  label="Share link"
                  icon="link-outline"
                  busy={busy === `link:${s.id}`}
                  onPress={() => setLinkFor(linkFor === s.id ? null : s.id)}
                />
              ) : null}
              {canEdit ? (
                <ActionButton
                  label="Remove"
                  icon="trash-outline"
                  busy={busy === s.id}
                  onPress={() =>
                    dialog.show({
                      title: `Remove ${s.name}?`,
                      message: 'Their links stop working immediately.',
                      actions: [
                        {
                          label: 'Keep',
                          variant: 'muted' as const,
                          onPress: dialog.close,
                        },
                        {
                          label: 'Remove',
                          variant: 'destructive' as const,
                          onPress: () => {
                            dialog.close();
                            void run(s.id, () =>
                              removeDealStakeholder(dealId, s.id)
                            );
                          },
                        },
                      ],
                    })
                  }
                />
              ) : null}
            </View>

            {linkFor === s.id ? (
              <View style={styles.extraction}>
                <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                  Expires in
                </Text>
                <View style={styles.chipRow}>
                  {DEAL_SHARE_TTL_CHOICES.map((c) => (
                    <ChoiceChip
                      key={c.key}
                      label={c.label}
                      selected={ttl === c.key}
                      onPress={() => setTtl(c.key)}
                    />
                  ))}
                </View>
                <View style={styles.row}>
                  <Switch
                    value={otp}
                    onValueChange={setOtp}
                    disabled={!s.email}
                  />
                  <Text
                    style={[
                      styles.cardMeta,
                      { color: colors.textMuted, flex: 1 },
                    ]}
                  >
                    Require a one-time code
                    {!s.email ? ' (add an email first)' : ''}
                  </Text>
                </View>
                <PrimaryButton
                  label="Create link"
                  busy={busy === `link:${s.id}`}
                  onPress={() => void mintAndShare(s)}
                />
              </View>
            ) : null}

            {(s.links ?? []).map((link: DealShareLinkRow) => {
              const state = linkState(link);
              return (
                <View key={link.id} style={styles.row}>
                  <Text
                    style={[
                      styles.cardMeta,
                      {
                        color:
                          state === 'active'
                            ? colors.success
                            : colors.textFaint,
                        flex: 1,
                      },
                    ]}
                  >
                    {state} · {link.token_prefix}… · {link.view_count} open
                    {link.view_count === 1 ? '' : 's'}
                    {link.otp_required ? ' · code' : ''}
                  </Text>
                  <ActionButton
                    label="Log"
                    icon="eye-outline"
                    busy={busy === `log:${link.id}`}
                    onPress={() => void showAccessLog(link)}
                  />
                  {canEdit && state === 'active' ? (
                    <ActionButton
                      label="Revoke"
                      icon="ban-outline"
                      busy={busy === link.id}
                      onPress={() =>
                        dialog.show({
                          title: 'Revoke this link?',
                          message: 'It stops working on the next open.',
                          actions: [
                            {
                              label: 'Revoke',
                              onPress: () => {
                                dialog.close();
                                void run(link.id, () =>
                                  revokeDealShareLink(dealId, link.id)
                                );
                              },
                            },
                            {
                              label: 'Cancel',
                              variant: 'muted' as const,
                              onPress: dialog.close,
                            },
                          ],
                        })
                      }
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
        ))
      )}

      {showForm ? (
        addForm
      ) : canEdit && stakeholders.length > 0 ? (
        <View style={styles.actions}>
          <ActionButton
            label="Add stakeholder"
            icon="person-add-outline"
            onPress={() => setFormOpen(true)}
          />
        </View>
      ) : null}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function UpdatesTab({ dealId, canEdit }: { dealId: string; canEdit: boolean }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const dialog = useAppDialog();
  const [composing, setComposing] = useState<DealUpdateRow | null | false>(
    false
  );
  const [handoffs, setHandoffs] = useState<DealUpdateRecipientRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const {
    data: updates = [],
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: ['deal-updates', dealId],
    queryFn: () => fetchDealUpdates(dealId),
    enabled: Boolean(dealId),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['deal-updates', dealId] }),
      queryClient.invalidateQueries({ queryKey: ['deal-events', dealId] }),
      queryClient.invalidateQueries({
        queryKey: ['deal-stakeholders', dealId],
      }),
    ]);

  async function markSent(r: DealUpdateRecipientRow) {
    setBusy(r.id);
    try {
      await markUpdateRecipientSent(dealId, r.update_id, r.id);
      setHandoffs((rows) => rows.filter((x) => x.id !== r.id));
      await refresh();
      void haptic.success();
    } catch (err) {
      dialog.show({
        title: 'Could not record',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function handOver(r: DealUpdateRecipientRow) {
    const message = r.notice ?? r.url ?? '';
    dialog.show({
      title: r.stakeholder?.name ?? 'Recipient',
      message: 'Hand the link over now — it will not be shown again.',
      actions: [
        {
          label: 'Copy message',
          onPress: async () => {
            dialog.close();
            await Clipboard.setStringAsync(message);
          },
        },
        {
          label: 'Share…',
          onPress: async () => {
            dialog.close();
            await Share.share({ message });
          },
        },
        {
          label: 'Mark as sent',
          onPress: () => {
            dialog.close();
            void markSent(r);
          },
        },
        { label: 'Later', variant: 'muted' as const, onPress: dialog.close },
      ],
    });
  }

  if (isLoading) return <Loading />;
  if (isLoadingError) {
    return <TabLoadError what="updates" onRetry={() => void refetch()} />;
  }

  if (composing !== false) {
    return (
      <UpdateComposer
        dealId={dealId}
        supersedes={composing}
        onCancel={() => setComposing(false)}
        onPublished={async (recipients) => {
          setComposing(false);
          setHandoffs(
            recipients.filter((r) => r.url && r.status === 'pending')
          );
          await refresh();
        }}
      />
    );
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
    >
      <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
        What each side has been told, frozen when it was published. A correction
        is a new update that names the one it replaces.
      </Text>
      {canEdit ? (
        <PrimaryButton
          label="Compose update"
          onPress={() => setComposing(null)}
        />
      ) : null}

      {handoffs.length > 0 ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.warning },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Hand these over now
          </Text>
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            The links will not be shown again.
          </Text>
          {handoffs.map((r) => (
            <View key={r.id} style={styles.actions}>
              <ActionButton
                label={r.stakeholder?.name ?? 'Recipient'}
                icon="share-outline"
                busy={busy === r.id}
                onPress={() => void handOver(r)}
              />
            </View>
          ))}
        </View>
      ) : null}

      {updates.length === 0 ? (
        <EmptyState
          icon="megaphone-outline"
          title="Nothing published yet"
          subtitle="Compose an update from the milestones a side may see."
        />
      ) : (
        updates.map((u) => {
          const superseded = updates.some(
            (x) => x.supersedes_update_id === u.id
          );
          return (
            <View
              key={u.id}
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  opacity: superseded ? 0.7 : 1,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {u.supersedes_update_id ? 'Correction: ' : ''}
                {u.headline}
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
                {DEAL_VISIBILITY_LABELS[u.visibility]} ·{' '}
                {auditDateTime(u.created_at)}
                {u.published_by_name ? ` · ${u.published_by_name}` : ''}
                {superseded ? ' · corrected by a later update' : ''}
              </Text>
              {u.body ? (
                <Text style={[styles.extractionValue, { color: colors.text }]}>
                  {u.body}
                </Text>
              ) : null}
              {u.snapshot.milestones.map((m) => (
                <Text
                  key={m.id}
                  style={[styles.cardMeta, { color: colors.textMuted }]}
                >
                  {m.status === 'completed'
                    ? '✅'
                    : m.status === 'in_progress'
                      ? '🔄'
                      : '⬜'}{' '}
                  {m.title}
                </Text>
              ))}
              {u.recipients.map((r) => {
                const stage = recipientStage(r);
                return (
                  <View key={r.id} style={styles.row}>
                    <Text
                      style={[
                        styles.cardMeta,
                        {
                          flex: 1,
                          color:
                            stage === 'acknowledged'
                              ? colors.success
                              : stage === 'failed'
                                ? colors.danger
                                : colors.textMuted,
                        },
                      ]}
                    >
                      {r.stakeholder?.name ?? 'Recipient'} ·{' '}
                      {UPDATE_STAGE_LABELS[stage]} ·{' '}
                      {UPDATE_CHANNEL_LABELS[r.channel]}
                      {r.failed_reason ? ` — ${r.failed_reason}` : ''}
                    </Text>
                    {canEdit &&
                    stage === 'pending' &&
                    (r.delivery_mode === 'handoff' ||
                      r.delivery_mode === 'portal') ? (
                      <ActionButton
                        label="Mark sent"
                        icon="checkmark-outline"
                        busy={busy === r.id}
                        onPress={() => void markSent(r)}
                      />
                    ) : null}
                  </View>
                );
              })}
              {canEdit && !superseded ? (
                <View style={styles.actions}>
                  <ActionButton
                    label="Correct"
                    icon="arrow-undo-outline"
                    busy={false}
                    onPress={() => setComposing(u)}
                  />
                </View>
              ) : null}
            </View>
          );
        })
      )}
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function previewLine(r: UpdatePreviewRecipient): string {
  const head = [
    r.name,
    UPDATE_CHANNEL_LABELS[r.channel],
    r.mode ? r.mode.replace('_', ' ') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const warnings = [
    r.reason ? `⚠️ ${r.reason}` : null,
    r.needs_email ? '⚠️ Needs an email for the one-time code.' : null,
  ].filter(Boolean);
  const body =
    r.mode === 'template'
      ? 'Their window is closed: the Purchase progress template goes with the headline as the current step, and the private link follows when they tap a reply.'
      : r.text;
  return [head, ...warnings, '', body].join('\n');
}

function UpdateComposer({
  dealId,
  supersedes,
  onCancel,
  onPublished,
}: {
  dealId: string;
  supersedes: DealUpdateRow | null;
  onCancel: () => void;
  onPublished: (recipients: DealUpdateRecipientRow[]) => Promise<void>;
}) {
  const { colors } = useTheme();
  const dialog = useAppDialog();
  const [headline, setHeadline] = useState(
    supersedes ? `Correction to: ${supersedes.headline}`.slice(0, 120) : ''
  );
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<DealUpdateVisibility>(
    supersedes?.visibility ?? 'buyer_side'
  );
  const [milestoneIds, setMilestoneIds] = useState<string[]>([]);
  const [eventIds, setEventIds] = useState<string[]>([]);
  const [recipients, setRecipients] = useState<Record<string, UpdateChannel>>(
    {}
  );
  const [ttl, setTtl] = useState<DealShareTtlKey>('7d');
  const [otp, setOtp] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'publish' | null>(null);

  const { data: milestones = [] } = useQuery({
    queryKey: ['deal-milestones', dealId],
    queryFn: () => fetchDealMilestones(dealId),
    enabled: Boolean(dealId),
  });
  const { data: events = [] } = useQuery({
    queryKey: ['deal-events', dealId],
    queryFn: () => fetchDealEvents(dealId),
    enabled: Boolean(dealId),
  });
  const { data: stakeholders = [] } = useQuery({
    queryKey: ['deal-stakeholders', dealId],
    queryFn: () => fetchDealStakeholders(dealId),
    enabled: Boolean(dealId),
  });

  const quotable = milestones.filter((m) =>
    snapshotItemAllowed(visibility, m.visibility)
  );
  const quotableEvents = events
    .filter((e) => snapshotItemAllowed(visibility, e.visibility))
    .filter((e) => e.event_type !== 'update_published')
    .slice(0, 30);
  const eligible = stakeholders.filter((s) =>
    isEligibleRecipient(s, visibility)
  );

  const payload = () => ({
    headline: headline.trim(),
    body: body.trim() || null,
    visibility,
    milestone_ids: milestoneIds.filter((id) =>
      quotable.some((m) => m.id === id)
    ),
    event_ids: eventIds.filter((id) => quotableEvents.some((e) => e.id === id)),
    supersedes_update_id: supersedes?.id ?? null,
    recipients: Object.entries(recipients)
      .filter(([id]) => eligible.some((s) => s.id === id))
      .map(([stakeholder_id, channel]) => ({ stakeholder_id, channel })),
    ttl,
    otp_required: otp,
  });

  async function preview() {
    setBusy('preview');
    try {
      const rows = await previewDealUpdate(dealId, payload());
      dialog.show({
        title: 'Preview',
        message:
          rows.length === 0
            ? 'No recipients selected — the update will only appear on existing links.'
            : rows.map(previewLine).join('\n\n————\n\n'),
      });
    } catch (err) {
      dialog.show({
        title: 'Could not preview',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    setBusy('publish');
    try {
      const result = await publishDealUpdate(dealId, payload());
      void haptic.success();
      await onPublished(result.recipients ?? []);
    } catch (err) {
      dialog.show({
        title: 'Could not publish',
        message: friendlyError(errorText(err)),
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <TextField
          label="Headline"
          value={headline}
          maxLength={120}
          onChangeText={setHeadline}
        />
        <TextField
          label="Message (optional)"
          value={body}
          multiline
          maxLength={1500}
          onChangeText={setBody}
        />
        <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
          Audience
        </Text>
        <View style={styles.chipRow}>
          {DEAL_UPDATE_VISIBILITIES.map((v) => (
            <ChoiceChip
              key={v}
              label={DEAL_VISIBILITY_LABELS[v]}
              selected={visibility === v}
              onPress={() => setVisibility(v)}
            />
          ))}
        </View>
        <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
          Milestones to quote (only ones this audience may already see)
        </Text>
        <View style={styles.chipRow}>
          {quotable.map((m) => (
            <ChoiceChip
              multi
              key={m.id}
              label={m.title}
              selected={milestoneIds.includes(m.id)}
              onPress={() =>
                setMilestoneIds((ids) =>
                  ids.includes(m.id)
                    ? ids.filter((x) => x !== m.id)
                    : [...ids, m.id]
                )
              }
            />
          ))}
          {quotable.length === 0 ? (
            <Text style={[styles.cardMeta, { color: colors.textFaint }]}>
              No milestone is visible to this audience yet.
            </Text>
          ) : null}
        </View>
        {quotableEvents.length > 0 ? (
          <>
            <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
              Timeline entries to quote
            </Text>
            <View style={styles.chipRow}>
              {quotableEvents.map((e) => (
                <ChoiceChip
                  multi
                  key={e.id}
                  label={e.title}
                  selected={eventIds.includes(e.id)}
                  onPress={() =>
                    setEventIds((ids) =>
                      ids.includes(e.id)
                        ? ids.filter((x) => x !== e.id)
                        : [...ids, e.id]
                    )
                  }
                />
              ))}
            </View>
          </>
        ) : null}
        <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
          Recipients. The business number sends free-form inside their 24-hour
          window and the Purchase progress template to a buyer outside it. Your
          own phone is a handoff the app never sends.
        </Text>
        {eligible.map((s) => (
          <View key={s.id} style={styles.extractionRow}>
            <View style={styles.row}>
              <Switch
                value={s.id in recipients}
                onValueChange={(on) =>
                  setRecipients((r) => {
                    const next = { ...r };
                    if (on)
                      next[s.id] = s.phone ? 'engine_whatsapp' : 'portal_only';
                    else delete next[s.id];
                    return next;
                  })
                }
              />
              <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
                {s.name}
              </Text>
            </View>
            {s.id in recipients ? (
              <View style={styles.chipRow}>
                {UPDATE_CHANNELS.filter(
                  (c) => c === 'portal_only' || Boolean(s.phone)
                ).map((c) => (
                  <ChoiceChip
                    key={c}
                    label={UPDATE_CHANNEL_LABELS[c]}
                    selected={recipients[s.id] === c}
                    onPress={() => setRecipients((r) => ({ ...r, [s.id]: c }))}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ))}
        {eligible.length === 0 ? (
          <Text style={[styles.cardMeta, { color: colors.textFaint }]}>
            Add a stakeholder on this side first.
          </Text>
        ) : null}
        <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
          Links expire in
        </Text>
        <View style={styles.chipRow}>
          {DEAL_SHARE_TTL_CHOICES.map((c) => (
            <ChoiceChip
              key={c.key}
              label={c.label}
              selected={ttl === c.key}
              onPress={() => setTtl(c.key)}
            />
          ))}
        </View>
        <View style={styles.row}>
          <Switch value={otp} onValueChange={setOtp} />
          <Text style={[styles.cardMeta, { color: colors.textMuted, flex: 1 }]}>
            Require a one-time code on these links (needs an email for each
            recipient)
          </Text>
        </View>
        <View style={styles.actions}>
          <ActionButton
            label="Cancel"
            icon="close-outline"
            busy={false}
            onPress={onCancel}
          />
          <ActionButton
            label="Preview"
            icon="eye-outline"
            busy={busy === 'preview'}
            onPress={() => void preview()}
          />
        </View>
        <PrimaryButton
          label="Publish"
          busy={busy === 'publish'}
          disabled={!headline.trim()}
          onPress={() => void publish()}
        />
      </View>
      <AppDialog {...dialog.dialogProps} />
    </ScrollView>
  );
}

function ActionButton({
  label,
  icon,
  busy = false,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  busy?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.actionButton, { borderColor: colors.border }]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.textMuted} />
      ) : (
        <Ionicons name={icon} size={15} color={colors.textMuted} />
      )}
      <Text style={[styles.actionLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

function TabLoadError({
  what,
  onRetry,
}: {
  what: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.list}>
      <InlineLoadError label={`Couldn’t load ${what}`} onRetry={onRetry} />
    </View>
  );
}

function Loading() {
  const { colors } = useTheme();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  warningRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  warningRowText: { flex: 1, fontSize: 13, lineHeight: 18 },
  phaseHeading: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: spacing.sm,
  },
  screen: { flex: 1 },
  stageLine: {
    fontFamily: fonts.medium,
    fontSize: 12,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: spacing.lg,
  },
  stageMove: { fontFamily: fonts.bold, fontSize: 12, paddingTop: spacing.md },
  bundleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  bundleLine: { fontFamily: fonts.bold, fontSize: 12 },
  sheetTitle: {
    fontSize: 15.5,
    fontFamily: fonts.bold,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  stageOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  stageOptionLabel: { fontSize: 15, fontFamily: fonts.semibold },
  brokerageForm: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  tabStrip: { flexGrow: 0, flexShrink: 0 },
  tabs: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.xs,
  },
  figureRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  peopleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  personChip: {
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  expiryInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  chipRow: { gap: spacing.sm, paddingBottom: spacing.sm },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  primaryButtonText: {
    color: '#fff',
    fontFamily: fonts.semibold,
    fontSize: 15,
  },
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.xs,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 15 },
  cardMeta: { fontFamily: fonts.regular, fontSize: 12, marginTop: 2 },
  amount: { fontFamily: fonts.bold, fontSize: 16 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  actionLabel: { fontFamily: fonts.medium, fontSize: 12 },
  extraction: { marginTop: spacing.sm, gap: spacing.sm },
  warning: { fontFamily: fonts.medium, fontSize: 11 },
  extractionRow: { gap: 2 },
  extractionLabel: {
    fontFamily: fonts.medium,
    fontSize: 10,
    textTransform: 'uppercase',
  },
  extractionValue: { fontFamily: fonts.regular, fontSize: 13 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
