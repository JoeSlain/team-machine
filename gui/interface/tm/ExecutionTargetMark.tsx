const PLUG = 'M9 2v6m6-6v6M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v5'

// outlined, it stays readable drawn small over a machine's initials
export function ExecutionTargetMark({ size = 14, color = '#d49b24', outlined }: { size?: number; color?: string; outlined?: boolean }) {
  return (
    <svg aria-label="Remote execution" width={size} height={size} viewBox={outlined ? '-3 -3 30 30' : '0 0 24 24'} style={{ display: 'block', color }}>
      {outlined ? (
        <path d={PLUG} fill="var(--background)" stroke="var(--background)" strokeWidth={7.5} strokeLinecap="round" strokeLinejoin="round" />
      ) : null}
      <path d={PLUG} fill={outlined ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={outlined ? 3 : 2.4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
