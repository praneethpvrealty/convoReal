'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { createClient } from '@/lib/supabase/client';
import type { Pipeline, PipelineStage } from '@/types';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Trash2, Plus, GripVertical, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  STAGE_TYPES,
  STAGE_TYPE_LABELS,
  inferStageType,
  stageTypeOf,
  type StageType,
} from '@/lib/pipelines/stage-semantics';

const STAGE_COLORS = [
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#06b6d4',
];

/** Deleting a pipeline cascades to its deals. Without a count, because it
 *  is loading or failed, the warning still says they go. */
function deleteWarning(deals: number | null): string {
  if (deals === 0) {
    return "This pipeline has no deals. Deleting it can't be undone.";
  }
  if (deals === 1) {
    return "The 1 deal in this pipeline will be permanently deleted, along with its documents, payment schedule and history. If it put a property under contract or sold it, that property goes back to Available unless another deal holds it. This can't be undone.";
  }
  return `${deals === null ? 'All deals' : `All ${deals} deals`} in this pipeline will be permanently deleted, along with their documents, payment schedules and history. Properties they put under contract or sold go back to Available unless another deal holds them. This can't be undone.`;
}

interface PipelineSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipeline: Pipeline;
  stages: PipelineStage[];
  onPipelinesChanged: () => void;
  onStagesChanged: () => void;
  onCreateNewPipeline: () => void;
}

export function PipelineSettings({
  open,
  onOpenChange,
  pipeline,
  stages,
  onPipelinesChanged,
  onStagesChanged,
  onCreateNewPipeline,
}: PipelineSettingsProps) {
  const supabase = createClient();

  const [name, setName] = useState(pipeline.name);
  const [localStages, setLocalStages] = useState<PipelineStage[]>(stages);
  const [newStageName, setNewStageName] = useState('');
  const [newStageColor, setNewStageColor] = useState(STAGE_COLORS[0]);
  const [newStageType, setNewStageType] = useState<StageType | null>(null);
  const [saving, setSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Reset form state when the dialog opens or its prop inputs change
  // — legitimate prop-driven sync.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setName(pipeline.name);
    setLocalStages([...stages].sort((a, b) => a.position - b.position));
    setShowDeleteConfirm(false);
  }, [open, pipeline, stages]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const { data: dealCount, isFetching: countingDeals } = useQuery({
    queryKey: ['pipeline-deal-count', pipeline.id],
    enabled: open && showDeleteConfirm,
    staleTime: 0,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('deals')
        .select('id', { count: 'exact', head: true })
        .eq('pipeline_id', pipeline.id);
      if (error) throw error;
      return count;
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  function handleReorder(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = localStages.findIndex((s) => s.id === active.id);
    const newIndex = localStages.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setLocalStages(arrayMove(localStages, oldIndex, newIndex));
  }

  async function handleSave() {
    setSaving(true);

    // One upsert for all stages — batches N stage writes into a single
    // round-trip. Previous implementation did N sequential UPDATEs which
    // latency-scaled linearly with stage count.
    const stageRows = localStages.map((s, i) => ({
      id: s.id,
      pipeline_id: s.pipeline_id,
      name: s.name,
      color: s.color,
      position: i,
      stage_type: stageTypeOf(s),
    }));

    const [renameRes, stagesRes] = await Promise.all([
      supabase
        .from('pipelines')
        .update({ name: name.trim() })
        .eq('id', pipeline.id)
        .select('id'),
      supabase.from('pipeline_stages').upsert(stageRows, { onConflict: 'id' }),
    ]);

    setSaving(false);

    if (renameRes.error || stagesRes.error || !renameRes.data?.length) {
      toast.error('Failed to save pipeline');
      return;
    }
    const retyped = localStages.filter((local) => {
      const before = stages.find((s) => s.id === local.id);
      return before && stageTypeOf(before) !== stageTypeOf(local);
    });
    const resyncs = await Promise.all(
      retyped.map((stage) =>
        supabase.rpc('resync_pipeline_stage_deals', { p_stage_id: stage.id })
      )
    );
    if (resyncs.some((r) => r.error)) {
      toast.error(
        'Stages saved, but deals on a retyped stage could not be updated'
      );
    }
    if (pipeline.account_id) {
      await supabase.rpc('sync_journey_stages_from_pipeline', {
        p_account_id: pipeline.account_id,
        p_pipeline_id: null,
      });
    }

    onOpenChange(false);
    onPipelinesChanged();
    onStagesChanged();
    toast.success('Pipeline saved');
  }

  async function handleAddStage() {
    const trimmed = newStageName.trim();
    if (!trimmed) return;
    const { data, error } = await supabase
      .from('pipeline_stages')
      .insert({
        pipeline_id: pipeline.id,
        name: trimmed,
        color: newStageColor,
        position: localStages.length,
        stage_type: newStageType ?? inferStageType(trimmed),
      })
      .select()
      .single();
    if (error || !data) {
      toast.error('Failed to add stage');
      return;
    }
    setLocalStages([...localStages, data as PipelineStage]);
    setNewStageName('');
    setNewStageType(null);
    setNewStageColor(
      STAGE_COLORS[(localStages.length + 1) % STAGE_COLORS.length]
    );
  }

  async function handleRemoveStage(stageId: string) {
    // Refuse to delete if deals still reference the stage (FK would fail).
    const { count } = await supabase
      .from('deals')
      .select('id', { count: 'exact', head: true })
      .eq('stage_id', stageId);
    if (count && count > 0) {
      toast.error('Move or delete deals in this stage first');
      return;
    }
    // The journey mirrors this stage; items sitting on the mirror would
    // be left off the rail. The database refuses the delete as well.
    const { data: mirrored } = await supabase
      .from('journey_stages')
      .select('id')
      .eq('pipeline_stage_id', stageId)
      .maybeSingle();
    if (mirrored?.id) {
      const { count: journeyCount } = await supabase
        .from('journey_items')
        .select('id', { count: 'exact', head: true })
        .or(`stage_id.eq.${mirrored.id},planned_stage_id.eq.${mirrored.id}`);
      if (journeyCount && journeyCount > 0) {
        toast.error('Move journey items out of this stage first');
        return;
      }
    }
    const { data: deleted, error } = await supabase
      .from('pipeline_stages')
      .delete()
      .eq('id', stageId)
      .select('id');
    if (error || !deleted?.length) {
      toast.error(
        error?.code === '23001' ? error.message : 'Failed to delete stage'
      );
      return;
    }
    setLocalStages(localStages.filter((s) => s.id !== stageId));
  }

  async function handleDeletePipeline() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/pipelines/${pipeline.id}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error || 'Failed to delete pipeline', {
          duration: 10000,
        });
        return;
      }
      onOpenChange(false);
      onPipelinesChanged();
      const stuck = json?.data?.properties_not_reopened ?? 0;
      if (stuck > 0) {
        toast.warning(
          `Pipeline deleted, but ${stuck === 1 ? '1 property' : `${stuck} properties`} could not be set back to Available. Check their status in Inventory.`,
          { duration: 10000 }
        );
      } else {
        toast.success('Pipeline deleted');
      }
    } catch {
      toast.error('Failed to delete pipeline');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto border-slate-700 bg-slate-900 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-white">Manage Pipeline</DialogTitle>
        </DialogHeader>

        {showDeleteConfirm ? (
          <div className="py-4">
            <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
              <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
              <div>
                <p className="text-sm font-medium text-red-400">
                  Delete Pipeline
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {deleteWarning(
                    countingDeals || dealCount === undefined ? null : dealCount
                  )}
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setShowDeleteConfirm(false)}
                className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </Button>
              <Button
                onClick={handleDeletePipeline}
                disabled={deleting}
                className="bg-red-600 text-white hover:bg-red-700"
              >
                {deleting ? 'Deleting...' : 'Delete Pipeline'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label className="text-slate-300">Pipeline Name</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="border-slate-700 bg-slate-800 text-white"
                />
              </div>

              <div className="grid gap-2">
                <Label className="text-slate-300">Stages</Label>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleReorder}
                >
                  <SortableContext
                    items={localStages.map((s) => s.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-2">
                      {localStages.map((stage, index) => (
                        <SortableStageRow
                          key={stage.id}
                          stage={stage}
                          onNameChange={(v) => {
                            const updated = [...localStages];
                            updated[index] = { ...updated[index], name: v };
                            setLocalStages(updated);
                          }}
                          onColorChange={(v) => {
                            const updated = [...localStages];
                            updated[index] = { ...updated[index], color: v };
                            setLocalStages(updated);
                          }}
                          onTypeChange={(v) => {
                            const updated = [...localStages];
                            updated[index] = {
                              ...updated[index],
                              stage_type: v,
                            };
                            setLocalStages(updated);
                          }}
                          onRemove={() => handleRemoveStage(stage.id)}
                          colors={STAGE_COLORS}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>

                {/* Add new stage */}
                <div className="mt-1 flex flex-wrap gap-1">
                  {STAGE_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setNewStageColor(color)}
                      className="h-5 w-5 rounded-full border-2 transition-transform hover:scale-110"
                      style={{
                        backgroundColor: color,
                        borderColor:
                          newStageColor === color ? 'white' : 'transparent',
                      }}
                      aria-label={`Pick color ${color}`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={newStageName}
                    onChange={(e) => setNewStageName(e.target.value)}
                    placeholder="New stage name"
                    className="border-slate-700 bg-slate-800 text-sm text-white"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddStage();
                    }}
                  />
                  <StageTypeSelect
                    value={newStageType ?? inferStageType(newStageName)}
                    onChange={setNewStageType}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleAddStage}
                    disabled={!newStageName.trim()}
                    className="shrink-0 border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Add
                  </Button>
                </div>
              </div>

              <Button
                variant="outline"
                onClick={onCreateNewPipeline}
                className="w-full border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
              >
                <Plus className="mr-1 h-3 w-3" />
                Create a new pipeline
              </Button>
            </div>

            <DialogFooter className="border-slate-700 bg-slate-900/50">
              <Button
                variant="destructive"
                onClick={() => setShowDeleteConfirm(true)}
                className="mr-auto bg-red-600 hover:bg-red-700"
              >
                Delete Pipeline
              </Button>
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving || !name.trim()}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SortableStageRow({
  stage,
  onNameChange,
  onColorChange,
  onTypeChange,
  onRemove,
  colors,
}: {
  stage: PipelineStage;
  onNameChange: (v: string) => void;
  onColorChange: (v: string) => void;
  onTypeChange: (v: StageType) => void;
  onRemove: () => void;
  colors: string[];
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: stage.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 p-2"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none text-slate-500 hover:text-slate-300 active:cursor-grabbing"
        aria-label="Drag to reorder"
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <ColorSwatch
        value={stage.color}
        onChange={onColorChange}
        colors={colors}
      />
      <Input
        value={stage.name}
        onChange={(e) => onNameChange(e.target.value)}
        className="h-7 flex-1 border-transparent bg-transparent text-sm text-white focus:border-slate-600"
      />
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onRemove}
        className="text-slate-400 hover:text-red-400"
      >
        <Trash2 className="h-3 w-3" />
      </Button>
      <div className="basis-full pl-6">
        <StageTypeSelect value={stageTypeOf(stage)} onChange={onTypeChange} />
      </div>
    </div>
  );
}

function StageTypeSelect({
  value,
  onChange,
}: {
  value: StageType;
  onChange: (v: StageType) => void;
}) {
  return (
    <Select
      items={STAGE_TYPE_LABELS}
      value={value}
      onValueChange={(v) => {
        if (v) onChange(v as StageType);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label="What this stage means"
        className="border-slate-700 bg-slate-900 text-xs text-slate-300"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {STAGE_TYPES.map((type) => (
          <SelectItem key={type} value={type}>
            {STAGE_TYPE_LABELS[type]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ColorSwatch({
  value,
  onChange,
  colors,
}: {
  value: string;
  onChange: (v: string) => void;
  colors: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="h-4 w-4 rounded-full border border-slate-600"
        style={{ backgroundColor: value }}
        aria-label="Change color"
      />
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute top-6 left-0 z-20 flex w-36 flex-wrap gap-1 rounded-lg border border-slate-700 bg-slate-900 p-2 shadow-lg">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
                className="h-5 w-5 rounded-full border-2 transition-transform hover:scale-110"
                style={{
                  backgroundColor: c,
                  borderColor: c === value ? 'white' : 'transparent',
                }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
