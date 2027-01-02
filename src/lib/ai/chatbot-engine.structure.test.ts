import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inboundStepSource } from '@/lib/whatsapp/inbound/chain/test-source';

const source = readFileSync(
  join(process.cwd(), 'src/lib/ai/chatbot-engine.ts'),
  'utf8'
);

describe('chatbot-engine contact access', () => {
  it('reaches the contact tables only through owner-contacts', () => {
    expect(source).not.toContain(".from('contacts')");
    expect(source).not.toContain(".from('contact_tags')");
    expect(source).not.toContain(".from('tags')");
    expect(source).not.toContain(".from('contact_notes')");
    expect(source).toMatch(/from '@\/lib\/ai\/owner-contacts';/);
  });
});

describe('chatbot-engine draft session access', () => {
  it('reaches the draft session tables only through draft-sessions', () => {
    expect(source).not.toContain(".from('property_draft_sessions')");
    expect(source).not.toContain(".from('contact_draft_sessions')");
    expect(source).toMatch(/from '@\/lib\/ai\/draft-sessions';/);
  });

  it('keeps no hand-rolled optimistic-lock loop', () => {
    expect(source).not.toContain('maxRetries');
    expect(source).not.toContain("code === 'PGRST116'");
  });
});

describe('[INB-025] starting a contact draft', () => {
  const insert = source.slice(
    source.indexOf('await insertContactDraftSession(')
  );
  const created = insert.indexOf('`📝 *Contact Drafts Created!*`');

  it('checks the insert before announcing the draft', () => {
    expect(
      source.indexOf(
        'const { error: insertErr } = await insertContactDraftSession('
      )
    ).toBeGreaterThan(-1);
    expect(insert.indexOf('if (insertErr) {')).toBeLessThan(created);
  });

  it('absorbs both cards into a session created concurrently, within the account, through the compare-and-swap mutation', () => {
    const handling = insert.slice(0, created);
    expect(handling).toContain("insertErr.code === '23505'");
    expect(handling).toMatch(
      /findContactDraftSession\(\s*supabaseAdmin\(\),\s*contactRecord\.id,\s*accountId\s*\)/
    );
    expect(handling).toContain('await mutateContactDraft(');
    expect(handling).toMatch(/},\s*accountId\s*\)\s*: null;/);
    expect(handling).toContain('absorbContactDrafts(');
    expect(handling).not.toContain('reconcileContactDrafts(');
    expect(handling).not.toContain('previous one discarded');
    expect(handling).not.toContain('overwriteContactDraftSession(');
    expect(handling).toContain("if (mutation?.status !== 'ok') {");
    expect(handling.indexOf("if (mutation?.status !== 'ok') {")).toBeLessThan(
      handling.indexOf('`📝 *Contact Drafts Updated:*`')
    );
    expect(handling).toContain("Couldn't save the contact draft.");
  });

  it("refunds a failed save against the parse charge's own key", () => {
    const flow = source.slice(
      source.lastIndexOf(
        "if (classification === 'contact') {",
        source.indexOf('await insertContactDraftSession(')
      )
    );
    expect(flow).toContain(
      "const parseBurn = await gatedBurnReceipt(accountId, 'contact_parse');"
    );
    expect(flow).toContain('parseBurnKey = parseBurn.burnKey;');
    const handling = insert.slice(0, created);
    expect(handling).toMatch(
      /if \(parseBurnKey\) \{\s*await refundBurn\(accountId, 'contact_parse', parseBurnKey,/
    );
    expect(handling).not.toContain('refundCredits(');
  });

  it('announces the persisted row and re-sends while another handler has moved it on', () => {
    const announcer = source.slice(
      source.indexOf('async function announceLatestContactDraft('),
      source.indexOf('export async function processOwnerChatbotMessage(')
    );
    expect(announcer).toContain('for (;;) {');
    expect(announcer).not.toMatch(/attempt < \d/);
    expect(announcer.indexOf('await sendContactDraftPreview(')).toBeLessThan(
      announcer.indexOf('await readCurrentContactDraft(')
    );
    expect(announcer).toContain('if (latest === undefined) {');
    const unverified = announcer.slice(
      announcer.indexOf('if (latest === undefined) {'),
      announcer.indexOf('if (!latest || latest.updated_at === row.updated_at)')
    );
    expect(unverified).toContain(
      "I couldn't check that this draft is the latest."
    );
    expect(unverified).toContain('await sendTextMessage(');
    expect(unverified).not.toContain('sendInteractiveButtons(');

    const reader = source.slice(
      source.indexOf('async function readCurrentContactDraft('),
      source.indexOf('async function announceLatestContactDraft(')
    );
    expect(reader).toContain('if (!error) return data;');
    expect(reader).toContain('return undefined;');
    expect(announcer).toContain(
      'if (!latest || latest.updated_at === row.updated_at) return;'
    );

    const handling = insert.slice(0, created);
    expect(handling).toMatch(
      /announceLatestContactDraft\([\s\S]*?`📝 \*Contact Drafts Updated:\*`,\s*mutation\.row,/
    );
    expect(handling).not.toContain('mutation.next');

    const createdPath = insert.slice(
      insert.indexOf('const createdSession = await readCurrentContactDraft(')
    );
    expect(createdPath).toMatch(
      /^const createdSession = await readCurrentContactDraft\(\s*contactRecord\.id,\s*accountId\s*\);\s*if \(createdSession\) \{\s*await announceLatestContactDraft\(/
    );
    const afterRead = createdPath.slice(
      0,
      createdPath.indexOf('} catch (err) {')
    );
    expect(afterRead).toContain('} else if (createdSession === undefined) {');
    expect(afterRead).toContain("couldn't load it to show you.");
    expect(afterRead).not.toContain('parsedContainer');
    expect(afterRead.match(/sendContactDraftPreview\(/g)).toBeNull();
  });

  it('keys every chatbot burn so its refund can only reverse that burn', () => {
    const receipt = source.slice(
      source.indexOf('async function gatedBurnReceipt('),
      source.indexOf('async function readForwardedEKhata(')
    );
    expect(receipt).toContain('const burnKey = newBurnKey(feature);');
    expect(receipt).toContain('{ hardBlock: true, retryKey: burnKey }');
    const catchBlock = receipt.slice(receipt.indexOf('} catch (err) {'));
    expect(catchBlock).toContain('return { allowed: true, burnKey };');
  });
});

describe('[INB-025] a card sent into an open contact draft', () => {
  const start = source.indexOf('const absorbIncoming =');
  const cards = source.slice(
    start,
    source.indexOf('// Handle conversational updates to contact drafts')
  );

  it('appends a different person for a burst under the lease or a reply to the draft', () => {
    expect(start).toBeGreaterThan(-1);
    expect(cards).toMatch(
      /isContactCardBurst\(\s*contactSession,\s*\{ waited, sentAt: whatsappSentAt\(message\.timestamp\) \},\s*Date\.now\(\)\s*\)/
    );
    expect(cards).toMatch(
      /isReplyToContactDraft\(\s*supabaseAdmin\(\),\s*conversation\.id,\s*message\.context\?\.id,\s*contactSession\s*\)/
    );
    expect(cards.match(/absorbIncoming\n/g)).toHaveLength(2);
  });

  it('writes both the screenshot and the card through the account-scoped compare-and-swap', () => {
    expect(cards.match(/await foldIntoContactDraft\(/g)).toHaveLength(2);
    expect(cards).not.toContain('overwriteContactDraftSession(');
    expect(cards).not.toContain('reconcileContactDrafts(');

    const fold = source.slice(
      source.indexOf('async function foldIntoContactDraft('),
      source.indexOf('async function sendContactDraftSaveFailed(')
    );
    expect(fold).toContain('await mutateContactDraft(');
    expect(fold).toMatch(
      /foldContactDrafts\(\s*latestSession\.draft_data,\s*incoming,\s*absorb\s*\)/
    );
    expect(fold).toMatch(/},\s*accountId\s*\);/);
    expect(fold).toContain("if (mutation.status !== 'ok') {");
    expect(fold).toContain('version: mutation.row.updated_at,');
  });

  it('sends no card when the write did not land', () => {
    const writes = cards.split('await foldIntoContactDraft(').slice(1);
    for (const write of writes) {
      const afterWrite = write.slice(write.indexOf(');') + 2);
      expect(afterWrite).toMatch(
        /^\s*if \(!folded\) \{\s*return await sendContactDraftSaveFailed\(/
      );
      expect(
        afterWrite.indexOf('return await sendContactDraftSaveFailed(')
      ).toBeLessThan(afterWrite.indexOf('await sendContactDraftPreview('));
    }
  });

  it('is told by the inbound chain whether the message waited for the lease', () => {
    const step = inboundStepSource('owner-chatbot');
    expect(step).toMatch(/waited,\s*} = ctx;/);
    expect(step).toMatch(/phoneNumberId,\s*\{ waited \}\s*\);/);
    expect(source).toContain('{ waited = false }: { waited?: boolean } = {}');
  });
});

describe('[INB-024] an external listing session on the owner number', () => {
  it('is handed to the external flow before the owner flow reads it as its own draft', () => {
    const ownerFlow = source.slice(
      source.indexOf('export async function processOwnerChatbotMessage('),
      source.indexOf('export async function processExternalListingMessage(')
    );
    const handoff = ownerFlow.indexOf(
      "if (propSessionData?.session_mode === 'external') {\n    return processExternalListingMessage("
    );
    expect(handoff).toBeGreaterThan(-1);
    expect(handoff).toBeLessThan(ownerFlow.indexOf('const cleanedText ='));
    const beforeHandoff = ownerFlow.slice(
      ownerFlow.indexOf('let propSession = propSessionData;'),
      handoff
    );
    expect(beforeHandoff).not.toMatch(/propSession[.?)]/);
  });

  it('hands a voice correction over as its transcript', () => {
    const ownerFlow = source.slice(
      source.indexOf('export async function processOwnerChatbotMessage('),
      source.indexOf('export async function processExternalListingMessage(')
    );
    const handoff = ownerFlow.indexOf(
      "if (propSessionData?.session_mode === 'external') {"
    );
    expect(
      ownerFlow.indexOf('spokenText = await transcribeVoiceNote(')
    ).toBeLessThan(handoff);
    expect(ownerFlow.slice(handoff)).toMatch(
      /^if \(propSessionData\?\.session_mode === 'external'\) \{\s*return processExternalListingMessage\(\s*message,\s*spokenText \|\| contentText,/
    );
  });
});

describe('the external text correction', () => {
  it('charges once, on the first attempt that reaches the AI re-read, never per retry', () => {
    const externalFlow = source.slice(
      source.indexOf('export async function processExternalListingMessage(')
    );
    const correction = externalFlow.slice(
      externalFlow.lastIndexOf('if (cleanedText) {')
    );
    const loop = correction.indexOf('await mutatePropertyDraft(');
    expect(correction.slice(0, loop)).not.toContain('softBurn(');
    expect(correction.slice(0, loop)).toContain('let charged = false;');
    const guardedBurn = correction.indexOf(
      "if (!charged) {\n          charged = true;\n          await softBurn(accountId, 'chatbot_classify');\n        }"
    );
    expect(guardedBurn).toBeGreaterThan(loop);
    expect(guardedBurn).toBeLessThan(
      correction.indexOf('await updateListingDraft(')
    );
    expect(correction.match(/softBurn\(/g)).toHaveLength(1);
  });
});

describe('[INB-026] confirming a contact draft', () => {
  it('builds the Confirm button from the version the card shows', () => {
    expect(source).not.toContain("id: 'confirm_contact'");
    expect(source).toMatch(
      /id: contactConfirmButtonId\(\s*contactCardVersion\(version, resolvedContainer\)\s*\)/
    );
  });

  it('passes a version to every contact preview', () => {
    const calls = source.split('await sendContactDraftPreview(').slice(1);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      const args = call.slice(0, call.indexOf(');'));
      expect(args).toMatch(
        /accountId,\s*(version|row\.updated_at|contactSession\.updated_at)\s*$/
      );
    }
  });

  it('sends no card when the draft write fails, so no card can confirm an unsaved draft', () => {
    const writes = source
      .split('const version = await overwriteContactDraftSession(')
      .slice(1);
    expect(writes).toHaveLength(2);
    for (const write of writes) {
      const afterWrite = write.slice(write.indexOf(');') + 2);
      expect(afterWrite).toMatch(
        /^\s*if \(!version\) \{\s*return await sendContactDraftSaveFailed\(/
      );
      expect(
        afterWrite.indexOf('return await sendContactDraftSaveFailed(')
      ).toBeLessThan(afterWrite.indexOf('await sendContactDraftPreview('));
    }
    const preview = source.slice(
      source.indexOf('async function sendContactDraftPreview('),
      source.indexOf(
        '): Promise<void> {',
        source.indexOf('async function sendContactDraftPreview(')
      )
    );
    expect(preview).toMatch(/version: string\s*$/);
  });

  it('refuses a stale card before saving and shows the current draft instead', () => {
    const handler = source.slice(
      source.indexOf(
        'const confirmRequest = readContactConfirm(buttonId, lowerText);'
      )
    );
    const resolved = handler.indexOf(
      'await resolveExactContactLinks(container, accountId)'
    );
    const staleCheck = handler.search(
      /confirmRequest\.version !==\s*contactCardVersion\(contactSession\.updated_at, confirmedContainer\)/
    );
    const save = handler.indexOf('if (confirmRequest) {');
    expect(resolved).toBeGreaterThan(-1);
    expect(resolved).toBeLessThan(staleCheck);
    expect(staleCheck).toBeGreaterThan(-1);
    expect(
      handler.slice(
        save,
        handler.indexOf('const { isValid, missingFields }', save)
      )
    ).not.toContain('resolveExactContactLinks(');
    expect(staleCheck).toBeLessThan(save);
    expect(handler.slice(staleCheck, save)).toContain(
      'This draft changed after that card'
    );
    expect(handler.slice(staleCheck, save)).toContain('return true;');
  });
});

describe('[INB-028] chatbot refunds', () => {
  it('reverse the keyed burn and never fall back to refundCredits', () => {
    expect(source).not.toContain('refundCredits(');
    expect(source).toContain(
      "import { newBurnKey, refundBurn } from '@/lib/credits/refund-burn';"
    );
  });

  it('refund an unreadable e-Khata against its own read charge', () => {
    const ekhata = source.slice(
      source.indexOf('async function readForwardedEKhata('),
      source.indexOf('const CREDITS_LOCKED_REPLY')
    );
    expect(ekhata).toContain(
      "const readBurn = await gatedBurnReceipt(accountId, 'listing_parse');"
    );
    expect(ekhata).toMatch(
      /if \(readBurn\.burnKey\) \{\s*await refundBurn\(accountId, 'listing_parse', readBurn\.burnKey,/
    );
    expect(ekhata).not.toContain('.catch(() => undefined)');
  });
});

describe('[INB-057] the draft card waits for the conversation to go quiet', () => {
  const debounced = source.slice(
    source.indexOf('async function sendPropertyDraftPreviewDebounced('),
    source.indexOf('async function computeContactDuplicateWarnings(')
  );

  it('sends through the settle wait, keyed on the conversation lease', () => {
    const wait = debounced.indexOf('await waitForDraftToSettle({');
    const send = debounced.indexOf('await deliverPropertyDraftPreview(');
    expect(wait).toBeGreaterThan(-1);
    expect(wait).toBeLessThan(send);
    expect(debounced).toContain(
      'isConversationLeaseLive(leaseAccountId, conversationId)'
    );
    expect(debounced).toContain('if (!currentSession) return;');
    expect(debounced).not.toContain('setTimeout(');
  });

  it('acknowledges no photo, video or document on its own, so an album pings once', () => {
    expect(source).not.toContain('sendReactionMessage');
    expect(source).not.toContain('reactToInboundMessage');
  });
});

describe('[INB-058] a draft card survives a worker restart', () => {
  const debounced = source.slice(
    source.indexOf('async function sendPropertyDraftPreviewDebounced('),
    source.indexOf('async function computeContactDuplicateWarnings(')
  );

  it('records the card as due before waiting and keeps it alive while it waits', () => {
    const record = debounced.indexOf('await recordDraftPreviewDue(');
    const wait = debounced.indexOf('await waitForDraftToSettle({');
    const beat = debounced.indexOf('await heartbeatDraftPreviewDue(');
    expect(record).toBeGreaterThan(-1);
    expect(record).toBeLessThan(wait);
    expect(beat).toBeGreaterThan(wait);
  });

  it('clears the due card only once it has tried to send it', () => {
    expect(debounced).toContain('if (sendAttempted) {');
    expect(debounced).toContain('const clearAccountId = accountId;');
    expect(debounced).toContain('attempt <= DRAFT_PREVIEW_DUE_CLEAR_ATTEMPTS');
    const attempted = debounced.indexOf('sendAttempted = true;');
    const recorded = debounced.indexOf('await recordSellerQuestion(');
    expect(recorded).toBeGreaterThan(-1);
    expect(recorded).toBeLessThan(attempted);
    const send = debounced.indexOf('await deliverPropertyDraftPreview(');
    expect(attempted).toBeGreaterThan(-1);
    expect(attempted).toBeLessThan(send);
  });
});

describe('[INB-059] album photos upload in parallel', () => {
  const marker = '// Handle image upload inside active session';
  const ownerBranch = source.slice(
    source.indexOf(marker),
    source.indexOf('// Handle walkthrough video inside active session')
  );
  const externalBranch = source.slice(
    source.lastIndexOf(marker),
    source.indexOf(
      '// Handle conversational update/correction text.',
      source.lastIndexOf(marker)
    )
  );

  it.each([
    ['owner', ownerBranch],
    ['external', externalBranch],
  ])(
    'hands a photo sent into an open %s draft to the upload queue',
    (_name, branch) => {
      const touch = branch.indexOf('await touchDraftSession(propSession.id);');
      const mark = branch.indexOf(
        'const photoMarker = markDraftPhotoInFlight('
      );
      const queue = branch.indexOf('queueDraftPhoto(photoSessionId, {');
      expect(touch).toBeGreaterThan(-1);
      expect(touch).toBeLessThan(mark);
      expect(mark).toBeLessThan(queue);
      expect(branch).toContain('clearDraftPhotoInFlight(await photoMarker,');
      expect(branch.indexOf('await photoMarker;\n')).toBeGreaterThan(queue);
      const earlier = branch.indexOf('await waitForEarlierDraftPhotos(');
      expect(earlier).toBeGreaterThan(queue);
      expect(earlier).toBeLessThan(
        branch.indexOf('await mutatePropertyDraft(')
      );
      expect(queue).toBeLessThan(branch.indexOf('await downloadMedia('));
      expect(queue).toBeLessThan(branch.indexOf('return storeDraftPhoto('));
      expect(branch).not.toContain('await storeDraftPhoto(');
      expect(branch).not.toContain('uploadPropertyImage(');
      expect(branch).toContain('await mutatePropertyDraft(');
      const gone = branch.indexOf("mutation.status === 'gone'");
      expect(
        branch.indexOf('await reportDraftPhotoNotAttached(', gone)
      ).toBeGreaterThan(gone);
    }
  );

  it('makes every other message wait for photos still uploading, and the card too', () => {
    const helper = source.slice(
      source.indexOf('async function findSettledPropertyDraftSession('),
      source.indexOf('const DRAFT_PREVIEW_DUE_CLEAR_ATTEMPTS')
    );
    expect(helper).toContain("messageType === 'image'");
    expect(helper).toContain(
      'await draftPhotosSettled(sessionId, DRAFT_PHOTO_MARKER_MAX_WAIT_MS);'
    );
    expect(helper).toContain('await waitForDraftPhotoMarkers({');
    expect(helper).toContain('countDraftPhotosUploading(');
    expect(helper).toContain("let elsewhere: DraftPhotoMarkerWait = 'waited';");
    expect(helper).toContain("if (elsewhere === 'timedOut') return giveUp();");
    expect(helper).toContain('deadline,');
    expect(helper).toContain('draftPhotoWaitGaveUp.set(');
    expect(helper).toContain(
      'if (pendingDraftPhotos(sessionId) > 0) return giveUp();'
    );
    expect(helper).toContain('if (gaveUpUntil > Date.now()) return found;');
    expect(
      source.match(/await findSettledPropertyDraftSession\(/g)
    ).toHaveLength(2);
    expect(source).toContain('pendingDraftPhotos(sessionId) > 0 ||');
    expect(source).toContain(
      '(await draftPhotosInFlightElsewhere(sessionId, accountId)) ||'
    );
  });

  it('leaves the order of photos in this process to its own queue and waits only for other instances', () => {
    const wait = source.slice(
      source.indexOf('async function waitForEarlierDraftPhotos('),
      source.indexOf('async function draftPhotosInFlightElsewhere(')
    );
    expect(wait).toContain('await listEarlierDraftPhotosUploading(');
    expect(wait).toContain('!ownDraftPhotoMarkers.has(id)');
    expect(source).toContain('ownDraftPhotoMarkers.add(marker.id);');
    const clear = source.slice(
      source.indexOf('async function clearDraftPhotoInFlight('),
      source.indexOf('async function waitForEarlierDraftPhotos(')
    );
    expect(clear.indexOf('await clearDraftPhotoUploading(')).toBeLessThan(
      clear.indexOf('ownDraftPhotoMarkers.delete(marker.id);')
    );
    expect(clear).toContain('DRAFT_PHOTO_MARKER_CLEAR_ATTEMPTS');
  });

  it('keeps a stopping worker alive for photos its webhooks queued, and the fallback route waits for its own only', () => {
    const worker = readFileSync(
      join(process.cwd(), 'src/scripts/queue-worker.ts'),
      'utf8'
    );
    const route = readFileSync(
      join(process.cwd(), 'src/app/api/whatsapp/webhook/route.ts'),
      'utf8'
    );
    expect(worker).toContain('await collectDraftPhotos(');
    expect(worker).toContain(
      'void photos.finally(() => shutdownGate.finishWork());'
    );
    expect(route).toContain('await collectDraftPhotos(');
    expect(route).toMatch(/finally \{\s+await photos;/);
  });
});

describe('[INB-066] photos of papers and posters are read on WhatsApp', () => {
  it('sorts a photo first and files a private one as a document, never as a listing photo', () => {
    const store = source.slice(
      source.indexOf('async function storeDraftPhoto('),
      source.indexOf('function draftPhotoOf(')
    );
    const sort = store.indexOf('await classifyDraftPhoto(');
    const guard = store.indexOf('if (isPrivatePhotoKind(kind)) {');
    const file = store.indexOf('storeBrochureDocument(');
    const gallery = store.indexOf('uploadPropertyImage(');
    expect(sort).toBeGreaterThan(-1);
    expect(sort).toBeLessThan(guard);
    expect(guard).toBeLessThan(file);
    expect(file).toBeLessThan(gallery);
    expect(gallery).toBeLessThan(store.indexOf('await readDraftPhotoDetails('));
  });

  it('keeps the photo when the read fails or credits are out, and refunds an empty read', () => {
    const read = source.slice(
      source.indexOf('async function readDraftPhotoDetails('),
      source.indexOf('function legalPhotoFilename(')
    );
    expect(read).toContain('if (!readBurn.allowed) return null;');
    expect(read).toContain("refundBurn(accountId, 'listing_parse'");
    expect(read).toContain('} catch (err) {');
  });

  it('merges the read into owner and external drafts, and into a photo that opens one', () => {
    expect(
      source.match(/addPhotoToDraft\(currentDraft, photo\)/g)
    ).toHaveLength(2);
    const fresh = source.slice(
      source.indexOf('if (freshPhoto && isPrivatePhotoKind(photoKind)) {'),
      source.indexOf('} else if (freshPhoto) {')
    );
    expect(fresh).toContain('readLegalDocumentPhoto(');
    expect(fresh).toContain('parsedDraft.images = [];');
    expect(fresh).not.toContain('uploadPropertyImage(');
    expect(source).toMatch(/const isDuplicate =\s+!freshPhoto &&/);
  });

  it('answers a photo it cannot place, and a file an outside lister sends', () => {
    expect(source).toContain(
      "if (classification === 'none' && isImageMsg && !cleanedText) {"
    );
    expect(source.match(/await askWhatPhotoIs\(/g)).toHaveLength(1);
    const ask = source.slice(
      source.indexOf('async function askWhatPhotoIs('),
      source.indexOf('const CREDITS_LOCKED_REPLY =')
    );
    expect(ask).toContain("openFor('flow_runs', 'active')");
    expect(ask).toContain("openFor('update_sessions', 'collecting')");
    expect(source).toContain('text: UNSUPPORTED_LISTING_FILE_REPLY,');
  });
});

describe('[INB-060] a long photo batch reports its progress', () => {
  const marker = '// Handle image upload inside active session';
  it.each([
    ['owner', source.indexOf(marker)],
    ['external', source.lastIndexOf(marker)],
  ])(
    'sends the %s progress note after a photo is attached and before the card is scheduled',
    (_name, start) => {
      const attach = source.indexOf('await mutatePropertyDraft(', start);
      const note = source.indexOf('await reportDraftPhotoProgress(', start);
      const card = source.indexOf('sendPropertyDraftPreviewDebounced(', start);
      expect(attach).toBeGreaterThan(start);
      expect(note).toBeGreaterThan(attach);
      expect(note).toBeLessThan(card);
    }
  );

  it('never lets a failed progress note count as a failed photo', () => {
    const helper = source.slice(
      source.indexOf('async function reportDraftPhotoProgress('),
      source.indexOf('async function waitForEarlierDraftPhotos(')
    );
    expect(helper).toContain('draftPhotoProgress(sessionId)');
    expect(helper).toContain('} catch (err) {');
    expect(helper).not.toContain('throw');
  });
});

describe('[MED-003] walkthrough videos sent on WhatsApp', () => {
  const activeSession = source.slice(
    source.indexOf('if (isVideoMsg) {'),
    source.indexOf('// Handle document upload inside active session')
  );
  const freshIntake = source.slice(
    source.indexOf('} else if (isVideoMsg) {'),
    source.indexOf("mediaMimeType === 'application/pdf' &&")
  );

  it('size the video against the account plan before uploading it into an open draft', () => {
    const limit = activeSession.indexOf(
      'videoMaxBytes = await walkthroughMaxBytes(accountId);'
    );
    const download = activeSession.indexOf('await loadInboundMedia();');
    const upload = activeSession.indexOf('await uploadPropertyVideo(');
    expect(limit).toBeGreaterThan(-1);
    expect(limit).toBeLessThan(download);
    expect(download).toBeLessThan(upload);
    expect(activeSession).toContain(
      'walkthroughTooLargeReply(videoBytes, videoMaxBytes)'
    );
    expect(activeSession).toContain('walkthroughUploadFailedReply(');
    expect(source).not.toContain('under 16MB');
  });

  it('keep a fresh listing when its video is too large, and say so in the draft card', () => {
    expect(freshIntake).toContain(
      'videoMaxBytes = await walkthroughMaxBytes(accountId);'
    );
    expect(freshIntake).toContain('mediaBuffer.length <= videoMaxBytes');
    expect(freshIntake).toContain('droppedVideoBytes = mediaBuffer.length;');
    expect(freshIntake).toContain('isStorageTooLargeError(err)');
    expect(source).toMatch(
      /async function walkthroughMaxBytes[\s\S]*?catch \(err\)[\s\S]*?return PROPERTY_VIDEO_PREMIUM_MAX_BYTES;/
    );
    expect(source).toMatch(
      /walkthroughDroppedNote\(\s*droppedVideoBytes,\s*videoMaxBytes,\s*droppedVideoReason\s*\)/
    );
  });
});

describe('[INB-061] a late decision on a draft card is never met with silence', () => {
  const expiry = source.indexOf('// 1.5. Session Expiry Timeout');
  const activeFlow = source.indexOf("buttonId === 'cancel_property'");

  it('sets an idle owner draft aside without deleting it', () => {
    const block = source.slice(expiry, activeFlow);
    const setAside = block.indexOf("disposition === 'set_aside'");
    expect(setAside).toBeGreaterThan(-1);
    expect(block.slice(setAside, block.indexOf('}', setAside))).not.toContain(
      'deletePropertyDraftSession'
    );
  });

  it('answers a Confirm or Cancel tap that finds no draft before the active flow', () => {
    const notice = source.indexOf(
      'if (!propSession && !propSessionErr && tappedDraftDecision && !waited)'
    );
    expect(notice).toBeGreaterThan(expiry);
    expect(notice).toBeLessThan(activeFlow);
    expect(source.slice(notice, activeFlow)).toContain(
      'That listing draft is no longer open'
    );
  });

  it('clears the idle draft before a new listing opens its session', () => {
    const discard = source.indexOf('await discardIdlePropertyDraft(');
    const insert = source.indexOf('await insertPropertyDraftSession(');
    expect(discard).toBeGreaterThan(-1);
    expect(discard).toBeLessThan(insert);
    expect(source.slice(discard, insert)).not.toContain('return');
  });

  it('lets the external flow take a late card decision too', () => {
    const external = source.indexOf(
      'Expiring inactive external listing session'
    );
    expect(
      source.slice(
        source.lastIndexOf('propertyDraftDisposition(', external),
        external
      )
    ).toContain('isPropertyDraftDecision(');
  });
});
