import type { CSSProperties, ReactNode } from 'react';
import type { ProviderId } from '../../src/types';

export interface Ray {
  id: ProviderId;
  /** 0 leaves the strand unlit. */
  progress: number;
  tone?: string;
}

const WIDTH = 96;

/** One source splitting into a strand per row. The rows are list items `row` pixels tall. Light runs along a busy strand. */
export function Beam({ rays, row, className = '', children }: { rays: Ray[]; row: number; className?: string; children: ReactNode }) {
  const height = rays.length * row;
  return (
    <div className={`beam ${className}`}>
      <svg width={WIDTH} height={height} viewBox={`0 0 ${WIDTH} ${height}`} aria-hidden="true">
        {/* Gemini's own colours, in the order its logo has them. */}
        <linearGradient id="gemini-ray" gradientUnits="userSpaceOnUse" x1="4" x2={WIDTH}>
          <stop offset="0.2" stopColor="#08b962" />
          <stop offset="0.4" stopColor="#fabc12" />
          <stop offset="0.6" stopColor="#f94543" />
          <stop offset="0.85" stopColor="#3186ff" />
        </linearGradient>
        {rays.map(({ id, progress, tone }, i) => {
          const y = i * row + row / 2;
          const d = `M4 ${height / 2} C ${WIDTH * 0.58} ${height / 2}, ${WIDTH * 0.42} ${y}, ${WIDTH} ${y}`;
          return (
            <g key={id} className={tone} data-p={id} data-empty={progress === 0 || undefined} style={{ '--p': progress, '--i': i } as CSSProperties}>
              <path d={d} className="track" />
              <path d={d} className="fill" pathLength={1} />
              {tone === 'busy' && <path d={d} className="pulse" pathLength={1} />}
            </g>
          );
        })}
        <circle className="halo" cx="5" cy={height / 2} r="4" />
        <circle cx="5" cy={height / 2} r="4" />
      </svg>
      <ul>{children}</ul>
    </div>
  );
}
