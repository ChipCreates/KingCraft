import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode, Search } from 'lucide-react';
import { WORKSPACE_FILES, WorkspaceFile } from '../engine/rustFiles';
import { ArchitectureView } from './ArchitectureView';

const CRATE_GROUPS: { key: WorkspaceFile['crate']; label: string }[] = [
  { key: 'chess-tutor', label: 'crates/chess-tutor' },
  { key: 'chess-store', label: 'crates/chess-store' },
  { key: 'lessons', label: 'lessons/' },
  { key: 'chess-opponent', label: 'crates/chess-opponent' },
  { key: 'chess-wasm', label: 'crates/chess-wasm' },
  { key: 'chess-engine', label: 'crates/chess-engine' },
  { key: 'chess-cli', label: 'crates/chess-cli' },
  { key: 'chess-core', label: 'crates/chess-core' },
  { key: 'workspace', label: 'Workspace root' },
];

export const RustSourceView: React.FC = () => {
  const [subView, setSubView] = useState<'files' | 'architecture'>('files');
  const [selectedId, setSelectedId] = useState<string>('tutor-schema-rs');
  const [query, setQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selectedFile = useMemo(
    () => WORKSPACE_FILES.find((f) => f.id === selectedId) ?? WORKSPACE_FILES[0],
    [selectedId]
  );

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return WORKSPACE_FILES;
    return WORKSPACE_FILES.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.content.toLowerCase().includes(q)
    );
  }, [query]);

  const lines = useMemo(() => selectedFile.content.split('\n'), [selectedFile]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(selectedFile.content);
    setCopiedId(selectedFile.id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleDownloadSingle = () => {
    const filename = selectedFile.path.split('/').pop() ?? 'file.rs';
    const blob = new Blob([selectedFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="inline-flex items-center gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setSubView('files')}
          className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
            subView === 'files'
              ? 'bg-[#E5B84B] text-[#1E1404]'
              : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
          }`}
        >
          Workspace Source Files
        </button>
        <button
          type="button"
          onClick={() => setSubView('architecture')}
          className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
            subView === 'architecture'
              ? 'bg-[#E5B84B] text-[#1E1404]'
              : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
          }`}
        >
          Architecture &amp; Dependencies
        </button>
      </div>

      {subView === 'architecture' ? (
        <ArchitectureView />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-4 items-start">
          {/* Left file explorer */}
          <aside className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-4">
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-[#F2F5FA] mb-2">Workspace Files</h2>
              <div className="relative">
                <Search className="w-4 h-4 text-[#B4C0D4] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter files or symbols..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] placeholder:text-[#647696] focus:outline-none focus:border-[#E5B84B]"
                />
              </div>
            </div>

            <div className="space-y-4 max-h-[640px] overflow-y-auto pr-1">
              {CRATE_GROUPS.map((group) => {
                const items = filteredFiles.filter((f) => f.crate === group.key);
                if (items.length === 0) return null;
                return (
                  <div key={group.key}>
                    <div className="text-xs font-semibold text-[#B4C0D4] px-2 mb-1.5">
                      {group.label}
                    </div>
                    <div className="space-y-0.5">
                      {items.map((file) => {
                        const active = file.id === selectedFile.id;
                        const shortName = file.path.replace(/^crates\/[^/]+\//, '');
                        return (
                          <button
                            key={file.id}
                            type="button"
                            onClick={() => setSelectedId(file.id)}
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#17243D] text-[#E5B84B] border border-[#E5B84B] font-semibold'
                                : 'text-[#F2F5FA] border border-transparent hover:bg-[#17243D]/70'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FileCode
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  active ? 'text-[#E5B84B]' : 'text-[#9BB4D8]'
                                }`}
                              />
                              <span className="font-mono truncate">{shortName}</span>
                            </span>
                            <span className="text-[11px] shrink-0 tabular-nums text-[#B4C0D4]">
                              {file.content.split('\n').length}L
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {filteredFiles.length === 0 && (
                <p className="text-xs text-[#B4C0D4] px-2 py-4">
                  No files match &ldquo;{query}&rdquo;.
                </p>
              )}
            </div>
          </aside>

          {/* Right source reader */}
          <section className="bg-[#111B2E] border border-[#2B3B59] rounded-xl overflow-hidden min-w-0">
            <div className="px-5 py-4 border-b border-[#2B3B59] flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-[#B4C0D4] mb-1">
                  <span className="text-[#E5B84B] font-semibold">{selectedFile.phase}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedFile.crate}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{lines.length} lines</span>
                  <span aria-hidden="true">·</span>
                  <span>MIT License</span>
                </div>
                <h2 className="text-base font-mono font-semibold text-[#F2F5FA] truncate">
                  {selectedFile.path}
                </h2>
                <p className="text-xs text-[#B4C0D4] mt-1 max-w-3xl leading-relaxed">
                  {selectedFile.summary}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedId === selectedFile.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy File
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSingle}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1E1404] bg-[#E5B84B] border border-[#9C6D16] rounded-lg hover:bg-[#E5B84B]/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save
                </button>
              </div>
            </div>

            <div className="bg-[#080D18] text-[#F2F5FA] overflow-x-auto max-h-[680px] overflow-y-auto">
              <table className="w-full border-collapse text-xs font-mono leading-relaxed">
                <tbody>
                  {lines.map((line, idx) => (
                    <tr key={idx} className="hover:bg-[#111B2E]">
                      <td className="select-none text-right pr-4 pl-4 py-0 text-[#647696] w-12 align-top tabular-nums border-r border-[#2B3B59]/60">
                        {idx + 1}
                      </td>
                      <td className="pl-4 pr-6 py-0 whitespace-pre text-[#F2F5FA]">
                        {line.length === 0 ? ' ' : line}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
