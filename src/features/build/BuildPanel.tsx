import type { BuildResult } from '../../shared/contracts/backend';

export function BuildPanel({
  result,
  building,
  log,
  panel,
  onPanel,
  onOpen,
}: {
  result?: BuildResult;
  building: boolean;
  log: string;
  panel: 'problems' | 'log' | null;
  onPanel: (panel: 'problems' | 'log' | null) => void;
  onOpen: (path: string, line?: number) => void;
}) {
  return (
    <div className="build-panel">
      <div className="panel-tabs">
        <button
          aria-expanded={panel === 'problems'}
          onClick={() => onPanel(panel === 'problems' ? null : 'problems')}
        >
          Problems <span className="count">{result?.diagnostics.length ?? 0}</span>
        </button>
        <button
          aria-expanded={panel === 'log'}
          onClick={() => onPanel(panel === 'log' ? null : 'log')}
        >
          Build log
        </button>
        <span className="panel-status">
          {building
            ? 'Building locally…'
            : result
              ? `${result.status} · ${(result.elapsedMs / 1000).toFixed(2)} s`
              : 'Ready when you are'}
        </span>
      </div>
      {panel === 'log' && (
        <pre className="build-log" tabIndex={0}>
          {log || 'Compiler output will appear here.'}
        </pre>
      )}
      {panel === 'problems' && (
        <div className="problems">
          {result?.diagnostics.length ? (
            result.diagnostics.map((diagnostic, index) => (
              <button key={index} onClick={() => onOpen(diagnostic.path, diagnostic.line)}>
                <span>
                  {diagnostic.path}:{diagnostic.line}
                </span>
                {diagnostic.message}
              </button>
            ))
          ) : (
            <p>No compiler diagnostics.</p>
          )}
        </div>
      )}
    </div>
  );
}
