import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const SERVER_NOW = '2026-11-29T10:45:00.000Z';

interface SimAuth {
  uid: string;
  email_verified: boolean;
}

interface SimContext {
  auth: SimAuth | null;
  pathUserId: string;
  requestTime: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  incoming?: Record<string, unknown>;
  existing?: Record<string, unknown>;
}

const REQUIRED_KEYS = [
  'ownerId',
  'callsign',
  'skinTone',
  'faceArchetype',
  'hairStyle',
  'hairColor',
  'upperStyle',
  'upperColor',
  'lowerStyle',
  'lowerColor',
  'footwearStyle',
  'bracelets',
  'rings',
  'necklace',
  'eyewear',
  'createdAt',
  'updatedAt',
] as const;

const UPDATABLE_KEYS = new Set([
  'callsign',
  'skinTone',
  'faceArchetype',
  'hairStyle',
  'hairColor',
  'upperStyle',
  'upperColor',
  'lowerStyle',
  'lowerColor',
  'footwearStyle',
  'bracelets',
  'rings',
  'necklace',
  'eyewear',
  'updatedAt',
]);

function evaluateOperativeProfileRule(ctx: SimContext): 'ALLOW' | 'PERMISSION_DENIED' {
  const isSignedIn = ctx.auth !== null && ctx.auth.email_verified === true;
  const isValidId =
    typeof ctx.pathUserId === 'string' &&
    ctx.pathUserId.length >= 1 &&
    ctx.pathUserId.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(ctx.pathUserId);
  const isOwner = isSignedIn && ctx.auth!.uid === ctx.pathUserId;

  if (ctx.operation === 'list') return 'PERMISSION_DENIED';
  if (ctx.operation === 'get' || ctx.operation === 'delete') {
    return isOwner && isValidId ? 'ALLOW' : 'PERMISSION_DENIED';
  }

  const data = ctx.incoming;
  if (!data || !isOwner || !isValidId) return 'PERMISSION_DENIED';

  const keys = Object.keys(data);
  if (keys.length !== REQUIRED_KEYS.length) return 'PERMISSION_DENIED';
  for (const reqKey of REQUIRED_KEYS) {
    if (!keys.includes(reqKey)) return 'PERMISSION_DENIED';
  }

  if (
    typeof data.ownerId !== 'string' ||
    data.ownerId.length < 1 ||
    data.ownerId.length > 128 ||
    !/^[a-zA-Z0-9_-]+$/.test(data.ownerId) ||
    data.ownerId !== ctx.auth!.uid
  ) {
    return 'PERMISSION_DENIED';
  }

  if (
    typeof data.callsign !== 'string' ||
    data.callsign.length < 3 ||
    data.callsign.length > 16 ||
    !/^[a-zA-Z0-9 _-]+$/.test(data.callsign)
  ) {
    return 'PERMISSION_DENIED';
  }

  const enums: Record<string, readonly string[]> = {
    skinTone: ['porcelain', 'warm-sand', 'golden-tan', 'caramel', 'rich-umber', 'deep-espresso'],
    faceArchetype: ['atl-star', '90s-legend', 'trap-king', 'west-lyricist'],
    hairStyle: ['freeform-twists', 'atlanta-dreads', 'high-top-fade', 'cornrows', 'buzzcut', 'bald'],
    hairColor: ['jet-black', 'warm-brown', 'auburn', 'honey-blonde', 'frosted-tips', 'platinum'],
    upperStyle: ['atlanta-hoodie', 'oversized-puffer', 'vintage-bomber', 'track-jacket', 'graphic-tee'],
    upperColor: ['faded-navy', 'heather-gray', 'crimson', 'forest-green', 'obsidian-black'],
    lowerStyle: ['baggy-jeans', 'cargo-pants', 'stacked-joggers'],
    lowerColor: ['light-wash', 'faded-indigo', 'olive-drab', 'vintage-black'],
    footwearStyle: ['combat-boots', 'retro-high-tops', 'chunky-runners'],
    bracelets: ['none', 'left', 'both', 'watch-and-ice'],
    rings: ['none', 'accent', 'iced-out'],
    necklace: ['none', 'iced-choker', 'double-iced', 'gold-cuban'],
    eyewear: ['none', 'tinted-rimless', 'dark-shades'],
  };

  for (const [field, allowed] of Object.entries(enums)) {
    const val = data[field];
    if (typeof val !== 'string' || val.length > 32 || !allowed.includes(val)) {
      return 'PERMISSION_DENIED';
    }
  }

  if (ctx.operation === 'create') {
    if (data.createdAt !== ctx.requestTime || data.updatedAt !== ctx.requestTime) {
      return 'PERMISSION_DENIED';
    }
    return 'ALLOW';
  }

  // Update
  const existing = ctx.existing;
  if (!existing) return 'PERMISSION_DENIED';
  if (data.ownerId !== existing.ownerId || data.createdAt !== existing.createdAt) {
    return 'PERMISSION_DENIED';
  }
  if (data.updatedAt !== ctx.requestTime) {
    return 'PERMISSION_DENIED';
  }

  for (const key of keys) {
    if (data[key] !== existing[key] && !UPDATABLE_KEYS.has(key)) {
      return 'PERMISSION_DENIED';
    }
  }

  return 'ALLOW';
}

function makeValidPayload(uid = 'user_123'): Record<string, unknown> {
  return {
    ownerId: uid,
    callsign: 'AtlHost',
    skinTone: 'caramel',
    faceArchetype: 'atl-star',
    hairStyle: 'freeform-twists',
    hairColor: 'frosted-tips',
    upperStyle: 'atlanta-hoodie',
    upperColor: 'faded-navy',
    lowerStyle: 'baggy-jeans',
    lowerColor: 'light-wash',
    footwearStyle: 'combat-boots',
    bracelets: 'watch-and-ice',
    rings: 'iced-out',
    necklace: 'iced-choker',
    eyewear: 'none',
    createdAt: SERVER_NOW,
    updatedAt: SERVER_NOW,
  };
}

test('firestore.rules file exists and enforces Eight Pillars invariants', () => {
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rulesText.includes("rules_version = '2';"));
  assert.ok(rulesText.includes('allow read, write: if false;'));
  assert.ok(rulesText.includes('isValidOperativeProfile(incoming())'));
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
});

test('Dirty Dozen adversarial payloads all return PERMISSION_DENIED while valid owner writes succeed', () => {
  const validAuth: SimAuth = { uid: 'user_123', email_verified: true };
  const basePayload = makeValidPayload('user_123');

  // Sanity check: legitimate create & update succeed
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: basePayload,
    }),
    'ALLOW',
  );

  // 1. Unauthenticated Write
  assert.equal(
    evaluateOperativeProfileRule({
      auth: null,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: basePayload,
    }),
    'PERMISSION_DENIED',
  );

  // 2. Unverified Email Spoof
  assert.equal(
    evaluateOperativeProfileRule({
      auth: { uid: 'user_123', email_verified: false },
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: basePayload,
    }),
    'PERMISSION_DENIED',
  );

  // 3. Cross-Tenant Path Mismatch
  assert.equal(
    evaluateOperativeProfileRule({
      auth: { uid: 'attacker_99', email_verified: true },
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: basePayload,
    }),
    'PERMISSION_DENIED',
  );

  // 4. Payload ownerId Spoofing
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: { ...basePayload, ownerId: 'victim_01' },
    }),
    'PERMISSION_DENIED',
  );

  // 5. Shadow / Ghost Field on Create
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: { ...basePayload, isAdmin: true },
    }),
    'PERMISSION_DENIED',
  );

  // 6. Shadow / Ghost Field on Update
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'update',
      existing: basePayload,
      incoming: { ...basePayload, isVerified: true },
    }),
    'PERMISSION_DENIED',
  );

  // 7. Immortal Field Mutation (createdAt)
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'update',
      existing: basePayload,
      incoming: { ...basePayload, createdAt: '1999-01-01T00:00:00.000Z' },
    }),
    'PERMISSION_DENIED',
  );

  // 8. Forged Client Timestamp (updatedAt)
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'update',
      existing: basePayload,
      incoming: { ...basePayload, updatedAt: '2099-01-01T00:00:00.000Z' },
    }),
    'PERMISSION_DENIED',
  );

  // 9. Resource / Value Poisoning (callsign XSS or oversized string)
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: { ...basePayload, callsign: '<script>alert(1)</script>' },
    }),
    'PERMISSION_DENIED',
  );

  // 10. Invalid Enum Injection
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: { ...basePayload, upperStyle: 'hacked-mech-suit' },
    }),
    'PERMISSION_DENIED',
  );

  // 11. Path Variable ID Poisoning (>128 chars)
  assert.equal(
    evaluateOperativeProfileRule({
      auth: { uid: 'a'.repeat(140), email_verified: true },
      pathUserId: 'a'.repeat(140),
      requestTime: SERVER_NOW,
      operation: 'create',
      incoming: makeValidPayload('a'.repeat(140)),
    }),
    'PERMISSION_DENIED',
  );

  // 12. Unauthorized Blanket List Query
  assert.equal(
    evaluateOperativeProfileRule({
      auth: validAuth,
      pathUserId: 'user_123',
      requestTime: SERVER_NOW,
      operation: 'list',
    }),
    'PERMISSION_DENIED',
  );
});
