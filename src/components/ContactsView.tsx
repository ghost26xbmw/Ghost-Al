import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Edit3,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  WORKSPACE_TOKEN_EVENT,
} from '../lib/firebase';
import {
  createGoogleContact,
  deleteGoogleContact,
  fetchDirectoryContacts,
  fetchMyContacts,
  fetchMyProfile,
  fetchOtherContacts,
  PeopleAuthExpiredError,
  searchGoogleContacts,
  updateGoogleContact,
  type ContactDraft,
  type ContactEntry,
} from '../lib/googleContacts';
import { SignInDiagnostics } from './SignInDiagnostics';
import type { AuthErrorDiagnosis } from '../utils/authErrors';
import { triggerHaptic } from '../lib/clientUtils';

type ContactsTab = 'connections' | 'other' | 'directory' | 'profile';

interface PendingMutation {
  kind: 'create' | 'update' | 'delete';
  title: string;
  description: string;
  confirmLabel: string;
  targetResourceName?: string;
  targetEtag?: string;
  draft?: ContactDraft;
}

interface ContactsViewProps {
  user: { uid: string; email: string | null; displayName: string | null } | null;
  onGoogleSignIn: () => Promise<void>;
  authLoading: boolean;
  authError: AuthErrorDiagnosis | null;
  onAskGhostWithContact: (summaryPrompt: string) => void;
}

const EMPTY_DRAFT: ContactDraft = {
  givenName: '',
  familyName: '',
  email: '',
  phone: '',
  organization: '',
  jobTitle: '',
};

const OfficialGoogleSignInButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, disabled = false, label = 'Sign in with Google' }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    data-testid="contacts-google-signin-btn"
    className="gsi-material-button inline-flex min-h-[44px] items-center justify-center gap-3 rounded-xl border border-[#747775] bg-white px-4 py-2 text-sm font-medium text-[#1F1F1F] shadow-sm transition hover:bg-[#F8F9FA] active:bg-[#E8EAED] disabled:opacity-50"
  >
    <span className="h-[18px] w-[18px] shrink-0" aria-hidden="true">
      <svg
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        style={{ display: 'block', width: '100%', height: '100%' }}
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
        <path fill="none" d="M0 0h48v48H0z" />
      </svg>
    </span>
    <span>{disabled ? 'Signing in...' : label}</span>
  </button>
);

export const ContactsView: React.FC<ContactsViewProps> = ({
  user,
  onGoogleSignIn,
  authLoading,
  authError,
  onAskGhostWithContact,
}) => {
  const [accessToken, setAccessToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [activeTab, setActiveTab] = useState<ContactsTab>('connections');
  const [searchQuery, setSearchQuery] = useState('');
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const [profile, setProfile] = useState<ContactEntry | null>(null);
  const [selectedContact, setSelectedContact] = useState<ContactEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<ContactEntry | null>(null);
  const [draft, setDraft] = useState<ContactDraft>(EMPTY_DRAFT);
  const [pendingMutation, setPendingMutation] = useState<PendingMutation | null>(null);
  const [mutating, setMutating] = useState(false);

  useEffect(() => {
    const syncToken = () => setAccessToken(getWorkspaceAccessToken());
    window.addEventListener(WORKSPACE_TOKEN_EVENT, syncToken);
    return () => window.removeEventListener(WORKSPACE_TOKEN_EVENT, syncToken);
  }, []);

  const loadData = useCallback(
    async (tab: ContactsTab, queryText: string) => {
      const token = getWorkspaceAccessToken();
      if (!token) {
        setAccessToken(null);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        if (tab === 'profile') {
          const me = await fetchMyProfile(token);
          setProfile(me);
        } else if (tab === 'other') {
          const list = await fetchOtherContacts(token);
          setContacts(list);
          setSelectedContact((prev) =>
            prev ? list.find((c) => c.resourceName === prev.resourceName) ?? list[0] ?? null : list[0] ?? null
          );
        } else if (tab === 'directory') {
          const list = await fetchDirectoryContacts(token);
          setContacts(list);
          setSelectedContact((prev) =>
            prev ? list.find((c) => c.resourceName === prev.resourceName) ?? list[0] ?? null : list[0] ?? null
          );
        } else {
          const list = queryText.trim()
            ? await searchGoogleContacts(token, queryText)
            : await fetchMyContacts(token);
          setContacts(list);
          setSelectedContact((prev) =>
            prev ? list.find((c) => c.resourceName === prev.resourceName) ?? list[0] ?? null : list[0] ?? null
          );
        }
      } catch (err) {
        if (err instanceof PeopleAuthExpiredError) {
          clearWorkspaceAccessToken();
          setAccessToken(null);
        }
        setErrorMsg(err instanceof Error ? err.message : 'Could not load Google Contacts.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (accessToken) {
      void loadData(activeTab, '');
    }
  }, [accessToken, activeTab, loadData]);

  const handleOpenCreate = () => {
    setEditingTarget(null);
    setDraft(EMPTY_DRAFT);
    setEditorOpen(true);
  };

  const handleOpenEdit = (contact: ContactEntry) => {
    setEditingTarget(contact);
    setDraft({
      givenName: contact.givenName || contact.displayName,
      familyName: contact.familyName,
      email: contact.emails[0] || '',
      phone: contact.phones[0] || '',
      organization: contact.organization,
      jobTitle: contact.jobTitle,
    });
    setEditorOpen(true);
  };

  const handleEditorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.givenName.trim() && !draft.email.trim() && !draft.phone.trim()) return;
    const fullName = [draft.givenName.trim(), draft.familyName.trim()].filter(Boolean).join(' ') || draft.email.trim() || draft.phone.trim();

    if (editingTarget) {
      setPendingMutation({
        kind: 'update',
        title: `Update contact "${editingTarget.displayName}"?`,
        description: `This will save changes to "${fullName}" (email: ${draft.email || 'none'}, phone: ${draft.phone || 'none'}) in your Google Contacts.`,
        confirmLabel: 'Confirm Update',
        targetResourceName: editingTarget.resourceName,
        targetEtag: editingTarget.etag,
        draft: { ...draft },
      });
    } else {
      setPendingMutation({
        kind: 'create',
        title: `Create contact "${fullName}"?`,
        description: `This will add "${fullName}" (email: ${draft.email || 'none'}, phone: ${draft.phone || 'none'}) to your Google Contacts.`,
        confirmLabel: 'Confirm Create',
        draft: { ...draft },
      });
    }
  };

  const handleRequestDelete = (contact: ContactEntry) => {
    setPendingMutation({
      kind: 'delete',
      title: `Permanently delete "${contact.displayName}"?`,
      description: `This will permanently remove "${contact.displayName}" from your Google Contacts. This action cannot be undone.`,
      confirmLabel: 'Delete Contact',
      targetResourceName: contact.resourceName,
    });
  };

  const handleExecuteConfirmedMutation = async () => {
    if (!pendingMutation) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setPendingMutation(null);
      setAccessToken(null);
      return;
    }

    setMutating(true);
    setErrorMsg(null);
    try {
      if (pendingMutation.kind === 'create' && pendingMutation.draft) {
        const created = await createGoogleContact(token, pendingMutation.draft);
        setContacts((prev) => [created, ...prev]);
        setSelectedContact(created);
        setEditorOpen(false);
      } else if (
        pendingMutation.kind === 'update' &&
        pendingMutation.targetResourceName &&
        pendingMutation.draft
      ) {
        const updated = await updateGoogleContact(
          token,
          pendingMutation.targetResourceName,
          pendingMutation.targetEtag,
          pendingMutation.draft
        );
        setContacts((prev) =>
          prev.map((c) => (c.resourceName === updated.resourceName ? updated : c))
        );
        setSelectedContact(updated);
        setEditorOpen(false);
      } else if (pendingMutation.kind === 'delete' && pendingMutation.targetResourceName) {
        await deleteGoogleContact(token, pendingMutation.targetResourceName);
        setContacts((prev) =>
          prev.filter((c) => c.resourceName !== pendingMutation.targetResourceName)
        );
        setSelectedContact((prev) =>
          prev?.resourceName === pendingMutation.targetResourceName ? null : prev
        );
      }
      triggerHaptic(10);
      setPendingMutation(null);
    } catch (err) {
      if (err instanceof PeopleAuthExpiredError) {
        clearWorkspaceAccessToken();
        setAccessToken(null);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Contact update failed.');
      setPendingMutation(null);
    } finally {
      setMutating(false);
    }
  };

  const handleSendContactToChat = (contact: ContactEntry) => {
    const lines = [
      `Contact details from Google Contacts:`,
      `- Name: ${contact.displayName}`,
      contact.emails.length ? `- Email: ${contact.emails.join(', ')}` : '',
      contact.phones.length ? `- Phone: ${contact.phones.join(', ')}` : '',
      contact.organization
        ? `- Organization: ${contact.organization}${contact.jobTitle ? ` (${contact.jobTitle})` : ''}`
        : '',
      contact.addresses.length ? `- Address: ${contact.addresses.join('; ')}` : '',
      `\nHelp me draft a message or follow-up for ${contact.displayName}.`,
    ].filter(Boolean);
    onAskGhostWithContact(lines.join('\n'));
  };

  if (!accessToken) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 md:px-6">
        <div className="rounded-3xl border border-[#24242F] bg-[#14141C] p-6 md:p-8 space-y-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl ghost-gradient text-white">
            <Users className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Google Contacts</h1>
            <p className="mt-2 text-sm leading-relaxed text-[#9A9AB0]">
              {user
                ? 'Authorize Google Contacts access for this session to browse, search, create, update, or organize contacts with your permission.'
                : 'Sign in with Google to view your contacts, other contacts, Workspace directory, and profile details with your permission.'}
            </p>
          </div>

          <SignInDiagnostics diagnosis={authError} />

          <div className="flex flex-wrap items-center gap-3">
            <OfficialGoogleSignInButton
              disabled={authLoading}
              onClick={() => void onGoogleSignIn()}
              label={user ? 'Authorize Google Contacts' : 'Sign in with Google'}
            />
          </div>

          <p className="text-xs text-[#9A9AB0]">
            Your Google Contacts access token is kept strictly in memory for the active session and cleared automatically on sign-out.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Google Contacts</h1>
          <p className="mt-1 text-xs text-[#9A9AB0]">
            Browse, search, edit, and reference your Google Contacts inside @GHOST AI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData(activeTab, searchQuery)}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#14141C] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl ghost-gradient px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
            <span>New Contact</span>
          </button>
        </div>
      </div>

      {/* Category Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#14141C] p-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'connections', label: 'My Contacts' },
              { id: 'other', label: 'Other Contacts' },
              { id: 'directory', label: 'Directory' },
              { id: 'profile', label: 'My Profile' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] rounded-xl px-3.5 text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? 'ghost-gradient text-white'
                  : 'border border-[#24242F] bg-[#0A0A0F] text-[#9A9AB0] hover:text-[#EDEDF5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'connections' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadData('connections', searchQuery);
            }}
            className="flex w-full items-center gap-2 sm:w-72"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9A9AB0]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search contacts..."
                className="min-h-[38px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] pl-8 pr-3 text-xs text-[#EDEDF5] placeholder-[#9A9AB0]"
              />
            </div>
            <button
              type="submit"
              className="min-h-[38px] rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
            >
              Go
            </button>
          </form>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {activeTab === 'profile' ? (
        <section className="rounded-3xl border border-[#24242F] bg-[#14141C] p-6">
          {loading || !profile ? (
            <div className="text-xs text-[#9A9AB0]">
              {loading ? 'Loading Google profile...' : 'Profile details unavailable.'}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                {profile.photoUrl ? (
                  <img
                    src={profile.photoUrl}
                    alt={profile.displayName}
                    className="h-14 w-14 rounded-2xl object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl ghost-gradient text-lg font-bold text-white">
                    {profile.displayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div>
                  <h2 className="font-display text-lg font-bold text-[#EDEDF5]">
                    {profile.displayName}
                  </h2>
                  <p className="text-xs text-cyan-300 flex items-center gap-1.5">
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>Google Account Profile</span>
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {profile.emails.length > 0 && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Emails</div>
                    <div className="mt-1 text-[#EDEDF5]">{profile.emails.join(', ')}</div>
                  </div>
                )}
                {profile.phones.length > 0 && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Phone Numbers</div>
                    <div className="mt-1 text-[#EDEDF5]">{profile.phones.join(', ')}</div>
                  </div>
                )}
                {profile.organization && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Organization</div>
                    <div className="mt-1 text-[#EDEDF5]">
                      {profile.organization}
                      {profile.jobTitle ? ` · ${profile.jobTitle}` : ''}
                    </div>
                  </div>
                )}
                {profile.addresses.length > 0 && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Addresses</div>
                    <div className="mt-1 text-[#EDEDF5]">{profile.addresses.join('; ')}</div>
                  </div>
                )}
                {profile.birthday && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Birthday</div>
                    <div className="mt-1 text-[#EDEDF5]">{profile.birthday}</div>
                  </div>
                )}
                {profile.gender && (
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="text-[#9A9AB0]">Gender</div>
                    <div className="mt-1 text-[#EDEDF5]">{profile.gender}</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Contacts List */}
          <div className="lg:col-span-5 rounded-3xl border border-[#24242F] bg-[#14141C] p-3 space-y-1.5 max-h-[540px] overflow-y-auto">
            {loading ? (
              <div className="p-4 text-xs text-[#9A9AB0]">Loading contacts...</div>
            ) : contacts.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#9A9AB0]">
                No contacts found in this view.
              </div>
            ) : (
              contacts.map((contact) => {
                const isSelected = selectedContact?.resourceName === contact.resourceName;
                return (
                  <button
                    key={contact.resourceName || contact.displayName}
                    type="button"
                    onClick={() => setSelectedContact(contact)}
                    className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-cyan-500/60 bg-[#1A1A24]'
                        : 'border-transparent bg-[#0A0A0F] hover:border-[#24242F]'
                    }`}
                  >
                    {contact.photoUrl ? (
                      <img
                        src={contact.photoUrl}
                        alt={contact.displayName}
                        className="h-9 w-9 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1A1A24] text-xs font-bold text-cyan-300">
                        {contact.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#EDEDF5]">
                        {contact.displayName}
                      </div>
                      <div className="truncate text-[11px] text-[#9A9AB0]">
                        {contact.emails[0] || contact.phones[0] || contact.organization || 'No email/phone'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Contact Details */}
          <div className="lg:col-span-7 rounded-3xl border border-[#24242F] bg-[#14141C] p-5">
            {!selectedContact ? (
              <div className="flex h-full min-h-[220px] items-center justify-center text-xs text-[#9A9AB0]">
                Select a contact to view details or start a chat draft.
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    {selectedContact.photoUrl ? (
                      <img
                        src={selectedContact.photoUrl}
                        alt={selectedContact.displayName}
                        className="h-14 w-14 rounded-2xl object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl ghost-gradient text-lg font-bold text-white">
                        {selectedContact.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#EDEDF5]">
                        {selectedContact.displayName}
                      </h2>
                      {(selectedContact.organization || selectedContact.jobTitle) && (
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#9A9AB0]">
                          <Building2 className="h-3.5 w-3.5 text-cyan-400" />
                          <span>
                            {[selectedContact.jobTitle, selectedContact.organization]
                              .filter(Boolean)
                              .join(' at ')}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendContactToChat(selectedContact)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl ghost-gradient px-3.5 text-xs font-semibold text-white"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Ask @GHOST AI</span>
                    </button>
                    {selectedContact.source === 'connections' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(selectedContact)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#24242F] bg-[#1A1A24] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDelete(selectedContact)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 text-xs font-medium text-rose-200 hover:bg-rose-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="flex items-center gap-1.5 text-[#9A9AB0]">
                      <Mail className="h-3.5 w-3.5 text-cyan-400" />
                      <span>Email</span>
                    </div>
                    <div className="mt-1.5 break-all text-[#EDEDF5]">
                      {selectedContact.emails.length > 0
                        ? selectedContact.emails.join('\n')
                        : 'Not set'}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                    <div className="flex items-center gap-1.5 text-[#9A9AB0]">
                      <Phone className="h-3.5 w-3.5 text-cyan-400" />
                      <span>Phone</span>
                    </div>
                    <div className="mt-1.5 text-[#EDEDF5]">
                      {selectedContact.phones.length > 0
                        ? selectedContact.phones.join('\n')
                        : 'Not set'}
                    </div>
                  </div>

                  {selectedContact.addresses.length > 0 && (
                    <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                      <div className="flex items-center gap-1.5 text-[#9A9AB0]">
                        <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                        <span>Address</span>
                      </div>
                      <div className="mt-1.5 text-[#EDEDF5]">
                        {selectedContact.addresses.join('; ')}
                      </div>
                    </div>
                  )}

                  {selectedContact.birthday && (
                    <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3.5 text-xs">
                      <div className="flex items-center gap-1.5 text-[#9A9AB0]">
                        <Calendar className="h-3.5 w-3.5 text-cyan-400" />
                        <span>Birthday</span>
                      </div>
                      <div className="mt-1.5 text-[#EDEDF5]">{selectedContact.birthday}</div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Contact Modal */}
      {editorOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingTarget ? 'Edit Contact' : 'New Contact'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleEditorSubmit}
            className="w-full max-w-md rounded-3xl border border-[#24242F] bg-[#14141C] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#EDEDF5]">
                {editingTarget ? 'Edit Contact' : 'Create Google Contact'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close contact editor"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-[#9A9AB0] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="First name"
                value={draft.givenName}
                onChange={(e) => setDraft((d) => ({ ...d, givenName: e.target.value }))}
                className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              />
              <input
                type="text"
                placeholder="Last name"
                value={draft.familyName}
                onChange={(e) => setDraft((d) => ({ ...d, familyName: e.target.value }))}
                className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              />
            </div>

            <input
              type="email"
              placeholder="Email address"
              value={draft.email}
              onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
              className="min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
            />

            <input
              type="tel"
              placeholder="Phone number"
              value={draft.phone}
              onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
              className="min-h-[42px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
            />

            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Company"
                value={draft.organization}
                onChange={(e) => setDraft((d) => ({ ...d, organization: e.target.value }))}
                className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              />
              <input
                type="text"
                placeholder="Job title"
                value={draft.jobTitle}
                onChange={(e) => setDraft((d) => ({ ...d, jobTitle: e.target.value }))}
                className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="min-h-[42px] rounded-xl border border-[#24242F] px-4 text-xs text-[#9A9AB0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!draft.givenName.trim() && !draft.email.trim() && !draft.phone.trim()}
                className="min-h-[42px] rounded-xl ghost-gradient px-5 text-xs font-semibold text-white disabled:opacity-40"
              >
                {editingTarget ? 'Review Changes' : 'Review & Create'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Explicit Confirmation Modal for Any Contact Mutation (Create / Update / Delete) */}
      {pendingMutation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="contact-confirm-title"
          data-testid="contact-mutation-confirm-modal"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[#24242F] bg-[#14141C] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2.5 text-amber-300">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h2 id="contact-confirm-title" className="font-display text-base font-bold text-[#EDEDF5]">
                {pendingMutation.title}
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[#9A9AB0]">{pendingMutation.description}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={mutating}
                onClick={() => setPendingMutation(null)}
                className="min-h-[42px] rounded-xl border border-[#24242F] px-4 text-xs font-medium text-[#EDEDF5] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleExecuteConfirmedMutation()}
                className={`min-h-[42px] rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-50 ${
                  pendingMutation.kind === 'delete'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'ghost-gradient'
                }`}
              >
                {mutating ? 'Saving...' : pendingMutation.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
