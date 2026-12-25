import type { BountyApi } from '../hooks/useCipherBounty.ts'

export function Feedback({ api }: { api: BountyApi }) {
  const { actionError, actionNote, busy } = api
  if (!actionError && !actionNote && !busy) return null
  return (
    <div className="feedback-stack">
      {busy && (
        <div className="feedback feedback-busy" role="status">
          <span className="spinner" />
          <span>
            <strong>{busy}</strong> — confirm in your wallet if prompted, waiting for the transaction…
          </span>
        </div>
      )}
      {actionError && (
        <div className="feedback feedback-error" role="alert">
          <div className="feedback-body">
            <strong>{actionError.title}</strong>
            {actionError.detail && <span className="feedback-detail mono">{actionError.detail}</span>}
          </div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={api.clearFeedback} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}
      {actionNote && !busy && (
        <div className="feedback feedback-ok" role="status">
          <div className="feedback-body">
            <strong>{actionNote}</strong>
          </div>
          <button type="button" className="icon-btn icon-btn-sm" onClick={api.clearFeedback} aria-label="Dismiss message">
            ×
          </button>
        </div>
      )}
    </div>
  )
}
