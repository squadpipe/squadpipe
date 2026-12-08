import assert from 'node:assert/strict';
import { maskFinancialRecord } from '../../src/middlewares/rateMask.middleware';
import {
  DEFAULT_APPLICATION_FORMS,
  normalizeApplicationForms,
  resolveCategoryDefaultFormTemplate,
} from '../../src/config/smtp.config';
import {
  createPublicFormPreviewToken,
  formatWorkModelLabel,
  generatePublicFormToken,
  isRequirementVendorLinksEnabled,
  reconcileRequirementVendorLinks,
  serializePublicRequirementPayload,
  shouldAutoEvaluatePublicSubmission,
  validatePublicApplicationInput,
  verifyPublicFormPreviewToken,
} from '../../src/services/publicIntake.service';
import { sanitizePublicSummaryHtml } from '../../src/utils/publicSummary';

export const runPublicIntakeTests = () => {
  console.log('--- Running Public Requirement CV Intake Form Tests ---');

  // 1. Cryptographic token generation
  const tokens = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const token = generatePublicFormToken();
    assert.ok(token.length >= 20, 'Token should be at least 20 URL-safe characters');
    assert.match(token, /^[a-zA-Z0-9_-]+$/);
    tokens.add(token);
  }
  assert.equal(tokens.size, 20, 'Generated public form tokens must be unique');

  // 2. Work model formatting
  assert.equal(formatWorkModelLabel('REMOTE'), 'Remote');
  assert.equal(formatWorkModelLabel('HYBRID'), 'Hybrid');
  assert.equal(formatWorkModelLabel('ONSITE'), 'Onsite');

  // 3. Strict security allowlist strips all internal bill rates, client names, emails, and notes
  const sensitiveReqRecord: Record<string, any> = {
    id: 'req-uuid-secret',
    tenantId: 'tenant-secret',
    code: 'REQ-2045',
    companyName: 'Confidential Bank Corp',
    clientContactId: 'cc-secret-1',
    clientContact: { fullName: 'Hidden VP', email: 'vp@secretbank.com' },
    opportunityTitle: 'Senior Cloud Platform Engineer',
    location: 'Austin, TX',
    workModel: 'HYBRID',
    skillsRequired: 'AWS, Terraform, Kubernetes',
    openPositions: 2,
    targetBillRate: 155,
    maxBillRate: 170,
    targetPayRate: 110,
    rawEmailText: 'Internal note: bill client $155/hr and target pay $110/hr.',
    missingNotes: 'Hiring manager direct mobile 555-999-1111',
    publicDescription: 'Build multi-region Kubernetes clusters on AWS.',
  };

  const publicPayload = serializePublicRequirementPayload(
    {
      ...sensitiveReqRecord,
      rawEmailText: [
        'From: Hidden VP <vp@secretbank.com>',
        'Client: Confidential Bank Corp',
        'Internal note: bill client $155/hr and target pay $110/hr.',
        '- Lead Kubernetes multi-region cluster design and Terraform automation.',
        '- Partner with security engineering for SOC2 & IAM hardening.',
        'Looking for 8+ years experience, 12 months contract.',
      ].join('\n'),
    } as any,
    'Beacon IT Staffing'
  );
  const serializedStr = JSON.stringify(publicPayload);

  assert.equal(publicPayload.agencyName, 'Beacon IT Staffing');
  assert.equal(publicPayload.opportunityTitle, 'Senior Cloud Platform Engineer');
  assert.equal(publicPayload.workModel, 'Hybrid');
  assert.equal(publicPayload.openPositions, 2);
  assert.equal(publicPayload.publicDescription, 'Build multi-region Kubernetes clusters on AWS.');
  assert.ok(publicPayload.highlights.some((h) => h.includes('Kubernetes multi-region')));
  assert.ok(publicPayload.engagementSummary?.includes('8+ years'));

  const cleanedHtml = sanitizePublicSummaryHtml(
    '<p onclick="alert(1)">Role scope</p><ul><li>Build AWS APIs</li></ul><script>evil()</script>'
  );
  assert.equal(cleanedHtml, '<p>Role scope</p><ul><li>Build AWS APIs</li></ul>');

  for (const forbiddenKey of [
    'code',
    'requirementCode',
    'companyName',
    'targetBillRate',
    'maxBillRate',
    'targetPayRate',
    'rawEmailText',
    'missingNotes',
    'clientContact',
    'clientContactId',
    'tenantId',
    'id',
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(publicPayload, forbiddenKey),
      false,
      `Forbidden internal field leaked in public payload: ${forbiddenKey}`
    );
  }
  assert.equal(serializedStr.includes('REQ-2045'), false);
  assert.equal(serializedStr.includes('Confidential Bank'), false);
  assert.equal(serializedStr.includes('secretbank.com'), false);
  assert.equal(serializedStr.includes('155'), false);
  assert.equal(serializedStr.includes('170'), false);
  assert.equal(serializedStr.includes('110'), false);

  // 4. Anti-spam honeypot & input validation
  const dummyCv = {
    originalname: 'Jordan_Patel_CV.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 sample resume text'),
    size: 29,
  };

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Bot User',
          email: 'bot@spam.io',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
          _hpWebsite: 'https://spam-link.example',
        },
        dummyCv
      ),
    (err: any) => err.statusCode === 400
  );

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Jordan Patel',
          email: 'jordan@example.com',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
        },
        null
      ),
    (err: any) => err.statusCode === 400
  );

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Jordan Patel',
          email: 'not-an-email',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
        },
        dummyCv
      ),
    (err: any) => err.statusCode === 400
  );

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Jordan Patel',
          email: 'jordan@example.com',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
          privacyConsent: false,
        },
        dummyCv
      ),
    (err: any) => err.statusCode === 400 && /consent/i.test(err.message)
  );

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Jordan Patel',
          email: 'jordan@example.com',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
        },
        dummyCv
      ),
    (err: any) => err.statusCode === 400 && /consent/i.test(err.message)
  );

  const validApp = validatePublicApplicationInput(
    {
      fullName: '  Jordan Patel  ',
      email: ' Jordan.Patel@Example.COM ',
      phone: ' +1 (512) 555-0199 ',
      workAuth: 'US Citizen',
      submittedRate: '$95/hr (W2)',
      submittedVendorName: 'PartnerTek LLC',
      privacyConsent: 'true',
      privacyNoticeVersion: '2026-11-22',
    },
    dummyCv
  );
  assert.equal(validApp.fullName, 'Jordan Patel');
  assert.equal(validApp.email, 'jordan.patel@example.com');
  assert.equal(validApp.submittedRate, '$95/hr (W2)');
  assert.equal(validApp.submittedVendorName, 'PartnerTek LLC');
  assert.equal(validApp.privacyConsent, true);
  assert.equal(validApp.privacyNoticeVersion, '2026-11-22');

  // 5. RateMask middleware masks submittedRate on public-intake submissions for rate-masked users
  const maskedSub = maskFinancialRecord({
    id: 'sub-1',
    intakeSource: 'PUBLIC_FORM',
    submittedRate: '$95/hr (W2)',
    submittedVendorName: 'PartnerTek LLC',
  });
  assert.equal(maskedSub.submittedRate, '••••••');
  assert.equal(maskedSub.submittedVendorName, 'PartnerTek LLC');

  // 6. Application form template width normalization preserves half/full width settings
  const normalizedForms = normalizeApplicationForms([
    {
      id: 'form-width-test',
      name: 'Width Test Form',
      isDefault: true,
      heading: 'Apply Now',
      includeVendorName: true,
      fieldWidths: {
        currentTitle: 'full',
        expectedRate: 'half',
        vendorName: 'half',
      },
      fieldOrder: ['joining_timeline', 'vendorName', 'project_notes', 'currentTitle', 'relocation_ok'],
      customFields: [
        {
          key: 'joining_timeline',
          name: 'Earliest Start Date',
          type: 'DROPDOWN',
          options: ['Immediate', '2 Weeks', '30 Days'],
          required: true,
          width: 'full',
        },
        {
          key: 'relocation_ok',
          name: 'Open to relocation?',
          type: 'BOOLEAN',
          required: false,
          width: 'half',
        },
        {
          key: 'project_notes',
          name: 'Project Summary',
          type: 'RICH_TEXT',
          required: true,
          width: 'full',
        },
      ],
    },
  ]);
  assert.equal(normalizedForms.length, 1);
  assert.equal(normalizedForms[0].fieldWidths?.currentTitle, 'full');
  assert.equal(normalizedForms[0].fieldWidths?.expectedRate, 'half');
  assert.equal(normalizedForms[0].fieldWidths?.vendorName, 'half');
  assert.deepEqual(normalizedForms[0].fieldOrder, [
    'joining_timeline',
    'vendorName',
    'project_notes',
    'currentTitle',
    'relocation_ok',
  ]);
  assert.equal(normalizedForms[0].customFields[0].width, 'full');
  assert.equal(normalizedForms[0].customFields[1].width, 'half');
  assert.equal(normalizedForms[0].customFields[2].type, 'RICH_TEXT');

  // 7. Rich text & multi-type custom question validation + HTML sanitization
  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          fullName: 'Jordan Patel',
          email: 'jordan@example.com',
          phone: '+1 555 222 3333',
          workAuth: 'US Citizen',
          privacyConsent: true,
          customFields: JSON.stringify({
            project_notes: '<p><br></p>',
          }),
        },
        dummyCv,
        {
          ...(normalizedForms[0] as any),
          customFields: [
            {
              key: 'project_notes',
              name: 'Project Summary',
              type: 'RICH_TEXT',
              required: true,
              width: 'full',
              options: [],
            },
          ],
        }
      ),
    (err: any) => err.statusCode === 400
  );

  const richApp = validatePublicApplicationInput(
    {
      fullName: 'Jordan Patel',
      email: 'jordan@example.com',
      phone: '+1 555 222 3333',
      workAuth: 'US Citizen',
      privacyConsent: true,
      customFields: JSON.stringify({
        project_notes: '<p onclick="evil()"><strong>Led AWS migration</strong></p><ul><li>Terraform</li></ul><script>alert(1)</script>',
        portfolio_link: 'github.com/jordan',
      }),
    },
    dummyCv,
    {
      ...(normalizedForms[0] as any),
      customFields: [
        {
          key: 'project_notes',
          name: 'Project Summary',
          type: 'RICH_TEXT',
          required: true,
          width: 'full',
          options: [],
        },
        {
          key: 'portfolio_link',
          name: 'Portfolio URL',
          type: 'URL',
          required: false,
          width: 'half',
          options: [],
        },
      ],
    }
  );
  assert.equal(
    richApp.customFieldValues['Project Summary'],
    '<p><strong>Led AWS migration</strong></p><ul><li>Terraform</li></ul>'
  );
  assert.equal(richApp.customFieldValues['Portfolio URL'], 'https://github.com/jordan');

  // 8. Signed preview token verification binds requirementId, publicFormToken, templateId & TTL
  const baseNow = 1_795_000_000_000;
  const previewSig = createPublicFormPreviewToken({
    requirementId: 'req-uuid-1',
    publicFormToken: 'pub_tok_abc123456789',
    templateId: 'form-custom-1',
    expiresInMs: 60_000,
    nowMs: baseNow,
  });
  assert.equal(
    verifyPublicFormPreviewToken(
      previewSig,
      {
        requirementId: 'req-uuid-1',
        publicFormToken: 'pub_tok_abc123456789',
        templateId: 'form-custom-1',
      },
      baseNow + 30_000
    ),
    true
  );
  assert.equal(
    verifyPublicFormPreviewToken(
      previewSig,
      {
        requirementId: 'req-uuid-other',
        publicFormToken: 'pub_tok_abc123456789',
        templateId: 'form-custom-1',
      },
      baseNow + 30_000
    ),
    false
  );
  assert.equal(
    verifyPublicFormPreviewToken(
      previewSig,
      {
        requirementId: 'req-uuid-1',
        publicFormToken: 'pub_tok_abc123456789',
        templateId: 'form-custom-other',
      },
      baseNow + 30_000
    ),
    false
  );
  assert.equal(
    verifyPublicFormPreviewToken(
      previewSig,
      {
        requirementId: 'req-uuid-1',
        publicFormToken: 'pub_tok_abc123456789',
        templateId: 'form-custom-1',
      },
      baseNow + 65_000
    ),
    false
  );
  assert.equal(
    verifyPublicFormPreviewToken(
      `${previewSig}tamper`,
      {
        requirementId: 'req-uuid-1',
        publicFormToken: 'pub_tok_abc123456789',
        templateId: 'form-custom-1',
      },
      baseNow + 10_000
    ),
    false
  );

  const previewPayload = serializePublicRequirementPayload(
    sensitiveReqRecord as any,
    'Beacon IT Staffing',
    undefined,
    { isPreview: true, publicLinkEnabled: false }
  );
  assert.equal(previewPayload.isPreview, true);
  assert.equal(previewPayload.publicLinkEnabled, false);
  assert.equal(JSON.stringify(previewPayload).includes('REQ-2045'), false);

  // 9. Rich text form instructions (subheading) sanitize safely while keeping formatting
  const [richFormNormalized] = normalizeApplicationForms([
    {
      ...normalizedForms[0],
      subheading:
        '<p onclick="alert(1)"><strong>Please upload your latest CV.</strong></p><ul><li>Include visa status</li></ul><script>evil()</script>',
    },
  ]);
  assert.equal(
    richFormNormalized.subheading,
    '<p><strong>Please upload your latest CV.</strong></p><ul><li>Include visa status</li></ul>'
  );

  // 10. Newly created forms with empty title/instructions stay blank without forcing default copy
  const [emptyCopyForm] = normalizeApplicationForms([
    {
      ...normalizedForms[0],
      id: 'form-blank-copy',
      name: 'Custom Quick Form',
      heading: '',
      subheading: '',
    },
  ]);
  assert.equal(emptyCopyForm.heading, '');
  assert.equal(emptyCopyForm.subheading, '');

  // 11. Vendor form flag defaults in seed data, non-destructive normalization, and locked vendor name
  const seedPartnerForm = DEFAULT_APPLICATION_FORMS.find((f) => f.id === 'form-c2c-partner');
  const seedDirectForm = DEFAULT_APPLICATION_FORMS.find((f) => f.id === 'form-direct-candidate');
  assert.equal(seedPartnerForm?.isVendorForm, true);
  assert.equal(seedDirectForm?.isVendorForm, false);

  const [legacyWithoutFlag] = normalizeApplicationForms([
    {
      ...normalizedForms[0],
      id: 'form-legacy-custom',
      isVendorForm: undefined,
    },
  ]);
  assert.equal(legacyWithoutFlag.isVendorForm, false);

  const [customVendorEnabled] = normalizeApplicationForms([
    {
      ...normalizedForms[0],
      id: 'form-custom-vendor',
      isVendorForm: true,
    },
  ]);
  assert.equal(customVendorEnabled.isVendorForm, true);

  const vendorLockedApp = validatePublicApplicationInput(
    {
      fullName: 'Priya Nair',
      email: 'priya@vendorcandidate.io',
      phone: '+1 555 888 7777',
      workAuth: 'H-1B',
      currentTitle: 'Senior Data Engineer',
      submittedRate: '$95/hr C2C',
      noticePeriod: 'Immediate',
      submittedVendorName: 'Attempted Override Vendor',
      privacyConsent: 'true',
    },
    dummyCv,
    {
      ...(seedPartnerForm as any),
      customFields: [],
      isVendorForm: true,
      selectedVendorName: 'Apex Tech Staffing',
    }
  );
  assert.equal(vendorLockedApp.submittedVendorName, 'Apex Tech Staffing');

  const vendorAutoFillApp = validatePublicApplicationInput(
    {
      fullName: 'Priya Nair',
      email: 'priya2@vendorcandidate.io',
      phone: '+1 555 888 7777',
      workAuth: 'H-1B',
      privacyConsent: 'true',
    },
    dummyCv,
    {
      ...(customVendorEnabled as any),
      includeVendorName: false,
      requireVendorName: false,
      customFields: [],
      isVendorForm: true,
      selectedVendorName: 'Apex Tech Staffing',
    }
  );
  assert.equal(vendorAutoFillApp.submittedVendorName, 'Apex Tech Staffing');

  // 12. Multi-vendor unique link reconciliation preserves existing links, rotates individually, and removes cleanly
  let seq = 0;
  const testTokenFactory = () => `vend_tok_${++seq}_abcdefgh`;
  const vendorMap = new Map<string, string>([
    ['v1', 'Wipro IT solution'],
    ['v2', 'Apex Tech Staffing'],
    ['v3', 'CloudScale Partners'],
  ]);

  const initialVendorLinks = reconcileRequirementVendorLinks({
    existingLinks: [],
    desiredVendorIds: ['v1', 'v2', 'v1'], // duplicates deduplicated
    vendorNameById: vendorMap,
    tokenFactory: testTokenFactory,
    nowIso: '2026-12-08T10:00:00.000Z',
  });
  assert.equal(initialVendorLinks.length, 2);
  assert.equal(initialVendorLinks[0].vendorId, 'v1');
  assert.equal(initialVendorLinks[0].vendorName, 'Wipro IT solution');
  assert.equal(initialVendorLinks[1].vendorId, 'v2');
  assert.notEqual(initialVendorLinks[0].token, initialVendorLinks[1].token);

  // Adding v3 preserves existing tokens for v1 & v2
  const expandedVendorLinks = reconcileRequirementVendorLinks({
    existingLinks: initialVendorLinks,
    desiredVendorIds: ['v1', 'v2', 'v3'],
    vendorNameById: vendorMap,
    tokenFactory: testTokenFactory,
    nowIso: '2026-12-08T10:05:00.000Z',
  });
  assert.equal(expandedVendorLinks.length, 3);
  assert.equal(expandedVendorLinks[0].token, initialVendorLinks[0].token);
  assert.equal(expandedVendorLinks[1].token, initialVendorLinks[1].token);
  assert.equal(expandedVendorLinks[2].vendorId, 'v3');
  assert.notEqual(expandedVendorLinks[2].token, initialVendorLinks[0].token);
  assert.notEqual(expandedVendorLinks[2].token, initialVendorLinks[1].token);

  // Regenerating v2 rotates ONLY v2's token
  const rotatedVendorLinks = reconcileRequirementVendorLinks({
    existingLinks: expandedVendorLinks,
    vendorNameById: vendorMap,
    regenerateVendorId: 'v2',
    tokenFactory: testTokenFactory,
  });
  assert.equal(rotatedVendorLinks.length, 3);
  assert.equal(rotatedVendorLinks[0].token, expandedVendorLinks[0].token);
  assert.notEqual(rotatedVendorLinks[1].token, expandedVendorLinks[1].token);
  assert.equal(rotatedVendorLinks[2].token, expandedVendorLinks[2].token);

  // Removing v2 drops only v2
  const prunedVendorLinks = reconcileRequirementVendorLinks({
    existingLinks: rotatedVendorLinks,
    vendorNameById: vendorMap,
    removeVendorId: 'v2',
    tokenFactory: testTokenFactory,
  });
  assert.equal(prunedVendorLinks.length, 2);
  assert.deepEqual(
    prunedVendorLinks.map((l) => l.vendorId),
    ['v1', 'v3']
  );

  // 13. Auto-capability score check is bypassed on vendor form submissions cleanly
  assert.equal(
    shouldAutoEvaluatePublicSubmission({
      isVendorForm: true,
      skillset: 'AWS, Kubernetes',
      rawSnippet: 'Senior Cloud Engineer with 10 years experience',
    }),
    false
  );
  assert.equal(
    shouldAutoEvaluatePublicSubmission({
      isVendorForm: false,
      skillset: 'AWS, Kubernetes',
      rawSnippet: '',
    }),
    true
  );
  assert.equal(
    shouldAutoEvaluatePublicSubmission({
      isVendorForm: false,
      skillset: '   ',
      rawSnippet: '',
    }),
    false
  );

  // 14. Seed defaults separate Direct Apply vs Vendor Forms with independent per-category defaults & enablement
  const normalizedSeeds = normalizeApplicationForms(DEFAULT_APPLICATION_FORMS);
  const directSeeds = normalizedSeeds.filter((f) => !f.isVendorForm);
  const vendorSeeds = normalizedSeeds.filter((f) => Boolean(f.isVendorForm));
  assert.equal(directSeeds.length, 2);
  assert.equal(vendorSeeds.length, 2);
  assert.equal(directSeeds.filter((f) => f.isDefault).length, 1);
  assert.equal(vendorSeeds.filter((f) => f.isDefault).length, 1);
  assert.equal(directSeeds.every((f) => !f.includeVendorName), true);
  assert.equal(vendorSeeds.every((f) => f.includeVendorName), true);
  assert.equal(resolveCategoryDefaultFormTemplate(normalizedSeeds, false).id, 'form-standard-default');
  assert.equal(resolveCategoryDefaultFormTemplate(normalizedSeeds, true).id, 'form-c2c-partner');

  assert.equal(
    isRequirementVendorLinksEnabled({ publicFormEnabled: true, customFields: { _publicVendorLinksEnabled: false } }),
    false
  );
  assert.equal(
    isRequirementVendorLinksEnabled({ publicFormEnabled: false, customFields: { _publicVendorLinksEnabled: true } }),
    true
  );
  assert.equal(
    isRequirementVendorLinksEnabled({ publicFormEnabled: true, customFields: {} }),
    true
  );

  // 15. Unlocked standard fields support optional/excluded resume, fullName, email, phone, and workAuth
  const [unlockedFormNormalized] = normalizeApplicationForms([
    {
      ...normalizedForms[0],
      id: 'form-all-unlocked',
      includeResume: false,
      requireResume: false,
      includeFullName: true,
      requireFullName: false,
      includeEmail: true,
      requireEmail: false,
      includePhone: false,
      requirePhone: false,
      includeWorkAuth: false,
      requireWorkAuth: false,
    },
  ]);
  assert.equal(unlockedFormNormalized.includeResume, false);
  assert.equal(unlockedFormNormalized.requireResume, false);
  assert.equal(unlockedFormNormalized.includeFullName, true);
  assert.equal(unlockedFormNormalized.requireFullName, false);
  assert.equal(unlockedFormNormalized.includePhone, false);
  assert.equal(unlockedFormNormalized.includeWorkAuth, false);

  const unlockedSubmission = validatePublicApplicationInput(
    {
      privacyConsent: true,
    },
    null,
    {
      ...(unlockedFormNormalized as any),
      customFields: [],
    }
  );
  assert.equal(unlockedSubmission.fullName, null);
  assert.equal(unlockedSubmission.email, null);
  assert.equal(unlockedSubmission.phone, null);
  assert.equal(unlockedSubmission.workAuth, null);

  assert.throws(
    () =>
      validatePublicApplicationInput(
        {
          email: 'bad-email-format',
          privacyConsent: true,
        },
        null,
        {
          ...(unlockedFormNormalized as any),
          customFields: [],
        }
      ),
    (err: any) => err.statusCode === 400
  );

  console.log('✅ Public Requirement CV Intake Form Tests: PASSED');
};
