'use client';

// Create or edit a project — the facts every unit in it shares.
//
// Deliberately short. Anything that differs between units (price,
// area, BHK, owner, photos of that flat) belongs on the unit's own
// listing, and putting it here would invite an agent to fill it in
// once and have it be wrong for eleven of twelve flats.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Search, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { availableProjectSlug } from '@/lib/inventory/projects';
import {
  applyProjectResearch,
  MAX_PROJECT_DESCRIPTION,
  MAX_PROJECT_LIST,
  MAX_PROJECT_LIST_ENTRY,
  MAX_PROJECT_NAME,
  MAX_PROJECT_RERA,
  cleanReraRegistrations,
  newReraSuggestions,
  projectReraRegistrations,
  splitLines,
  withReraSuggestion,
  type ProjectResearch,
} from '@/lib/projects/project-draft';
import { storagePublicUrl } from '@/lib/storage/url';
import type { Project, ProjectReraRegistration } from '@/types';
import { contentPolicyMessage } from '@/lib/moderation/content-policy';

/** Same client-side downscale property photos get, duplicated rather
 *  than imported — property-form.tsx keeps its own private copy too,
 *  there's no shared export to reuse. */
function compressImageOnClient(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxW = 1200;
      let w = img.width;
      let h = img.height;

      if (w > maxW) {
        h = Math.round(h * (maxW / w));
        w = maxW;
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas unavailable'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Compression failed'))),
        'image/jpeg',
        0.75
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image load failed'));
    };
    img.src = url;
  });
}

interface ProjectForm {
  name: string;
  builder: string;
  sublocality: string;
  city: string;
  possession_date: string;
  total_units: string;
  total_floors: string;
  towers: string;
  total_land_acres: string;
  clubhouse: string;
  highlights: string;
  description: string;
}

const BLANK: ProjectForm = {
  name: '',
  builder: '',
  sublocality: '',
  city: '',
  possession_date: '',
  total_units: '',
  total_floors: '',
  towers: '',
  total_land_acres: '',
  clubhouse: '',
  highlights: '',
  description: '',
};

function toForm(project: Project | null): ProjectForm {
  if (!project) return BLANK;
  return {
    name: project.name ?? '',
    builder: project.builder ?? '',
    sublocality: project.sublocality ?? '',
    city: project.city ?? '',
    possession_date: project.possession_date ?? '',
    total_units: project.total_units != null ? String(project.total_units) : '',
    total_floors:
      project.total_floors != null ? String(project.total_floors) : '',
    towers: project.towers != null ? String(project.towers) : '',
    total_land_acres:
      project.total_land_acres != null ? String(project.total_land_acres) : '',
    clubhouse: project.clubhouse ?? '',
    highlights: (project.highlights ?? []).join('\n'),
    description: project.description ?? '',
  };
}

/** Blank stays null rather than 0 — "not recorded" and "zero floors"
 *  are different claims, and 0 would print as a fact. */
function toNumberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function ProjectFormDialog({
  open,
  onOpenChange,
  project,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null creates; a row edits it. */
  project: Project | null;
  onSaved: () => void;
}) {
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const [form, setForm] = useState<ProjectForm>(BLANK);
  const [amenities, setAmenities] = useState<string[]>([]);
  const [amenityInput, setAmenityInput] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detailSources, setDetailSources] = useState<string[]>([]);
  const [researching, setResearching] = useState(false);
  const [registrations, setRegistrations] = useState<ProjectReraRegistration[]>(
    []
  );
  const [reraFound, setReraFound] = useState<ProjectReraRegistration[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const latest = useRef({ form, amenities, detailSources, registrations });
  useEffect(() => {
    latest.current = { form, amenities, detailSources, registrations };
  }, [form, amenities, detailSources, registrations]);

  // Reseed on open so a create never inherits the last edit's values.
  useEffect(() => {
    if (open) {
      setForm(toForm(project));
      setAmenities(project?.amenities ?? []);
      setImages(project?.images ?? []);
      setAmenityInput('');
      setDetailSources(project?.detail_sources ?? []);
      setRegistrations(project ? projectReraRegistrations(project) : []);
      setReraFound([]);
    }
  }, [open, project]);

  const set = <K extends keyof ProjectForm>(key: K, value: ProjectForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  function setRegistration(
    index: number,
    key: keyof ProjectReraRegistration,
    value: string
  ) {
    setRegistrations((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [key]: value } : row))
    );
  }

  async function findOnline() {
    const name = form.name.trim();
    if (name.length < 3) {
      toast.error('Enter the project name first.');
      return;
    }
    setResearching(true);
    try {
      const res = await fetch('/api/inventory/projects/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          sublocality: form.sublocality,
          city: form.city,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: ProjectResearch | null;
        error?: string;
      } | null;
      if (!res.ok || !json || !('data' in json)) {
        toast.error(json?.error ?? 'Could not look this project up.');
        return;
      }
      const now = latest.current;
      if (now.form.name.trim() !== name) return;
      const research = json.data;
      if (!research) {
        toast.info('Nothing new was found online for this project.');
        return;
      }
      const { draft, filled } = applyProjectResearch(
        {
          ...now.form,
          amenities: now.amenities,
          highlights: splitLines(now.form.highlights, 10),
          detail_sources: now.detailSources,
          rera_registrations: now.registrations,
        },
        research
      );
      setForm({
        name: draft.name,
        builder: draft.builder,
        sublocality: draft.sublocality,
        city: draft.city,
        possession_date: draft.possession_date,
        total_units: draft.total_units,
        total_floors: draft.total_floors,
        towers: draft.towers,
        total_land_acres: draft.total_land_acres,
        clubhouse: draft.clubhouse,
        highlights: draft.highlights.join('\n'),
        description: draft.description,
      });
      setAmenities(draft.amenities);
      setDetailSources(draft.detail_sources);
      setReraFound(newReraSuggestions(draft, research));
      if (filled.length > 0) {
        toast.success(
          `Filled from the web: ${filled.join(', ')}. Check each before saving.`
        );
      } else {
        toast.info('Nothing new was found online for this project.');
      }
    } catch {
      toast.error('Could not look this project up.');
    } finally {
      setResearching(false);
    }
  }

  function addAmenity() {
    const value = amenityInput.trim().slice(0, MAX_PROJECT_LIST_ENTRY);
    if (!value) return;
    if (amenities.length >= MAX_PROJECT_LIST) {
      toast.error(`A project can list up to ${MAX_PROJECT_LIST} amenities.`);
      return;
    }
    setAmenities((prev) => (prev.includes(value) ? prev : [...prev, value]));
    setAmenityInput('');
  }

  function removeAmenity(value: string) {
    setAmenities((prev) => prev.filter((a) => a !== value));
  }

  function removeImage(idx: number) {
    setImages((prev) => prev.filter((_, i) => i !== idx));
  }

  async function onUploadImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    if (!accountId) {
      toast.error('Account not loaded, please try again.');
      return;
    }

    setUploadingImage(true);
    const uploaded: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];

        if (file.size > 5 * 1024 * 1024) {
          toast.error(`File "${file.name}" is too large. Max size is 5MB.`);
          continue;
        }

        let uploadFile: File | Blob = file;
        if (
          file.type.startsWith('image/') &&
          file.type !== 'image/svg+xml' &&
          file.type !== 'image/gif'
        ) {
          try {
            uploadFile = await compressImageOnClient(file);
          } catch {
            // Fallback to original if compression fails
          }
        }

        const randomStr = Math.random().toString(36).substring(2, 7);
        // Same bucket property photos live in — a project gallery is
        // photos of the same building, not a separate media type.
        const path = `${accountId}/img-${Date.now()}-${randomStr}.jpg`;

        const { error: uploadError } = await supabase.storage
          .from('property-images')
          .upload(path, uploadFile, {
            cacheControl: '3600',
            upsert: true,
            contentType: 'image/jpeg',
          });

        if (uploadError) {
          throw new Error(`Upload failed: ${uploadError.message}`);
        }

        uploaded.push(`property-images/${path}`);
      }

      if (uploaded.length > 0) {
        setImages((prev) => [...prev, ...uploaded]);
        toast.success(`Uploaded ${uploaded.length} image(s)`);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Image upload failed';
      toast.error(message);
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const name = form.name.trim();
    if (!name || !accountId) {
      toast.error('A project needs a name.');
      return;
    }

    setSaving(true);
    try {
      const savedRegistrations = cleanReraRegistrations(registrations);
      const payload = {
        name,
        builder: form.builder.trim() || null,
        sublocality: form.sublocality.trim() || null,
        city: form.city.trim() || null,
        possession_date: form.possession_date || null,
        total_units: toNumberOrNull(form.total_units),
        total_floors: toNumberOrNull(form.total_floors),
        towers: toNumberOrNull(form.towers),
        total_land_acres:
          Number(form.total_land_acres) > 0
            ? Number(form.total_land_acres)
            : null,
        rera_number: savedRegistrations[0]?.number ?? null,
        rera_registrations: savedRegistrations,
        clubhouse: form.clubhouse.trim() || null,
        highlights: splitLines(form.highlights, 10),
        detail_sources: detailSources,
        description: form.description.trim() || null,
        amenities,
        images,
      };

      if (project) {
        // The slug is deliberately left alone on rename: a link already
        // shared has to keep resolving, and the units' project name
        // follows the new name through a trigger either way.
        const { data, error } = await supabase
          .from('projects')
          .update(payload)
          .eq('id', project.id)
          .eq('account_id', accountId)
          .select('id');
        if (error) throw error;
        if (!data?.length) {
          toast.error('That project could not be saved.');
          return;
        }
        toast.success('Project updated');
      } else {
        const slug = await availableProjectSlug(supabase, accountId, name);
        const { error } = await supabase.from('projects').insert({
          ...payload,
          account_id: accountId,
          slug,
          created_by: user?.id ?? null,
        });
        if (error) throw error;
        toast.success(`${name} created — add its units next.`);
      }

      onSaved();
      onOpenChange(false);
    } catch (err) {
      console.error('Project save failed:', err);
      toast.error(
        contentPolicyMessage(err) ??
          (err instanceof Error ? err.message : 'Could not save the project')
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-slate-800 bg-slate-900 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-white">
            {project ? 'Edit project' : 'New project'}
          </DialogTitle>
          <DialogDescription className="text-slate-400">
            Only what every unit shares. Price, area, BHK and owner stay on each
            unit&apos;s own listing.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <Label
              htmlFor="project-name"
              className="text-slate-350 font-medium"
            >
              Project name
            </Label>
            <Input
              id="project-name"
              maxLength={MAX_PROJECT_NAME}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="e.g. Sattva Exotic"
              required
              className="border-slate-800 bg-slate-950 text-white"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={findOnline}
                disabled={researching}
                className="h-8 cursor-pointer border-slate-700 text-xs text-slate-200 hover:bg-slate-800"
              >
                {researching ? (
                  <Loader2 className="mr-1 size-3.5 animate-spin" />
                ) : (
                  <Search className="mr-1 size-3.5" />
                )}
                {researching ? 'Searching the web…' : 'Find details online'}
              </Button>
              <p className="text-[11px] text-slate-500">
                Fills empty fields from a web search. Check each before saving.
              </p>
            </div>
            {detailSources.length > 0 && (
              <p className="text-[11px] text-slate-500">
                Sources: {detailSources.join(', ')}
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label
                htmlFor="project-builder"
                className="text-slate-350 font-medium"
              >
                Builder
              </Label>
              <Input
                id="project-builder"
                value={form.builder}
                onChange={(e) => set('builder', e.target.value)}
                placeholder="Optional"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="project-possession"
                className="text-slate-350 font-medium"
              >
                Possession
              </Label>
              <Input
                id="project-possession"
                type="date"
                value={form.possession_date}
                onChange={(e) => set('possession_date', e.target.value)}
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label
                htmlFor="project-locality"
                className="text-slate-350 font-medium"
              >
                Locality
              </Label>
              <Input
                id="project-locality"
                value={form.sublocality}
                onChange={(e) => set('sublocality', e.target.value)}
                placeholder="e.g. Hoodi"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="project-city"
                className="text-slate-350 font-medium"
              >
                City
              </Label>
              <Input
                id="project-city"
                value={form.city}
                onChange={(e) => set('city', e.target.value)}
                placeholder="e.g. Bangalore"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label
                htmlFor="project-units"
                className="text-slate-350 font-medium"
              >
                Total units
              </Label>
              <Input
                id="project-units"
                type="number"
                min={1}
                value={form.total_units}
                onChange={(e) => set('total_units', e.target.value)}
                placeholder="As built"
                className="border-slate-800 bg-slate-950 text-white"
              />
              <p className="text-[11px] text-slate-500">
                What the development has — not how many you hold, which is
                counted from the units you attach.
              </p>
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="project-floors"
                className="text-slate-350 font-medium"
              >
                Total floors
              </Label>
              <Input
                id="project-floors"
                type="number"
                min={1}
                value={form.total_floors}
                onChange={(e) => set('total_floors', e.target.value)}
                placeholder="Optional"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label
                htmlFor="project-towers"
                className="text-slate-350 font-medium"
              >
                Towers
              </Label>
              <Input
                id="project-towers"
                type="number"
                min={1}
                value={form.towers}
                onChange={(e) => set('towers', e.target.value)}
                placeholder="Optional"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="project-land"
                className="text-slate-350 font-medium"
              >
                Land area (acres)
              </Label>
              <Input
                id="project-land"
                type="number"
                min={0}
                step="any"
                value={form.total_land_acres}
                onChange={(e) => set('total_land_acres', e.target.value)}
                placeholder="Optional"
                className="border-slate-800 bg-slate-950 text-white"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-slate-350 font-medium">RERA numbers</Label>
            <p className="text-[11px] text-slate-500">
              One per phase or block, as printed on each RERA certificate.
            </p>
            {registrations.map((row, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  aria-label={`RERA number ${index + 1}`}
                  value={row.number}
                  maxLength={80}
                  onChange={(e) =>
                    setRegistration(index, 'number', e.target.value)
                  }
                  placeholder="RERA number"
                  className="border-slate-800 bg-slate-950 text-white"
                />
                <Input
                  aria-label={`What RERA number ${index + 1} covers`}
                  value={row.covers}
                  maxLength={80}
                  onChange={(e) =>
                    setRegistration(index, 'covers', e.target.value)
                  }
                  placeholder="Covers, e.g. Phase 1"
                  className="max-w-[40%] border-slate-800 bg-slate-950 text-white"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove RERA number ${index + 1}`}
                  onClick={() =>
                    setRegistrations((prev) =>
                      prev.filter((_, i) => i !== index)
                    )
                  }
                >
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            {registrations.length < MAX_PROJECT_RERA && (
              <button
                type="button"
                onClick={() =>
                  setRegistrations((prev) => [
                    ...prev,
                    { number: '', covers: '' },
                  ])
                }
                className="text-primary cursor-pointer text-xs font-semibold hover:underline"
              >
                {registrations.length === 0
                  ? 'Add a RERA number'
                  : 'Add another RERA number'}
              </button>
            )}
            {reraFound.map((found) => (
              <p
                key={found.number}
                className="flex flex-wrap items-center gap-2 text-[11px] text-amber-400"
              >
                Found online: {found.number}
                {found.covers ? ` (${found.covers})` : ''}. Not verified; check
                it on the RERA portal.
                <button
                  type="button"
                  onClick={() => {
                    const next = withReraSuggestion(registrations, found);
                    if (!next) {
                      toast.error(
                        `A project holds up to ${MAX_PROJECT_RERA} RERA numbers. Remove one first.`
                      );
                      return;
                    }
                    setRegistrations(next);
                    setReraFound((prev) =>
                      prev.filter((r) => r.number !== found.number)
                    );
                  }}
                  className="text-primary cursor-pointer font-semibold hover:underline"
                >
                  Use
                </button>
              </p>
            ))}
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="project-highlights"
              className="text-slate-350 font-medium"
            >
              Highlights
            </Label>
            <Textarea
              id="project-highlights"
              value={form.highlights}
              onChange={(e) => set('highlights', e.target.value)}
              rows={3}
              placeholder="One per line"
              className="border-slate-800 bg-slate-950 text-white"
            />
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="project-clubhouse"
              className="text-slate-350 font-medium"
            >
              Clubhouse
            </Label>
            <Input
              id="project-clubhouse"
              value={form.clubhouse}
              onChange={(e) => set('clubhouse', e.target.value)}
              placeholder="Size and what it holds"
              className="border-slate-800 bg-slate-950 text-white"
            />
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="project-description"
              className="text-slate-350 font-medium"
            >
              About the project
            </Label>
            <Textarea
              id="project-description"
              maxLength={MAX_PROJECT_DESCRIPTION}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              rows={3}
              placeholder="Connectivity, approvals, anything true of every unit."
              className="border-slate-800 bg-slate-950 text-white"
            />
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="project-amenities"
              className="text-slate-350 font-medium"
            >
              Amenities
            </Label>
            {amenities.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {amenities.map((amenity) => (
                  <span
                    key={amenity}
                    className="border-slate-750 flex items-center gap-1.5 rounded-full border bg-slate-800/60 px-3 py-1 text-xs font-medium text-slate-300"
                  >
                    {amenity}
                    <button
                      type="button"
                      onClick={() => removeAmenity(amenity)}
                      className="cursor-pointer text-slate-500 hover:text-red-400"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <Input
              id="project-amenities"
              value={amenityInput}
              onChange={(e) => setAmenityInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addAmenity();
                }
              }}
              onBlur={addAmenity}
              placeholder="Type an amenity, press Enter — e.g. Swimming Pool"
              className="border-slate-800 bg-slate-950 text-white"
            />
          </div>

          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/20 p-4">
            <div className="flex items-center justify-between">
              <Label className="text-slate-350 font-medium">Photos</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingImage}
                className="text-primary hover:bg-primary/10 h-7 cursor-pointer gap-1 text-xs font-semibold"
              >
                {uploadingImage ? (
                  <>
                    <Loader2 className="size-3 animate-spin" /> Uploading...
                  </>
                ) : (
                  <>
                    <Upload className="size-3" /> Upload
                  </>
                )}
              </Button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={onUploadImages}
                multiple
                accept="image/*"
                className="hidden"
              />
            </div>
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {images.map((img, idx) => (
                  <div key={img} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={storagePublicUrl(img)}
                      alt={`Project photo ${idx + 1}`}
                      className="size-16 rounded border border-slate-700 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeImage(idx)}
                      className="absolute -top-1.5 -right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-red-400 hover:text-red-300"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              className="cursor-pointer text-slate-400"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || !form.name.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary-hover cursor-pointer"
            >
              {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
              {project ? 'Save' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
