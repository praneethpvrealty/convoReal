'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import {
  FileText,
  Plus,
  Trash2,
  Upload,
  Loader2,
  LayoutPanelTop,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  LAND_DOCUMENT_TYPES,
  OTHER_LAND_DOCUMENT_TYPE,
  customLandDocumentName,
  landDocumentNameFromDraft,
  landDocumentShowsArea,
  planMediaCopy,
  selectedLandDocumentType,
  shiftPickedOther,
} from '@/lib/inventory/plan-media-copy';
import { cn } from '@/lib/utils';
import { storagePublicUrl } from '@/lib/storage/url';
import { isPlanPdf, planMediaAccept } from '@/lib/inventory/floor-plans';

export interface FloorPlanDraft {
  floor: string;
  image: string;
  area_sqft: string;
  notes: string;
}

export const emptyFloorPlan: FloorPlanDraft = {
  floor: '',
  image: '',
  area_sqft: '',
  notes: '',
};

interface FloorPlansEditorProps {
  value: FloorPlanDraft[];
  onChange: (next: FloorPlanDraft[]) => void;
  /** Stores the chosen file and resolves to its bucket-relative path. */
  onUpload: (file: File) => Promise<string | null>;
  disabled?: boolean;
  isLand?: boolean;
}

export function FloorPlansEditor({
  value,
  onChange,
  onUpload,
  disabled,
  isLand = false,
}: FloorPlansEditorProps) {
  const [busyIdx, setBusyIdx] = useState<number | null>(null);
  const [pickedOther, setPickedOther] = useState<Map<number, string>>(
    () => new Map()
  );
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const newInputRef = useRef<HTMLInputElement | null>(null);
  const copy = planMediaCopy(isLand);
  const acceptedFiles = planMediaAccept(isLand);

  const update = (idx: number, key: keyof FloorPlanDraft, v: string) =>
    onChange(value.map((p, i) => (i === idx ? { ...p, [key]: v } : p)));

  function chooseLandType(idx: number, type: string, floor: string) {
    const isOther = type === OTHER_LAND_DOCUMENT_TYPE;
    const wasOther =
      selectedLandDocumentType(floor, pickedOther.has(idx)) ===
      OTHER_LAND_DOCUMENT_TYPE;
    setPickedOther((prev) => {
      const next = new Map(prev);
      if (!isOther) next.delete(idx);
      else if (!next.has(idx))
        next.set(idx, wasOther ? customLandDocumentName(floor) : '');
      return next;
    });
    if (!(isOther && wasOther)) update(idx, 'floor', type);
  }

  function typeCustomName(idx: number, name: string) {
    setPickedOther((prev) => new Map(prev).set(idx, name));
    update(idx, 'floor', landDocumentNameFromDraft(name));
  }

  function remove(idx: number) {
    setPickedOther((prev) => shiftPickedOther(prev, idx));
    onChange(value.filter((_, i) => i !== idx));
  }

  async function pick(idx: number, file: File | undefined) {
    if (!file) return;
    setBusyIdx(idx);
    try {
      const path = await onUpload(file);
      if (path) update(idx, 'image', path);
    } finally {
      setBusyIdx(null);
      const input = inputRefs.current[idx];
      if (input) input.value = '';
    }
  }

  async function pickNew(file: File | undefined) {
    if (!file) return;
    setBusyIdx(-1);
    try {
      const path = await onUpload(file);
      if (path) onChange([...value, { ...emptyFloorPlan, image: path }]);
    } finally {
      setBusyIdx(null);
      if (newInputRef.current) newInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
            <LayoutPanelTop className="size-3.5 text-slate-500" />
            {copy.heading}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {isLand
              ? 'E-Khata, sale deed, sketch, Tippan and other land papers. PDF or image.'
              : 'One plan per floor. Plans found in an uploaded brochure are pinned here automatically.'}
          </p>
        </div>
        <input
          ref={newInputRef}
          type="file"
          accept={acceptedFiles}
          className="hidden"
          onChange={(event) => pickNew(event.target.files?.[0])}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busyIdx !== null}
          onClick={() => {
            if (isLand) newInputRef.current?.click();
            else onChange([...value, { ...emptyFloorPlan }]);
          }}
          className="h-8 shrink-0 border-slate-700 text-slate-300 hover:bg-slate-800"
        >
          {busyIdx === -1 ? (
            <Loader2 className="mr-1 size-3.5 animate-spin" />
          ) : (
            <Plus className="mr-1 size-3.5" />
          )}
          {copy.addAction}
        </Button>
      </div>

      {value.map((plan, idx) => (
        <div
          key={idx}
          className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/40 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
              {copy.itemLabel} {idx + 1}
            </span>
            <button
              type="button"
              onClick={() => remove(idx)}
              className="text-slate-500 transition-colors hover:text-rose-400"
              aria-label={`Remove ${copy.itemLabel.toLowerCase()} ${idx + 1}`}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>

          <div className="flex gap-3">
            <div className="relative size-20 shrink-0 overflow-hidden rounded-md border border-slate-700 bg-slate-950">
              {plan.image && isPlanPdf(plan.image) ? (
                <div className="flex h-full flex-col items-center justify-center gap-1 text-rose-300">
                  <FileText className="size-7" />
                  <span className="text-[10px] font-bold">PDF</span>
                </div>
              ) : plan.image ? (
                <Image
                  src={storagePublicUrl(plan.image)}
                  alt={plan.floor || `${copy.itemLabel} ${idx + 1}`}
                  fill
                  sizes="80px"
                  className="object-contain"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-slate-600">
                  <LayoutPanelTop className="size-6" />
                </div>
              )}
            </div>

            <div className="flex-1 space-y-3">
              {isLand ? (
                <div className="space-y-2">
                  <Label className="text-[11px] text-slate-400">
                    {copy.nameLabel}
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {LAND_DOCUMENT_TYPES.map((type) => {
                      const active =
                        selectedLandDocumentType(
                          plan.floor,
                          pickedOther.has(idx)
                        ) === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          aria-pressed={active}
                          onClick={() => chooseLandType(idx, type, plan.floor)}
                          className={cn(
                            'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                            active
                              ? 'border-primary bg-primary/15 text-primary'
                              : 'border-slate-700 text-slate-400 hover:bg-slate-800'
                          )}
                        >
                          {type}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {selectedLandDocumentType(
                      plan.floor,
                      pickedOther.has(idx)
                    ) === OTHER_LAND_DOCUMENT_TYPE && (
                      <Input
                        value={
                          pickedOther.get(idx) ??
                          customLandDocumentName(plan.floor)
                        }
                        onChange={(e) => typeCustomName(idx, e.target.value)}
                        placeholder={copy.namePlaceholder}
                        aria-label="Document name"
                        className="h-8 border-slate-700 bg-slate-800 text-xs text-white placeholder:text-slate-500"
                      />
                    )}
                    {landDocumentShowsArea(
                      selectedLandDocumentType(
                        plan.floor,
                        pickedOther.has(idx)
                      ) ?? '',
                      plan.area_sqft
                    ) && (
                      <Input
                        type="number"
                        value={plan.area_sqft}
                        onChange={(e) =>
                          update(idx, 'area_sqft', e.target.value)
                        }
                        placeholder="Area (Sq.Ft.)"
                        aria-label="Area (Sq.Ft.)"
                        className="h-8 border-slate-700 bg-slate-800 text-xs text-white placeholder:text-slate-500"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-400">
                      {copy.nameLabel}
                    </Label>
                    <Input
                      value={plan.floor}
                      onChange={(e) => update(idx, 'floor', e.target.value)}
                      placeholder={copy.namePlaceholder}
                      className="h-8 border-slate-700 bg-slate-800 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-400">
                      Area (Sq.Ft.)
                    </Label>
                    <Input
                      type="number"
                      value={plan.area_sqft}
                      onChange={(e) => update(idx, 'area_sqft', e.target.value)}
                      placeholder="2400"
                      className="h-8 border-slate-700 bg-slate-800 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <Input
                  value={plan.notes}
                  onChange={(e) => update(idx, 'notes', e.target.value)}
                  placeholder={copy.notesPlaceholder}
                  className="h-8 border-slate-700 bg-slate-800 text-xs text-white placeholder:text-slate-500"
                />
                <input
                  ref={(el) => {
                    inputRefs.current[idx] = el;
                  }}
                  type="file"
                  accept={acceptedFiles}
                  className="hidden"
                  onChange={(e) => pick(idx, e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || busyIdx === idx}
                  onClick={() => inputRefs.current[idx]?.click()}
                  className="h-8 shrink-0 border-slate-700 text-slate-300 hover:bg-slate-800"
                >
                  {busyIdx === idx ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  <span className="ml-1">
                    {plan.image ? 'Replace' : copy.uploadLabel}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      ))}

      {value.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-800 px-3 py-4 text-center text-[11px] text-slate-500">
          {copy.emptyText}
        </p>
      )}
    </div>
  );
}
