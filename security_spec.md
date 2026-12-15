# @GHOST AI — Firestore Security Specification

## 1. Data Invariants
1. **Strict Tenant Isolation**: All user data lives under `/users/{userId}/...`. No cross-user read, list, create, update, or delete is ever permitted.
2. **Verified Identity**: Every operation requires `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Owner Binding**: Every document stores `ownerId` (or `uid` on `/private/profile`) which MUST match `request.auth.uid` and the `{userId}` path segment on creation and remain immutable forever.
4. **Master Gate on Subcollections**: Writing a message to `/users/{userId}/chats/{chatId}/messages/{messageId}` requires the parent chat `/users/{userId}/chats/{chatId}` to exist and be owned by `request.auth.uid`.
5. **Temporal Integrity**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
6. **Bounded Fields & No Shadow Keys**: Every document enforces `keys().hasAll(...)` and `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, and `.size()` limits on all strings and lists.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/private/profile`.
2. **Unverified Email Write**: User A with `email_verified: false` attempts `create` on `/users/userA/chats/chat_1`.
3. **Identity Spoofing on Create**: User A attempts `create` on `/users/userA/chats/chat_1` with `ownerId: "userB"`.
4. **Shadow Field Injection**: User A attempts `create` on `/users/userA/memories/mem_1` with extra field `isAdmin: true`.
5. **Path ID Poisoning**: User A attempts `create` on `/users/userA/chats/../../admin` or a 300-char ID.
6. **Backdated Timestamp Attack**: User A attempts `create` on `/users/userA/projects/proj_1` with client-supplied past `createdAt`.
7. **Immutable Owner Mutation**: User A attempts `update` on `/users/userA/chats/chat_1` changing `ownerId` to `"userB"`.
8. **Immutable CreatedAt Mutation**: User A attempts `update` on `/users/userA/projects/proj_1` altering `createdAt`.
9. **Orphan Message Write**: User A attempts `create` on `/users/userA/chats/nonexistent_chat/messages/msg_1`.
10. **Payload Exhaustion (Denial of Wallet)**: User A sends a `content` string > 50,000 chars in a message or `citations` array > 15 items.
11. **Unbounded Update Key Injection**: User A attempts `update` on `/users/userA/chats/chat_1` modifying `messageCount` alongside an injected unknown field `shadowFlag: true`.
12. **Blanket Query Scraping**: User B attempts `list` on `/users/userA/chats`.
