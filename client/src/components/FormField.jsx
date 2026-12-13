export function FormField({
  id,
  name,
  label,
  hint,
  error,
  required = false,
  className = '',
  inputClassName = '',
  ...inputProps
}) {
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`flex flex-col gap-1 ${className}`.trim()}>
      <label
        htmlFor={id}
        className="text-[14px] font-semibold text-text"
      >
        {label}
        {required ? (
          <span className="text-text-secondary font-normal"> *</span>
        ) : null}
      </label>

      {hint ? (
        <span id={hintId} className="text-[13px] text-text-secondary">
          {hint}
        </span>
      ) : null}

      <input
        id={id}
        name={name ?? id}
        required={required}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={describedBy}
        className={`w-full rounded-[8px] border p-[12px] bg-surface text-text placeholder:text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          error ? 'border-error' : 'border-input-border'
        } ${inputClassName}`.trim()}
        {...inputProps}
      />

      {error ? (
        <p id={errorId} className="text-[13px] font-semibold text-error mt-0.5">
          {error}
        </p>
      ) : null}
    </div>
  );
}
