# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants & Master Source of Truth
- **Collection Path**: `/operativeProfiles/{userId}`
- **Master Source of Truth**: Each operative profile document is keyed strictly by the authenticated user's Firebase Auth UID (`{userId} == request.auth.uid`).
- **PII & Privacy Isolation**: No PII (emails, phone numbers, addresses) is stored inside `OperativeProfile`. Furthermore, read (`get`) and write (`create`, `update`, `delete`) access to `/operativeProfiles/{userId}` is strictly isolated to the verified document owner (`request.auth.uid == userId && request.auth.token.email_verified == true`). List queries (`allow list`) are completely disabled (`false`) to prevent collection scraping.
- **Temporal & Identity Integrity**:
  - `ownerId` must equal `request.auth.uid` and the `{userId}` path parameter, and is immutable on update.
  - `createdAt` must equal `request.time` on `create` and is immutable (`incoming().createdAt == existing().createdAt`) on `update`.
  - `updatedAt` must equal `request.time` on both `create` and `update`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Write**: `auth = null` attempting `create` on `/operativeProfiles/user_123`.
2. **Unverified Email Spoof**: `auth.uid = 'user_123'`, `email_verified = false` attempting `create`.
3. **Cross-Tenant Identity Spoofing (Path Mismatch)**: `auth.uid = 'attacker_99'` writing to `/operativeProfiles/victim_01`.
4. **Payload Owner Spoofing**: `auth.uid = 'user_123'` writing to `/operativeProfiles/user_123` with `ownerId: 'victim_01'`.
5. **Shadow / Ghost Field Injection on Create**: Adding unauthorized key `isAdmin: true` or `role: 'superadmin'` during `create`.
6. **Shadow / Ghost Field Injection on Update**: Adding unauthorized key `isVerified: true` during `update`.
7. **Immortal Field Mutation (`createdAt` / `ownerId`)**: Attempting to mutate `createdAt` or `ownerId` during `update`.
8. **Forged Client Timestamp (`updatedAt`)**: Sending a past or future timestamp instead of `request.time`.
9. **Resource / Value Poisoning (`callsign` length / regex violation)**: Sending a 500-byte string or `<script>` tags in `callsign`.
10. **Invalid Enum Injection (`upperStyle` / `skinTone`)**: Sending an unlisted preset value like `"hacked-armor"` for `upperStyle`.
11. **Path Variable ID Poisoning**: Using a document ID exceeding 128 characters or containing special regex-breaking characters.
12. **Unauthorized Blanket List / Cross-User Read**: Authenticated user attempting `list` on `/operativeProfiles` or `get` on another user's `/operativeProfiles/{otherUid}`.
