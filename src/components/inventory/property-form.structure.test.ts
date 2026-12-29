import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { propertyFormSections } from '@/lib/inventory/property-form-sections';

function inventorySource(file: string): string {
  return readFileSync(
    join(process.cwd(), 'src/components/inventory', file),
    'utf8'
  );
}

describe('property-form.tsx stays split into its tab components', () => {
  const form = inventorySource('property-form.tsx');

  it('stays under 3,200 lines', () => {
    expect(form.split('\n').length).toBeLessThan(3200);
  });

  it('no longer owns the broadcast wizard, document sharing or request panels', () => {
    for (const token of [
      'broadcastStep',
      'handleShareDoc',
      'fetchDocRequests',
      'fetchLocRequests',
      'handleSendBroadcast',
      'enginePreviewQuery',
      'followUpContactId',
    ]) {
      expect(form, `property-form.tsx still contains ${token}`).not.toContain(
        token
      );
    }
  });

  it('renders the extracted components in their place', () => {
    for (const [component, file] of [
      ['PropertyMatchesTab', 'property-matches-tab.tsx'],
      ['PropertyEnquiriesTab', 'property-enquiries-tab.tsx'],
      ['PropertySharedTab', 'property-shared-tab.tsx'],
      ['ShareDocumentsDialog', 'share-documents-dialog.tsx'],
      ['PropertyRequestsPanels', 'property-requests-panels.tsx'],
    ]) {
      expect(form).toContain(`<${component}`);
      expect(inventorySource(file)).toContain(`export function ${component}(`);
    }
  });

  it('keeps the matched and enquired counts beside the tab labels', () => {
    expect(form).toContain('Matching Contacts ({displayedMatches.length})');
    expect(form).toContain('Enquired Contacts ({enquiredContacts.length})');
    expect(form).toContain('Shared With ({sharedContacts.length})');
  });

  it('renders the edit form through its section components', () => {
    for (const [component, file] of [
      ['BasicsSection', 'basics-section.tsx'],
      ['LocationSection', 'location-section.tsx'],
      ['TenancySection', 'tenancy-section.tsx'],
      ['SpecsSection', 'specs-section.tsx'],
      ['MediaSection', 'media-section.tsx'],
      ['DescriptionSection', 'description-section.tsx'],
      ['OwnerSection', 'owner-section.tsx'],
    ]) {
      expect(form).toContain(`<${component}`);
      expect(inventorySource(`property-form/${file}`)).toContain(
        `export function ${component}(`
      );
    }
  });

  it('no longer owns the section fields and their handlers', () => {
    for (const token of [
      'Seller&apos;s final price',
      'Guard exact location',
      'Add Tenancy',
      'Show Advanced Options',
      'onUploadImages',
      'handleToggleImageLock',
      'handleGenerateAIDescription',
      'handleOwnerSelect',
      'Contacts with Shown Interest',
    ]) {
      expect(form, `property-form.tsx still contains ${token}`).not.toContain(
        token
      );
    }
  });

  it('keeps every section anchor the section nav scrolls to', () => {
    const sources = [
      form,
      ...[
        'basics-section.tsx',
        'location-section.tsx',
        'specs-section.tsx',
        'media-section.tsx',
        'description-section.tsx',
        'owner-section.tsx',
      ].map((file) => inventorySource(`property-form/${file}`)),
    ].join('\n');
    const sections = propertyFormSections({
      title: '',
      price: '',
      rentPerMonth: '',
      city: '',
      state: '',
      images: [],
      description: '',
      ownerContactId: null,
    });
    for (const { id } of sections) {
      expect(sources).toContain(`id="${id}"`);
    }
    expect(form).toContain(
      '<PropertyFormSectionNav sections={formSections} />'
    );
    expect(form).toContain('id="pf-publish"');
  });

  it('keeps the AI description in-flight flag above the unmounting form, so a reopen cannot submit twice', () => {
    const form = inventorySource('property-form.tsx');
    const section = inventorySource('property-form/description-section.tsx');
    expect(form).toContain(
      'const [generatingDescription, setGeneratingDescription] = useState(false);'
    );
    expect(form).toContain('generatingDescription={generatingDescription}');
    expect(section).not.toContain('useState(');
  });

  it('keeps the media operation in-flight flags above the unmounting form, so a reopen cannot start them twice', () => {
    const form = inventorySource('property-form.tsx');
    const media = inventorySource('property-form/media-section.tsx');
    for (const flag of [
      'lockingImagePath',
      'removingVideo',
      'uploadingDocument',
      'uploadingImage',
    ]) {
      expect(form).toContain(`${flag}={${flag}}`);
    }
    expect(form).toContain(
      'const [uploadingImage, setUploadingImage] = useState(false);'
    );
    expect(media).not.toContain('useState(');
  });
});

describe('property form save and close guards', () => {
  const form = inventorySource('property-form.tsx');

  it('[UIX-031] holds the save while a photo, document or plan upload is in flight', () => {
    expect(form).toMatch(
      /const uploadsInFlight =\s+uploadingImage \|\| uploadingDocument \|\| planUploads > 0;/
    );
    expect(form).toContain('disabled={saving || uploadsInFlight}');
    expect(form).toContain('Wait for the uploads to finish before saving.');
  });

  it('[UIX-032] asks before a dirty listing form closes', () => {
    expect(form).toContain(
      '<Dialog open={open} onOpenChange={handleOpenChange}>'
    );
    expect(form).toContain(
      'propertyFormIsDirty(baselineValues.current, values, isEdit)'
    );
    expect(form).toContain('Discard your unsaved changes to this listing?');
  });

  it('[UIX-040] moves focus to the first invalid field on a failed save', () => {
    expect(form).toContain(
      'focusFirstField(propertyFormErrorFieldIds(validationError, values));'
    );
  });
});
