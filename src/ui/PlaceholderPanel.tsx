import type { ComponentChildren } from 'preact';

/**
 * Session 0 placeholder panel, shown by scenes that have not been built yet. Scene owners
 * delete their use of it when they replace the placeholder scene.
 */
export function PlaceholderPanel(props: { title: string; owner: string; children?: ComponentChildren }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: '16px',
        top: '16px',
        maxWidth: '360px',
        padding: '12px 14px',
        background: 'rgba(16, 20, 30, 0.88)',
        border: '1px solid #f28c28',
        borderRadius: '6px',
        font: '13px/1.45 system-ui, sans-serif',
        pointerEvents: 'auto',
      }}
    >
      <div style={{ fontWeight: 700, letterSpacing: '0.04em', color: '#f28c28' }}>{props.title}</div>
      <div style={{ opacity: 0.7, marginBottom: '8px' }}>Placeholder. To be built by session {props.owner}.</div>
      {props.children}
    </div>
  );
}
