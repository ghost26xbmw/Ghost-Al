import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AiEngine,
  ChatMessage,
  ChatSession,
  ClaudeModelOption,
  MemoryItem,
  Persona,
  Project,
  PromptTemplate,
  SpeedMode,
  StudioAsset,
} from '../types/ghost';
import {
  SEED_CHATS,
  SEED_MEMORIES,
  SEED_PROJECTS,
} from './personas';

const LOCAL_STORAGE_KEY = 'ghost_ai_workspace_v1';

export interface LocalWorkspaceState {
  chats: ChatSession[];
  projects: Project[];
  memories: MemoryItem[];
  customPersonas: Persona[];
  customPrompts: PromptTemplate[];
  studioAssets: StudioAsset[];
  defaultSpeedMode: SpeedMode;
  preferredEngine: AiEngine;
  claudeModel: ClaudeModelOption;
  pinEnabled: boolean;
  pinHash: string;
}

const VALID_CLAUDE_MODELS = new Set<ClaudeModelOption>([
  'auto',
  'claude-haiku-5-5',
  'claude-mythos-5-2',
  'claude-fable-5-2',
  'claude-sonnet-4-5',
]);

export function getDefaultLocalState(): LocalWorkspaceState {
  return {
    chats: SEED_CHATS,
    projects: SEED_PROJECTS,
    memories: SEED_MEMORIES,
    customPersonas: [],
    customPrompts: [],
    studioAssets: [],
    defaultSpeedMode: 'fast',
    preferredEngine: 'gemini',
    claudeModel: 'auto',
    pinEnabled: false,
    pinHash: '',
  };
}

export function loadLocalWorkspace(): LocalWorkspaceState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return getDefaultLocalState();
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceState>;
    const preferredEngine: AiEngine = parsed.preferredEngine === 'claude' ? 'claude' : 'gemini';
    const claudeModel: ClaudeModelOption =
      parsed.claudeModel && VALID_CLAUDE_MODELS.has(parsed.claudeModel)
        ? parsed.claudeModel
        : 'auto';
    return {
      ...getDefaultLocalState(),
      ...parsed,
      preferredEngine,
      claudeModel,
      chats: Array.isArray(parsed.chats) ? parsed.chats : SEED_CHATS,
      projects: Array.isArray(parsed.projects) ? parsed.projects : SEED_PROJECTS,
      memories: Array.isArray(parsed.memories) ? parsed.memories : SEED_MEMORIES,
      customPersonas: Array.isArray(parsed.customPersonas) ? parsed.customPersonas : [],
      customPrompts: Array.isArray(parsed.customPrompts) ? parsed.customPrompts : [],
      studioAssets: Array.isArray(parsed.studioAssets) ? parsed.studioAssets : [],
    };
  } catch {
    return getDefaultLocalState();
  }
}

export function saveLocalWorkspace(state: LocalWorkspaceState): void {
  try {
    // Strip large base64 attachments from offline cache to avoid localStorage quota errors
    const slimState: LocalWorkspaceState = {
      ...state,
      chats: state.chats.slice(0, 40).map((c) => ({
        ...c,
        messages: c.messages.slice(-50).map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({
            ...a,
            base64: undefined,
            previewUrl: undefined,
          })),
        })),
      })),
      studioAssets: state.studioAssets.slice(0, 24),
    };
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(slimState));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearLocalWorkspace(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function toMs(val: unknown): number {
  if (typeof val === 'number') return val;
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

export async function syncUserProfileToFirestore(params: {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  defaultSpeedMode: SpeedMode;
  pinEnabled: boolean;
  pinHash?: string;
}): Promise<void> {
  const path = `users/${params.uid}/private/profile`;
  try {
    const ref = doc(db, 'users', params.uid, 'private', 'profile');
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        uid: params.uid,
        email: (params.email || 'user@ghost.local').slice(0, 320),
        displayName: (params.displayName || 'Ghost User').slice(0, 120),
        photoUrl: (params.photoUrl || '').slice(0, 1000),
        defaultSpeedMode: params.defaultSpeedMode,
        pinEnabled: params.pinEnabled,
        pinHash: (params.pinHash || '').slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: (params.displayName || 'Ghost User').slice(0, 120),
        photoUrl: (params.photoUrl || '').slice(0, 1000),
        defaultSpeedMode: params.defaultSpeedMode,
        pinEnabled: params.pinEnabled,
        pinHash: (params.pinHash || '').slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserWorkspaceFromFirestore(uid: string): Promise<Partial<LocalWorkspaceState>> {
  const chatsPath = `users/${uid}/chats`;
  try {
    const chatsSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'chats'),
        where('ownerId', '==', uid),
        orderBy('updatedAt', 'desc')
      )
    );
    const chats: ChatSession[] = [];
    for (const chatDoc of chatsSnap.docs.slice(0, 30)) {
      const data = chatDoc.data();
      const msgSnap = await getDocs(
        query(
          collection(db, 'users', uid, 'chats', chatDoc.id, 'messages'),
          where('ownerId', '==', uid),
          orderBy('createdAt', 'asc')
        )
      );
      const messages: ChatMessage[] = msgSnap.docs.map((m) => {
        const md = m.data();
        return {
          id: m.id,
          role: md.role === 'assistant' ? 'assistant' : 'user',
          content: String(md.content || ''),
          modelUsed: md.modelUsed ? String(md.modelUsed) : undefined,
          speedMode: md.speedMode === 'deep' ? 'deep' : 'fast',
          citations: Array.isArray(md.citations) ? md.citations : undefined,
          createdAt: toMs(md.createdAt),
        };
      });
      chats.push({
        id: chatDoc.id,
        title: String(data.title || 'Untitled Chat'),
        pinned: Boolean(data.pinned),
        projectId: data.projectId ? String(data.projectId) : undefined,
        personaId: data.personaId ? String(data.personaId) : undefined,
        lastMode: data.lastMode || 'fast',
        messageCount: Number(data.messageCount || messages.length),
        createdAt: toMs(data.createdAt),
        updatedAt: toMs(data.updatedAt),
        messages,
      });
    }

    const [projSnap, memSnap, personaSnap, promptSnap, assetSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', uid, 'projects'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'memories'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'personas'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'prompts'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'studioAssets'), where('ownerId', '==', uid))),
    ]);

    return {
      chats,
      projects: projSnap.docs.map((d) => ({
        id: d.id,
        name: String(d.data().name || ''),
        description: String(d.data().description || ''),
        instructions: String(d.data().instructions || ''),
        createdAt: toMs(d.data().createdAt),
        updatedAt: toMs(d.data().updatedAt),
      })),
      memories: memSnap.docs.map((d) => ({
        id: d.id,
        category: String(d.data().category || 'Note'),
        content: String(d.data().content || ''),
        createdAt: toMs(d.data().createdAt),
        updatedAt: toMs(d.data().updatedAt),
      })),
      customPersonas: personaSnap.docs.map((d) => ({
        id: d.id,
        name: String(d.data().name || ''),
        role: String(d.data().role || ''),
        systemPrompt: String(d.data().systemPrompt || ''),
        createdAt: toMs(d.data().createdAt),
      })),
      customPrompts: promptSnap.docs.map((d) => ({
        id: d.id,
        title: String(d.data().title || ''),
        category: String(d.data().category || 'General'),
        body: String(d.data().body || ''),
        createdAt: toMs(d.data().createdAt),
      })),
      studioAssets: assetSnap.docs.map((d) => ({
        id: d.id,
        kind: (d.data().kind as 'image' | 'video' | 'creator') || 'image',
        title: String(d.data().title || ''),
        prompt: String(d.data().prompt || ''),
        aspectRatio: d.data().aspectRatio ? String(d.data().aspectRatio) : undefined,
        style: d.data().style ? String(d.data().style) : undefined,
        summary: d.data().summary ? String(d.data().summary) : undefined,
        createdAt: toMs(d.data().createdAt),
      })),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, chatsPath);
  }
}

export async function saveChatSessionToFirestore(uid: string, chat: ChatSession): Promise<void> {
  const chatPath = `users/${uid}/chats/${chat.id}`;
  try {
    const chatRef = doc(db, 'users', uid, 'chats', chat.id);
    await setDoc(chatRef, {
      id: chat.id,
      ownerId: uid,
      title: chat.title.slice(0, 160),
      pinned: chat.pinned,
      ...(chat.projectId ? { projectId: chat.projectId.slice(0, 128) } : {}),
      ...(chat.personaId ? { personaId: chat.personaId.slice(0, 128) } : {}),
      lastMode: chat.lastMode,
      messageCount: chat.messages.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, chatPath);
  }
}

export async function saveChatMessageToFirestore(
  uid: string,
  chatId: string,
  msg: ChatMessage
): Promise<void> {
  const msgPath = `users/${uid}/chats/${chatId}/messages/${msg.id}`;
  try {
    const msgRef = doc(db, 'users', uid, 'chats', chatId, 'messages', msg.id);
    await setDoc(msgRef, {
      id: msg.id,
      ownerId: uid,
      role: msg.role,
      content: msg.content.slice(0, 50000),
      ...(msg.modelUsed ? { modelUsed: msg.modelUsed.slice(0, 80) } : {}),
      ...(msg.speedMode ? { speedMode: msg.speedMode } : {}),
      ...(msg.citations && msg.citations.length > 0
        ? { citations: msg.citations.slice(0, 15) }
        : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, msgPath);
  }
}

export async function updateChatMetadataInFirestore(
  uid: string,
  chatId: string,
  updates: { title?: string; pinned?: boolean; lastMode?: SpeedMode; messageCount?: number }
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteChatFromFirestore(uid: string, chatId: string): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    const msgs = await getDocs(
      query(collection(db, 'users', uid, 'chats', chatId, 'messages'), where('ownerId', '==', uid))
    );
    const batch = writeBatch(db);
    msgs.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'users', uid, 'chats', chatId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertProjectToFirestore(uid: string, project: Project): Promise<void> {
  const path = `users/${uid}/projects/${project.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'projects', project.id), {
      id: project.id,
      ownerId: uid,
      name: project.name.slice(0, 100),
      description: project.description.slice(0, 500),
      instructions: project.instructions.slice(0, 4000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteProjectFromFirestore(uid: string, projectId: string): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertMemoryToFirestore(uid: string, item: MemoryItem): Promise<void> {
  const path = `users/${uid}/memories/${item.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'memories', item.id), {
      id: item.id,
      ownerId: uid,
      category: item.category.slice(0, 40),
      content: item.content.slice(0, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteMemoryFromFirestore(uid: string, memoryId: string): Promise<void> {
  const path = `users/${uid}/memories/${memoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', memoryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function savePersonaToFirestore(uid: string, persona: Persona): Promise<void> {
  const path = `users/${uid}/personas/${persona.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'personas', persona.id), {
      id: persona.id,
      ownerId: uid,
      name: persona.name.slice(0, 80),
      role: persona.role.slice(0, 80),
      systemPrompt: persona.systemPrompt.slice(0, 4000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteAllFirestoreDataForUser(uid: string): Promise<void> {
  const collections = ['chats', 'projects', 'memories', 'personas', 'prompts', 'studioAssets'];
  for (const colName of collections) {
    const path = `users/${uid}/${colName}`;
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, colName), where('ownerId', '==', uid))
      );
      for (const docSnap of snap.docs) {
        if (colName === 'chats') {
          await deleteChatFromFirestore(uid, docSnap.id);
        } else {
          await deleteDoc(docSnap.ref);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}
