import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sanitizeOrganizationLogo } from '../../src/config/smtp.config';
import {
  buildUniqueLogoObjectKey,
  cvStorageService,
} from '../../src/services/cvStorage.service';

export const runOrganizationLogoTests = async () => {
  console.log('--- Running Organization Logo Validation & Tenant Storage Tests ---');

  assert.equal(sanitizeOrganizationLogo(undefined), undefined);
  assert.equal(sanitizeOrganizationLogo(null), '');
  assert.equal(sanitizeOrganizationLogo('   '), '');

  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(sanitizeOrganizationLogo(validPng), validPng);

  const validJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgK';
  assert.equal(sanitizeOrganizationLogo(validJpeg), validJpeg);

  assert.throws(
    () => sanitizeOrganizationLogo('data:image/svg+xml;base64,PHN2Zy8+'),
    (err: any) => err?.statusCode === 400
  );

  assert.throws(
    () => sanitizeOrganizationLogo('javascript:alert(1)'),
    (err: any) => err?.statusCode === 400
  );

  const oversized = `data:image/png;base64,${'A'.repeat(760_000)}`;
  assert.throws(
    () => sanitizeOrganizationLogo(oversized),
    (err: any) => err?.statusCode === 400
  );

  // Verify tenant-isolated logo object key pattern: tenants/<tenantId>/logo/...
  const keyInfo = buildUniqueLogoObjectKey('tenant_demo_123', 'image/png');
  assert.match(keyInfo.objectKey, /^tenants\/tenant_demo_123\/logo\/\d+_.*_logo\.png$/);
  assert.equal(keyInfo.contentType, 'image/png');

  // Verify local storage upload -> folder creation under tenants/<tenantId>/logo/ -> download -> delete
  const prevLocalDir = process.env.CV_LOCAL_DIR;
  const prevProvider = process.env.CV_STORAGE_PROVIDER;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'squadpipe-logo-test-'));

  try {
    process.env.CV_LOCAL_DIR = tmpDir;
    process.env.CV_STORAGE_PROVIDER = 'local';

    const pngBytes = Buffer.from(validPng.split(',')[1], 'base64');
    const uploaded = await cvStorageService.uploadTenantLogo(
      { buffer: pngBytes, contentType: 'image/png' },
      'tenant_alpha_01'
    );

    assert.equal(uploaded.provider, 'local');
    assert.ok(uploaded.objectKey.startsWith('tenants/tenant_alpha_01/logo/'));
    assert.equal(uploaded.storageUri, `local://${uploaded.objectKey}`);

    const diskPath = path.join(tmpDir, uploaded.objectKey);
    const stat = await fs.stat(diskPath);
    assert.ok(stat.isFile());
    assert.equal(stat.size, pngBytes.length);

    const downloaded = await cvStorageService.downloadTenantLogo(uploaded.storageUri);
    assert.equal(downloaded.contentType, 'image/png');
    assert.equal(downloaded.dataUrl, validPng);
    assert.deepEqual(downloaded.buffer, pngBytes);

    const deleted = await cvStorageService.deleteCvVerified(uploaded.storageUri);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.alreadyMissing, false);

    await assert.rejects(() => fs.stat(diskPath));
  } finally {
    if (prevLocalDir === undefined) delete process.env.CV_LOCAL_DIR;
    else process.env.CV_LOCAL_DIR = prevLocalDir;
    if (prevProvider === undefined) delete process.env.CV_STORAGE_PROVIDER;
    else process.env.CV_STORAGE_PROVIDER = prevProvider;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('✅ Organization Logo Validation & Tenant Storage Tests: PASSED');
};
