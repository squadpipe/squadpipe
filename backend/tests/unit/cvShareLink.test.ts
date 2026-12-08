import assert from 'node:assert/strict';
import {
  createCvShareToken,
  createOrReuseShortShareCode,
  generateShortCvCode,
  isShortShareCode,
  normalizeSharedCvDocType,
  redactPiiFromText,
  resolveShareCodeOrToken,
  verifyCvShareToken,
  type ShortShareLinkRecord,
  type ShortShareLinkStore,
} from '../../src/services/cvShareLink.service';

export const runCvShareLinkTests = async () => {
  console.log('--- Running Signed Pitch CV Share Link Tests ---');

  assert.equal(normalizeSharedCvDocType('profile'), 'profile');
  assert.equal(normalizeSharedCvDocType('masked_profile'), 'masked_profile');
  assert.equal(normalizeSharedCvDocType('masked_pdf'), 'masked_profile');
  assert.equal(normalizeSharedCvDocType('original'), 'original');
  assert.equal(normalizeSharedCvDocType('actual'), 'original');
  assert.throws(
    () => normalizeSharedCvDocType('invalid_type'),
    (err: any) => err?.statusCode === 400
  );

  const baseNow = 1_800_000_000_000;

  // 1. Profile PDF token preserves includeRate when true
  const profileToken = createCvShareToken({
    submissionId: 'sub_123',
    tenantId: 'tenant_abc',
    docType: 'profile',
    includeRate: true,
    nowMs: baseNow,
    expiresInMs: 60_000,
  });
  const verifiedProfile = verifyCvShareToken(profileToken, baseNow + 10_000);
  assert.ok(verifiedProfile);
  assert.equal(verifiedProfile.submissionId, 'sub_123');
  assert.equal(verifiedProfile.tenantId, 'tenant_abc');
  assert.equal(verifiedProfile.docType, 'profile');
  assert.equal(verifiedProfile.includeRate, true);

  // 2. Masked Profile PDF token ALWAYS forces includeRate = false
  const maskedToken = createCvShareToken({
    submissionId: 'sub_123',
    tenantId: 'tenant_abc',
    docType: 'masked_profile',
    includeRate: true,
    nowMs: baseNow,
    expiresInMs: 60_000,
  });
  const verifiedMasked = verifyCvShareToken(maskedToken, baseNow + 10_000);
  assert.ok(verifiedMasked);
  assert.equal(verifiedMasked.docType, 'masked_profile');
  assert.equal(verifiedMasked.includeRate, false);

  // 3. Expired tokens fail verification
  assert.equal(verifyCvShareToken(profileToken, baseNow + 60_001), null);

  // 4. Tampered payload/signature fails verification
  const [rawBody, rawSig] = profileToken.split('.');
  const decoded = JSON.parse(Buffer.from(rawBody, 'base64url').toString('utf8'));
  decoded.d = 'original';
  const tamperedToken = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${rawSig}`;
  assert.equal(verifyCvShareToken(tamperedToken, baseNow + 10_000), null);

  // 5. Masked PII scrubbing strips personal email and phone numbers
  const scrubbed = redactPiiFromText('Contact: jane.doe@gmail.com | +1 (555) 234-5678 | London, UK');
  assert.ok(!scrubbed.includes('jane.doe@gmail.com'));
  assert.ok(!scrubbed.includes('234-5678'));
  assert.ok(scrubbed.includes('London, UK'));

  // 6. Shortlink code generation produces 10-character unambiguous alphanumeric codes
  const seenCodes = new Set<string>();
  for (let i = 0; i < 50; i += 1) {
    const code = generateShortCvCode();
    assert.equal(code.length, 10);
    assert.equal(isShortShareCode(code), true);
    assert.match(code, /^[A-Za-z0-9]{10}$/);
    assert.ok(!/[0OIl1]/.test(code), `Unexpected ambiguous character in short code: ${code}`);
    seenCodes.add(code);
  }
  assert.equal(seenCodes.size, 50);

  // 7. Shortlink creation reuses active tuple links, separates variants, and retries collisions
  const records = new Map<string, ShortShareLinkRecord>();
  let collideFirstInsert = true;
  const mockStore: ShortShareLinkStore = {
    async findActiveByTuple({ submissionId, tenantId, docType, includeRate, minExpiresAt }) {
      const minMs = minExpiresAt.getTime();
      for (const rec of records.values()) {
        if (
          rec.submissionId === submissionId &&
          rec.tenantId === tenantId &&
          rec.docType === docType &&
          rec.includeRate === includeRate &&
          new Date(rec.expiresAt).getTime() > minMs
        ) {
          return { code: rec.code, expiresAt: rec.expiresAt };
        }
      }
      return null;
    },
    async insertShortLink(record) {
      if (collideFirstInsert) {
        collideFirstInsert = false;
        const dupErr: any = new Error('duplicate key value violates unique constraint');
        dupErr.code = '23505';
        throw dupErr;
      }
      records.set(record.code, record);
    },
    async findByCode(code) {
      return records.get(code) ?? null;
    },
  };

  const createdProfile = await createOrReuseShortShareCode(
    {
      submissionId: 'sub_999',
      tenantId: 'tenant_xyz',
      docType: 'profile',
      includeRate: true,
      nowMs: baseNow,
      expiresInMs: 30 * 24 * 60 * 60 * 1000,
    },
    mockStore
  );
  assert.equal(createdProfile.token.length, 10);
  assert.equal(isShortShareCode(createdProfile.token), true);

  // Reuses existing code instead of creating duplicates
  const reusedProfile = await createOrReuseShortShareCode(
    {
      submissionId: 'sub_999',
      tenantId: 'tenant_xyz',
      docType: 'profile',
      includeRate: true,
      nowMs: baseNow + 60_000,
      expiresInMs: 30 * 24 * 60 * 60 * 1000,
    },
    mockStore
  );
  assert.equal(reusedProfile.token, createdProfile.token);

  // Masked profile gets its own distinct shortlink with includeRate forced false
  const createdMasked = await createOrReuseShortShareCode(
    {
      submissionId: 'sub_999',
      tenantId: 'tenant_xyz',
      docType: 'masked_profile',
      includeRate: true,
      nowMs: baseNow,
      expiresInMs: 30 * 24 * 60 * 60 * 1000,
    },
    mockStore
  );
  assert.notEqual(createdMasked.token, createdProfile.token);
  assert.equal(records.get(createdMasked.token)?.includeRate, false);

  // 8. Resolving shortlinks + legacy HMAC tokens + expiry enforcement
  const resolvedProfile = await resolveShareCodeOrToken(createdProfile.token, mockStore, baseNow + 10_000);
  assert.ok(resolvedProfile);
  assert.equal(resolvedProfile.submissionId, 'sub_999');
  assert.equal(resolvedProfile.docType, 'profile');
  assert.equal(resolvedProfile.includeRate, true);

  // Defense in depth: even if stored masked row somehow had includeRate = true, resolution forces false
  const maskedStored = records.get(createdMasked.token)!;
  records.set(createdMasked.token, { ...maskedStored, includeRate: true });
  const resolvedMasked = await resolveShareCodeOrToken(createdMasked.token, mockStore, baseNow + 10_000);
  assert.ok(resolvedMasked);
  assert.equal(resolvedMasked.docType, 'masked_profile');
  assert.equal(resolvedMasked.includeRate, false);

  // Expired shortlink returns null
  assert.equal(
    await resolveShareCodeOrToken(createdProfile.token, mockStore, baseNow + 31 * 24 * 60 * 60 * 1000),
    null
  );

  // Legacy signed HMAC tokens still resolve seamlessly
  const resolvedLegacy = await resolveShareCodeOrToken(profileToken, mockStore, baseNow + 10_000);
  assert.ok(resolvedLegacy);
  assert.equal(resolvedLegacy.submissionId, 'sub_123');

  console.log('✅ Signed Pitch CV Share Link Tests: PASSED');
};
