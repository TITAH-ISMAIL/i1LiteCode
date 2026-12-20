interface LogoProps {
  size?: number;
  class?: string;
}

/** Small i1LiteCode mark: a dark rounded tile with a stylized "i1" glyph. */
export function Logo(props: LogoProps) {
  const size = () => props.size ?? 28;
  return (
    <div
      class={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-white/10 bg-gradient-to-br from-[#26262b] via-[#161619] to-[#0b0b0d] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_12px_rgba(0,0,0,0.4)] ${props.class ?? ""}`}
      style={{ width: `${size()}px`, height: `${size()}px` }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 32 32"
        width={size()}
        height={size()}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <text
          x="16"
          y="22.5"
          text-anchor="middle"
          font-family="ui-sans-serif, system-ui, -apple-system, sans-serif"
          font-size="17"
          font-weight="700"
          fill="#FAFAFA"
        >
          i1
        </text>
        <circle cx="23.5" cy="9.5" r="1.4" fill="#A1A1AA" />
      </svg>
    </div>
  );
}
