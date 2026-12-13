export function Card({ title, titleId, className = '', children }) {
  return (
    <section
      aria-labelledby={title && titleId ? titleId : undefined}
      className={`bg-surface border border-border rounded-[12px] p-[20px] ${className}`.trim()}
    >
      {title ? (
        <h2
          id={titleId}
          className="text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary mb-4"
        >
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}
