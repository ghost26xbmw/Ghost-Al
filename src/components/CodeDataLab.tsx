import React, { useRef, useState } from 'react';
import { BarChart3, Code2, Play, Upload } from 'lucide-react';
import { parseCsvText, type ParsedCsvData } from '../utils/csvParser';
import { MarkdownRenderer } from './MarkdownRenderer';
import { AuthRequiredError, authorizedFetch } from '../lib/apiClient';
import { triggerHaptic } from '../lib/clientUtils';

const SAMPLE_CSV = `Month,Views,WatchHours,Subscribers,RevenueUSD
Jan,42500,3120,890,410
Feb,58900,4410,1240,625
Mar,51200,3890,1010,540
Apr,76400,5980,1890,910
May,94200,7450,2420,1280
Jun,118000,9120,3150,1640`;

export const CodeDataLab: React.FC<{ onRequireAuth?: () => void }> = ({ onRequireAuth }) => {
  const [mode, setMode] = useState<'execute' | 'debug' | 'explain' | 'analyze'>('execute');
  const [task, setTask] = useState(
    'Calculate the compound monthly growth rate and forecast the next 3 months.'
  );
  const [codeInput, setCodeInput] = useState('');
  const [csvRaw, setCsvRaw] = useState(SAMPLE_CSV);
  const [parsedCsv, setParsedCsv] = useState<ParsedCsvData>(() => parseCsvText(SAMPLE_CSV));
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{
    text: string;
    codeBlocks: { language: string; code: string }[];
    executionOutputs: { outcome: string; output: string }[];
  } | null>(null);

  const csvFileRef = useRef<HTMLInputElement>(null);

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setCsvRaw(text.slice(0, 40000));
      setParsedCsv(parseCsvText(text));
      setMode('analyze');
      triggerHaptic(8);
    } catch {
      setErrorMsg('Failed to parse CSV file.');
    }
  };

  const handleRun = async () => {
    setRunning(true);
    setErrorMsg(null);
    triggerHaptic(10);
    try {
      const res = await authorizedFetch('/api/code/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          task,
          code: codeInput,
          csvSample: mode === 'analyze' ? csvRaw.slice(0, 12000) : '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Code execution failed.');
      setResult({
        text: data.text,
        codeBlocks: data.codeBlocks ?? [],
        executionOutputs: data.executionOutputs ?? [],
      });
    } catch (err) {
      if (err instanceof AuthRequiredError) onRequireAuth?.();
      setErrorMsg(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const numericCols = parsedCsv.columns.filter((c) => c.type === 'number').slice(0, 4);
  const series = parsedCsv.numericSeries;
  const maxChartVal = series
    ? Math.max(1, ...series.points.map((p) => p.value))
    : 1;

  return (
    <div className="mx-auto max-w-5xl space-y-6 overflow-y-auto px-4 py-6 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#EDEDF5]">Code & Data Lab</h1>
          <p className="mt-1 text-sm text-[#9A9AB0]">
            Run Python with Gemini Code Execution, debug any language, or upload CSV datasets for instant charts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={csvFileRef}
            type="file"
            accept=".csv,.tsv,text/csv,text/plain"
            onChange={handleCsvUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => csvFileRef.current?.click()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#24242F] bg-[#14141C] px-4 text-xs font-medium text-[#EDEDF5] hover:border-cyan-500/40"
          >
            <Upload className="h-4 w-4 text-cyan-400" />
            <span>Upload CSV</span>
          </button>
        </div>
      </div>

      {/* Mode Switch */}
      <div className="inline-flex flex-wrap gap-1.5 rounded-2xl border border-[#24242F] bg-[#14141C] p-1.5">
        {(['execute', 'debug', 'explain', 'analyze'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`min-h-[38px] rounded-xl px-4 text-xs font-medium capitalize transition-colors ${
              mode === m
                ? 'ghost-gradient text-white'
                : 'text-[#9A9AB0] hover:text-[#EDEDF5]'
            }`}
          >
            {m === 'analyze' ? 'Analyze CSV' : m}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Task & Code Input */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-6">
          <div>
            <label htmlFor="lab-task" className="text-xs font-medium text-[#9A9AB0]">
              Instruction or Question
            </label>
            <textarea
              id="lab-task"
              rows={2}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="What should @GHOST AI compute, generate, or debug?"
              className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 text-sm text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
            />
          </div>

          {mode !== 'analyze' && (
            <div>
              <label htmlFor="lab-code" className="text-xs font-medium text-[#9A9AB0]">
                Code Snippet (Optional)
              </label>
              <textarea
                id="lab-code"
                rows={7}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="Paste TypeScript, Python, Rust, SQL, or Kotlin code..."
                className="mt-1.5 w-full rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3 font-mono text-xs text-[#EDEDF5] focus:border-violet-500 focus:outline-none"
              />
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={running}
            onClick={handleRun}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl ghost-gradient px-5 text-sm font-semibold text-white ghost-glow disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            <span>{running ? 'Running in Sandbox...' : 'Run with Gemini Code Execution'}</span>
          </button>

          {result && (
            <div className="space-y-3 border-t border-[#24242F] pt-4">
              <MarkdownRenderer
                content={result.text}
                executedCode={result.codeBlocks[0]?.code}
                executionOutput={result.executionOutputs[0]?.output}
              />
            </div>
          )}
        </div>

        {/* Right: Instant CSV Stats & Interactive Chart */}
        <div className="space-y-4 rounded-3xl border border-[#24242F] bg-[#14141C] p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-[#EDEDF5]">
                Dataset Explorer ({parsedCsv.rowCount} rows)
              </h2>
            </div>
            <Code2 className="h-4 w-4 text-[#9A9AB0]" />
          </div>

          {/* Numeric KPI Strip */}
          {numericCols.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5">
              {numericCols.map((col) => (
                <div
                  key={col.name}
                  className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-3"
                >
                  <div className="text-xs text-[#9A9AB0]">{col.name}</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-[#EDEDF5]">
                    {col.sum?.toLocaleString()}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#9A9AB0]">
                    avg {col.mean} · max {col.max}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* SVG Bar Chart */}
          {series && series.points.length > 0 && (
            <div className="rounded-2xl border border-[#24242F] bg-[#0A0A0F] p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-[#9A9AB0]">
                <span>
                  {series.valueColumn} by {series.labelColumn}
                </span>
                <span className="font-mono">n={series.points.length}</span>
              </div>
              <svg
                viewBox="0 0 420 160"
                className="h-40 w-full"
                role="img"
                aria-label={`${series.valueColumn} chart`}
              >
                <defs>
                  <linearGradient id="csvBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8B5CF6" />
                    <stop offset="100%" stopColor="#06B6D4" />
                  </linearGradient>
                </defs>
                {series.points.map((pt, idx) => {
                  const slotW = 400 / series.points.length;
                  const barW = Math.max(8, slotW - 10);
                  const barH = Math.max(4, Math.round((pt.value / maxChartVal) * 116));
                  const x = 10 + idx * slotW + (slotW - barW) / 2;
                  const y = 132 - barH;
                  return (
                    <g key={idx}>
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx="4"
                        fill="url(#csvBarGrad)"
                      />
                      <text
                        x={x + barW / 2}
                        y="150"
                        textAnchor="middle"
                        fill="#9A9AB0"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {pt.label.slice(0, 6)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {/* CSV Preview Table */}
          {parsedCsv.headers.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-[#24242F] bg-[#0A0A0F]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#24242F] text-[#9A9AB0]">
                  <tr>
                    {parsedCsv.headers.map((h) => (
                      <th key={h} className="px-3 py-2.5 font-medium whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24242F] font-mono">
                  {parsedCsv.rows.slice(0, 6).map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-[#EDEDF5] whitespace-nowrap">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
