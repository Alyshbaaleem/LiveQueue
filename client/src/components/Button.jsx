export function Button({
  type = 'button',
  variant = 'primary',
  size = 'default',
  fullWidth = false,
  disabled = false,
  className = '',
  children,
  ...props
}) {
  const baseClasses =
    'inline-flex items-center justify-center rounded-[8px] font-semibold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  const variantClasses =
    variant === 'secondary'
      ? 'bg-surface text-accent border border-accent hover:bg-accent-tint'
      : 'bg-accent text-surface border border-accent hover:bg-accent-dark';

  const sizeClasses =
    size === 'sm'
      ? 'min-h-[36px] px-3 py-1.5 text-[14px]'
      : size === 'lg'
        ? 'min-h-[56px] px-5 py-3 text-[18px]'
        : 'min-h-[44px] px-4 py-2 text-[15px]';

  const widthClass = fullWidth ? 'w-full' : '';

  return (
    <button
      type={type}
      disabled={disabled}
      className={`${baseClasses} ${variantClasses} ${sizeClasses} ${widthClass} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}
