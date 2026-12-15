import React, { useState } from 'react';
import { Check, Edit2, FileText, FolderPlus, Pin, Plus, Search, Trash2, UserPlus } from 'lucide-react';
import type { ChatSession, Persona, Project, PromptTemplate } from '../types/ghost';
import { triggerHaptic } from '../lib/clientUtils';

interface HistoryProjectsViewProps {
  chats: ChatSession[];
  activeChatId: string | null;
  onSelectChat: (chatId: string) => void;
  onTogglePinChat: (chatId: string) => void;
  onRenameChat: (chatId: string, title: string) => void;
  onDeleteChat: (chatId: string) => void;
  projects: Project[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onCreateProject: (project: { name: string; description: string; instructions: string }) => void;
  onDeleteProject: (id: string) => void;
  personas: Persona[];
  activePersonaId: string;
  onSelectPersona: (id: string) => void;
  onCreatePersona: (persona: { name: string; role: string; systemPrompt: string }) => void;
  promptTemplates: PromptTemplate[];
  onCreatePromptTemplate: (tpl: { title: string; category: string; body: string }) => void;
  onUsePromptTemplate: (body: string) => void;
}

export const HistoryProjectsView: React.FC<HistoryProjectsViewProps> = ({
  chats,
  activeChatId,
  onSelectChat,
  onTogglePinChat,
  onRenameChat,
  onDeleteChat,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  personas,
  activePersonaId,
  onSelectPersona,
  onCreatePersona,
  promptTemplates,
  onCreatePromptTemplate,
  onUsePromptTemplate,
}) => {
  const [tab, setTab] = useState<'chats' | 'projects' | 'personas'>('chats');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const escapeHtml = (str: string): string => {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };

  const exportChatSessionToPdf = (session: ChatSession) => {
    const safeSlug = session.title.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'chat_session';
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(session.title)} - @GHOST AI</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #111; max-width: 800px; margin: 40px auto; padding: 0 20px; }
    h1 { font-size: 24px; border-bottom: 2px solid #2563eb; padding-bottom: 8px; margin-bottom: 4px; }
    .meta { color: #666; font-size: 13px; margin-bottom: 30px; }
    .message { margin-bottom: 20px; padding: 14px 18px; border-radius: 12px; }
    .user { background: #f3f4f6; border-left: 4px solid #4b5563; }
    .assistant { background: #eff6ff; border-left: 4px solid #2563eb; }
    .role { font-weight: bold; font-size: 13px; margin-bottom: 6px; color: #374151; }
    .content { white-space: pre-wrap; font-size: 14px; }
    .citations { margin-top: 8px; font-size: 12px; color: #4b5563; }
    @media print { body { margin: 20px; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(session.title)}</h1>
  <div class="meta">Exported from @GHOST AI · ${new Date(session.updatedAt).toLocaleString()} · ${session.messages.length} messages</div>
  ${session.messages
    .map(
      (m) => `
    <div class="message ${m.role === 'user' ? 'user' : 'assistant'}">
      <div class="role">${m.role === 'user' ? 'You' : '@GHOST AI'}${m.modelUsed ? ` (${escapeHtml(m.modelUsed)})` : ''}</div>
      <div class="content">${escapeHtml(m.content)}</div>
      ${
        m.citations && m.citations.length > 0
          ? `<div class="citations"><strong>Sources:</strong><ul>${m.citations
              .map((c) => `<li><a href="${escapeHtml(c.uri)}" target="_blank">${escapeHtml(c.title || c.uri)}</a></li>`)
              .join('')}</ul></div>`
          : ''
      }
    </div>
  `
    )
    .join('')}
  <script>
    window.onload = function() {
      window.print();
    };
  </script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (!win) {
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeSlug}.html`;
      a.click();
    }
  };

  // New project form
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projInstr, setProjInstr] = useState('');

  // New persona form
  const [perName, setPerName] = useState('');
  const [perRole, setPerRole] = useState('');
  const [perPrompt, setPerPrompt] = useState('');

  // New template form
  const [tplTitle, setTplTitle] = useState('');
  const [tplCat, setTplCat] = useState('Custom');
  const [tplBody, setTplBody] = useState('');

  const filteredChats = chats
    .filter((c) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">
          History, Projects & Personas
        </h1>
        <p className="mt-1 text-sm text-[#9A9AB0]">
          Search saved conversations, group work into projects, or craft custom personas and prompt templates.
        </p>
      </div>

      {/* Tab Switcher */}
      <div className="inline-flex rounded-2xl border border-[#24242F] bg-[#14141C] p-1.5">
        {(
          [
            { id: 'chats', label: `Chats (${chats.length})` },
            { id: 'projects', label: `Projects (${projects.length})` },
            { id: 'personas', label: 'Personas & Prompts' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-medium transition-colors ${
              tab === t.id
                ? 'ghost-gradient text-white'
                : 'text-[#9A9AB0] hover:text-[#EDEDF5]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'chats' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#9A9AB0]" />
            <label htmlFor="history-search" className="sr-only">
              Search chat history by title
            </label>
            <input
              id="history-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chat sessions by title..."
              className="min-h-[46px] w-full rounded-2xl border border-[#24242F] bg-[#14141C] pl-10 pr-4 text-sm text-[#EDEDF5] placeholder-[#9A9AB0] focus:border-violet-500 focus:outline-none"
            />
          </div>

          {filteredChats.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[#24242F] bg-[#14141C] p-8 text-center text-sm text-[#9A9AB0]">
              No matching conversations found.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredChats.map((chat) => (
                <div
                  key={chat.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 transition-colors ${
                    chat.id === activeChatId
                      ? 'border-violet-500/50 bg-[#1A1A24]'
                      : 'border-[#24242F] bg-[#14141C]'
                  }`}
                >
                  {editingChatId === chat.id ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        className="min-h-[40px] flex-1 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-sm text-[#EDEDF5]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (renameDraft.trim()) {
                            onRenameChat(chat.id, renameDraft.trim());
                          }
                          setEditingChatId(null);
                        }}
                        aria-label="Save chat title"
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl ghost-gradient text-white"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        onSelectChat(chat.id);
                      }}
                      className="min-w-[200px] flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        {chat.pinned && <Pin className="h-3.5 w-3.5 text-cyan-400" />}
                        <span className="font-medium text-[#EDEDF5]">{chat.title}</span>
                      </div>
                      <div className="mt-1 text-xs text-[#9A9AB0]">
                        {chat.messages.length} messages · {chat.lastMode} mode ·{' '}
                        {new Date(chat.updatedAt).toLocaleDateString()}
                      </div>
                    </button>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        onTogglePinChat(chat.id);
                      }}
                      aria-label={chat.pinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
                      className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#24242F] ${
                        chat.pinned ? 'text-cyan-300' : 'text-[#9A9AB0] hover:text-white'
                      }`}
                    >
                      <Pin className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic();
                        exportChatSessionToPdf(chat);
                      }}
                      aria-label={`Export ${chat.title} to PDF`}
                      title="Export to PDF"
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#24242F] text-[#9A9AB0] hover:text-cyan-300"
                    >
                      <FileText className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChatId(chat.id);
                        setRenameDraft(chat.title);
                      }}
                      aria-label={`Rename ${chat.title}`}
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#24242F] text-[#9A9AB0] hover:text-white"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(12);
                        onDeleteChat(chat.id);
                      }}
                      aria-label={`Delete ${chat.title}`}
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#24242F] text-[#9A9AB0] hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'projects' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-5">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-[#EDEDF5]">
              <FolderPlus className="h-4 w-4 text-cyan-400" />
              <span>Create Project</span>
            </div>
            <input
              type="text"
              value={projName}
              onChange={(e) => setProjName(e.target.value)}
              placeholder="Project name (e.g., Q4 Mobile Launch)"
              className="min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-sm text-[#EDEDF5]"
            />
            <input
              type="text"
              value={projDesc}
              onChange={(e) => setProjDesc(e.target.value)}
              placeholder="Short description"
              className="min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-sm text-[#EDEDF5]"
            />
            <textarea
              rows={3}
              value={projInstr}
              onChange={(e) => setProjInstr(e.target.value)}
              placeholder="Project-level system instructions applied to every chat in this project..."
              className="w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs text-[#EDEDF5]"
            />
            <button
              type="button"
              disabled={!projName.trim()}
              onClick={() => {
                onCreateProject({
                  name: projName.trim(),
                  description: projDesc.trim(),
                  instructions: projInstr.trim(),
                });
                setProjName('');
                setProjDesc('');
                setProjInstr('');
                triggerHaptic(10);
              }}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient text-sm font-semibold text-white disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              <span>Save Project</span>
            </button>
          </div>

          <div className="space-y-3 lg:col-span-7">
            {projects.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const linkedCount = chats.filter((c) => c.projectId === proj.id).length;
              return (
                <div
                  key={proj.id}
                  className={`rounded-2xl border p-4 ${
                    isActive
                      ? 'border-cyan-500/50 bg-[#1A1A24]'
                      : 'border-[#24242F] bg-[#14141C]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-[#EDEDF5]">{proj.name}</div>
                      <p className="mt-1 text-xs text-[#9A9AB0]">{proj.description}</p>
                      <div className="mt-2 text-xs text-cyan-300">
                        {linkedCount} linked chats
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectProject(isActive ? '' : proj.id)}
                        className="min-h-[38px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-[#EDEDF5]"
                      >
                        {isActive ? 'Active' : 'Set Active'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(proj.id)}
                        aria-label={`Delete project ${proj.name}`}
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-[#24242F] text-[#9A9AB0] hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'personas' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
              Personas
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {personas.map((p) => {
                const active = p.id === activePersonaId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPersona(p.id)}
                    className={`rounded-2xl border p-3.5 text-left transition-colors ${
                      active
                        ? 'border-violet-500 bg-violet-950/30'
                        : 'border-[#24242F] bg-[#14141C] hover:border-violet-500/40'
                    }`}
                  >
                    <div className="text-sm font-semibold text-[#EDEDF5]">{p.name}</div>
                    <div className="mt-0.5 text-xs text-cyan-300">{p.role}</div>
                    <p className="mt-1.5 text-xs text-[#9A9AB0] line-clamp-2">
                      {p.systemPrompt}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5 rounded-3xl border border-[#24242F] bg-[#14141C] p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#EDEDF5]">
                <UserPlus className="h-4 w-4 text-cyan-400" />
                <span>Create Custom Persona</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={perName}
                  onChange={(e) => setPerName(e.target.value)}
                  placeholder="Name (e.g., Rust Mentor)"
                  className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                />
                <input
                  type="text"
                  value={perRole}
                  onChange={(e) => setPerRole(e.target.value)}
                  placeholder="Role (e.g., Compiler Coach)"
                  className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                />
              </div>
              <textarea
                rows={2}
                value={perPrompt}
                onChange={(e) => setPerPrompt(e.target.value)}
                placeholder="System instructions for this persona..."
                className="w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs text-[#EDEDF5]"
              />
              <button
                type="button"
                disabled={!perName.trim() || !perPrompt.trim()}
                onClick={() => {
                  onCreatePersona({
                    name: perName.trim(),
                    role: perRole.trim() || 'Custom',
                    systemPrompt: perPrompt.trim(),
                  });
                  setPerName('');
                  setPerRole('');
                  setPerPrompt('');
                }}
                className="min-h-[44px] w-full rounded-xl ghost-gradient text-xs font-semibold text-white disabled:opacity-40"
              >
                Add Persona
              </button>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-6">
            <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
              Prompt Library
            </h2>
            <div className="space-y-2.5">
              {promptTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-start justify-between gap-3 rounded-2xl border border-[#24242F] bg-[#14141C] p-3.5"
                >
                  <div>
                    <div className="text-sm font-medium text-[#EDEDF5]">{tpl.title}</div>
                    <div className="mt-0.5 text-[11px] text-cyan-300">{tpl.category}</div>
                    <p className="mt-1 text-xs text-[#9A9AB0]">{tpl.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUsePromptTemplate(tpl.body)}
                    className="min-h-[38px] shrink-0 rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
                  >
                    Use
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2.5 rounded-3xl border border-[#24242F] bg-[#14141C] p-4">
              <div className="text-sm font-semibold text-[#EDEDF5]">Save Prompt Template</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={tplTitle}
                  onChange={(e) => setTplTitle(e.target.value)}
                  placeholder="Template title"
                  className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                />
                <input
                  type="text"
                  value={tplCat}
                  onChange={(e) => setTplCat(e.target.value)}
                  placeholder="Category"
                  className="min-h-[42px] rounded-xl border border-[#24242F] bg-[#0A0A0F] px-3 text-xs text-[#EDEDF5]"
                />
              </div>
              <textarea
                rows={2}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                placeholder="Prompt body..."
                className="w-full rounded-xl border border-[#24242F] bg-[#0A0A0F] p-3 text-xs text-[#EDEDF5]"
              />
              <button
                type="button"
                disabled={!tplTitle.trim() || !tplBody.trim()}
                onClick={() => {
                  onCreatePromptTemplate({
                    title: tplTitle.trim(),
                    category: tplCat.trim() || 'Custom',
                    body: tplBody.trim(),
                  });
                  setTplTitle('');
                  setTplBody('');
                }}
                className="min-h-[44px] w-full rounded-xl border border-[#24242F] bg-[#1A1A24] text-xs font-semibold text-[#EDEDF5] hover:border-violet-500/40 disabled:opacity-40"
              >
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
