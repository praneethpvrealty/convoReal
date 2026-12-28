import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import { InlineDateTimePicker } from '@/components/datetime-field';
import { LoadErrorState, NotFoundState } from '@/components/load-error';
import { ConvoRealLoader } from '@/components/loader';
import { OptionSheet } from '@/components/option-sheet';
import {
  PropertyFloorPlans,
  type FloorPlanDraft,
} from '@/components/property-floor-plans';
import { PropertyPhotoEditor } from '@/components/property-photo-editor';
import { PropertyVideoEditor } from '@/components/property-video-editor';
import {
  ChoiceChip,
  Banner,
  PriceHint,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import { pickAndUploadFloorPlan } from '@/lib/floor-plan-upload';
import { storagePublicUrl } from '@/lib/storage-url';
import { formatInr } from '@/lib/format';
import { TagsField } from '@/components/tags-field';
import { ApiError, apiResponse } from '@/lib/api';
import { EKhataReviewSheet } from '@/components/e-khata-review-sheet';
import { EKhataPickError, pickAndReadEKhata } from '@/lib/e-khata-read';
import {
  eKhataChanges,
  eKhataNotes,
  type EKhataChange,
  type EKhataChangeKey,
  type EKhataFields,
} from '@/lib/e-khata-fields';
import { useAppConfig } from '@/lib/use-app-config';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import {
  AMENITIES_BY_CATEGORY,
  AREA_UNITS,
  FACING_DIRECTIONS,
  LISTING_TYPES,
  NEARBY_HIGHLIGHTS_OPTIONS,
  LAND_OWNERSHIP_TYPES,
  LAND_LEGAL_STATUSES,
  LAND_CONVERSION_TYPES,
  LAND_USE_ZONES,
  hasBedsBaths,
  hasCommercialBuildingFields,
  hasTotalFloors,
  hasUnitFloor,
  isApartmentType,
  isLandType,
  isRawLandType,
  propertyTypeGroupsFor,
} from '@/lib/property-options';
import { queryClient } from '@/lib/query';
import { isFreshSeed } from '@/lib/query-seed';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Property } from '@/lib/types';
// The row shape the server sanitizes into. Type-only, so nothing from
// the web lib reaches the bundle.
import {
  PROPERTY_CHANGED_CODE,
  propertyEditVersion,
} from '@shared/lib/inventory/edit-version';
import type { FloorTenancy } from '@shared/lib/inventory/floor-tenancies';
import {
  closedPriceLabel,
  listingStatusLabel,
} from '@shared/lib/inventory/listing-status-label';
import { validateListingCore } from '@shared/lib/inventory/listing-core-validation';
import { contactHandle, hasPhone } from '@/lib/reachability';
import { useDiscardGuard } from '@/lib/use-discard-guard';
import { useHeaderHeight } from '@/lib/use-header-height';
import { useKeyboardReveal } from '@/lib/use-keyboard-reveal';
import { parseAmountInput } from '@shared/lib/format/currency';

const STATUSES = [
  'Available',
  'Under Contract',
  'Sold',
  'Off Market',
  'Archived',
] as const;
const ROAD_WIDTH_UNITS = ['Feet', 'Meters'];
const num = parseAmountInput;

function floorNumberValue(value: string): number | null {
  const n = Number(value.trim());
  return value.trim() !== '' && Number.isInteger(n) ? n : null;
}

// String drafts of lib/inventory/floor-tenancies rows (web parity).
interface TenancyDraft {
  floor: string;
  tenant_name: string;
  area_sqft: string;
  monthly_rent: string;
  advance: string;
  lease_start: string;
  lease_end: string;
  lock_in_months: string;
  maintenance: string;
  notes: string;
  /** This floor's plan drawing, attached from the row itself. Also
   *  round-tripped on save, so a plan pinned on the web survives an
   *  edit made here that never touches it. */
  floor_plan: string;
}

const emptyTenancy: TenancyDraft = {
  floor: '',
  tenant_name: '',
  area_sqft: '',
  monthly_rent: '',
  advance: '',
  lease_start: '',
  lease_end: '',
  lock_in_months: '',
  maintenance: '',
  notes: '',
  floor_plan: '',
};

function toIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

async function fetchProperty(id: string): Promise<Property | null> {
  const { data, error } = await supabase
    .from('properties')
    .select(
      'id, title, description, price, rent_per_month, maintenance, status, listing_type, sold_price, ' +
        'bedrooms, bathrooms, area_sqft, area_unit, floor_number, total_floors, is_published, type, images, ' +
        'video_url, video_status, video_generated_at, youtube_video_id, youtube_status, youtube_error, ' +
        'location, sublocality, city, state, land_area, land_area_unit, super_built_area, ' +
        'dimensions, road_width, road_width_unit, facing_direction, google_map_link, showcase_visibility, showcase_audience, features, nearby_highlights, tags, ' +
        'latitude, longitude, khata_epid, khata_form, year_built, ' +
        'floor_tenancies, floor_plans, owner_contact_id, owner:contacts!properties_owner_contact_id_fkey(id, name, phone)'
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data as Property | null;
}

/**
 * Property editor — mirrors the web form's common fields: photos, type,
 * listing type, price/rent, status, specs, land & dimensions, location,
 * features, nearby highlights, floor-wise tenancy (rent roll) for
 * commercial types, description and publish. Saves through the same
 * PUT /api/properties/[id]. Documents and deal terms remain on the
 * web's full form.
 */
export default function PropertyEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const {
    data: property,
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['property-edit', id],
    queryFn: () => fetchProperty(id),
    enabled: Boolean(id),
    initialData: () => {
      const seed = queryClient.getQueryState<Property | null>(['property', id]);
      return isFreshSeed(seed?.dataUpdatedAt, Date.now())
        ? (seed?.data ?? undefined)
        : undefined;
    },
    initialDataUpdatedAt: () =>
      queryClient.getQueryState(['property', id])?.dataUpdatedAt,
    refetchOnMount: 'always',
  });

  // The form copies the listing into its own state once. Until the agent
  // touches it, a refetch that brings different values rebuilds the form
  // from them, so a draft never starts from a copy the server has moved on
  // from; after the first touch the draft is theirs and is left alone.
  const [touched, setTouched] = useState(false);
  const [draft, setDraft] = useState({ source: property, version: 0 });
  if (property && property !== draft.source && !touched) {
    setDraft({ source: property, version: draft.version + 1 });
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'Edit property' }} />
      {draft.source ? (
        <View style={{ flex: 1 }} onTouchStart={() => setTouched(true)}>
          <EditForm key={draft.version} property={draft.source} />
        </View>
      ) : isError ? (
        <LoadErrorState
          title="Couldn’t load this property"
          onRetry={() => void refetch()}
        />
      ) : isPending && id ? (
        <View
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
        >
          <ConvoRealLoader />
        </View>
      ) : (
        <NotFoundState
          title="Property not found"
          subtitle="It may have been deleted, or you no longer have access to it."
        />
      )}
    </View>
  );
}

function EditForm({ property }: { property: Property }) {
  const { colors, fonts: f } = useTheme();
  const dialog = useAppDialog();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const headerHeight = useHeaderHeight();
  const onScroll = useKeyboardReveal(scrollRef);
  const [photosBusy, setPhotosBusy] = useState(false);

  const [images, setImages] = useState<string[]>(property.images ?? []);
  const [title, setTitle] = useState(property.title);
  const [type, setType] = useState(property.type ?? '');
  const [listingType, setListingType] = useState<string>(
    property.listing_type ?? 'Sale'
  );
  const [price, setPrice] = useState(
    property.price != null ? String(property.price) : ''
  );
  const [rent, setRent] = useState(
    property.rent_per_month != null ? String(property.rent_per_month) : ''
  );
  const [maintenance, setMaintenance] = useState(
    property.maintenance != null ? String(property.maintenance) : ''
  );
  const [status, setStatus] = useState(property.status ?? 'Available');
  const [soldPrice, setSoldPrice] = useState(
    property.sold_price ? String(property.sold_price) : ''
  );
  const [bedrooms, setBedrooms] = useState(
    property.bedrooms ? String(property.bedrooms) : ''
  );
  const [bathrooms, setBathrooms] = useState(
    property.bathrooms ? String(property.bathrooms) : ''
  );
  const [area, setArea] = useState(
    property.area_sqft ? String(property.area_sqft) : ''
  );
  const [areaUnit, setAreaUnit] = useState(property.area_unit || 'Sq.Ft.');
  const [landArea, setLandArea] = useState(
    property.land_area ? String(property.land_area) : ''
  );
  const [landAreaUnit, setLandAreaUnit] = useState(
    property.land_area_unit || 'Sq.Ft.'
  );
  const [superBuilt, setSuperBuilt] = useState(
    property.super_built_area ? String(property.super_built_area) : ''
  );
  const [floorNumber, setFloorNumber] = useState(
    property.floor_number != null ? String(property.floor_number) : ''
  );
  const [totalFloors, setTotalFloors] = useState(
    property.total_floors != null ? String(property.total_floors) : ''
  );
  const [ownershipStatus, setOwnershipStatus] = useState(
    property.ownership_status ?? ''
  );
  const [landZone, setLandZone] = useState(property.land_zone ?? '');
  const [legalStatus, setLegalStatus] = useState(property.legal_status ?? '');
  const [conversionType, setConversionType] = useState(
    property.conversion_type ?? ''
  );
  const [dimensions, setDimensions] = useState(property.dimensions ?? '');
  const [roadWidth, setRoadWidth] = useState(
    property.road_width != null ? String(property.road_width) : ''
  );
  const [roadWidthUnit, setRoadWidthUnit] = useState(
    property.road_width_unit || 'Feet'
  );
  const [facing, setFacing] = useState(property.facing_direction ?? '');
  const [khataEpid, setKhataEpid] = useState(property.khata_epid ?? '');
  const [khataForm, setKhataForm] = useState<string>(property.khata_form ?? '');
  const [yearBuilt, setYearBuilt] = useState(
    property.year_built != null ? String(property.year_built) : ''
  );
  const [pin, setPin] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [readingKhata, setReadingKhata] = useState(false);
  const khataCost = useAppConfig()?.ai_costs?.listing_parse;
  const [khataReview, setKhataReview] = useState<{
    fields: EKhataFields;
    changes: EKhataChange[];
  } | null>(null);
  const [location, setLocation] = useState(property.location ?? '');
  const [sublocality, setSublocality] = useState(property.sublocality ?? '');
  const [city, setCity] = useState(property.city ?? '');
  const [stateVal, setStateVal] = useState(property.state ?? '');
  const [mapLink, setMapLink] = useState(property.google_map_link ?? '');
  const [confidential, setConfidential] = useState(
    property.showcase_visibility === 'teaser'
  );
  const [buyersOnly, setBuyersOnly] = useState(
    property.showcase_audience === 'buyers_only'
  );
  const [features, setFeatures] = useState<string[]>(property.features ?? []);
  const [nearby, setNearby] = useState<string[]>(
    property.nearby_highlights ?? []
  );
  const [tenancies, setTenancies] = useState<TenancyDraft[]>(
    (property.floor_tenancies ?? []).map((ft) => ({
      floor: ft.floor ?? '',
      tenant_name: ft.tenant_name ?? '',
      area_sqft: ft.area_sqft != null ? String(ft.area_sqft) : '',
      monthly_rent: ft.monthly_rent != null ? String(ft.monthly_rent) : '',
      advance: ft.advance != null ? String(ft.advance) : '',
      lease_start: ft.lease_start ?? '',
      lease_end: ft.lease_end ?? '',
      lock_in_months:
        ft.lock_in_months != null ? String(ft.lock_in_months) : '',
      maintenance: ft.maintenance ?? '',
      notes: ft.notes ?? '',
      floor_plan: ft.floor_plan ?? '',
    }))
  );
  const [floorPlans, setFloorPlans] = useState<FloorPlanDraft[]>(
    (property.floor_plans ?? []).map((fp) => ({
      floor: fp.floor ?? '',
      image: fp.image ?? '',
      area_sqft: fp.area_sqft != null ? String(fp.area_sqft) : '',
      notes: fp.notes ?? '',
    }))
  );
  const [description, setDescription] = useState(property.description ?? '');
  const [tags, setTags] = useState<string[]>(property.tags ?? []);
  const [tagInput, setTagInput] = useState('');
  const [published, setPublished] = useState(Boolean(property.is_published));
  const [ownerContactId, setOwnerContactId] = useState<string | null>(
    property.owner_contact_id ?? null
  );
  const [ownerLabel, setOwnerLabel] = useState(
    property.owner?.name || property.owner?.phone || ''
  );
  const [errorState, setErrorState] = useState<{
    text: string;
    draft: string;
  } | null>(null);
  const [planBusyIdx, setPlanBusyIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<
    'type' | 'features' | 'nearby' | 'owner' | null
  >(null);

  const isRent = listingType === 'Rent' || listingType === 'Built to Suit';
  const isCommercial = hasCommercialBuildingFields(type);
  const isLand = isLandType(type);
  const isRawLand = isRawLandType(type);
  const isApartment = isApartmentType(type);
  const showTotalFloors = hasTotalFloors(type);
  const showFloorNumber = hasUnitFloor(type);
  const showBedsBaths = hasBedsBaths(type);

  const draft = JSON.stringify([
    images,
    title,
    type,
    listingType,
    price,
    rent,
    maintenance,
    status,
    soldPrice,
    bedrooms,
    bathrooms,
    area,
    areaUnit,
    landArea,
    landAreaUnit,
    superBuilt,
    floorNumber,
    totalFloors,
    ownershipStatus,
    landZone,
    legalStatus,
    conversionType,
    dimensions,
    roadWidth,
    roadWidthUnit,
    facing,
    khataEpid,
    khataForm,
    yearBuilt,
    pin,
    location,
    sublocality,
    city,
    stateVal,
    mapLink,
    confidential,
    buyersOnly,
    features,
    nearby,
    tenancies,
    floorPlans,
    description,
    tags,
    published,
    ownerContactId,
  ]);
  const [initialDraft] = useState(draft);
  const allowLeave = useDiscardGuard(draft !== initialDraft, dialog);

  const error =
    errorState && errorState.draft === draft ? errorState.text : null;

  function setError(text: string | null) {
    setErrorState(text ? { text, draft } : null);
  }

  function showError(message: string) {
    haptic.warn();
    setError(message);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  function updateTenancy(idx: number, key: keyof TenancyDraft, value: string) {
    setTenancies((prev) =>
      prev.map((t, i) => (i === idx ? { ...t, [key]: value } : t))
    );
  }

  // Same picker and bucket the Floor Plans editor uses; only the field
  // it lands in differs. Failures surface in the screen's own banner
  // rather than a second dialog stack.
  async function attachTenancyPlan(idx: number) {
    if (planBusyIdx !== null) return;
    setPlanBusyIdx(idx);
    haptic.tap();
    const outcome = await pickAndUploadFloorPlan();
    setPlanBusyIdx(null);
    if (outcome.status === 'uploaded') {
      updateTenancy(idx, 'floor_plan', outcome.path);
      setError(null);
      haptic.success();
    } else if (outcome.status === 'error') {
      haptic.warn();
      setError(
        outcome.message ? `${outcome.title}: ${outcome.message}` : outcome.title
      );
    }
  }

  async function readEKhata() {
    if (readingKhata) return;
    setReadingKhata(true);
    haptic.tap();
    try {
      const fields = await pickAndReadEKhata(property.id);
      if (!fields) return;
      queryClient.invalidateQueries({ queryKey: ['property', property.id] });
      setKhataReview({
        fields,
        changes: eKhataChanges(
          fields,
          {
            address: location,
            city,
            latitude: pin?.latitude ?? property.latitude ?? null,
            longitude: pin?.longitude ?? property.longitude ?? null,
            land_area: landArea,
            dimensions,
            built_up_area: area,
            year_built: yearBuilt,
            khata_epid: khataEpid,
            khata_form: khataForm,
          },
          { isApartment, isLand }
        ),
      });
      setError(null);
    } catch (e) {
      haptic.warn();
      setError(
        e instanceof EKhataPickError
          ? e.message
          : friendlyError(
              e instanceof ApiError ? e.message : 'Could not read this e-Khata.'
            )
      );
    } finally {
      setReadingKhata(false);
    }
  }

  function applyEKhata(keys: EKhataChangeKey[]) {
    const fields = khataReview?.fields;
    if (!fields) return;
    for (const key of keys) {
      if (key === 'address' && fields.address) setLocation(fields.address);
      if (key === 'city') setCity('Bengaluru');
      if (
        key === 'pin' &&
        fields.latitude !== undefined &&
        fields.longitude !== undefined
      ) {
        setPin({ latitude: fields.latitude, longitude: fields.longitude });
      }
      if (key === 'land_area' && fields.site_area_sqft) {
        setLandArea(String(fields.site_area_sqft));
        setLandAreaUnit('Sq.Ft.');
      }
      if (
        key === 'dimensions' &&
        fields.site_frontage_ft &&
        fields.site_depth_ft
      ) {
        setDimensions(`${fields.site_frontage_ft}x${fields.site_depth_ft}`);
      }
      if (key === 'built_up_area' && fields.built_up_sqft) {
        setArea(String(fields.built_up_sqft));
        setAreaUnit('Sq.Ft.');
      }
      if (key === 'year_built' && fields.year_built)
        setYearBuilt(String(fields.year_built));
      if (key === 'khata_epid' && fields.epid) setKhataEpid(fields.epid);
      if (key === 'khata_form' && fields.khata_form)
        setKhataForm(fields.khata_form);
    }
    haptic.success();
    setKhataReview(null);
  }

  const tenancyTotal = tenancies.reduce(
    (sum, t) => sum + (num(t.monthly_rent) ?? 0),
    0
  );
  const advanceTotal = tenancies.reduce(
    (sum, t) => sum + (num(t.advance) ?? 0),
    0
  );

  async function save(overwrite: boolean) {
    const invalid = validateListingCore({
      title,
      type,
      listingType,
      price,
      rentPerMonth: rent,
      maintenance,
      sublocality,
      searchQuery: location,
      city,
      stateVal,
      landArea,
    });
    if (invalid) {
      showError(invalid);
      return;
    }
    if (
      showFloorNumber &&
      floorNumber.trim() !== '' &&
      floorNumberValue(floorNumber) === null
    ) {
      showError('Floor must be a whole number (0 = Ground, -1 = Basement)');
      return;
    }
    if (photosBusy) return;
    setSaving(true);
    setError(null);
    const body: Record<string, unknown> = {
      title: title.trim(),
      status,
      type: type || null,
      listing_type: listingType,
      description: description.trim() || null,
      is_published: published,
      // Land carries no rooms and nothing built: send nulls so a type
      // changed from house to plot clears stale values rather than
      // leaving them behind, invisible in the editor that hides them.
      bedrooms: showBedsBaths ? num(bedrooms) : null,
      bathrooms: showBedsBaths ? num(bathrooms) : null,
      area_sqft: isLand ? null : num(area),
      area_unit: isLand ? null : areaUnit,
      land_area: isApartment ? null : num(landArea),
      land_area_unit: isApartment ? null : landAreaUnit,
      super_built_area: isLand ? null : num(superBuilt),
      floor_number: showFloorNumber ? floorNumberValue(floorNumber) : null,
      total_floors: showTotalFloors ? num(totalFloors) : null,
      ownership_status: isLand ? ownershipStatus || null : null,
      land_zone: isRawLand ? landZone || null : (property.land_zone ?? null),
      legal_status: isRawLand ? legalStatus || null : null,
      conversion_type: isRawLand ? conversionType || null : null,
      dimensions: isApartment ? null : dimensions.trim() || null,
      road_width: isApartment ? null : num(roadWidth),
      road_width_unit: isApartment ? null : roadWidthUnit || 'Feet',
      facing_direction: facing || null,
      khata_epid: khataEpid.trim() || null,
      khata_form: khataForm || null,
      year_built: isLand ? null : num(yearBuilt),
      location: location.trim() || null,
      sublocality: sublocality.trim() || null,
      city: city.trim() || null,
      state: stateVal.trim() || null,
      google_map_link: mapLink.trim() || null,
      showcase_visibility: confidential ? 'teaser' : null,
      showcase_audience: buyersOnly ? 'buyers_only' : null,
      features,
      nearby_highlights: nearby,
      tags,
      images,
      owner_contact_id: ownerContactId,
      // Web parity: only meaningful while Sold; null clears a stale
      // value if the status moves away from Sold.
      sold_price: status === 'Sold' ? num(soldPrice) : null,
    };
    if (pin) {
      body.latitude = pin.latitude;
      body.longitude = pin.longitude;
    }
    if (isRent) {
      body.rent_per_month = num(rent);
      body.maintenance = num(maintenance);
    } else {
      const p = num(price);
      if (p !== null) body.price = p;
    }
    // Only constructed commercial assets can carry a rent roll.
    // Server-side sanitization drops empty rows and re-validates every
    // value before storage.
    if (isCommercial) {
      // Typed as the shared FloorTenancy so a column added on the web
      // cannot be quietly dropped here: its keys are required, so an
      // omission fails the build instead of PUTting the field back as
      // null over whatever the web had stored.
      const rentRoll: FloorTenancy[] = tenancies.map((t) => ({
        floor: t.floor.trim(),
        tenant_name: t.tenant_name.trim() || null,
        area_sqft: num(t.area_sqft),
        monthly_rent: num(t.monthly_rent),
        advance: num(t.advance),
        lease_start: t.lease_start || null,
        lease_end: t.lease_end || null,
        lock_in_months: num(t.lock_in_months),
        maintenance: t.maintenance.trim() || null,
        notes: t.notes.trim() || null,
        floor_plan: t.floor_plan.trim() || null,
      }));
      body.floor_tenancies = rentRoll;
    } else {
      body.floor_tenancies = [];
    }
    // This shared JSON field stores floor plans for built assets and
    // sketches for land, so it is always sent. Server-side
    // sanitizeFloorPlans() drops rows carrying
    // neither a label nor a drawing.
    body.floor_plans = floorPlans.map((fp) => ({
      floor: fp.floor.trim(),
      image: fp.image.trim() || null,
      area_sqft: num(fp.area_sqft),
      notes: fp.notes.trim() || null,
    }));
    if (!overwrite) {
      body.expected_version = propertyEditVersion(
        property as unknown as Record<string, unknown>
      );
    }
    try {
      await apiResponse(`/api/properties/${property.id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    } catch (e) {
      setSaving(false);
      if (e instanceof ApiError && e.code === PROPERTY_CHANGED_CODE) {
        dialog.show({
          title: 'This listing was changed',
          message:
            'Someone changed it after you opened it here. Saving now replaces those changes with what is in this form.',
          actions: [
            { label: 'Cancel', onPress: dialog.close },
            {
              label: 'Save anyway',
              variant: 'destructive',
              onPress: () => {
                dialog.close();
                void save(true);
              },
            },
          ],
        });
        return;
      }
      showError(
        friendlyError(
          e instanceof ApiError ? e.message : 'Could not save changes.'
        )
      );
      return;
    }
    setSaving(false);
    haptic.success();
    allowLeave();
    queryClient.invalidateQueries({ queryKey: ['property', property.id] });
    queryClient.invalidateQueries({ queryKey: ['property-edit', property.id] });
    queryClient.invalidateQueries({ queryKey: ['properties'] });
    router.back();
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {error ? <Banner kind="error" text={error} /> : null}

        <PropertyPhotoEditor
          images={images}
          onChange={setImages}
          onBusyChange={setPhotosBusy}
        />

        <PropertyVideoEditor
          propertyId={property.id}
          initialState={{
            video_url: property.video_url,
            video_status: property.video_status,
            video_generated_at: property.video_generated_at,
            youtube_video_id: property.youtube_video_id,
            youtube_status: property.youtube_status,
            youtube_error: property.youtube_error,
          }}
        />

        <PropertyFloorPlans
          plans={floorPlans}
          onChange={setFloorPlans}
          isLand={isLand}
        />

        <TextField label="Title" value={title} onChangeText={setTitle} />

        <SelectField
          label="Type"
          value={type}
          placeholder="Choose a property type"
          onPress={() => setSheet('type')}
        />

        <SectionLabel text="Listing type" />
        <View style={styles.chips}>
          {LISTING_TYPES.map((lt) => (
            <ChoiceChip
              key={lt.value}
              label={lt.label}
              selected={listingType === lt.value}
              onPress={() => setListingType(lt.value)}
            />
          ))}
        </View>

        {isRent ? (
          <View style={styles.row}>
            <View style={{ flex: 1, gap: 4 }}>
              <TextField
                label="Rent / month (₹)"
                value={rent}
                onChangeText={setRent}
                keyboardType="numeric"
              />
              <PriceHint value={rent} />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <TextField
                label="Maintenance (₹)"
                value={maintenance}
                onChangeText={setMaintenance}
                keyboardType="numeric"
              />
              <PriceHint value={maintenance} />
            </View>
          </View>
        ) : (
          <View style={{ gap: 4 }}>
            <TextField
              label="Price (₹)"
              value={price}
              onChangeText={setPrice}
              keyboardType="numeric"
            />
            <PriceHint value={price} />
          </View>
        )}

        <SectionLabel text="Status" />
        <View style={styles.chips}>
          {STATUSES.map((s) => (
            <ChoiceChip
              key={s}
              label={listingStatusLabel(s, listingType)}
              selected={status === s}
              onPress={() => setStatus(s)}
            />
          ))}
        </View>

        {status === 'Sold' ? (
          <View style={{ gap: 4 }}>
            <TextField
              label={`${closedPriceLabel(listingType)} (₹)`}
              value={soldPrice}
              onChangeText={setSoldPrice}
              keyboardType="numeric"
              placeholder={
                isRent
                  ? num(rent)
                    ? `e.g. ${num(rent)}`
                    : 'e.g. 45000'
                  : num(price)
                    ? `e.g. ${num(price)}`
                    : 'e.g. 8500000'
              }
            />
            <PriceHint value={soldPrice} />
            <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
              Optional — improves your area’s price accuracy. Never shown to
              buyers.
            </Text>
          </View>
        ) : null}

        {/* A vacant plot or a raw parcel has no rooms and nothing built
            on it — web has hidden these for land all along. */}
        {showBedsBaths ? (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <TextField
                label="Bedrooms"
                value={bedrooms}
                onChangeText={setBedrooms}
                keyboardType="numeric"
              />
            </View>
            <View style={{ flex: 1 }}>
              <TextField
                label="Bathrooms"
                value={bathrooms}
                onChangeText={setBathrooms}
                keyboardType="numeric"
              />
            </View>
          </View>
        ) : null}

        <SectionLabel text={isLand ? 'Land & dimensions' : 'Building & area'} />
        {isLand ? (
          <>
            <View style={{ flex: 1 }}>
              <TextField
                label="Land area"
                value={landArea}
                onChangeText={setLandArea}
                keyboardType="numeric"
              />
            </View>
            <View style={styles.chips}>
              {AREA_UNITS.map((u) => (
                <ChoiceChip
                  key={u}
                  label={u}
                  selected={landAreaUnit === u}
                  onPress={() => setLandAreaUnit(u)}
                />
              ))}
            </View>
            <TextField
              label="Dimensions (e.g. 80x50)"
              value={dimensions}
              onChangeText={setDimensions}
            />
          </>
        ) : (
          <>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <TextField
                  label={`Built-up area (${areaUnit})`}
                  value={area}
                  onChangeText={setArea}
                  keyboardType="numeric"
                />
              </View>
              <View style={{ flex: 1 }}>
                <TextField
                  label="Super built (sqft)"
                  value={superBuilt}
                  onChangeText={setSuperBuilt}
                  keyboardType="numeric"
                />
              </View>
            </View>
            {!isApartment ? (
              <>
                <View style={{ flex: 1 }}>
                  <TextField
                    label="Land area"
                    value={landArea}
                    onChangeText={setLandArea}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.chips}>
                  {AREA_UNITS.map((u) => (
                    <ChoiceChip
                      key={u}
                      label={u}
                      selected={landAreaUnit === u}
                      onPress={() => setLandAreaUnit(u)}
                    />
                  ))}
                </View>
                <TextField
                  label="Dimensions (e.g. 80x50)"
                  value={dimensions}
                  onChangeText={setDimensions}
                />
              </>
            ) : null}
          </>
        )}

        {!isApartment ? (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <TextField
                label="Road width"
                value={roadWidth}
                onChangeText={setRoadWidth}
                keyboardType="numeric"
                placeholder="e.g. 40"
              />
            </View>
            <View style={{ flex: 1 }}>
              <ChipRow
                label="Unit"
                options={ROAD_WIDTH_UNITS}
                value={roadWidthUnit}
                onSelect={(value) => setRoadWidthUnit(value || 'Feet')}
              />
            </View>
          </View>
        ) : null}

        {showFloorNumber ? (
          <TextField
            label="Floor no."
            value={floorNumber}
            onChangeText={setFloorNumber}
            keyboardType="numbers-and-punctuation"
            placeholder="e.g. 4 (0 = Ground)"
          />
        ) : null}

        {showTotalFloors ? (
          <TextField
            label="Total floors"
            value={totalFloors}
            onChangeText={setTotalFloors}
            keyboardType="numeric"
            placeholder="e.g. 12"
          />
        ) : null}

        {isLand ? (
          <>
            <SectionLabel text="Title & extent" />
            <ChipRow
              label="Ownership"
              options={LAND_OWNERSHIP_TYPES}
              value={ownershipStatus}
              onSelect={setOwnershipStatus}
            />
            {isRawLand ? (
              <>
                <ChipRow
                  label="Land use"
                  options={LAND_USE_ZONES}
                  value={landZone}
                  onSelect={setLandZone}
                />
                <ChipRow
                  label="Legal status"
                  options={LAND_LEGAL_STATUSES}
                  value={legalStatus}
                  onSelect={setLegalStatus}
                />
                <ChipRow
                  label="Conversion"
                  options={LAND_CONVERSION_TYPES}
                  value={conversionType}
                  onSelect={setConversionType}
                />
              </>
            ) : null}
            <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
              Internal — never shown on the public showcase.
            </Text>
          </>
        ) : null}

        <SectionLabel text="Facing" />
        <View style={styles.chips}>
          {FACING_DIRECTIONS.map((d) => (
            <ChoiceChip
              key={d}
              label={d}
              selected={facing === d}
              onPress={() => setFacing(facing === d ? '' : d)}
            />
          ))}
        </View>

        <SectionLabel text="e-Khata" />
        <PrimaryButton
          label={khataCost ? `Read e-Khata · ${khataCost} cr` : 'Read e-Khata'}
          icon="document-text-outline"
          busy={readingKhata}
          onPress={readEKhata}
        />
        <TextField
          label="ePID"
          value={khataEpid}
          onChangeText={setKhataEpid}
          keyboardType="number-pad"
        />
        <View style={styles.chips}>
          {(['A', 'B'] as const).map((form) => (
            <ChoiceChip
              key={form}
              label={`Form-${form}`}
              selected={khataForm === form}
              onPress={() => setKhataForm(khataForm === form ? '' : form)}
            />
          ))}
        </View>
        {!isLand ? (
          <TextField
            label="Year built"
            value={yearBuilt}
            onChangeText={setYearBuilt}
            keyboardType="number-pad"
          />
        ) : null}

        <SectionLabel text="Location" />
        <TextField
          label="Address / area"
          value={location}
          onChangeText={setLocation}
        />
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <TextField
              label="Locality"
              value={sublocality}
              onChangeText={setSublocality}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label="City" value={city} onChangeText={setCity} />
          </View>
        </View>
        <TextField label="State" value={stateVal} onChangeText={setStateVal} />
        <TextField
          label="Google Maps link"
          value={mapLink}
          onChangeText={setMapLink}
          autoCapitalize="none"
        />

        <SelectField
          label="Owner / Agent"
          value={ownerLabel}
          placeholder="Assign the owner or agent contact"
          onPress={() => setSheet('owner')}
        />

        <SelectField
          label="Features"
          value={features.length ? `${features.length} selected` : ''}
          placeholder="Add amenities & features"
          onPress={() => setSheet('features')}
        />
        <SelectField
          label="Nearby highlights"
          value={nearby.length ? `${nearby.length} selected` : ''}
          placeholder="Metro, school, mall…"
          onPress={() => setSheet('nearby')}
        />

        {isCommercial ? (
          <>
            <SectionLabel text="Floor-wise tenancy (Rent roll)" />
            <Text
              style={{ fontSize: 12.5, color: colors.textMuted, marginTop: -6 }}
            >
              For pre-leased buildings — tenant, rent (excluding GST), lease
              period, lock-in and maintenance per floor. Internal to your
              Engine; never shown on the showcase.
            </Text>
            {tenancies.map((t, i) => (
              <View
                key={i}
                style={[
                  styles.tenancyCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.tenancyHeader}>
                  <Text
                    style={{
                      fontSize: 11,
                      fontFamily: f.bold,
                      color: colors.textFaint,
                      letterSpacing: 0.8,
                      textTransform: 'uppercase',
                    }}
                  >
                    Floor / Unit {i + 1}
                  </Text>
                  <Pressable
                    onPress={() =>
                      setTenancies((prev) => prev.filter((_, idx) => idx !== i))
                    }
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove floor ${i + 1}`}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={colors.danger}
                    />
                  </Pressable>
                </View>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Floor / unit"
                      value={t.floor}
                      onChangeText={(v) => updateTenancy(i, 'floor', v)}
                      placeholder="e.g. 2nd + 3rd Floor"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Tenant"
                      value={t.tenant_name}
                      onChangeText={(v) => updateTenancy(i, 'tenant_name', v)}
                      placeholder="e.g. Ramada Hospitality"
                    />
                  </View>
                </View>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Area (Sq.Ft.)"
                      value={t.area_sqft}
                      onChangeText={(v) => updateTenancy(i, 'area_sqft', v)}
                      keyboardType="numeric"
                      placeholder="10000"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Rent (₹, excl. GST)"
                      value={t.monthly_rent}
                      onChangeText={(v) => updateTenancy(i, 'monthly_rent', v)}
                      keyboardType="numeric"
                      placeholder="1350000"
                    />
                    <PriceHint value={t.monthly_rent} />
                  </View>
                </View>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Advance / Deposit (₹)"
                      value={t.advance}
                      onChangeText={(v) => updateTenancy(i, 'advance', v)}
                      keyboardType="numeric"
                      placeholder="8100000"
                    />
                    <PriceHint value={t.advance} />
                  </View>
                </View>
                <View style={styles.row}>
                  <TenancyDateField
                    label="Lease start"
                    value={t.lease_start}
                    onChange={(v) => updateTenancy(i, 'lease_start', v)}
                  />
                  <TenancyDateField
                    label="Lease end"
                    value={t.lease_end}
                    onChange={(v) => updateTenancy(i, 'lease_end', v)}
                  />
                </View>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Lock-in (months)"
                      value={t.lock_in_months}
                      onChangeText={(v) =>
                        updateTenancy(i, 'lock_in_months', v)
                      }
                      keyboardType="numeric"
                      placeholder="36"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField
                      label="Maintenance"
                      value={t.maintenance}
                      onChangeText={(v) => updateTenancy(i, 'maintenance', v)}
                      placeholder="e.g. ₹5/sqft, by tenant"
                    />
                  </View>
                </View>
                <TextField
                  label="Usage / notes"
                  value={t.notes}
                  onChangeText={(v) => updateTenancy(i, 'notes', v)}
                  placeholder="e.g. 3-Star Hotel · 27 rooms"
                />
                <View style={styles.tenancyPlanRow}>
                  {t.floor_plan ? (
                    <Image
                      source={{ uri: storagePublicUrl(t.floor_plan) }}
                      style={[
                        styles.tenancyPlanThumb,
                        { borderColor: colors.border },
                      ]}
                      resizeMode="contain"
                    />
                  ) : (
                    <View
                      style={[
                        styles.tenancyPlanThumb,
                        styles.tenancyPlanEmpty,
                        { borderColor: colors.border },
                      ]}
                    >
                      <Ionicons
                        name="grid-outline"
                        size={16}
                        color={colors.textFaint}
                      />
                    </View>
                  )}
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12.5,
                      fontFamily: f.regular,
                      color: t.floor_plan ? colors.text : colors.textMuted,
                    }}
                  >
                    {t.floor_plan ? 'Floor plan attached' : 'No floor plan'}
                  </Text>
                  <Pressable
                    onPress={() => attachTenancyPlan(i)}
                    disabled={planBusyIdx !== null}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.floor_plan ? 'Replace' : 'Attach'} floor plan for floor ${i + 1}`}
                  >
                    {planBusyIdx === i ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontFamily: f.bold,
                          color: colors.primary,
                        }}
                      >
                        {t.floor_plan ? 'Replace' : 'Attach'}
                      </Text>
                    )}
                  </Pressable>
                  {t.floor_plan ? (
                    <Pressable
                      onPress={() => {
                        haptic.tap();
                        updateTenancy(i, 'floor_plan', '');
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove floor plan for floor ${i + 1}`}
                    >
                      <Ionicons
                        name="close-circle-outline"
                        size={18}
                        color={colors.textMuted}
                      />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ))}
            <Pressable
              onPress={() => {
                haptic.tap();
                setTenancies((prev) => [...prev, { ...emptyTenancy }]);
              }}
              accessibilityRole="button"
              accessibilityLabel="Add floor to rent roll"
              style={[
                styles.addFloorRow,
                { borderColor: colors.border, backgroundColor: colors.surface },
              ]}
            >
              <Ionicons name="add" size={18} color={colors.primary} />
              <Text
                style={{
                  fontSize: 14,
                  fontFamily: f.semibold,
                  color: colors.primary,
                }}
              >
                Add floor
              </Text>
            </Pressable>
            {tenancyTotal > 0 || advanceTotal > 0 ? (
              <View style={{ gap: 4 }}>
                {tenancyTotal > 0 ? (
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.bold,
                      color: colors.text,
                    }}
                  >
                    Total monthly rent:{' '}
                    <Text style={{ color: colors.primary }}>
                      {formatInr(tenancyTotal)}
                    </Text>{' '}
                    <Text
                      style={{ fontFamily: f.medium, color: colors.textMuted }}
                    >
                      (excluding GST)
                    </Text>
                  </Text>
                ) : null}
                {advanceTotal > 0 ? (
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.bold,
                      color: colors.text,
                    }}
                  >
                    Total advance:{' '}
                    <Text style={{ color: colors.primary }}>
                      {formatInr(advanceTotal)}
                    </Text>{' '}
                    {tenancyTotal > 0 ? (
                      <Text
                        style={{
                          fontFamily: f.medium,
                          color: colors.textMuted,
                        }}
                      >
                        ({(advanceTotal / tenancyTotal).toFixed(1)}× rent)
                      </Text>
                    ) : null}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}

        <TagsField
          tags={tags}
          onChange={setTags}
          input={tagInput}
          onInputChange={setTagInput}
        />

        <TextField
          label="Description"
          value={description}
          onChangeText={setDescription}
          multiline
        />

        <View style={styles.publishRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{ fontSize: 15, fontFamily: f.bold, color: colors.text }}
            >
              Confidential listing
            </Text>
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              Anyone with the link sees only the type, locality and a price band
              until you approve them on WhatsApp.
            </Text>
          </View>
          <Switch
            value={confidential}
            onValueChange={setConfidential}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.publishRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{ fontSize: 15, fontFamily: f.bold, color: colors.text }}
            >
              Buyers only
            </Text>
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              Hidden from the portal’s agent view and from agent contacts you
              share the portal with. Buyers see it as usual.
            </Text>
          </View>
          <Switch
            value={buyersOnly}
            onValueChange={setBuyersOnly}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#fff"
          />
        </View>

        <View style={styles.publishRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{ fontSize: 15, fontFamily: f.bold, color: colors.text }}
            >
              Published on showcase
            </Text>
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              Unpublished listings stay internal to ConvoReal.
            </Text>
          </View>
          <Switch
            value={published}
            onValueChange={setPublished}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#fff"
          />
        </View>

        <PrimaryButton
          label={photosBusy ? 'Uploading photos…' : 'Save changes'}
          busy={saving}
          disabled={photosBusy}
          onPress={() => void save(false)}
        />
        <Text
          style={{ fontSize: 12, color: colors.textFaint, textAlign: 'center' }}
        >
          Documents and deal terms are still edited in the web app's full form.
        </Text>
      </ScrollView>

      <EKhataReviewSheet
        visible={khataReview !== null}
        changes={khataReview?.changes ?? []}
        notes={khataReview ? eKhataNotes(khataReview.fields) : []}
        onApply={applyEKhata}
        onClose={() => setKhataReview(null)}
      />

      <OptionSheet
        visible={sheet === 'type'}
        onClose={() => setSheet(null)}
        title="Property type"
        groups={propertyTypeGroupsFor(type)}
        selected={type ? [type] : []}
        onChange={(v) => setType(v[0] ?? '')}
      />
      <OptionSheet
        visible={sheet === 'features'}
        onClose={() => setSheet(null)}
        title="Features & amenities"
        multi
        groups={AMENITIES_BY_CATEGORY.map((c) => ({
          group: c.category,
          options: c.items,
        }))}
        selected={features}
        onChange={setFeatures}
      />
      <OptionSheet
        visible={sheet === 'nearby'}
        onClose={() => setSheet(null)}
        title="Nearby highlights"
        multi
        groups={[{ options: NEARBY_HIGHLIGHTS_OPTIONS }]}
        selected={nearby}
        onChange={setNearby}
      />
      <ContactPickerSheet
        visible={sheet === 'owner'}
        onClose={() => setSheet(null)}
        title="Owner / Agent"
        quickAddClassification="Owner"
        hint="Search your contacts — the assigned person shows on the property and gets owner digests, unless they are marked Do not contact."
        onSelect={(contact) => {
          setOwnerContactId(contact.id);
          setOwnerLabel(contact.name || contactHandle(contact));
          setSheet(null);
        }}
        skipLabel={ownerContactId ? 'Clear assignment' : undefined}
        onSkip={
          ownerContactId
            ? () => {
                setOwnerContactId(null);
                setOwnerLabel('');
                setSheet(null);
              }
            : undefined
        }
      />
      <AppDialog {...dialog.dialogProps} />
    </KeyboardAvoidingView>
  );
}

/** Single-select chip row. Tapping the active chip clears it, so a
 *  value set by mistake can be undone without a "none" option. */
function ChipRow({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: string[];
  value: string;
  onSelect: (value: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <SectionLabel text={label} style={{ color: colors.textMuted }} />
      <View style={styles.chips}>
        {options.map((o) => (
          <ChoiceChip
            key={o}
            label={o}
            selected={value === o}
            onPress={() => onSelect(value === o ? '' : o)}
          />
        ))}
      </View>
    </View>
  );
}

function TenancyDateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <SectionLabel text={label} style={{ color: colors.textMuted }} />
      <View
        style={[
          styles.select,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Pressable
          onPress={() => setOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={{ flex: 1, justifyContent: 'center', alignSelf: 'stretch' }}
        >
          <Text
            style={{
              fontSize: 15,
              fontFamily: f.medium,
              color: value ? colors.text : colors.textFaint,
            }}
          >
            {value || 'Pick a date'}
          </Text>
        </Pressable>
        {value ? (
          <Pressable
            onPress={() => onChange('')}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
          >
            <Ionicons name="close-circle" size={17} color={colors.textFaint} />
          </Pressable>
        ) : (
          <Ionicons
            name="calendar-outline"
            size={16}
            color={colors.textFaint}
          />
        )}
      </View>
      {open ? (
        <InlineDateTimePicker
          value={value ? new Date(`${value}T00:00:00`) : new Date()}
          mode="date"
          onChange={(d) => onChange(toIsoDate(d))}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

function SelectField({
  label,
  value,
  placeholder,
  onPress,
}: {
  label: string;
  value: string;
  placeholder: string;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <SectionLabel text={label} />
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          styles.select,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text
          style={{
            flex: 1,
            fontSize: 15,
            fontFamily: f.medium,
            color: value ? colors.text : colors.textFaint,
          }}
          numberOfLines={1}
        >
          {value || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.textFaint} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xl,
  },
  row: { flexDirection: 'row', gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  select: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  publishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  tenancyCard: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.md,
  },
  tenancyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tenancyPlanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  tenancyPlanThumb: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: '#fff',
  },
  tenancyPlanEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  addFloorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
});
